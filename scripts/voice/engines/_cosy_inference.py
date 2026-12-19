"""固定版本 CosyVoice3 的推理优化，训练源码与模型权重均保留原版。"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import time
from contextlib import ExitStack, contextmanager
from functools import partial
from pathlib import Path
from unittest.mock import patch

import torch


@contextmanager
def inference_initialization(*, half_weights: bool = False):
    """只建供最终 llm.pt 严格赋值的 Qwen 骨架，参考音 ONNX 在首次使用时加载。"""
    import onnxruntime
    from cosyvoice.cli import cosyvoice, frontend  # pyright: ignore[reportMissingImports] - 由适配器加入固定源码路径
    from hyperpyyaml import load_hyperpyyaml
    from transformers.modeling_utils import no_init_weights
    from transformers.models.qwen2.configuration_qwen2 import Qwen2Config
    from transformers.models.qwen2.modeling_qwen2 import Qwen2ForCausalLM

    # 上游先加载近 1 GB 的基座，再用 llm.pt 覆盖全部参数；RoPE 的非持久缓冲必须在真设备生成。
    def qwen_skeleton(model_path):
        config = Qwen2Config.from_pretrained(model_path, local_files_only=True)
        with no_init_weights():
            return Qwen2ForCausalLM(config)

    def inference_config(stream, overrides):
        # 固定 YAML 把训练集管线和推理网络放在一起。跳过这些解析项也省去 pyarrow、pyworld 导入。
        unused: dict[str, None] = dict.fromkeys((
            "data_pipeline", "data_pipeline_gan", "parquet_opener", "tokenize", "filter", "resample", "truncate",
            "compute_fbank", "compute_f0", "parse_embedding", "shuffle", "sort", "batch", "padding",
        ))
        if torch.cuda.is_available():
            # 训练鉴别器只消耗 CPU 随机数。CPU 配音保留其初始化，以沿用上游 CPU 采样序列。
            unused["hifigan"] = None
        return load_hyperpyyaml(stream, {**overrides, **unused})

    class LazyReferenceSession:
        def __init__(self, model_path, sess_options, providers):
            self.arguments = (model_path, sess_options, providers)
            self.session = None

        def __getattr__(self, name):
            if self.session is None:
                model_path, options, providers = self.arguments
                self.session = onnxruntime.InferenceSession(model_path, sess_options=options, providers=providers)
            return getattr(self.session, name)

    # 代理只替换上游 frontend 模块持有的引用，不影响同进程其他 ONNX 用户。
    class FrontendOrt:
        SessionOptions = onnxruntime.SessionOptions
        GraphOptimizationLevel = onnxruntime.GraphOptimizationLevel
        InferenceSession = LazyReferenceSession

    # 半精度赋值路径会严格加载全部参数；线性层和词表只需形状，不分配随机权重。
    # 保留其余运算和 RoPE 缓冲在 CPU 上，避免全局 meta 设备把非持久缓冲也变空。
    def empty_layer(original):
        def initialize(module, *args, **kwargs):
            kwargs["device"] = "meta"
            original(module, *args, **kwargs)
        return initialize

    with ExitStack() as patches:
        if half_weights:
            for layer in (torch.nn.Linear, torch.nn.Embedding):
                patches.enter_context(patch.object(layer, "__init__", empty_layer(layer.__init__)))
        patches.enter_context(patch.object(frontend, "onnxruntime", FrontendOrt))
        patches.enter_context(patch.object(cosyvoice, "load_hyperpyyaml", inference_config))
        patches.enter_context(patch.object(Qwen2ForCausalLM, "from_pretrained", staticmethod(qwen_skeleton)))
        yield


def sample_speech_token(scores, decoded_tokens, sampling, top_p=0.8, top_k=25, win_size=10, tau_r=0.1):
    """沿用稳定排序、原精度顺序累加和同尺寸 multinomial，一次传回候选概率。"""
    values, indices = scores.softmax(dim=0).sort(descending=True, stable=True)
    candidates = values[:top_k]
    host = candidates.detach().cpu().numpy()
    # 原实现用浮点张量逐项相加与比较。这里显式保留每一步舍入，尤其是 FP16 边界。
    cumulative = host.dtype.type(0.0)
    cutoff = host.dtype.type(top_p)
    count = 0
    for probability in host:
        if cumulative >= cutoff:
            break
        cumulative += probability
        count += 1
    token = indices[candidates[:count].multinomial(1, replacement=True)].item()
    if decoded_tokens[-win_size:].count(token) >= win_size * tau_r:
        scores[token] = -float("inf")
        token = scores.softmax(dim=0).multinomial(1, replacement=True).item()
    return token


def accelerate_decoder(language_model, *, cuda_graph: bool = False, graph_max_tokens: int = 1024, log=None) -> dict:
    """只算最后隐藏层；可选静态 KV + CUDA Graph 减少单 token 的 CPU 调度。"""
    from _cosy_graph import CudaGraphDecoder
    from cosyvoice.utils.common import ras_sampling  # pyright: ignore[reportMissingImports] - 由适配器加入固定源码路径

    encoder = language_model.llm
    backbone = encoder.model.model
    graph: CudaGraphDecoder | None = None
    graph_attempted = False
    graph_enabled = cuda_graph and next(backbone.parameters()).device.type == "cuda"
    status = {"backend": "eager", "graph_tokens": 0, "eager_tokens": 0, "cache_overflows": 0}

    def forward_one_step(xs, masks=None, cache=None):
        result = backbone(
            inputs_embeds=xs,
            attention_mask=masks[:, -1, :] if masks is not None else None,
            past_key_values=cache,
            use_cache=True,
            output_hidden_states=False,
            return_dict=True,
        )
        return result.last_hidden_state, result.past_key_values

    encoder.forward_one_step = forward_one_step
    original_wrapper = language_model.inference_wrapper

    @torch.inference_mode()
    def decode_single(lm_input, sampling, min_len, max_len, uuid):
        nonlocal graph, graph_attempted
        if lm_input.shape[0] != 1 or hasattr(language_model, "vllm"):
            yield from original_wrapper(lm_input, sampling, min_len, max_len, uuid)
            return
        if graph_enabled and not graph_attempted and lm_input.shape[1] < graph_max_tokens:
            graph_attempted = True
            started = time.perf_counter()
            try:
                graph = CudaGraphDecoder(backbone, graph_max_tokens)
            except RuntimeError as exc:
                # 捕获前失败可以完整退回普通解码；运行中的图错误则由正式适配器报失败。
                status["reason"] = str(exc)
                if log:
                    log(f"CUDA Graph 初始化失败，使用普通解码：{exc}")
                torch.cuda.empty_cache()
            else:
                status.update(backend="cuda_graph", max_cache_tokens=graph_max_tokens,
                              grouped_kv=graph.grouped_kv, capture_s=round(time.perf_counter() - started, 3))
                if log:
                    log(f"CUDA Graph 已捕获，KV 容量 {graph_max_tokens} tokens，跨句复用")
        use_graph = graph is not None and lm_input.shape[1] < graph_max_tokens
        # zero_shot / instruct2 拼接的是一条无 padding 的提示。首步由 SDPA 做因果注意力，
        # 之后每步只有一个 query，使用全部已有 KV；传 None 与上游全 1 掩码等价。
        # 同时避免每 token 的 ones/tril/bool 分配和 HF 对全 1 掩码的 GPU→CPU 检查。
        out_tokens = []
        cache = None
        for index in range(max_len):
            if use_graph and graph is not None and index > 0 and graph.length >= graph.capacity:
                cache = graph.dynamic_cache()
                use_graph = False
                status["cache_overflows"] += 1
                if log:
                    log("本句达到静态 KV 容量，保留全部上下文继续普通解码")
            if use_graph and graph is not None:
                if index == 0:
                    prediction = graph.prefill(lm_input)
                else:
                    prediction = graph.step(lm_input)
                    status["graph_tokens"] += 1
            else:
                prediction, cache = encoder.forward_one_step(lm_input, cache=cache)
                status["eager_tokens"] += 1
            logp = language_model.llm_decoder(prediction[:, -1]).log_softmax(dim=-1)
            token = language_model.sampling_ids(logp.squeeze(0), out_tokens, sampling, ignore_eos=index < min_len)
            if token in language_model.stop_token_ids:
                break
            yield token
            out_tokens.append(token)
            lm_input = language_model.speech_embedding.weight[token].reshape(1, 1, -1)

    language_model.inference_wrapper = decode_single
    sampler = language_model.sampling
    if isinstance(sampler, partial) and sampler.func is ras_sampling:
        language_model.sampling = partial(sample_speech_token, *sampler.args, **sampler.keywords)
    elif sampler is ras_sampling:
        language_model.sampling = sample_speech_token
    return status


def cache_reference(model, model_dir: Path, audio: Path, prompt: str, cache_dir: Path) -> str:
    """持久保存声纹、语音 token、mel 与提示 token；命中时两个 ONNX 模型均无需打开。"""
    import onnxruntime
    import torchaudio

    # 参考音与文本按内容识别。固定大模型用真实路径、文件长度和修改时间作缓存身份，
    # 避免每次启动为校验缓存而读取近 1 GB。换音色、模型或运行时会重算。
    frontend_files = ["campplus.onnx", "speech_tokenizer_v3.onnx", "cosyvoice3.yaml"]
    frontend_files.extend("CosyVoice-BlankEN/" + name for name in ("tokenizer_config.json", "merges.txt", "vocab.json"))
    versions = []
    for filename in frontend_files:
        stat = (model_dir / filename).stat()
        versions.append((filename, stat.st_size, stat.st_mtime_ns))
    identity = [1, str(model_dir), versions, str(model.frontend.device), model.sample_rate, torch.__version__,
                torchaudio.__version__, onnxruntime.__version__, model.frontend.text_frontend, prompt,
                hashlib.sha256(audio.read_bytes()).hexdigest()]
    key = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode("utf-8")).hexdigest()
    target = cache_dir / (key + ".pt")
    spk_id = "pipeline_reference"
    if target.is_file():
        model.frontend.spk2info[spk_id] = torch.load(target, map_location=model.frontend.device, weights_only=True)
        return "disk"

    model.add_zero_shot_spk(prompt, str(audio), spk_id)
    cache_dir.mkdir(parents=True, exist_ok=True)
    # 多视频可并行生产。同目录原子替换避免其他进程读到未写完的特征。
    with tempfile.NamedTemporaryFile(dir=cache_dir, suffix=".tmp", delete=False) as stream:
        temporary = Path(stream.name)
    try:
        torch.save({k: v.cpu() for k, v in model.frontend.spk2info[spk_id].items()}, temporary)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return "computed"
