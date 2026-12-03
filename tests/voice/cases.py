"""离线回归：用小型真实 Qwen2 和固定版本上游解码器验证推理优化，不加载配音权重。"""
from __future__ import annotations

import sys
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import Mock, patch

import torch
from transformers.models.qwen2.configuration_qwen2 import Qwen2Config
from transformers.models.qwen2.modeling_qwen2 import Qwen2ForCausalLM

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "third_party/cosyvoice"))
sys.path.insert(0, str(ROOT / "scripts/voice/engines"))

from _cosy_graph import CudaGraphDecoder  # noqa: E402 # pyright: ignore[reportMissingImports]
from _cosy_inference import accelerate_decoder  # noqa: E402 # pyright: ignore[reportMissingImports]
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


@unittest.skipUnless(torch.cuda.is_available(), "CUDA Graph 回归需要 CUDA")
class CudaGraphTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(31)
        self.model = small_model().cuda().half()
        accelerate_decoder(self.model)

    @torch.inference_mode()
    def test_static_cache_reset_and_overflow_match_dynamic_cache(self):
        graph = CudaGraphDecoder(self.model.llm.model.model, 16)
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
