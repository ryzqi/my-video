"""由固定 CosyVoice3 官方 ONNX 构建本机 FP16 声学引擎。"""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from _onnx_weights import external_weights
from engines._cosy_trt import DYNAMIC_CHANNELS, GRAPH, IO_NAMES, PROFILE, engine_path, load_bindings


ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache/cosyvoice-trt"
SCRATCH = ROOT / ".scratch/cosyvoice-trt"


def build(graph: Path, output: Path):
    with ExitStack() as libraries:
        trt = load_bindings(libraries)
        logger = trt.Logger(trt.Logger.WARNING)
        builder = trt.Builder(logger)
        builder.max_threads = 2
        network = builder.create_network(1 << int(trt.NetworkDefinitionCreationFlag.EXPLICIT_BATCH))
        parser = trt.OnnxParser(network, logger)
        if not parser.parse_from_file(str(graph)):
            raise RuntimeError("\n".join(str(parser.get_error(i)) for i in range(parser.num_errors)))
        tensors = [network.get_input(i) for i in range(network.num_inputs)]
        tensors.extend(network.get_output(i) for i in range(network.num_outputs))
        if tuple(t.name for t in tensors) != IO_NAMES:
            raise ValueError("模型 ONNX 输入输出顺序与固定 CosyVoice3 不符")
        for tensor in tensors:
            tensor.dtype = trt.float16
        config = builder.create_builder_config()
        config.set_memory_pool_limit(trt.MemoryPoolType.WORKSPACE, 1024 * 1024**2)
        config.set_flag(trt.BuilderFlag.FP16)
        config.builder_optimization_level = 3
        profile = builder.create_optimization_profile()
        for name, channels in DYNAMIC_CHANNELS.items():
            profile.set_shape(name, *((2, channels, frames) for frames in PROFILE))
        config.add_optimization_profile(profile)
        print("正在本机为 4/500/3000 帧构建 FP16 TensorRT 计划…", flush=True)
        engine = builder.build_serialized_network(network, config)
        if engine is None:
            raise RuntimeError("TensorRT 未能生成引擎")
        with output.open("xb") as stream:
            stream.write(engine)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--check", action="store_true", help="检查本机匹配的计划文件，缺少时退出 1")
    flags.add_argument("--rebuild", action="store_true", help="重建本机计划，成功后替换现有文件")
    flags.add_argument("--print-path", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if Path.cwd() != ROOT:
        parser.error(f"请在项目根目录运行：{ROOT}")
    cfg = json.loads((ROOT / "config/pipeline.json").read_text(encoding="utf-8"))
    model = (ROOT / cfg["voice"]["engines"]["cosyvoice3"]["settings"]["model_dir"]).resolve()
    if not model.is_relative_to(ROOT):
        parser.error("CosyVoice3 模型必须在项目目录内")
    if args.print_path:
        print(engine_path(model, CACHE))
        return 0
    # 单独的短进程读取 CUDA GPU 配置。构建期仅加载 TRT，避免其 CUDA 库与 torch 叠加占用提交内存。
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1")
    target = Path(subprocess.check_output([sys.executable, "-B", __file__, "--print-path"], env=env, encoding="utf-8").strip())
    if target.is_file() and target.stat().st_size > 0 and not args.rebuild:
        print(f"本机已有计划：{target}（{target.stat().st_size} 字节）")
        return 0
    if args.check:
        print(f"缺少可用计划：{target}", file=sys.stderr)
        return 1
    CACHE.mkdir(parents=True, exist_ok=True)
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=SCRATCH) as directory:
        temp = Path(directory)
        os.environ.update({key: str(temp) for key in ("TMP", "TEMP", "TMPDIR")})
        os.environ["CUDA_CACHE_PATH"] = str(temp / "cuda")
        graph = external_weights(model / GRAPH, temp)
        pending = temp / "flow.plan"
        build(graph, pending)
        pending.replace(target)
    print(f"TensorRT 计划已保存：{target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
