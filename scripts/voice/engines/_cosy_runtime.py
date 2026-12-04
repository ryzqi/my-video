"""CosyVoice3 非流式批量合成：复用 CUDA 分配，直接传播解码异常。"""

from __future__ import annotations

import inspect
import uuid
from typing import cast

import torch


def enable_batch_synthesis(model) -> dict:
    """逐句任务无需后台线程；保留原始 LLM、声学运算、采样及流式入口。"""
    from cosyvoice.cli.model import CosyVoice3Model  # pyright: ignore[reportMissingImports]

    if not isinstance(model, CosyVoice3Model):
        raise RuntimeError("批量合成适配器只支持固定版本 CosyVoice3Model")
    original = model.tts
    signature = inspect.signature(original)
    expected = ("text", "flow_embedding", "llm_embedding", "prompt_text", "llm_prompt_speech_token",
                "flow_prompt_speech_token", "prompt_speech_feat", "source_speech_token", "stream", "speed", "kwargs")
    if tuple(signature.parameters) != expected:
        raise RuntimeError("CosyVoice3Model.tts 的签名已改变，批量合成路径需要重新审阅")
    # torch 2.3 的 __new__ 类型存根返回基类；运行时构造的是公开的 Stream 子类。
    acoustic_stream = cast(torch.cuda.Stream, torch.cuda.Stream(device=model.device)) if model.device.type == "cuda" else None
    status = {"backend": "sequential_cached", "calls": 0, "original_calls": 0,
              "acoustic_stream": "dedicated" if acoustic_stream is not None else "cpu"}

    @torch.inference_mode()
    def tts(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        values = bound.arguments
        if values["stream"] or values["source_speech_token"].shape[1] or not isinstance(values["text"], torch.Tensor):
            status["original_calls"] += 1
            yield from original(*args, **kwargs)
            return
        session = str(uuid.uuid4())
        with model.lock:
            model.tts_speech_token_dict[session] = []
            model.llm_end_dict[session] = False
            model.hift_cache_dict[session] = None
        try:
            # 原版后台线程的异常不会从 join 传播，可能把半句 token 送去声学合成。
            model.llm_job(values["text"], values["prompt_text"], values["llm_prompt_speech_token"],
                          values["llm_embedding"], session)
            tokens = torch.tensor(model.tts_speech_token_dict[session]).unsqueeze(0)
            if not tokens.shape[1]:
                raise RuntimeError("CosyVoice3 解码未产生语音 token")
            if acoustic_stream is not None:
                acoustic_stream.wait_stream(torch.cuda.current_stream(model.device))
            # TensorRT 在默认流上会内部同步；声学计算与音频拷贝共用独立流。
            with torch.cuda.stream(acoustic_stream):
                speech = model.token2wav(token=tokens, prompt_token=values["flow_prompt_speech_token"],
                                         prompt_feat=values["prompt_speech_feat"], embedding=values["flow_embedding"],
                                         token_offset=0, uuid=session, finalize=True, speed=values["speed"]).cpu()
            status["calls"] += 1
            # CPU 音频拷贝完成后即可复用缓存；保留分配以避免下一句反复 cudaMalloc。
            yield {"tts_speech": speech}
        finally:
            with model.lock:
                model.tts_speech_token_dict.pop(session)
                model.llm_end_dict.pop(session)
                model.hift_cache_dict.pop(session)

    model.tts = tts
    return status
