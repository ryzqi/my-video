"""用正式 CosyVoice3 适配器合成四句，并为 smoke:align 提供同组原稿。"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
CASES = (
    ("plain", "把散落在聊天记录里的链接，整理成一份周报。", None),
    ("mixed", "先用 Excel 整理表格，再把结果导出为 PDF。", None),
    ("price", "免费版每月可用 10 次，升级价格是 4.99 美元。", "免费版每月可用十次，升级价格是四点九九美元。"),
    ("polyphone", "银行的行长正在重新核对账单。", "银行⟪hang2⟫的行⟪hang2⟫长⟪zhang3⟫正在重⟪chong2⟫新核对账单。"),
)


def write_json(path: Path, data: dict):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fp16", action="store_true", help="使用 FP16；默认跟随生产配置")
    parser.add_argument("--half", action="store_true", help="使用半精度权重；默认跟随生产配置")
    args = parser.parse_args()
    if Path.cwd() != ROOT:
        parser.error(f"请在项目根目录运行：{ROOT}")
    config = json.loads((ROOT / "config/pipeline.json").read_text(encoding="utf-8"))
    voice = config["voice"]
    engine = dict(voice["engines"]["cosyvoice3"], name="cosyvoice3")
    if args.fp16 or args.half:
        engine["settings"]["fp16"] = True
    if args.half:
        engine["settings"]["half_weights"] = True
    folder = ROOT / ".scratch/voice-smoke/current"
    temp = folder / "tmp"
    temp.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="",
               OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    env.update({key: str(temp) for key in ("TMP", "TEMP", "TMPDIR")})
    env.update({key: str(ROOT / ".cache/home") for key in ("HOME", "USERPROFILE")})
    job_path = folder / "tts_job.json"
    tts_segments, align_segments = [], []
    for name, approved_text, spoken in CASES:
        wav = str(folder / (name + ".wav"))
        tts_segments.append({"id": name, "speech_text": spoken or approved_text, "out_path": wav})
        align_segments.append({"id": name, "approved_text": approved_text, "audio_path": wav})
    align_path = folder / "align_job.json"
    align_path.unlink(missing_ok=True)
    trim = config["content"]["audio_trim"]
    write_json(job_path, {"job_version": "1.0.0", "engine": engine, "audio_trim": trim, "segments": tts_segments})
    command = [
        sys.executable, "-X", f"pycache_prefix={ROOT / '.cache/python'}", str(ROOT / engine["script"]), "--job", str(job_path),
        "--device", os.environ.get("COSYVOICE_DEVICE", voice["device_default"]), "--fallback", voice["device_fallback"],
    ]
    process = subprocess.run(command, cwd=ROOT, env=env)
    if process.returncode == 0:
        write_json(align_path, {"job_version": "1.0.0", "model": config["alignment"]["model"],
                               "audio_trim": trim, "segments": align_segments})
    return process.returncode


if __name__ == "__main__":
    sys.exit(main())
