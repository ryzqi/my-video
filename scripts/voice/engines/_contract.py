"""CosyVoice3 作业读取、注音、路径校验、声波裁剪与结果记录。

- 输入 job JSON：`{job_version, engine:{...}, audio_trim:{...}, segments:[{id, speech_text, out_path}]}`
- 输出 `<job 同目录>/tts_result.json`：每段的真实时长、裁剪证据、rtf、设备
- 朗读文本里的 `⟪拼音⟫` 标记渲染成模型 token，并回写实际使用的读音。
"""

from __future__ import annotations

import json
import math
import os
import sys
import time
from pathlib import Path

import audio_trim as trim_mod
import numpy as np
import soundfile as sf

PROJECT_ROOT = Path(__file__).resolve().parents[3]

MARK_OPEN = "⟪"
MARK_CLOSE = "⟫"


class JobError(Exception):
    """job 本身不合法（结构、路径、数值）。上层据此阻断，不猜、不补默认值。"""


def log(message: str) -> None:
    print(f"[tts] {message}", flush=True)


def load_job(job_path: Path) -> dict:
    try:
        job = json.loads(job_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise JobError(f"job 读取失败 {job_path}: {exc}") from exc
    if not isinstance(job, dict):
        raise JobError(f"job 顶层不是对象：{type(job).__name__}")
    for key in ("engine", "segments"):
        if key not in job:
            raise JobError(f"job 缺少必需字段：{key}")
    if not isinstance(job["engine"], dict) or job["engine"].get("name") != "cosyvoice3":
        raise JobError("此配音入口只支持 cosyvoice3")
    if not isinstance(job["segments"], list) or not job["segments"]:
        raise JobError("job.segments 必须是非空数组")
    return job


def resolve_out_path(raw) -> Path:
    """只允许写出项目目录内的文件（与 TypeScript 侧的 resolveInside 同一条约定）。"""
    if not isinstance(raw, str) or not raw:
        raise JobError(f"out_path 必须是非空字符串：{raw!r}")
    path = Path(raw).resolve()
    if PROJECT_ROOT not in path.parents:
        raise JobError(f"拒绝写出项目外的路径：{raw}")
    return path


def as_positive_number(value, default: float) -> float:
    """job 是外部文件：数值必须是有穷正数，否则回退到默认值（默认值来自 config）。"""
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        number = float(value)
        if math.isfinite(number) and number > 0:
            return number
    return default


def load_trim_config(raw) -> dict:
    """从 job 读裁剪参数（缺失即用模块默认值），并把实际生效值写回结果作证据。"""
    source = raw if isinstance(raw, dict) else {}
    config = {
        "threshold_db": as_positive_number(source.get("threshold_db"), trim_mod.DEFAULT_THRESHOLD_DB),
        "pre_roll_s": as_positive_number(source.get("pre_roll_s"), 0.05),
        "post_roll_s": as_positive_number(source.get("post_roll_s"), 0.15),
        "fade_ms": as_positive_number(source.get("fade_ms"), 20.0),
    }
    for key in source:
        if key not in config and key != "comment":
            log(f"裁剪配置里未识别的字段被忽略：{key}")
    return config


def has_pinyin_markers(text: str) -> bool:
    return MARK_OPEN in text or MARK_CLOSE in text


def render_pinyin_markers(text: str, renderer, segment_id: str) -> tuple[str, list[dict]]:
    """把 `字⟪拼音⟫` 渲染成引擎自己的注音语法。

    renderer(pinyin) 返回该引擎的注音串；渲染不了就抛 JobError（词表里的读音这个引擎表达不出来，
    属于「必须停下来问」的情况，不是可以猜的地方）。
    """
    if not has_pinyin_markers(text):
        return text, []
    out: list[str] = []
    applied: list[dict] = []
    cursor = 0
    while cursor < len(text):
        open_at = text.find(MARK_OPEN, cursor)
        if open_at < 0:
            out.append(text[cursor:])
            break
        close_at = text.find(MARK_CLOSE, open_at + 1)
        if close_at < 0:
            raise JobError(f"{segment_id}: 注音标记没有闭合：{text[open_at:open_at + 20]}")
        pinyin = text[open_at + 1 : close_at].strip()
        char = text[open_at - 1] if open_at > 0 else ""
        if not char:
            raise JobError(f"{segment_id}: 注音标记前没有字：{text[open_at:close_at + 1]}")
        out.append(text[cursor : open_at - 1])
        out.append(renderer(char, pinyin, segment_id))
        applied.append({"token": f"{char}⟪{pinyin}⟫", "read_as": pinyin})
        cursor = close_at + 1
    return "".join(out), applied


def emit_segment(
    audio: np.ndarray,
    sample_rate: int,
    out_path: Path,
    trim_config: dict,
    *,
    wall_s: float,
) -> dict:
    """写原始音频（留证）+ 裁剪后的音频（真正用的），返回该段的结果字段。"""
    raw_path = out_path.parent / "raw" / out_path.name
    raw_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(raw_path), audio, sample_rate)
    trimmed, trim_evidence = trim_mod.trim_audio(
        audio,
        sample_rate,
        threshold_db=trim_config["threshold_db"],
        pre_roll_s=trim_config["pre_roll_s"],
        post_roll_s=trim_config["post_roll_s"],
        fade_ms=trim_config["fade_ms"],
    )
    sf.write(str(out_path), trimmed, sample_rate)
    duration = float(len(trimmed)) / sample_rate
    raw_duration = float(len(audio)) / sample_rate
    rtf = wall_s / duration if duration > 0 else None
    note = (
        f"裁头{trim_evidence['dropped_head_s']:.2f}s/裁尾{trim_evidence['dropped_tail_s']:.2f}s"
        if trim_evidence.get("trimmed")
        else f"未裁剪（{trim_evidence.get('reason', '未知原因')}）"
    )
    log(
        f"{out_path.stem} raw={raw_duration:.2f}s audio={duration:.2f}s {note} "
        f"wall={wall_s:.2f}s" + (f" rtf={rtf:.3f}" if rtf is not None else "")
    )
    return {
        "out_path": str(out_path),
        "raw_path": str(raw_path),
        "audio_duration_s": round(duration, 4),
        "raw_audio_duration_s": round(raw_duration, 4),
        "trim": trim_evidence,
        "sample_rate": sample_rate,
        "wall_s": round(wall_s, 3),
        "rtf": round(rtf, 4) if rtf is not None else None,
    }


def write_result(job_path: Path, payload: dict) -> Path:
    result = dict(payload)
    result["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"
    result_path = job_path.parent / "tts_result.json"
    try:
        result_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except OSError as exc:
        raise JobError(f"写结果失败 {result_path}: {exc}") from exc
    return result_path


def add_engine_import_paths(engine_settings: dict) -> None:
    """把第三方的引擎代码与它的子模块加进 sys.path（这些代码不在任何 site-packages 里）。"""
    for key in ("repo_dir", "matcha_dir"):
        raw = engine_settings.get(key)
        if not isinstance(raw, str) or not raw:
            raise JobError(f"engine.settings.{key} 必须是非空字符串")
        path = (PROJECT_ROOT / raw).resolve()
        if not path.is_dir():
            raise JobError(f"engine.settings.{key} 指向的目录不存在：{raw}")
        if str(path) not in sys.path:
            sys.path.insert(0, str(path))


def project_path(raw, label: str) -> Path:
    """把 config 里的相对路径解析成项目内绝对路径，并确认存在。"""
    if not isinstance(raw, str) or not raw:
        raise JobError(f"{label} 必须是非空字符串：{raw!r}")
    path = (PROJECT_ROOT / raw).resolve()
    if PROJECT_ROOT not in path.parents:
        raise JobError(f"{label} 指到项目外了：{raw}")
    if not path.exists():
        raise JobError(f"{label} 指向的路径不存在：{raw}")
    return path


def seed_env(cache_root: Path) -> None:
    os.environ["MODELSCOPE_CACHE"] = str(cache_root)
    os.environ["HF_HOME"] = str(cache_root / "home/.cache/huggingface")
    os.environ["HF_HUB_OFFLINE"] = "1"
