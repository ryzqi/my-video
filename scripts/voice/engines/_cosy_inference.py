"""固定版本 CosyVoice3 的推理优化，训练源码与模型权重均保留原版。"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from contextlib import ExitStack, contextmanager
from functools import partial
from pathlib import Path
from unittest.mock import patch

import torch


@contextmanager
def inference_initialization():
    """只建供最终 llm.pt 严格赋值的 Qwen 骨架，参考音 ONNX 在首次使用时加载。"""
    import onnxruntime
    from cosyvoice.cli import cosyvoice, frontend
    from hyperpyyaml import load_hyperpyyaml
    from transformers import Qwen2Config, Qwen2ForCausalLM
    from transformers.modeling_utils import no_init_weights

    # 上游先加载近 1 GB 的基座，再用 llm.pt 覆盖全部参数；RoPE 的非持久缓冲必须在真设备生成。
    def qwen_skeleton(model_path):
        config = Qwen2Config.from_pretrained(model_path, local_files_only=True)
        with no_init_weights():
            return Qwen2ForCausalLM(config)

    def inference_config(stream, overrides):
        # 固定 YAML 把训练集管线和推理网络放在一起。跳过这些解析项也省去 pyarrow、pyworld 导入。
        unused = dict.fromkeys((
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

    with ExitStack() as patches:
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


def accelerate_decoder(language_model):
    """只算音频 token 用到的最后隐藏层，沿用 Qwen 的掩码与 KV 缓存。"""
    from cosyvoice.utils.common import ras_sampling

    encoder = language_model.llm
    backbone = encoder.model.model

    def forward_one_step(xs, masks, cache=None):
        result = backbone(
            inputs_embeds=xs,
            attention_mask=masks[:, -1, :],
            past_key_values=cache,
            use_cache=True,
            output_hidden_states=False,
            return_dict=True,
        )
        return result.last_hidden_state, result.past_key_values

    encoder.forward_one_step = forward_one_step
    sampler = language_model.sampling
    if isinstance(sampler, partial) and sampler.func is ras_sampling:
        language_model.sampling = partial(sample_speech_token, *sampler.args, **sampler.keywords)
    elif sampler is ras_sampling:
        language_model.sampling = sample_speech_token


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
