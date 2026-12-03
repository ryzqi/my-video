"""固定版本 Qwen2 的单句 CUDA Graph；权重、采样与声学模型保持原调用。"""
from __future__ import annotations

from typing import cast

import torch
from torch.cuda.streams import Stream
from transformers.cache_utils import DynamicCache, StaticCache


class CudaGraphDecoder:
    """静态 KV 和单 token 图跨句复用；首步仍按真实提示长度做因果注意力。"""

    def __init__(self, backbone, capacity: int):
        self.backbone = backbone
        self.capacity = capacity
        self.length = 0
        param = next(backbone.parameters())
        self.cache = StaticCache(
            config=backbone.config, max_batch_size=1, max_cache_len=capacity,
            device=param.device, dtype=param.dtype,
        )
        self.input = torch.zeros(1, 1, backbone.config.hidden_size, device=param.device, dtype=param.dtype)
        self.position = torch.zeros(1, device=param.device, dtype=torch.long)
        self.mask = torch.full((1, 1, 1, capacity), float("-inf"), device=param.device, dtype=param.dtype)
        self.mask[..., 0] = 0
        self.graph = torch.cuda.CUDAGraph()
        # torch 2.3 的扩展 __new__ 标注只返回基类，实际对象仍是 Stream。
        stream = cast(Stream, Stream())
        stream.wait_stream(torch.cuda.current_stream())
        # PyTorch 2.3 要求先在旁路 stream 预热；固定地址缓冲随后才能安全捕获。
        with torch.cuda.stream(stream):
            for _ in range(3):
                self._forward()
        torch.cuda.current_stream().wait_stream(stream)
        with torch.cuda.graph(self.graph, stream=stream):
            self.output = self._forward()
        self.cache.reset()
        torch.cuda.synchronize()

    def _forward(self) -> torch.Tensor:
        return self.backbone(
            inputs_embeds=self.input, attention_mask=self.mask,
            cache_position=self.position, position_ids=self.position.unsqueeze(0),
            past_key_values=self.cache, use_cache=True, output_hidden_states=False, return_dict=True,
        ).last_hidden_state

    def prefill(self, xs: torch.Tensor) -> torch.Tensor:
        self.cache.reset()
        self.length = xs.shape[1]
        positions = torch.arange(self.length, device=xs.device)
        targets = torch.arange(self.capacity, device=xs.device)
        # 静态 KV 包含未来空槽，必须显式屏蔽；不把单 token 图的 mask 用于多 token 首步。
        mask = torch.where(targets.unsqueeze(0) <= positions.unsqueeze(1), 0., float("-inf"))
        output = self.backbone(
            inputs_embeds=xs, attention_mask=mask.to(xs.dtype)[None, None], cache_position=positions,
            past_key_values=self.cache, use_cache=True, output_hidden_states=False, return_dict=True,
        ).last_hidden_state
        self.mask.fill_(float("-inf"))
        self.mask[..., :self.length] = 0
        return output

    def step(self, xs: torch.Tensor) -> torch.Tensor:
        self.position.fill_(self.length)
        self.mask[..., self.length] = 0
        self.input.copy_(xs)
        self.graph.replay()
        self.length += 1
        # output 是下次 replay 会覆盖的固定缓冲；调用者在下一步前完成采样。
        return self.output

    def dynamic_cache(self) -> DynamicCache:
        """长句达到容量时保留全部已有 KV，继续普通解码，不截断文本或缓存。"""
        cache = DynamicCache()
        for layer, (key, value) in enumerate(zip(self.cache.key_cache, self.cache.value_cache, strict=True)):
            cache.update(key[:, :, :self.length], value[:, :, :self.length], layer)
        return cache
