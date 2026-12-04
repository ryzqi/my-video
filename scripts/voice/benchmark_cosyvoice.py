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

CASES = {
    "zh": ("请用自然、轻快的日常聊天语气，稍快的语速说话，重音清楚，避免播音腔。", [
        "水烧开了，先别急着冲咖啡。",
        "把散落在聊天记录里的链接，整理成一份周报。",
        "你可以先用手机拍下冰箱里的食材，下班去超市的时候，就知道家里还有什么。",
        "如果你下班路过超市，可以先看看冰箱照片，再把买回来的蔬菜按这几天打算做的菜分开放。这样做饭的时候，拿出要用的那一份，就能直接洗和切。",
    ]),
    "en": ("Speak English naturally in a warm, lively conversational voice, at a brisk but clear pace.", [
        "The water is boiling. Give it a moment before pouring.",
        "Put the links from your group chat into one note before you write the weekly update.",
        "Before you head to the store, take a photo of the food in your fridge so you can see what you already have.",
        "If you stop by the supermarket on the way home, take a look at that photo first. When you get back, put the vegetables for each meal in their own spot, so you can grab what you need as you cook.",
    ]),
}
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
    paths = [ROOT / "config/pipeline.json", ROOT / "pyproject.toml"]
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
    parser.add_argument("--profiles", nargs="+", choices=PROFILES, default=["baseline", "accelerated"])
    parser.add_argument("--languages", nargs="+", choices=CASES, default=["zh", "en"])
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--graph-max-tokens", type=int, default=1024)
    parser.add_argument("--output", help="项目内新目录；已有目录不覆盖")
    args = parser.parse_args()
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
        for profile in args.profiles:
            for language in args.languages:
                name = f"{profile}-{language}-{repeat}"
                work = folder / name
                work.mkdir()
                temp = work / "tmp"
                temp.mkdir()
                engine = copy.deepcopy(config["voice"]["engines"]["cosyvoice3"])
                engine.update(name="cosyvoice3", speed=1.05)
                graph, trt, cudnn, batch = PROFILES[profile]
                instruction, texts = CASES[language]
                engine["settings"].update(cuda_graph=graph, tensorrt=trt, cudnn=cudnn,
                                          batch_synthesis=batch, cuda_graph_max_tokens=args.graph_max_tokens,
                                          prompt_prefix="You are a helpful assistant. ", instruct=instruction + "<|endofprompt|>")
                env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="",
                           OMP_NUM_THREADS="1", MKL_NUM_THREADS="1", CUDA_MODULE_LOADING="LAZY")
                env.update(dict.fromkeys(("TMP", "TEMP", "TMPDIR"), str(temp)))
                env.update(dict.fromkeys(("HOME", "USERPROFILE"), str(ROOT / ".cache/home")))
                env["CUDA_CACHE_PATH"] = str(ROOT / ".cache/cuda")
                job = work / "job.json"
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
                entry = {"name": name, "profile": profile, "language": language, "repeat": repeat}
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
                    entry.update({key: receipt[key] for key in ("load_s", "peak_vram_mib", "peak_vram_reserved_mib", "acoustic", "decoder", "synthesis", "failures")})
                    entry["synthesis_wall_s"] = round(sum(s["wall_s"] for s in receipt["segments"]), 3)
                    entry["audio_s"] = round(sum(s["audio_duration_s"] for s in receipt["segments"]), 3)
                    if entry["audio_s"]:
                        entry["rtf"] = round(entry["synthesis_wall_s"] / entry["audio_s"], 4)
                    if entry["exit_code"] == 0:
                        try:
                            entry["audio_checks"] = validate_audio(receipt)
                            if len(entry["audio_checks"]) != len(texts):
                                raise ValueError("合成句子数量不足")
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
