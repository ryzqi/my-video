"""用生产 fa-zh 适配器对齐 CosyVoice3 冒烟样音，并核对每个批准字符。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SMOKE_DIR = ROOT / ".scratch/voice-smoke/current"


def main() -> int:
    if Path.cwd() != ROOT:
        raise SystemExit(f"请在项目根目录运行字幕冒烟：{ROOT}")
    job_path = SMOKE_DIR / "align_job.json"
    if not job_path.is_file():
        raise SystemExit("找不到配音冒烟作业，请先运行 npm run smoke:tts")
    job = json.loads(job_path.read_text(encoding="utf-8"))
    expected = [(seg["id"], seg["approved_text"]) for seg in job["segments"]]
    if not expected:
        raise SystemExit("配音冒烟作业缺少待对齐的句子")

    config = json.loads((ROOT / "config/pipeline.json").read_text(encoding="utf-8"))["alignment"]
    tmp = SMOKE_DIR / "tmp"
    tmp.mkdir(exist_ok=True)
    home = str(ROOT / ".cache/home")
    device = os.environ.get("ALIGN_DEVICE", str(config["device_default"]))
    completed = subprocess.run(
        [
            sys.executable, "-X", f"pycache_prefix={ROOT / '.cache/python'}", str(ROOT / "scripts/voice/align_sentences.py"),
            "--job", str(job_path), "--device", device, "--fallback", config["device_fallback"],
        ],
        cwd=ROOT,
        env={
            **os.environ,
            "HOME": home,
            "USERPROFILE": home,
            "TEMP": str(tmp),
            "TMP": str(tmp),
            "TMPDIR": str(tmp),
            "PYTHONIOENCODING": "utf-8",
            "PYTHONUTF8": "1",
            "PYTHONDONTWRITEBYTECODE": "",
        },
    )
    if completed.returncode:
        return completed.returncode
    result = json.loads((SMOKE_DIR / "align_result.json").read_text(encoding="utf-8"))
    if result["model"] != config["model"] or result["device_requested"] != device:
        raise SystemExit("对齐结果所用的模型或请求设备与配置不符")
    if result["device_used"] not in {device, config["device_fallback"]}:
        raise SystemExit(f"对齐结果报告了意外的设备 {result['device_used']}")
    segments = result["segments"]
    if [(seg["id"], seg["approved_text"]) for seg in segments] != expected:
        raise SystemExit("对齐段落的顺序或批准原稿与输入不符")
    for seg in segments:
        characters = [token["text"] for token in seg["tokens"]]
        if (
            seg["coverage"] != "full"
            or characters != list(seg["approved_text"])
            or seg["token_count"] != len(characters)
        ):
            raise SystemExit(f"{seg['id']} 字级时间轴未覆盖批准原稿")
    print(f"[align] {result['model']} device={result['device_used']} 全文对齐 {len(expected)} 句")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
