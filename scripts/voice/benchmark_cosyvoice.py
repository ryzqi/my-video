"""在本机用正式适配器对照 CosyVoice3 加速配置；不下载、不改声音或模型。"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import os
import subprocess
import sys
import threading
import time
import wave
from array import array
from importlib.metadata import version
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/voice/engines"))
from _cosy_memory import memory_status  # noqa: E402 # pyright: ignore[reportMissingImports]

ZH_CASE = ("请用自然、轻快的日常聊天语气，稍快的语速说话，重音清楚，避免播音腔。", [
        "水烧开了，先别急着冲咖啡。",
        "把散落在聊天记录里的链接，整理成一份周报。",
        "你可以先用手机拍下冰箱里的食材，下班去超市的时候，就知道家里还有什么。",
        "如果你下班路过超市，可以先看看冰箱照片，再把买回来的蔬菜按这几天打算做的菜分开放。这样做饭的时候，拿出要用的那一份，就能直接洗和切。",
    ])
# 固定的四十句覆盖短停顿、数字、长句与不同上下文，按原顺序交给生活视频正式入口。
LIFE_ZH = [*ZH_CASE[1],
    "打开这张截图，先找日期。", "把周一到周五的安排按天排好。", "有两条记录没有写时间，先把它们单独列出来。",
    "同名的文件，哪一份才是今天改的？", "先看修改时间，再打开对一下页眉。", "把旧版移到旁边，确认新文件能打开再继续。",
    "表格里有三行空白。", "先选中整列，在筛选里只看空白项。", "如果只选了第一行，下面那些记录就不会跟着变。",
    "这里有一张手写清单。", "先把照片摆正，让四个角都在画面里。", "放大看第二行，那里写的是两盒，识别结果却只有一盒。",
    "把这段录音转成文字。", "谁来做，什么时候交，分成两列。", "录音里没提到负责人，就把那一栏留空，等开会时再问。",
    "现在看右下角。", "导出之前，检查一下图上有没有地址和电话。", "如果有，只截取要用的那一块，剩下的内容留在本地。",
    "这两张图哪里不一样？", "对齐左上角的标题，再看下面的小字。", "原图和导出的图片都放到同样大小，就能看出哪一行变糊了。",
    "先听第一句。", "等这句话说完，字幕再换到下一行。", "语音里的数字和字幕对不上时，先回到原表核对单位。",
    "把三份文档放在一起。", "只找其中写了截止时间的那一段。", "点开引用，看看前一句有没有附加条件，再把日期填到日历上。",
    "再试一次。", "把查询范围从本周改成上周。", "如果结果里还出现今天的记录，检查一下筛选条件有没有保存。",
    "手机上再看一遍。", "标题太长，就把用途放在前面。", "把这张卡片单独存下来，明天照着上面的顺序再试一遍。",
    "最后回到原文件。", "先看总行数，再看第一行和最后一行。", "要是中间少了一页，先补齐那一页，再重新导出完整的文档。",
]
# graph, TensorRT, cuDNN, 非流式批量：各项均由正式适配器报告是否真正生效。
PROFILES = {
    "baseline": (False, False, False, False),
    "graph": (True, False, False, False),
    "trt": (False, True, False, False),
    "cudnn": (False, False, True, False),
    "graph-trt": (True, True, False, False),
    "accelerated": (True, True, True, False),
    "batch": (True, True, True, True),
    "batch-graph": (True, False, False, True),
}


def write_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def fingerprint() -> dict:
    paths = [Path(__file__).resolve(), ROOT / "config/pipeline.json", ROOT / "pyproject.toml",
             ROOT / "scripts/life/tts-cosyvoice.ts", ROOT / "config/life.cosyvoice.example.json"]
    paths.extend(sorted((ROOT / "scripts/voice/engines").glob("*.py")))
    return {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}


def monitor_resources(stop: threading.Event, samples: list[int], memory: list[dict[str, int]], errors: list[str]) -> None:
    while not stop.is_set():
        try:
            state = memory_status()
            if state is not None:
                memory.append(state)
        except OSError as exc:
            errors.append(f"内存采样失败：{exc}")
        try:
            probe = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits", "--id=0"],
                capture_output=True, text=True, timeout=5, check=True,
            )
            samples.append(int(probe.stdout.strip()))
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            errors.append(str(exc))
            return
        stop.wait(0.5)


def validate_audio(receipt: dict) -> list[dict]:
    # 正式适配器写 PCM16。用标准库检查，避免测量进程额外加载 NumPy/BLAS DLL。
    checks = []
    for segment in receipt["segments"]:
        path = Path(segment["out_path"])
        with wave.open(str(path), "rb") as source:
            rate, frames = source.getframerate(), source.getnframes()
            if rate != 24000 or source.getnchannels() != 1 or source.getsampwidth() != 2 or frames < rate // 5:
                raise ValueError(f"音频格式或长度异常：{path}")
            samples = array("h", source.readframes(frames))
        if sys.byteorder != "little":
            samples.byteswap()
        if len(samples) != frames or max(abs(value) for value in samples) < 33:
            raise ValueError(f"音频无效或静音：{path}")
        checks.append({"id": segment["id"], "frames": frames, "sample_rate": rate,
                       "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                       "rms": round(math.sqrt(sum(value * value for value in samples) / frames) / 32768, 6)})
    return checks


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profiles", nargs="+", choices=PROFILES)
    parser.add_argument("--life-40", action="store_true", help="用固定的生活视频批量入口实测中文 40 句")
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--graph-max-tokens", type=int, default=1024)
    parser.add_argument("--output", help="项目内新目录；已有目录不覆盖")
    args = parser.parse_args()
    if args.life_40 and (args.profiles or args.graph_max_tokens != 1024):
        parser.error("--life-40 使用生活视频正式配置，不能指定其他 profile 或 KV 容量")
    if Path.cwd() != ROOT:
        parser.error(f"请在项目根目录运行：{ROOT}")
    if args.repeats < 1 or args.graph_max_tokens < 2:
        parser.error("repeats 必须为正整数，graph-max-tokens 必须至少为 2")
    folder = (ROOT / args.output).resolve() if args.output else ROOT / ".scratch/cosyvoice-benchmark" / time.strftime("%Y%m%d-%H%M%S")
    if not folder.is_relative_to(ROOT / ".scratch"):
        parser.error("基准输出必须位于项目 .scratch 内")
    folder.mkdir(parents=True, exist_ok=False)
    try:
        config = json.loads((ROOT / "config/pipeline.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        parser.error(f"无法读取配音配置：{exc}")
    report = {"started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "python": sys.version,
              "versions": {name: version(name) for name in ("torch", "transformers", "onnxruntime", "tensorrt-cu12-bindings")},
              "sources": fingerprint(), "runs": []}
    for repeat in range(1, args.repeats + 1):
        for profile in (["life-40"] if args.life_40 else args.profiles or ["baseline", "accelerated"]):
            name = f"{profile}-zh-{repeat}"
            work = folder / name
            work.mkdir()
            temp = work / "tmp"
            temp.mkdir()
            env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="",
                       OMP_NUM_THREADS="1", MKL_NUM_THREADS="1", CUDA_MODULE_LOADING="LAZY")
            env.update(dict.fromkeys(("TMP", "TEMP", "TMPDIR"), str(temp)))
            env.update(dict.fromkeys(("HOME", "USERPROFILE"), str(ROOT / ".cache/home")))
            env["CUDA_CACHE_PATH"] = str(ROOT / ".cache/cuda")
            job = work / "job.json"
            if args.life_40:
                texts = LIFE_ZH
                write_json(job, {"schema_version": "1.0.0", "language": "zh-CN",
                                 "segments": [{"id": f"s{i}-c1", "text": text, "output": str(work / f"{i}.wav")}
                                              for i, text in enumerate(texts, 1)]})
                command = ["node", "scripts/life/tts-cosyvoice.ts", str(job)]
            else:
                engine = copy.deepcopy(config["voice"]["engines"]["cosyvoice3"])
                engine.update(name="cosyvoice3", speed=1.05)
                graph, trt, cudnn, batch = PROFILES[profile]
                instruction, texts = ZH_CASE
                engine["settings"].update(cuda_graph=graph, tensorrt=trt, cudnn=cudnn,
                                          batch_synthesis=batch, cuda_graph_max_tokens=args.graph_max_tokens,
                                          prompt_prefix="You are a helpful assistant. ", instruct=instruction + "<|endofprompt|>")
                write_json(job, {"job_version": "1.0.0", "engine": engine, "audio_trim": config["content"]["audio_trim"],
                                 "segments": [{"id": str(i), "speech_text": text, "out_path": str(work / f"{i}.wav")}
                                              for i, text in enumerate(texts)]})
                command = [sys.executable, "-X", f"pycache_prefix={ROOT / '.cache/python'}", str(ROOT / engine["script"]),
                           "--job", str(job), "--device", "cuda", "--fallback", "cuda"]
            samples: list[int] = []
            memory: list[dict[str, int]] = []
            errors: list[str] = []
            stop = threading.Event()
            monitor = threading.Thread(target=monitor_resources, args=(stop, samples, memory, errors), daemon=True)
            monitor.start()
            print(f"start {name}", flush=True)
            started = time.perf_counter()
            entry = {"name": name, "profile": profile, "language": "zh", "repeat": repeat, "command": command,
                     "text_sha256": hashlib.sha256(json.dumps(texts).encode()).hexdigest()}
            try:
                with (work / "run.log").open("w", encoding="utf-8") as log:
                    process = subprocess.run(command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=570)
                entry["exit_code"] = process.returncode
            except subprocess.TimeoutExpired:
                entry.update(exit_code=None, error="合成超过 570 秒")
            finally:
                entry["process_wall_s"] = round(time.perf_counter() - started, 3)
                stop.set()
                monitor.join(timeout=6)
            entry.update(gpu_total_used_peak_mib=max(samples, default=None), gpu_used_start_mib=samples[0] if samples else None,
                         gpu_probe_errors=errors)
            if memory:
                entry["windows_memory_mib"] = {
                    "commit_limit": round(memory[0]["commit_limit"] / 1024**2),
                    "commit_free_start": round(memory[0]["commit_free"] / 1024**2),
                    "commit_free_min": round(min(s["commit_free"] for s in memory) / 1024**2),
                    "physical_free_min": round(min(s["physical_free"] for s in memory) / 1024**2),
                }
            if (work / "tts_result.json").is_file():
                try:
                    receipt = json.loads((work / "tts_result.json").read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError) as exc:
                    entry["error"] = f"无法读取合成凭证：{exc}"
                    report["runs"].append(entry)
                    write_json(folder / "benchmark.json", report)
                    print(json.dumps(entry, ensure_ascii=False), flush=True)
                    continue
                entry.update({key: receipt[key] for key in ("device_used", "load_s", "peak_vram_mib", "peak_vram_reserved_mib", "acoustic", "decoder", "synthesis", "failures")})
                entry["synthesis_wall_s"] = round(sum(s["wall_s"] for s in receipt["segments"]), 3)
                entry["audio_s"] = round(sum(s["audio_duration_s"] for s in receipt["segments"]), 3)
                if entry["audio_s"]:
                    entry["rtf"] = round(entry["synthesis_wall_s"] / entry["audio_s"], 4)
                if entry["exit_code"] == 0:
                    try:
                        entry["audio_checks"] = validate_audio(receipt)
                        expected = [f"s{i + 1}-c1" if args.life_40 else str(i) for i in range(len(texts))]
                        if receipt["failures"] or [row["id"] for row in entry["audio_checks"]] != expected:
                            raise ValueError("合成回执存在失败或句子数量、顺序不符")
                    except (OSError, ValueError, wave.Error, EOFError) as exc:
                        entry["error"] = str(exc)
            else:
                entry["error"] = entry.get("error", "缺少 tts_result.json；检查 run.log")
            report["runs"].append(entry)
            write_json(folder / "benchmark.json", report)
            print(json.dumps(entry, ensure_ascii=False), flush=True)
    report["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    report["sources_after"] = fingerprint()
    write_json(folder / "benchmark.json", report)
    print(f"report {folder / 'benchmark.json'}", flush=True)
    return 1 if any(run["exit_code"] != 0 or run.get("error") for run in report["runs"]) else 0


if __name__ == "__main__":
    sys.exit(main())
