"""离线回归：用小型真实 Qwen2 和固定版本上游解码器验证推理优化，不加载配音权重。"""
from __future__ import annotations

import inspect
import sys
import threading
import unittest
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import torch
from transformers.models.qwen2.configuration_qwen2 import Qwen2Config
from transformers.models.qwen2.modeling_qwen2 import Qwen2ForCausalLM

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "third_party/cosyvoice"))
sys.path.insert(0, str(ROOT / "third_party/cosyvoice/third_party/Matcha-TTS"))
sys.path.insert(0, str(ROOT / "scripts/voice/engines"))

from _cosy_graph import CudaGraphDecoder  # noqa: E402 # pyright: ignore[reportMissingImports]
from _cosy_inference import accelerate_decoder, inference_initialization  # noqa: E402 # pyright: ignore[reportMissingImports]
from _cosy_runtime import enable_batch_synthesis  # noqa: E402 # pyright: ignore[reportMissingImports]
from cosyvoice.llm.llm import Qwen2Encoder, Qwen2LM  # noqa: E402 # pyright: ignore[reportMissingImports]
from cosyvoice.utils.common import ras_sampling  # noqa: E402 # pyright: ignore[reportMissingImports]

torch.set_num_threads(1)


def small_model():
    # 跳过 from_pretrained，使用真实上游类与真实 HF 前向，测试不联网也不读取正式权重。
    encoder = Qwen2Encoder.__new__(Qwen2Encoder)
    torch.nn.Module.__init__(encoder)
    encoder.model = Qwen2ForCausalLM(Qwen2Config(
        vocab_size=32, hidden_size=32, intermediate_size=64, num_hidden_layers=2,
        num_attention_heads=4, num_key_value_heads=2, sliding_window=32768,
        attn_implementation="sdpa",
    )).eval()
    return Qwen2LM(32, 32, 16, encoder, partial(ras_sampling, top_k=5)).eval()


class InitializationTests(unittest.TestCase):
    def test_empty_layers_assign_real_weights_and_preserve_rope(self):
        config = Qwen2Config(vocab_size=32, hidden_size=32, intermediate_size=64,
                            num_hidden_layers=2, num_attention_heads=4, num_key_value_heads=2)
        reference = Qwen2ForCausalLM(config).eval()
        constructor = torch.nn.Linear.__init__
        with inference_initialization(half_weights=True):
            skeleton = Qwen2ForCausalLM(config).eval()
            large_layers = [
                parameter for module in skeleton.modules()
                if isinstance(module, (torch.nn.Linear, torch.nn.Embedding))
                for parameter in module.parameters()
            ]
            self.assertTrue(large_layers)
            self.assertTrue(all(parameter.is_meta for parameter in large_layers))
            self.assertTrue(all(not buffer.is_meta for buffer in skeleton.buffers()))
            skeleton.load_state_dict(reference.state_dict(), strict=True, assign=True)
        self.assertIs(torch.nn.Linear.__init__, constructor)
        tokens = torch.tensor([[1, 2, 3]])
        with torch.inference_mode():
            torch.testing.assert_close(skeleton(tokens).logits, reference(tokens).logits, rtol=0, atol=0)

    def test_half_loader_preserves_tied_weights_and_strict_loading(self):
        from _half_load import install_half_loader  # pyright: ignore[reportMissingImports]
        from cosyvoice.cli.model import CosyVoice3Model  # pyright: ignore[reportMissingImports]
        model = CosyVoice3Model.__new__(CosyVoice3Model)
        model.device = torch.device("cpu")
        model.llm = small_model()
        qwen = model.llm.llm.model
        qwen.get_output_embeddings().weight = qwen.get_input_embeddings().weight
        model.flow = torch.nn.Linear(4, 4)
        model.hift = torch.nn.Linear(4, 4)
        with TemporaryDirectory(dir=ROOT / ".scratch") as temp:
            paths = [str(Path(temp) / f"{name}.pt") for name in ("llm", "flow", "hift")]
            for module, path in zip((model.llm, model.flow, model.hift), paths, strict=True):
                state = module.state_dict()
                if module is model.hift:
                    state = {f"generator.{key}": value for key, value in state.items()}
                torch.save(state, path)
            with patch.object(CosyVoice3Model, "load", CosyVoice3Model.load):
                install_half_loader(torch.device("cpu"))
                model.load(*paths)
                self.assertTrue(all(p.dtype == torch.float16 for p in model.llm.parameters()))
                self.assertIs(qwen.get_output_embeddings().weight, qwen.get_input_embeddings().weight)
                torch.save({}, paths[1])
                with self.assertRaisesRegex(RuntimeError, "Missing key"):
                    model.load(*paths)
        self.assertEqual(model.device, torch.device("cpu"))

    def test_trt_keeps_estimator_mapped_until_fallback(self):
        from _half_load import install_half_loader  # pyright: ignore[reportMissingImports]
        from cosyvoice.cli.model import CosyVoice3Model  # pyright: ignore[reportMissingImports]
        model = CosyVoice3Model.__new__(CosyVoice3Model)
        model.device = torch.device("cpu")
        model.llm, model.flow, model.hift = small_model(), torch.nn.Linear(4, 4), torch.nn.Linear(4, 4)
        model.flow.decoder = torch.nn.Module()
        model.flow.decoder.estimator = torch.nn.Linear(4, 4)
        with TemporaryDirectory(dir=ROOT / ".scratch") as temp:
            paths = [str(Path(temp) / f"{name}.pt") for name in ("llm", "flow", "hift")]
            for module, path in zip((model.llm, model.flow, model.hift), paths, strict=True):
                torch.save(module.state_dict(), path)
            # 保留上游 load 签名，退出测试时还原。
            with patch.object(CosyVoice3Model, "load", CosyVoice3Model.load):
                install_half_loader(torch.device("cpu"), defer_estimator=True)
                model.load(*paths)
            self.assertEqual(model.flow.weight.dtype, torch.float16)
            self.assertEqual(model.flow.decoder.estimator.weight.dtype, torch.float32)
            self.assertFalse(model.flow.decoder.estimator.training)
            del model


class DecoderTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(31)
        self.model = small_model()

    @torch.inference_mode()
    def test_prefill_and_cached_tokens_match_upstream(self):
        inputs = [torch.randn(1, length, 32) for length in (7, 1, 1, 1)]
        expected, cache = [], None
        for xs in inputs:
            mask = torch.ones(1, xs.shape[1], xs.shape[1]).tril().bool()
            output, cache = self.model.llm.forward_one_step(xs, mask, cache)
            expected.append(output)
        accelerate_decoder(self.model)
        cache = None
        for xs, reference in zip(inputs, expected, strict=True):
            output, cache = self.model.llm.forward_one_step(xs, cache=cache)
            torch.testing.assert_close(output, reference, rtol=0, atol=0)
        assert cache is not None
        self.assertEqual(cache.get_seq_length(), 10)

    @torch.inference_mode()
    def test_explicit_padding_mask_remains_supported(self):
        xs = torch.randn(1, 7, 32)
        mask = torch.ones(1, 7, 7).tril().bool()
        mask[:, :, 0] = False
        expected, _ = self.model.llm.forward_one_step(xs, mask)
        accelerate_decoder(self.model)
        actual, _ = self.model.llm.forward_one_step(xs, mask)
        torch.testing.assert_close(actual, expected, rtol=0, atol=0)

    def test_seeded_speech_tokens_match_upstream(self):
        xs = torch.randn(1, 7, 32)
        torch.manual_seed(73)
        expected = list(self.model.inference_wrapper(xs, 5, 3, 16, "control"))
        accelerate_decoder(self.model)
        torch.manual_seed(73)
        actual = list(self.model.inference_wrapper(xs, 5, 3, 16, "optimized"))
        self.assertEqual(actual, expected)
        self.assertTrue(actual)

    @torch.inference_mode()
    def test_eos_and_maximum_length_preserve_bounds(self):
        self.model.llm_decoder.weight.zero_()
        self.model.llm_decoder.bias.fill_(-20)
        self.model.llm_decoder.bias[0] = 0
        self.model.llm_decoder.bias[self.model.speech_token_size] = 20
        self.model.sampling = lambda scores, *_: scores.argmax().item()
        accelerate_decoder(self.model)
        xs = torch.randn(1, 7, 32)
        self.assertEqual(list(self.model.inference_wrapper(xs, 5, 3, 16, "eos")), [0, 0, 0])
        self.assertEqual(list(self.model.inference_wrapper(xs, 5, 10, 4, "limit")), [0, 0, 0, 0])

    def test_other_execution_paths_keep_original_wrapper(self):
        original = Mock(return_value=iter([7]))
        self.model.inference_wrapper = original
        accelerate_decoder(self.model)
        xs = torch.randn(2, 7, 32)
        self.assertEqual(list(self.model.inference_wrapper(xs, 5, 1, 4, "batch")), [7])
        original.assert_called_once_with(xs, 5, 1, 4, "batch")
        original.reset_mock(return_value=True)
        original.return_value = iter([8])
        self.model.vllm = object()
        xs = xs[:1]
        self.assertEqual(list(self.model.inference_wrapper(xs, 5, 1, 4, "vllm")), [8])
        original.assert_called_once_with(xs, 5, 1, 4, "vllm")


class BatchSynthesisTests(unittest.TestCase):
    def setUp(self):
        from cosyvoice.cli.model import CosyVoice3Model  # pyright: ignore[reportMissingImports]

        self.model = CosyVoice3Model.__new__(CosyVoice3Model)
        self.model.device = torch.device("cpu")
        self.model.lock = threading.Lock()
        self.model.tts_speech_token_dict = {}
        self.model.llm_end_dict = {}
        self.model.hift_cache_dict = {}
        self.audio = torch.tensor([[0.2, -0.3, 0.1]])
        self.model.token2wav = Mock(return_value=self.audio)

        def decode(text, prompt, tokens, embedding, session):
            self.model.tts_speech_token_dict[session].extend([3, 4, 5])
            self.model.llm_end_dict[session] = True

        self.model.llm_job = Mock(side_effect=decode)

    def assert_clean(self):
        for table in (self.model.tts_speech_token_dict, self.model.llm_end_dict, self.model.hift_cache_dict):
            self.assertEqual(table, {})

    def test_audio_and_token_inputs_match_original_without_empty_cache(self):
        with patch("torch.cuda.is_available", return_value=False):
            expected = list(self.model.tts(text=torch.ones(1, 2), speed=1.05))
        expected_tokens = self.model.token2wav.call_args.kwargs["token"]
        status = enable_batch_synthesis(self.model)
        with patch("torch.cuda.empty_cache") as release:
            for _ in range(2):
                actual = list(self.model.tts(text=torch.ones(1, 2), speed=1.05))
                torch.testing.assert_close(actual[0]["tts_speech"], expected[0]["tts_speech"], rtol=0, atol=0)
                torch.testing.assert_close(self.model.token2wav.call_args.kwargs["token"], expected_tokens, rtol=0, atol=0)
                self.assertEqual(self.model.token2wav.call_args.kwargs["speed"], 1.05)
                self.assert_clean()
            release.assert_not_called()
        self.assertEqual(status["calls"], 2)

    def test_decode_failure_propagates_before_acoustic_render_and_cleans_state(self):
        def fail(text, prompt, tokens, embedding, session):
            self.model.tts_speech_token_dict[session].append(3)
            raise RuntimeError("decode failed after partial tokens")

        self.model.llm_job.side_effect = fail
        enable_batch_synthesis(self.model)
        with self.assertRaisesRegex(RuntimeError, "decode failed after partial tokens"):
            list(self.model.tts(text=torch.ones(1, 2)))
        self.model.token2wav.assert_not_called()
        self.assert_clean()

    def test_acoustic_failure_and_closed_iterator_clean_state(self):
        enable_batch_synthesis(self.model)
        self.model.token2wav.side_effect = ValueError("acoustic failed")
        with self.assertRaisesRegex(ValueError, "acoustic failed"):
            list(self.model.tts(text=torch.ones(1, 2)))
        self.assert_clean()
        self.model.token2wav.side_effect = None
        stream = self.model.tts(text=torch.ones(1, 2))
        next(stream)
        stream.close()
        self.assert_clean()

    def test_stream_and_voice_conversion_keep_original_entry(self):
        original = Mock(return_value=iter([{"tts_speech": self.audio}]))
        original.__signature__ = inspect.signature(self.model.tts)
        self.model.tts = original
        status = enable_batch_synthesis(self.model)
        for options in ({"stream": True}, {"source_speech_token": torch.ones(1, 3)}):
            original.return_value = iter([{"tts_speech": self.audio}])
            self.assertEqual(len(list(self.model.tts(**options))), 1)
            original.assert_called_with(**options)
        self.assertEqual(status["original_calls"], 2)
        self.assertEqual(status["calls"], 0)


class HostMemoryTests(unittest.TestCase):
    def test_memory_snapshot_does_not_block_cuda_initialization(self):
        from cosyvoice3 import main  # pyright: ignore[reportMissingImports]

        job = {
            "engine": {"sample_rate": 24000, "settings": {
                "model_dir": "model", "reference_audio": "reference.wav", "reference_text": "参考音",
            }},
            "segments": [{"id": "one", "speech_text": "继续加载。"}],
        }
        low_memory = {"physical_free": 12 * 1024**3, "commit_free": 1024**2}
        for snapshot, error in ((low_memory, None), (None, None), (None, OSError("probe unavailable"))):
            with self.subTest(snapshot=snapshot, error=error), \
                    patch("sys.argv", ["cosyvoice3.py", "--job", "unused.json"]), \
                    patch("cosyvoice3.contract.load_job", return_value=job), \
                    patch("cosyvoice3.contract.project_path", return_value=ROOT), \
                    patch("cosyvoice3.contract.add_engine_import_paths"), \
                    patch("cosyvoice3.contract.seed_env"), patch("cosyvoice3.contract.log") as log, \
                    patch("_cosy_memory.memory_status", return_value=snapshot, side_effect=error) as probe, \
                    patch("torch.cuda.is_available", side_effect=RuntimeError("CUDA initialization reached")):
                with self.assertRaisesRegex(RuntimeError, "CUDA initialization reached"):
                    main()
                probe.assert_called_once()
                if error:
                    self.assertTrue(any("probe unavailable" in call.args[0] for call in log.call_args_list))


class TensorRTFallbackTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory(dir=ROOT / ".scratch")
        self.addCleanup(self.temp.cleanup)
        self.plan = Path(self.temp.name) / "fixture.plan"
        self.plan.write_bytes(b"offline fixture; not a TensorRT engine")
        self.estimator = torch.nn.Identity()
        self.decoder = SimpleNamespace(estimator=self.estimator)
        self.decoder.solve_euler = lambda x: self.decoder.estimator(x)
        self.model = SimpleNamespace(flow=SimpleNamespace(decoder=self.decoder), device=torch.device("cpu"))
        self.logs = []

    def activate(self, wrapper):
        from _cosy_trt import enable_tensorrt  # pyright: ignore[reportMissingImports]

        with patch("_cosy_trt.engine_path", return_value=self.plan), \
                patch("_cosy_trt._context", return_value=wrapper), patch("torch.cuda.empty_cache"):
            return enable_tensorrt(self.model, ROOT, ROOT, self.logs.append)

    def test_missing_or_invalid_plan_preserves_pytorch_estimator(self):
        from _cosy_trt import enable_tensorrt  # pyright: ignore[reportMissingImports]

        self.plan.unlink()
        with patch("_cosy_trt.engine_path", return_value=self.plan):
            status = enable_tensorrt(self.model, ROOT, ROOT, self.logs.append)
        self.assertEqual(status["backend"], "pytorch")
        self.assertIn("fallback_reason", status)
        self.assertIs(self.decoder.estimator, self.estimator)
        self.decoder.solve_euler(torch.ones(1))
        self.assertEqual(status["pytorch_solves"], 1)
        self.estimator = self.decoder.estimator = torch.nn.Linear(4, 4)
        self.plan.write_bytes(b"invalid plan")
        with patch("_cosy_trt.engine_path", return_value=self.plan), \
                patch("_cosy_trt._context", side_effect=ValueError("invalid FP16 interface")), \
                patch("torch.cuda.empty_cache"):
            status = enable_tensorrt(self.model, ROOT, ROOT, self.logs.append)
        self.assertEqual(status["fallback_reason"], "invalid FP16 interface")
        self.assertIs(self.decoder.estimator, self.estimator)
        self.assertEqual(self.estimator.weight.dtype, torch.float16)
        self.decoder.solve_euler(torch.ones(1, 4, dtype=torch.float16))
        self.assertEqual(status["pytorch_solves"], 1)

    def test_out_of_profile_restores_pytorch_for_remaining_segments(self):
        wrapper = Mock(spec=torch.nn.Module, side_effect=lambda x: x + 1)
        wrapper.max_workspace_bytes = 64 * 1024**2
        status = self.activate(wrapper)
        x = torch.zeros(2, 80, 8)
        torch.testing.assert_close(self.decoder.solve_euler(x), x + 1)
        self.assertEqual(status["trt_solves"], 1)
        self.assertEqual(status["max_workspace_mib"], 64.0)
        with patch("torch.cuda.empty_cache"):
            torch.testing.assert_close(self.decoder.solve_euler(x[..., :1]), x[..., :1])
        torch.testing.assert_close(self.decoder.solve_euler(x), x)
        wrapper.assert_called_once()
        self.assertIs(self.decoder.estimator, self.estimator)
        self.assertEqual(status["backend"], "tensorrt+pytorch")
        self.assertEqual(status["pytorch_solves"], 2)

    def test_execution_error_is_reported_and_original_solver_is_reused(self):
        wrapper = Mock(spec=torch.nn.Module, side_effect=RuntimeError("enqueue failed"))
        status = self.activate(wrapper)
        x = torch.zeros(2, 80, 8)
        with patch("torch.cuda.empty_cache"):
            torch.testing.assert_close(self.decoder.solve_euler(x), x)
        torch.testing.assert_close(self.decoder.solve_euler(x), x)
        self.assertEqual(status["backend"], "pytorch")
        self.assertIn("enqueue failed", status["fallback_reason"])
        self.assertEqual(status["trt_solves"], 0)
        self.assertEqual(status["pytorch_solves"], 2)
        self.assertIs(self.decoder.estimator, self.estimator)
        wrapper.assert_called_once()


@unittest.skipUnless(torch.cuda.is_available(), "CUDA Graph 回归需要 CUDA")
class CudaGraphTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(31)
        self.model = small_model().cuda().half()
        accelerate_decoder(self.model)

    @torch.inference_mode()
    def test_static_cache_reset_and_overflow_match_dynamic_cache(self):
        backbone = self.model.llm.model.model
        graph = CudaGraphDecoder(backbone, 16)
        self.assertTrue(graph.grouped_kv)
        self.assertEqual(backbone.config._attn_implementation, "sdpa")
        # 两句使用同一张图，第二句提示更短；跨过容量后仍逐步比对全部隐藏层输出。
        for prefix in (7, 5):
            xs = torch.randn(1, prefix, 32, device="cuda", dtype=torch.float16)
            expected, control_cache = self.model.llm.forward_one_step(xs)
            actual = graph.prefill(xs)
            torch.testing.assert_close(actual, expected, rtol=0.002, atol=0.002)
            dynamic = None
            for _ in range(14):
                xs = torch.randn(1, 1, 32, device="cuda", dtype=torch.float16)
                expected, control_cache = self.model.llm.forward_one_step(xs, cache=control_cache)
                if dynamic is None and graph.length < graph.capacity:
                    actual = graph.step(xs)
                else:
                    if dynamic is None:
                        dynamic = graph.dynamic_cache()
                    actual, dynamic = self.model.llm.forward_one_step(xs, cache=dynamic)
                torch.testing.assert_close(actual, expected, rtol=0.002, atol=0.002)

    @torch.inference_mode()
    def test_seeded_graph_tokens_match_eager(self):
        # 禁止随机提前 EOS，使同一段确定跨过静态容量，比较回退前后的采样序列。
        self.model.llm_decoder.bias[self.model.speech_token_size:] = -float("inf")
        xs = torch.randn(1, 7, 32, device="cuda", dtype=torch.float16)
        torch.manual_seed(73)
        expected = list(self.model.inference_wrapper(xs, 5, 12, 16, "eager"))
        status = accelerate_decoder(self.model, cuda_graph=True, graph_max_tokens=16)
        torch.manual_seed(73)
        actual = list(self.model.inference_wrapper(xs, 5, 12, 16, "graph"))
        self.assertEqual(actual, expected)
        self.assertEqual(status["backend"], "cuda_graph")
        self.assertGreater(status["graph_tokens"], 0)
        self.assertEqual(status["cache_overflows"], 1)
        # 大提示不进入静态缓存；之后短提示仍可以复用原图。
        self.model.sampling = lambda *_: 0
        large = xs.repeat(1, 3, 1)
        self.assertEqual(len(list(self.model.inference_wrapper(large, 5, 1, 3, "large"))), 3)
        self.assertEqual(len(list(self.model.inference_wrapper(xs, 5, 1, 3, "reuse"))), 3)

    def test_capture_failure_restores_sdpa(self):
        backbone = self.model.llm.model.model
        with patch.object(CudaGraphDecoder, "_forward", side_effect=RuntimeError("warmup failed")):
            with self.assertRaisesRegex(RuntimeError, "warmup failed"):
                CudaGraphDecoder(backbone, 16)
        self.assertEqual(backbone.config._attn_implementation, "sdpa")

    def test_capture_failure_logs_and_runs_eager(self):
        events = []
        xs = torch.randn(1, 7, 32, device="cuda", dtype=torch.float16)
        with patch("_cosy_graph.CudaGraphDecoder", side_effect=RuntimeError("capture unavailable")):
            status = accelerate_decoder(self.model, cuda_graph=True, log=events.append)
            tokens = list(self.model.inference_wrapper(xs, 5, 3, 5, "fallback"))
        self.assertTrue(tokens)
        self.assertEqual(status["backend"], "eager")
        self.assertEqual(status["reason"], "capture unavailable")
        self.assertTrue(any("capture unavailable" in event for event in events))


if __name__ == "__main__":
    unittest.main(verbosity=2)
