"""按句强制对齐（FunASR 时间戳预测模型）：真实音频 + 批准文本 → 字级时间轴。

与 ASR 的分工：
- ASR 负责"听到什么"（用于独立核对有无漏读）。
- 这里负责"每个字落在哪里"，并且**以批准文本为准**，
  不会用识别结果覆盖产品名、价格或数字。

基础原则：字级时间轴用**强制对齐**（下面这段 token 映射），不估算。
句首/句尾的**发声区间**用**声波测量**，不取对齐模型预测的字末——它系统性偏早，
拿它当「说话结束」去切会把最后一个字的收尾切掉。两者都写进结果，谁是谁看得见。

输出：同目录下的 align_result.json，含每段的字级 token、声波测得的发声区间、
对齐模型给的首/末字时间、音频总时长。音频总时长与说话时长的差值就是句尾静音。

约定：token 数量与批准文本字符数不一致时，标记 coverage="partial" 并给出模型识别文本，
由上层阻断 —— 不允许用估算时间轴冒充真实时间轴。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
os.environ["MODELSCOPE_CACHE"] = str(PROJECT_ROOT / ".cache")
os.environ["HF_HOME"] = str(PROJECT_ROOT / ".cache/home/.cache/huggingface")
os.environ["HF_HUB_OFFLINE"] = "1"

# 同目录模块：与 TTS 阶段同一套声波测量，保证「裁的就是测的」。
sys.path.insert(0, str(Path(__file__).resolve().parent))
import audio_trim as trim_mod  # noqa: E402

MODEL_ID = "iic/speech_timestamp_prediction-v1-16k-offline"
MODEL_DIR = PROJECT_ROOT / ".cache/models/iic--speech_timestamp_prediction-v1-16k-offline/snapshots/master"


def log(message: str) -> None:
    print(f"[align] {message}", flush=True)


def load_model(device: str):
    if not (MODEL_DIR / "model.pt").is_file():
        raise FileNotFoundError(f"缺少本地 fa-zh 权重，请按 README.md 准备 {MODEL_DIR / 'model.pt'}")

    from funasr import AutoModel

    started = time.time()
    model = AutoModel(model=str(MODEL_DIR), device=device, disable_update=True)
    log(f"model ready in {time.time() - started:.1f}s device={device}")
    return model


def ms(value) -> float | None:
    """把模型给出的毫秒值转成秒。模型输出不是可信输入：解析不了就返回 None，由上层标 partial。"""
    try:
        return round(float(value) / 1000.0, 4)
    except (TypeError, ValueError):
        return None


def as_float(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


PUNCT = set("，。！？；：、,.!?;:（）()“”\"'‘’《》〈〉—－-…·　 \t\n")


def align_tokens(model_text: str, stamps, approved_text: str):
    """把模型的 token/时间戳映射回**批准文本**。

    模型会把标点丢掉（例如批准文本 27 字、模型输出 25 个 token），
    所以不能直接按长度相等来判断，而要按字符顺序一一对应；
    标点不占时长，挂在前一个 token 的结束点上。

    三类真实存在的 token 形状（2026-10-30 用中英混排稿实测）：
    1. 汉字：一个字符一个 token。
    2. 拉丁词：`Slides` / `GEMINI` / `SHEETS` 是**一个 token 对应多个字符**，且大小写与批准文本不一致
       （ASR 会把拉丁串统一成大/小写）。
    3. 数字里的点：`4.99` 的 `.` 会单独成 token，有时不带时间戳。

    因此映射规则是：跳过标点 token / 忽略大小写 / 一个 token 可以吃掉批准文本里的一段连续字符
    （中间夹的标点记零时长）。多字符 token 的时长按字符等分落在它的真实 [start, end] 区间里，
    不超出这个区间——这是字内切分，不是估算整条时间轴。

    一旦 token 与批准文本对不上，就返回 None（上层标 partial 并阻断），
    绝不用“按字数估算”冒充真实对齐。
    """
    raw_tokens = [token for token in (model_text or "").split() if token]
    stamps = list(stamps or [])
    # 纯标点 token（例如数字里的 `.`）不发音，也常常没有时间戳：先去掉，再要求数量一致。
    spoken = [token for token in raw_tokens if not all(ch in PUNCT for ch in token)]
    if not spoken:
        return None, "模型没有给出可映射的 token"
    if len(spoken) != len(stamps):
        return None, f"模型 token 数({len(raw_tokens)}→{len(spoken)}) 与时间戳数({len(stamps)}) 不一致"
    tokens = list(zip(spoken, stamps, strict=True))

    def match_from(start: int, token: str):
        """从批准文本的 start 处匹配一个 token；允许中间跳标点。返回 (匹配到的字符下标列表, 结束下标)。"""
        cursor = start
        matched: list[int] = []
        for piece in token:
            while True:
                if cursor >= len(approved_text):
                    return None
                char = approved_text[cursor]
                if char in PUNCT:
                    cursor += 1
                    continue
                if char.lower() != piece.lower():
                    return None
                matched.append(cursor)
                cursor += 1
                break
        return matched, cursor

    out: list[dict] = []
    index = 0
    token_index = 0
    while index < len(approved_text):
        char = approved_text[index]
        if char in PUNCT:
            end = out[-1]["end_s"] if out else 0.0
            out.append({"text": char, "start_s": end, "end_s": end})
            index += 1
            continue
        if token_index >= len(tokens):
            return None, f"批准文本多出「{char}」，模型输出已用完"
        token, stamp = tokens[token_index]
        matched = match_from(index, token)
        if matched is None:
            return None, f"第 {token_index + 1} 个 token「{token}」与批准文本的「{char}」对不上"
        positions, end_index = matched
        try:
            start_s = ms(stamp[0])
            end_s = ms(stamp[1])
        except (TypeError, IndexError):
            return None, f"第 {token_index + 1} 个时间戳格式异常"
        if start_s is None or end_s is None:
            return None, f"第 {token_index + 1} 个时间戳无法解析"
        # 一个 token 覆盖多个字符时，把它测到的区间按字符等分；这是字内切分。
        share = (end_s - start_s) / len(positions) if positions else 0.0
        for order, position in enumerate(positions):
            while index < position:
                filler = approved_text[index]
                begin = start_s + share * order
                out.append({"text": filler, "start_s": begin, "end_s": begin})
                index += 1
            out.append(
                {
                    "text": approved_text[position],
                    "start_s": start_s + share * order,
                    "end_s": start_s + share * (order + 1),
                }
            )
            index = position + 1
        index = end_index
        token_index += 1

    if token_index != len(tokens):
        return None, f"模型还有 {len(tokens) - token_index} 个 token 没对应上批准文本"
    return out, None


def main() -> int:
    parser = argparse.ArgumentParser(description="批准文本 + 音频 → 字级时间轴")
    parser.add_argument("--job", required=True)
    parser.add_argument("--device", default="cpu", choices=["cpu", "cuda"])
    parser.add_argument("--fallback", default="cpu", choices=["cpu", "cuda"])
    args = parser.parse_args()

    import soundfile as sf

    job_path = Path(args.job).resolve()
    try:
        job = json.loads(job_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        log(f"job 读取失败 {job_path}: {exc}")
        return 4
    if job.get("model", MODEL_ID) != MODEL_ID:
        log(f"字幕对齐只支持 {MODEL_ID}，请检查作业的 model")
        return 4
    segments = job["segments"]
    log(f"job={job_path.name} segments={len(segments)} model={MODEL_ID}")

    device_used = args.device
    try:
        model = load_model(device_used)
        probe = model.generate(
            input=(str(_probe_wav(segments)), "测试"),
            data_type=("sound", "text"),
        )
        if not probe:
            raise RuntimeError("空结果")
    except Exception as exc:  # noqa: BLE001 - 设备不可用即回退
        if args.device == args.fallback:
            log(f"device {args.device} 不可用（{exc}），且没有可回退设备")
            return 3
        device_used = args.fallback
        log(f"device {args.device} 不可用（{exc}），回退到 {device_used}")
        model = load_model(device_used)

    results = []
    for segment in segments:
        audio_path = Path(segment["audio_path"])
        approved_text = segment["approved_text"]
        info = sf.info(str(audio_path))
        frames = as_float(info.frames)
        samplerate = as_float(info.samplerate)
        if frames is None or samplerate in (None, 0):
            log(f"{segment['id']} 读不出音频时长（frames={info.frames} samplerate={info.samplerate}）")
            return 5
        audio_duration = frames / samplerate
        started = time.time()
        response = model.generate(
            input=(str(audio_path), approved_text),
            data_type=("sound", "text"),
            batch_size_s=300,
        )
        item = response[0] if response else {}
        stamps = item.get("timestamp") or []
        model_text = item.get("text") or ""
        wall = time.time() - started

        tokens = []
        coverage = "full"
        mismatch_reason = None
        tokens, mismatch_reason = align_tokens(model_text, stamps, approved_text)
        if tokens is None:
            tokens = []
            coverage = "partial"

        # 声波测量：语音真正的起止。裁剪参数与 TTS 阶段共用（job 里没给就用模块默认）。
        trim_config = job.get("audio_trim") if isinstance(job.get("audio_trim"), dict) else {}
        waveform, wave_rate = sf.read(str(audio_path), dtype="float32")
        bounds = trim_mod.measure_bounds(
            trim_mod.to_mono(waveform),
            wave_rate,
            float(trim_config.get("threshold_db", trim_mod.DEFAULT_THRESHOLD_DB)),
        )
        aligner_start = tokens[0]["start_s"] if tokens else None
        aligner_end = max((token["end_s"] for token in tokens), default=None)
        acoustic_start = bounds.get("start_s")
        acoustic_end = bounds.get("end_s")
        # 两个来源取「更宽」的那一侧：宁可多留一点静音，也不能切掉声音。
        speech_start = (
            min(aligner_start, acoustic_start)
            if aligner_start is not None and acoustic_start is not None
            else (aligner_start if aligner_start is not None else acoustic_start)
        )
        speech_end = (
            max(aligner_end, acoustic_end)
            if aligner_end is not None and acoustic_end is not None
            else (aligner_end if aligner_end is not None else acoustic_end)
        )
        tail_silence = (audio_duration - speech_end) if speech_end is not None else None
        results.append(
            {
                "id": segment["id"],
                "audio_path": str(audio_path),
                "approved_text": approved_text,
                "audio_duration_s": round(audio_duration, 4),
                "speech_start_s": speech_start,
                "speech_end_s": speech_end,
                "acoustic_start_s": acoustic_start,
                "acoustic_end_s": acoustic_end,
                "aligner_speech_start_s": aligner_start,
                "aligner_speech_end_s": aligner_end,
                "aligner_end_behind_acoustic_s": (
                    round(acoustic_end - aligner_end, 4)
                    if aligner_end is not None and acoustic_end is not None
                    else None
                ),
                "speech_bounds_source": "acoustic_then_widened_by_aligner",
                "tail_silence_s": round(tail_silence, 4) if tail_silence is not None else None,
                "token_count": len(tokens),
                "approved_chars": len(approved_text),
                "coverage": coverage,
                "align_strategy": "token_map(punct_skipped,case_insensitive,latin_span)",
                "mismatch_reason": mismatch_reason,
                "model_text": model_text,
                "wall_s": round(wall, 3),
                "tokens": tokens,
            }
        )
        log(
            f"{segment['id']} chars={len(approved_text)} tokens={len(tokens)} coverage={coverage} "
            f"audio={audio_duration:.2f}s 发声={speech_start if speech_start is not None else 'n/a'}"
            f"→{speech_end if speech_end is not None else 'n/a'} "
            f"（对齐给 {aligner_start if aligner_start is not None else 'n/a'}→{aligner_end if aligner_end is not None else 'n/a'}）"
            f" tail={tail_silence if tail_silence is None else round(tail_silence, 2)} wall={wall:.2f}s"
            + (f" reason={mismatch_reason}" if mismatch_reason else "")
        )

    result = {
        "job_version": job.get("job_version", "1.0.0"),
        "model": MODEL_ID,
        "device_requested": args.device,
        "device_used": device_used,
        "segments": results,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z",
    }
    result_path = job_path.parent / "align_result.json"
    result_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"written {result_path.name} segments={len(results)}")
    return 0


def _probe_wav(segments) -> Path:
    if not segments:
        raise RuntimeError("job 里没有段落")
    return Path(segments[0]["audio_path"])


if __name__ == "__main__":
    sys.exit(main())
