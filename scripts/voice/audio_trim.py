"""句首/句尾静音裁剪：用声波包络**测量**真实发声起止，裁掉两端静音并加短淡入淡出。

为什么不能直接信对齐结果：FunASR 时间戳模型对句尾（韵母收尾）的结束点**系统性偏早**，
而且那段时间的能量与句子中间相当，不是衰减尾巴。按「对齐字末 + 固定尾巴」硬切，
每句都切掉最后一个字的收尾，听感就是「吞字」。

因此这里的分工是：

- **字级时间轴** 仍由强制对齐给出（`align_sentences.py`），本模块不参与、也不覆盖。
- **裁剪边界** 用测量值：20ms 窗 / 10ms 步长的 RMS 包络，取相对峰值 -40dB 为门限，
  合并 0.15 秒以内的空隙，得到连续发声区间；两端各留一点余量（前 0.05s / 后 0.08s）
  并做 20ms 淡入淡出，避免硬切产生的爆音。

检测不到有效发声区间（全静音或异常文件）时**不裁剪**，返回 `trimmed=False` 与原因，
由上层看见，不静默毁掉音频。
"""

from __future__ import annotations

import numpy as np

FRAME_S = 0.02
HOP_S = 0.01
# 门限相对整段峰值（dB）。-40dB ≈ 峰值的 1%；再低会把底噪当成语音。
DEFAULT_THRESHOLD_DB = 40.0
# 空隙小于这个长度就并进同一段发声（避免字间停顿被当成句子边界）。
DEFAULT_MIN_GAP_S = 0.15
# 短于这个长度的发声段视为噪声，不参与边界判定。
MIN_RELIABLE_RUN_S = 0.03
# 测量到的发声区间短于这个长度视为检测失败，不裁剪。
MIN_TRUSTED_SPEECH_S = 0.08


def to_mono(audio: np.ndarray) -> np.ndarray:
    """多声道取第一声道；本项目全部音频都是单声道，这里只是不让它崩。"""
    if audio.ndim > 1:
        return audio[:, 0]
    return audio


def frame_rms_db(mono: np.ndarray, sample_rate: int) -> np.ndarray:
    """逐帧 RMS（dBFS，相对整段峰值）。"""
    frame = max(1, int(sample_rate * FRAME_S))
    hop = max(1, int(sample_rate * HOP_S))
    if mono.shape[0] < frame:
        mono = np.pad(mono, (0, frame - mono.shape[0]))
    count = 1 + (mono.shape[0] - frame) // hop
    # 用 stride 视图算逐帧能量，避免 Python 循环。
    strided = np.lib.stride_tricks.as_strided(
        mono, shape=(count, frame), strides=(mono.strides[0] * hop, mono.strides[0]), writeable=False
    )
    rms = np.sqrt(np.mean(strided.astype(np.float64) ** 2, axis=1))
    peak = float(np.max(np.abs(mono))) if mono.size else 0.0
    if peak <= 0.0:
        return np.full(count, -np.inf)
    # 20*log10(rms/peak)；rms=0 时给 -inf，下面按门限照常判为静音。
    with np.errstate(divide="ignore"):
        return 20.0 * np.log10(np.maximum(rms, 1e-12) / peak)


def measure_bounds(
    mono: np.ndarray,
    sample_rate: int,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    min_gap_s: float = DEFAULT_MIN_GAP_S,
) -> dict:
    """测量连续发声区间，返回秒级起止与判定依据（全部作为证据保留）。"""
    if sample_rate <= 0:
        raise ValueError(f"采样率必须是正数：{sample_rate!r}")
    envelope = frame_rms_db(mono, sample_rate)
    if envelope.size == 0 or not np.isfinite(envelope).any():
        return {"start_s": None, "end_s": None, "reason": "音频为空或全静音", "threshold_db": threshold_db}
    # -inf（纯静音帧）不参与最大值计算。
    top = float(np.max(envelope[np.isfinite(envelope)]))
    voiced = envelope >= (top - threshold_db)
    if not voiced.any():
        return {"start_s": None, "end_s": None, "reason": "没有任何帧越过门限", "threshold_db": threshold_db}

    # 句子中间会有长于 0.15 秒的停顿，所以**不能**只取一段连续块：
    # 先把相邻发声段按规定间隙合并成簇，再丢掉过短的簇（放音底噪、单点咔哒声，
    # 不能因为它们把裁剪区间拉到文件两头），最后取第一个簇到最后一个簇。
    max_gap_frames = max(1, int(min_gap_s / HOP_S))
    min_run_frames = max(1, int(MIN_RELIABLE_RUN_S / HOP_S))
    indices = np.flatnonzero(voiced)
    splits = np.flatnonzero(np.diff(indices) > max_gap_frames) + 1
    clusters: list[tuple[int, int]] = []
    for group in np.split(indices, splits):
        span = int(group[-1] - group[0]) + 1
        if span >= min_run_frames:
            clusters.append((int(group[0]), int(group[-1])))
    if not clusters:
        return {
            "start_s": None,
            "end_s": None,
            "reason": f"没有长度达到 {MIN_RELIABLE_RUN_S}s 的发声段（只有孤立噪声）",
            "threshold_db": threshold_db,
        }
    start_s = float(clusters[0][0] * HOP_S)
    # 末帧覆盖 [t, t+FRAME_S]，所以结束时间要加上一个窗长。
    end_s = float(clusters[-1][1] * HOP_S + FRAME_S)
    return {
        "start_s": round(start_s, 4),
        "end_s": round(end_s, 4),
        "clusters": [[round(c[0] * HOP_S, 4), round(c[1] * HOP_S + FRAME_S, 4)] for c in clusters],
        "cluster_count": len(clusters),
        "peak_db": round(top, 2),
        "threshold_db": threshold_db,
        "frame_s": FRAME_S,
        "hop_s": HOP_S,
        "min_gap_s": min_gap_s,
        "voiced_frames": int(voiced.sum()),
    }


def apply_fade(segment: np.ndarray, sample_rate: int, fade_ms: float) -> np.ndarray:
    """两端线性淡入淡出，避免硬切爆音。"""
    frames = int(sample_rate * fade_ms / 1000.0)
    if frames <= 1 or segment.shape[0] <= 2 * frames:
        return segment
    ramp = np.linspace(0.0, 1.0, frames, dtype=np.float32)
    out = segment.astype(np.float32).copy()
    out[:frames] *= ramp
    out[-frames:] *= ramp[::-1]
    return out


def plan_trim(
    mono: np.ndarray,
    sample_rate: int,
    *,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    pre_roll_s: float = 0.05,
    post_roll_s: float = 0.15,
) -> dict:
    """算出裁剪区间（不写文件）。返回 bounds、keep_start_s/keep_end_s 与 trimmed 标记。"""
    audio_duration_s = round(float(mono.shape[0]) / sample_rate, 4)
    bounds = measure_bounds(mono, sample_rate, threshold_db)
    start_s = bounds.get("start_s")
    end_s = bounds.get("end_s")
    if start_s is None or end_s is None:
        return {"audio_duration_s": audio_duration_s, "bounds": bounds, "trimmed": False,
                "reason": bounds.get("reason", "测量失败")}
    speech_s = end_s - start_s
    if speech_s < MIN_TRUSTED_SPEECH_S:
        return {"audio_duration_s": audio_duration_s, "bounds": bounds, "trimmed": False,
                "reason": f"测量到的发声区间只有 {speech_s:.3f}s，短于 {MIN_TRUSTED_SPEECH_S}s，不裁剪"}
    keep_start_s = max(0.0, start_s - pre_roll_s)
    keep_end_s = min(audio_duration_s, end_s + post_roll_s)
    return {
        "audio_duration_s": audio_duration_s,
        "bounds": bounds,
        "trimmed": True,
        "keep_start_s": round(keep_start_s, 4),
        "keep_end_s": round(keep_end_s, 4),
        "dropped_head_s": round(keep_start_s, 4),
        "dropped_tail_s": round(audio_duration_s - keep_end_s, 4),
        "kept_speech_s": round(end_s - start_s, 4),
    }


def trim_audio(
    mono: np.ndarray,
    sample_rate: int,
    *,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    pre_roll_s: float = 0.05,
    post_roll_s: float = 0.15,
    fade_ms: float = 20.0,
) -> tuple[np.ndarray, dict]:
    """按测量结果裁剪并加淡入淡出。返回 (音频, 证据)。"""
    plan = plan_trim(mono, sample_rate, threshold_db=threshold_db, pre_roll_s=pre_roll_s, post_roll_s=post_roll_s)
    if not plan["trimmed"]:
        # 不裁剪时也加淡入淡出：原文件首尾可能有直流跳变。
        return apply_fade(mono, sample_rate, fade_ms), {**plan, "fade_ms": fade_ms}
    start = int(plan["keep_start_s"] * sample_rate)
    end = int(plan["keep_end_s"] * sample_rate)
    segment = apply_fade(mono[start:end], sample_rate, fade_ms)
    return segment, {
        **plan,
        "fade_ms": fade_ms,
        "trimmed_duration_s": round(float(segment.shape[0]) / sample_rate, 4),
    }
