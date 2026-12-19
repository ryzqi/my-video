"""低显存权重加载：mmap 读取，严格赋值后直接以 fp16 搬到目标设备。

上游 fp16 参数只开启 autocast，权重本身仍为 fp32；普通加载还会同时保留
随机初始化参数、检查点副本和精度转换副本。在没有分页文件、提交内存紧张的
Windows 主机上，加载阶段可能出现 access violation，而非可读的 OOM。

与 inference_initialization(half_weights=True) 配合时，大型线性层和词表先只建
形状；这里用 mmap + assign=True 严格装入真实参数，再合并精度转换与设备搬运，
避免额外的 CPU 半精度副本。每个模块处理完后回收临时引用。

依赖固定版本 CosyVoice3Model.load 的签名与模块属性；不兼容时直接报错，
不静默回退到高内存的 fp32 路径。
"""

from __future__ import annotations

import gc
import inspect

import torch

_MODEL_ATTRS = ("llm", "flow", "hift")
_EXPECTED_PARAMS = ["self", "llm_model", "flow_model", "hift_model"]


def install_half_loader(device: torch.device, *, defer_estimator: bool = False) -> None:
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
                # mmap 不复制检查点；assign 用真实权重替换初始化参数。
                # 线性层与词表的 meta 参数在严格赋值时同时获得真实存储。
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
                # TensorRT 正常运行时无需读取这一块权重。保留严格校验过的 mmap，
                # 回退到 PyTorch 时再一次性转换精度并搬卡，避免 GPU→CPU 往返。
                deferred = name == "flow" and defer_estimator
                if deferred:
                    estimator = module.decoder.estimator
                    module.decoder.estimator = None
                module.to(device=real_device, dtype=torch.float16)
                if deferred:
                    module.decoder.estimator = estimator
                module.eval()
                if shared_head is not None:
                    shared_head.weight = module.llm.model.get_input_embeddings().weight
                gc.collect()
        finally:
            self.device = real_device

    CosyVoice3Model.load = load_on_cpu_then_half  # type: ignore[method-assign]
