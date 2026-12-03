"""低显存权重加载：mmap 读权重、直接替换随机初始化的参数，再逐块转 fp16 搬到显卡。

为什么不能只用 `AutoModel(..., fp16=True)`：那个参数只开 `torch.cuda.amp.autocast`，
参数本身仍是 fp32，在 6GB 卡上合成期 `memory_reserved` 峰值会顶到超卖，
Windows/WDDM 一开始分页反而比 CPU 还慢。

为什么还要换掉上游的 `torch.load(..., map_location=self.device)`：那是先整份复制进堆。
llm.pt 2.4GB、flow.pt 1.3GB，叠加 hyperpyyaml 刚实例化好的 fp32 模块树（约 5GB 提交），
本机加载期提交需求约 9–10GB。本机**没有分页文件**（PagingFiles 为空，
AutomaticManagedPagefile=False → 提交上限 = 物理内存 31.7GB），
其他程序已占十几 GB 时这点余量不够，越过上限时 Windows 不给可读的 OOM，
而是在 `torch.serialization.load_tensor` 或 `module.half()` 里直接 access violation
（exit 3221225477 / 139）。本文件把加载期需求压到约 4GB：mmap 映射不复制，
`assign=True` 直接替换随机初始化的参数让旧张量当场可回收，每处理完一个文件就 gc。

纪律：依赖第三方 `CosyVoice3Model.load` 的签名与模块属性名。签名或属性对不上时
**直接抛错**，不回退到 fp32 —— 静默回退会变成「看起来跑通了，其实慢 6 倍」。
"""

from __future__ import annotations

import gc
import inspect

import torch

_MODEL_ATTRS = ("llm", "flow", "hift")
_EXPECTED_PARAMS = ["self", "llm_model", "flow_model", "hift_model"]


def install_half_loader(device: torch.device) -> None:
    """让 `CosyVoice3Model.load` 变成「mmap 读权重 → 替换参数 → 转 fp16 → 搬到 device」。

    必须在 `AutoModel(...)` 之前调用（构造时就会调 `load`）。
    """
    # 第三方代码不在任何 site-packages 里，由 add_engine_import_paths 注入 sys.path。
    from cosyvoice.cli.model import CosyVoice3Model  # pyright: ignore[reportMissingImports]

    original = CosyVoice3Model.load
    params = list(inspect.signature(original).parameters)
    if params != _EXPECTED_PARAMS:
        raise RuntimeError(
            f"CosyVoice3Model.load 的签名变了（{params}），半精度加载路径需要重新审阅；"
            "拒绝静默回退到 fp32 加载"
        )

    def load_on_cpu_then_half(self, llm_model, flow_model, hift_model):  # type: ignore[no-untyped-def]
        real_device = self.device
        self.device = torch.device("cpu")
        try:
            for name, path in zip(_MODEL_ATTRS, (llm_model, flow_model, hift_model), strict=True):
                module = getattr(self, name, None)
                if module is None:
                    raise RuntimeError(f"CosyVoice3Model 上找不到 {name}，半精度加载路径需要重新审阅")
                # mmap：映射文件而不是复制进堆；assign：用权重直接替换随机初始化的参数，
                # 旧参数当场可回收。两者合起来把加载期提交内存压到约 4GB。
                state = torch.load(path, map_location="cpu", mmap=True, weights_only=True)
                if name == "hift":
                    state = {key.replace("generator.", ""): value for key, value in state.items()}
                module.load_state_dict(state, strict=True, assign=True)
                del state
                shared_head = None
                if name == "llm":
                    qwen = module.llm.model
                    head = qwen.get_output_embeddings()
                    if head.weight.is_set_to(qwen.get_input_embeddings().weight):
                        # checkpoint 的输入、输出词表本就共用同一块存储。assign 后逐模块搬卡会复制两份。
                        shared_head = head
                        shared_head.weight = None
                module.half()
                module.to(real_device).eval()
                if shared_head is not None:
                    shared_head.weight = qwen.get_input_embeddings().weight
                gc.collect()
        finally:
            self.device = real_device

    CosyVoice3Model.load = load_on_cpu_then_half  # type: ignore[method-assign]
