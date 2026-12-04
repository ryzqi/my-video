"""当前 GPU 上的 CosyVoice3 声学 TensorRT 引擎；缺少可用计划时沿用 PyTorch。"""

from __future__ import annotations

from contextlib import ExitStack
import gc
import hashlib
from importlib import import_module
from importlib.metadata import distribution, version
import json
import mmap
import os
from pathlib import Path
from typing import NotRequired, TypedDict


class AcousticStatus(TypedDict):
    backend: str
    trt_solves: int
    pytorch_solves: int
    fallback_reason: NotRequired[str]
    plan: NotRequired[str]
    allocation: NotRequired[str]
    stream: NotRequired[str]
    max_workspace_mib: NotRequired[float]


TRT_VERSION = "10.13.3.9"
PROFILE = (4, 500, 3000)
GRAPH = "flow.decoder.estimator.fp32.onnx"
IO_NAMES = ("x", "mask", "mu", "t", "spks", "cond", "estimator_out")
DYNAMIC_CHANNELS = {"x": 80, "mask": 1, "mu": 80, "cond": 80}


def engine_path(model_dir: Path, cache: Path) -> Path:
    import torch

    gpu = torch.cuda.get_device_properties(torch.cuda.current_device())
    files = []
    for name in (GRAPH, "flow.pt"):
        state = (model_dir / name).stat()
        files.append((name, state.st_size, state.st_mtime_ns))
    identity = (1, str(model_dir.resolve()), files, gpu.name, gpu.major, gpu.minor, gpu.total_memory,
                gpu.multi_processor_count, torch.version.cuda, TRT_VERSION, PROFILE)
    key = hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:24]
    return cache / ("flow-" + key + ".fp16.plan")


def load_bindings(libraries: ExitStack):
    # metadata 读取和常规 Python 导入分开。Windows 上提前加载 TRT DLL 会挤占模型初始化的提交内存。
    for package in ("tensorrt-cu12-bindings", "tensorrt-cu12-libs"):
        installed = version(package)
        if installed != TRT_VERSION:
            raise RuntimeError(f"{package} {installed} 与构建版本 {TRT_VERSION} 不匹配")
    if os.name == "nt":
        paths = [Path(str(distribution("tensorrt-cu12-libs").locate_file("tensorrt_libs"))),
                 Path(str(distribution("torch").locate_file("torch/lib")))]
        if "CUDA_PATH" in os.environ:
            paths.append(Path(os.environ["CUDA_PATH"]) / "bin")
        for directory in paths:
            if directory.is_dir():
                libraries.enter_context(os.add_dll_directory(str(directory)))
    trt = import_module("tensorrt_bindings")

    if trt.__version__ != TRT_VERSION:
        raise RuntimeError(f"TensorRT 模块版本 {trt.__version__}，计划版本 {TRT_VERSION}")
    return trt


def _context(plan: Path, device):
    import torch

    with ExitStack() as libraries:
        trt = load_bindings(libraries)
        logger = trt.Logger(trt.Logger.WARNING)
        runtime = trt.Runtime(logger)
        with plan.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as view:
            engine = runtime.deserialize_cuda_engine(view)
        if engine is None:
            raise ValueError("计划反序列化失败")
        names = tuple(engine.get_tensor_name(i) for i in range(engine.num_io_tensors))
        if names != IO_NAMES or any(engine.get_tensor_dtype(n) != trt.float16 for n in names):
            raise ValueError("计划输入输出顺序或精度与 FP16 接口不符")
        for name, channels in DYNAMIC_CHANNELS.items():
            shapes = tuple(tuple(s) for s in engine.get_tensor_profile_shape(name, 0))
            if shapes != tuple((2, channels, n) for n in PROFILE):
                raise ValueError(f"{name} 帧数 profile 与 {PROFILE} 不符")
        context = engine.create_execution_context(trt.ExecutionContextAllocationStrategy.USER_MANAGED)
        if context is None:
            raise RuntimeError("TensorRT 无法创建按句长分配的执行上下文")

        class RuntimeEstimator(torch.nn.Module):
            """激活内存按真实帧数分配，在调用者的 CUDA stream 上执行。"""

            def __init__(self):
                super().__init__()
                self.context = context
                self.engine = engine
                self.runtime = runtime
                self.logger = logger
                self.libraries = libraries.pop_all()
                self.workspace: torch.Tensor | None = None
                self.workspace_bytes = 0
                self.max_workspace_bytes = 0
                self.frames: int | None = None
                self.done = torch.cuda.Event()
                self.previous_stream: torch.cuda.Stream | None = None

            def forward(self, x, mask, mu, t, spks, cond, streaming=False):
                if streaming:
                    raise ValueError("本地 TensorRT 计划仅支持非流式求解")
                stream = torch.cuda.current_stream(device)
                if self.previous_stream is not None and stream != self.previous_stream:
                    stream.wait_event(self.done)
                frames = x.shape[-1]
                inputs = (x, mask, mu, t, spks, cond)
                if self.frames != frames:
                    for name, value in zip(IO_NAMES[:-1], inputs, strict=True):
                        if not context.set_input_shape(name, tuple(value.shape)):
                            raise ValueError(f"TensorRT 拒绝 {name} 的形状 {tuple(value.shape)}")
                    required = context.update_device_memory_size_for_shapes()
                    if required < 0:
                        raise RuntimeError("TensorRT 无法计算当前句长的激活内存")
                    if required > self.workspace_bytes:
                        self.workspace = None
                        self.workspace = torch.empty(required, device=device, dtype=torch.uint8)
                        self.workspace_bytes = required
                        self.max_workspace_bytes = max(self.max_workspace_bytes, required)
                    context.set_device_memory(self.workspace.data_ptr() if self.workspace is not None else 0,
                                              self.workspace_bytes)
                    self.frames = frames
                output = torch.empty_like(x)
                buffers = tuple(value.contiguous() for value in inputs) + (output,)
                for name, value in zip(IO_NAMES, buffers, strict=True):
                    if not context.set_tensor_address(name, value.data_ptr()):
                        raise RuntimeError(f"TensorRT 无法绑定 {name}")
                    value.record_stream(stream)
                if self.workspace is not None:
                    self.workspace.record_stream(stream)
                if not context.execute_async_v3(stream.cuda_stream):
                    raise RuntimeError("TensorRT execute_async_v3 返回失败")
                self.done.record(stream)
                self.previous_stream = stream
                return output

        return RuntimeEstimator()


def enable_tensorrt(model, model_dir: Path, cache: Path, log) -> AcousticStatus:
    import torch

    status: AcousticStatus = {"backend": "pytorch", "trt_solves": 0, "pytorch_solves": 0}
    try:
        plan = engine_path(model_dir, cache)
        if not plan.is_file():
            raise FileNotFoundError(f"本机模型、GPU、版本及 profile 对应的计划不存在：{plan.name}")
    except OSError as exc:
        log(f"声学后端 PyTorch：{exc}")
        status["fallback_reason"] = str(exc)
        return status

    decoder = model.flow.decoder
    device = model.device
    estimator = decoder.estimator.cpu()
    gc.collect()
    torch.cuda.empty_cache()
    # 退出异常处理块再搬回显卡，让异常栈里的未完成引擎先释放显存。
    try:
        wrapper = _context(plan, device)
    except (ImportError, OSError, RuntimeError, AssertionError, ValueError) as exc:
        log(f"TensorRT 不可用，声学后端恢复 PyTorch：{exc}")
        status["fallback_reason"] = str(exc)
        wrapper = None
    if wrapper is None:
        gc.collect()
        decoder.estimator.to(device)
        return status

    del decoder.estimator
    decoder.estimator = wrapper
    original_solve = decoder.solve_euler
    status.update(backend="tensorrt", trt_solves=0, pytorch_solves=0, plan=plan.name,
                  allocation="runtime_shapes", stream="pytorch_current", max_workspace_mib=0.0)
    log(f"声学后端 TensorRT {TRT_VERSION} FP16，帧数 {PROFILE[0]}–{PROFILE[-1]}：{plan.name}")

    def solve(x, *args, **kwargs):
        nonlocal wrapper
        frames = x.shape[-1]
        if wrapper is not None:
            reason = f"声学输入 {frames} 帧超出 TensorRT 范围"
            if PROFILE[0] <= frames <= PROFILE[-1]:
                try:
                    result = original_solve(x, *args, **kwargs)
                except (RuntimeError, AssertionError, ValueError) as exc:
                    reason = f"TensorRT 执行失败：{exc}"
                else:
                    status["trt_solves"] += 1
                    status["max_workspace_mib"] = round(wrapper.max_workspace_bytes / 1024**2, 1)
                    return result
            log(f"{reason}，本次求解及作业余下段落使用 PyTorch")
            status["fallback_reason"] = reason
            # 上游逐段求解。先卸载引擎，再恢复 GPU 上的 PyTorch 权重，为长段保留显存。
            del decoder.estimator
            wrapper = None
            gc.collect()
            torch.cuda.empty_cache()
            decoder.estimator = estimator.to(device)
            status["backend"] = "tensorrt+pytorch" if status["trt_solves"] else "pytorch"
        result = original_solve(x, *args, **kwargs)
        status["pytorch_solves"] += 1
        return result

    decoder.solve_euler = solve
    return status
