"""CosyVoice3 引擎适配器（Fun-CosyVoice3-0.5B-2512，零样本克隆，本地）。

输入：job JSON（由 src/stages/voice.ts 生成）。
输出：同目录 tts_result.json —— 每段的真实时长、裁剪证据、rtf、峰值显存。

中文配音前端负责两件事：

1. **多音字注音**：朗读文本里的 `字⟪拼音⟫` 标记渲染成 CosyVoice3 的拼音补丁语法
   （声母 token + 带调韵母 token，例如 `行⟪hang2⟫` → `[h][áng]`）。
   每个 token 都要在该模型的 token 表里查得到；查不到就报错 —— 这个词的读音它表达不出来，
   属于「必须停下来问」，不许猜、也不许静默退回默认读音。
2. **数字/符号归一**：模型前端自带（19 → 十九），不另做替换。

速度：`speed` 是在 mel 上做线性插值（`model.py` 里 `F.interpolate`），会连带改变音色。项目默认值轻调为 1.08；每次调整都要用强制对齐的 CP-09 复核真实语速，并由人工听审音色。`settings.instruct` 用于表达风格，不应单独拿来调语速。不要用 `speed` 或静音裁剪凑目标时长。

加载与显存：`fp16` 只开 autocast，参数仍是 fp32，6GB 卡上 reserved 峰值会顶到超卖，
Windows/WDDM 一分页反而比 CPU 慢。`half_weights` 走 `_half_load.py` 的「mmap 严格赋值后直接以 fp16 搬到显卡」，
实际峰值由 tts_result.json 记录。默认 smoke 与正式生产共用此适配器。
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from itertools import groupby
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # scripts/voice：audio_trim
sys.path.insert(0, str(HERE))  # scripts/voice/engines：_contract

import _contract as contract  # noqa: E402
import _wetext_local as wetext_local  # noqa: E402
import numpy as np  # noqa: E402

# 标准汉语拼音声母表，长声母优先匹配。
INITIALS = (
    "zh", "ch", "sh",
    "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
    "j", "q", "x", "r", "z", "c", "s", "y", "w",
)
PINYIN_RE = re.compile(r"^([a-zü]+)([1-5])$")

# 带调元音表。轻声（5）不标调，所以不进这张表。
TONE_MARKS = {
    "a": "āáǎà",
    "o": "ōóǒò",
    "e": "ēéěè",
    "i": "īíǐì",
    "u": "ūúǔù",
    "ü": "ǖǘǚǜ",
}


def apply_tone(final: str, tone: str) -> str:
    """把声调符号放到正确的元音上：a > o > e > 否则最后一个元音。

    这是汉语拼音的标准规则，自己写而不是引三方库，是为了不往这个引擎环境里再塞依赖；
    而且结果还要在 build_renderer 里过模型的 token 表校验 —— 写错会当场报错，不会静默读错。
    输入按正字法（ju/qu/xu/yu 写作 u），与词表里的人工写法一致。
    """
    if tone == "5":
        return final
    target = ""
    for vowel in ("a", "o", "e"):
        if vowel in final:
            target = vowel
            break
    if not target:
        for char in reversed(final):
            if char in "iuü":
                target = char
                break
    if not target:
        raise contract.JobError(f"韵母里找不到可标调的元音：{final!r}")
    index = final.rfind(target)
    return final[:index] + TONE_MARKS[target][int(tone) - 1] + final[index + 1 :]


def split_syllable(pinyin: str) -> tuple[str, str]:
    """把 `hang2` 拆成声母 `h` 与带调韵母 `áng`。"""
    normalized = pinyin.replace("v", "ü")
    match = PINYIN_RE.match(normalized)
    if not match:
        raise contract.JobError(f"拼音写法不合规（应为小写字母加声调数字，如 hang2）：{pinyin!r}")
    body, tone = match.group(1), match.group(2)
    initial = ""
    for head in INITIALS:
        if body.startswith(head) and len(body) > len(head):
            initial = head
            break
    return initial, apply_tone(body[len(initial) :], tone)


def build_renderer(inventory: set[str]):
    """按模型的 token 表建渲染器：任何查不到的 token 都当场报错。"""

    def render(char: str, pinyin: str, segment_id: str) -> str:
        initial, toned = split_syllable(pinyin)
        tokens = ([f"[{initial}]"] if initial else []) + [f"[{toned}]"]
        missing = [token for token in tokens if token not in inventory]
        if missing:
            raise contract.JobError(
                f"{segment_id}: 模型 token 表里没有 {'、'.join(missing)}；"
                f"词表给「{char}」注音 {pinyin}，这个读音 CosyVoice3 表达不出来，需要人工确认"
            )
        return "".join(tokens)

    return render


def main() -> int:
    parser = argparse.ArgumentParser(description="CosyVoice3 按句配音（零样本克隆）")
    parser.add_argument("--job", required=True, help="job JSON 路径")
    parser.add_argument("--device", default="cuda", choices=["cpu", "cuda"])
    parser.add_argument("--fallback", default="cpu", choices=["cpu", "cuda"])
    args = parser.parse_args()

    job_path = Path(args.job).resolve()
    try:
        job = contract.load_job(job_path)
        engine = job["engine"]
        segments = job["segments"]
        trim_config = contract.load_trim_config(job.get("audio_trim"))
        settings = engine.get("settings")
        if not isinstance(settings, dict):
            raise contract.JobError("engine.settings 必须是对象")
        sample_rate = engine["sample_rate"]
        if not isinstance(sample_rate, int) or isinstance(sample_rate, bool) or sample_rate <= 0:
            raise contract.JobError(f"engine.sample_rate 必须是正整数：{sample_rate!r}")
        speed = float(engine.get("speed", 1.0))
        model_dir = contract.project_path(settings.get("model_dir"), "engine.settings.model_dir")
        reference_audio = contract.project_path(settings.get("reference_audio"), "engine.settings.reference_audio")
        reference_text = settings.get("reference_text")
        prompt_prefix = settings.get("prompt_prefix", "")
        instruct = settings.get("instruct", "")
        fp16_requested = bool(settings.get("fp16", False))
        half_weights = bool(settings.get("half_weights", False))
        cache_reference = bool(settings.get("cache_reference", True))
        cuda_graph = settings.get("cuda_graph", False)
        cudnn = settings.get("cudnn", True)
        batch_synthesis = settings.get("batch_synthesis", False)
        minimum_commit_mib = settings.get("minimum_commit_mib", 8192)
        if isinstance(minimum_commit_mib, bool) or not isinstance(minimum_commit_mib, int) or minimum_commit_mib < 1:
            raise contract.JobError("engine.settings.minimum_commit_mib 必须是正整数")
        if not isinstance(batch_synthesis, bool):
            raise contract.JobError("engine.settings.batch_synthesis 必须是布尔值")
        if not isinstance(cudnn, bool):
            raise contract.JobError("engine.settings.cudnn 必须是布尔值")
        graph_max_tokens = settings.get("cuda_graph_max_tokens", 1024)
        if not isinstance(cuda_graph, bool):
            raise contract.JobError("engine.settings.cuda_graph 必须是布尔值")
        if isinstance(graph_max_tokens, bool) or not isinstance(graph_max_tokens, int) or graph_max_tokens < 2:
            raise contract.JobError("engine.settings.cuda_graph_max_tokens 必须是至少 2 的整数")
        if not isinstance(reference_text, str) or not reference_text:
            raise contract.JobError("engine.settings.reference_text 必须是非空字符串（克隆需要参考音的原话）")
        if not isinstance(prompt_prefix, str) or not isinstance(instruct, str):
            raise contract.JobError("engine.settings.prompt_prefix / instruct 必须是字符串")
        if any(not isinstance(segment, dict) or not isinstance(segment.get("instruct", instruct), str) for segment in segments):
            raise contract.JobError("配音段落必须是对象，段落 instruct 必须是字符串")
        if half_weights and not fp16_requested:
            raise contract.JobError(
                "engine.settings.half_weights 必须和 fp16 同时打开：半精度参数配未关闭的 autocast 会撞 dtype"
            )
        contract.add_engine_import_paths(settings)
    except contract.JobError as exc:
        contract.log(f"job 不可用：{exc}")
        return 4
    except (KeyError, TypeError) as exc:
        contract.log(f"job 结构不完整：{exc}")
        return 4

    contract.seed_env(contract.PROJECT_ROOT / ".cache")
    contract.log(
        f"job={job_path.name} segments={len(segments)} engine=cosyvoice3 model_dir={model_dir.name} "
        f"trim threshold=-{trim_config['threshold_db']}dB pre={trim_config['pre_roll_s']}s "
        f"post={trim_config['post_roll_s']}s fade={trim_config['fade_ms']}ms"
    )

    # 必须在 import torch 之前决定：`torch.cuda.is_available()` 一旦被调用就初始化 CUDA 上下文，
    # 之后再设 CUDA_VISIBLE_DEVICES 已经晚了——CosyVoice3 内部仍会按自己的判断把模型放上显卡。
    import os

    host_memory = None
    if args.device == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    else:
        from _cosy_memory import require_commit_memory

        try:
            host_memory = require_commit_memory(minimum_commit_mib)
        except (OSError, RuntimeError) as exc:
            contract.log(f"CUDA 加载前资源检查失败：{exc}")
            return 4
    os.environ.setdefault("CUDA_MODULE_LOADING", "LAZY")

    import torch

    # 小显存 Windows 主机可显式禁用 cuDNN，避免声学卷积首次运行时的大额额外分配。
    torch.backends.cudnn.enabled = cudnn

    if args.device == "cuda" and not torch.cuda.is_available():
        if args.fallback != "cpu":
            contract.log("请求 cuda 但本机 cuda 不可用，且没有可回退设备")
            return 3
        contract.log("请求 cuda 但本机 cuda 不可用，回退 cpu（rtf 会远高于 1，一条视频可能要十几分钟）")
        device_used = "cpu"
    else:
        device_used = args.device
    if device_used == "cuda":
        required_mib = settings["vram_required_mib"]
        try:
            free_mib = torch.cuda.mem_get_info()[0] // 1024**2
        except RuntimeError as exc:
            contract.log(f"无法读取 CUDA 可用显存：{exc}，继续实际合成")
        else:
            if free_mib < required_mib:
                contract.log(
                    f"可用显存不足：需要 {required_mib} MiB，当前 {free_mib} MiB，"
                    f"差 {required_mib - free_mib} MiB。释放显存或改用 --device cpu。"
                )
                return 4
    import _cosy_inference as inference
    from cosyvoice.cli.cosyvoice import AutoModel  # pyright: ignore[reportMissingImports]
    fp16 = fp16_requested and device_used == "cuda"
    use_half_weights = half_weights and fp16
    # 文本归一 FST 优先用项目内固定副本：上游默认走 modelscope，403 会让前端静默退到无归一，
    # 而「这句话有没有被归一过」不能取决于网络。副本由 scripts/voice/fetch_wetext_fsts.py 固定。
    wetext_source = wetext_local.use_local_fsts()
    contract.log(f"文本归一前端源={wetext_source}")
    if use_half_weights:
        # 必须在 AutoModel 之前装：构造时就会调 CosyVoice3Model.load。
        try:
            import _half_load as half_load

            half_load.install_half_loader(torch.device("cuda"))
        except RuntimeError as exc:
            contract.log(f"半精度加载路径不可用：{exc}")
            return 3
    started = time.time()
    try:
        with inference.inference_initialization(half_weights=use_half_weights):
            model = AutoModel(model_dir=str(model_dir), fp16=fp16)
        decoder = inference.accelerate_decoder(
            model.model.llm, cuda_graph=cuda_graph and use_half_weights,
            graph_max_tokens=graph_max_tokens, log=contract.log,
        )
        acoustic = {"backend": "pytorch"}
        if use_half_weights and settings.get("tensorrt", False):
            from _cosy_trt import enable_tensorrt

            acoustic = enable_tensorrt(model.model, model_dir, contract.PROJECT_ROOT / ".cache/cosyvoice-trt", contract.log)
        synthesis = {"backend": "upstream"}
        if batch_synthesis and device_used == "cuda":
            from _cosy_runtime import enable_batch_synthesis

            synthesis = enable_batch_synthesis(model.model)
    except Exception as exc:  # noqa: BLE001 - 模型加载失败要原样上报，不吞
        contract.log(f"模型加载失败：{exc}")
        return 3
    load_s = time.time() - started
    vram_after_load_mib = torch.cuda.memory_reserved() / 1024**2 if torch.cuda.is_available() else 0
    contract.log(
        f"model ready in {load_s:.1f}s fp16={fp16} half_weights={use_half_weights} device={device_used} "
        f"load_vram={vram_after_load_mib:.0f}MiB text_frontend={model.frontend.text_frontend or '无'}"
    )

    # 注音 token 表来自模型自己的 tokenizer，是唯一可信来源。
    try:
        tokenizer = model.frontend.tokenizer
        inventory = set(tokenizer.special_tokens["additional_special_tokens"])
    except Exception as exc:  # noqa: BLE001
        contract.log(f"无法取得注音 token 表：{exc}")
        return 3
    contract.log(f"注音 token 表 {len(inventory)} 项")
    render_pinyin = build_renderer(inventory)

    # 上游 instruct2 与 zero_shot 共用声纹缓存，但 instruct2 的提示文本不经归一化。
    def prepare_reference(instruction):
        if not cache_reference:
            return "", "disabled", 0.0
        cached_prompt = f"{prompt_prefix}{instruction}" if instruction else model.frontend.text_normalize(
            f"{prompt_prefix}{reference_text}", split=False, text_frontend=True
        )
        started = time.perf_counter()
        try:
            source = inference.cache_reference(
                model, model_dir, reference_audio, cached_prompt, contract.PROJECT_ROOT / ".cache" / "cosyvoice-reference"
            )
        except Exception as exc:  # noqa: BLE001 - 缓存失败只影响速度，退回逐段重算
            contract.log(f"参考音特征缓存失败，退回逐段重算：{exc}")
            return "", "bypassed", 0.0
        elapsed = time.perf_counter() - started
        contract.log(f"参考音特征 {source}，用时 {elapsed:.2f}s")
        return "pipeline_reference", source, elapsed

    if device_used == "cuda":
        torch.cuda.reset_peak_memory_stats()

    results = []
    failed = []
    references = []
    devices = [torch.cuda.current_device()] if device_used == "cuda" else []
    for instruction, group in groupby(segments, key=lambda segment: segment.get("instruct", instruct)):
        # 各语言沿用独立作业的随机序列，上一组生成的 token 数不会改变下一组的采样。
        with torch.random.fork_rng(devices=devices):
            prompt_spk_id, reference_cache, reference_s = prepare_reference(instruction)
            references.append((reference_cache, reference_s))
            for segment in group:
                segment_id = segment.get("id", "?")
                try:
                    out_path = contract.resolve_out_path(segment.get("out_path"))
                    speech_text, readings = contract.render_pinyin_markers(
                        segment.get("speech_text") or "", render_pinyin, segment_id
                    )
                except contract.JobError as exc:
                    failed.append({"id": segment_id, "error": str(exc)})
                    continue
                started = time.perf_counter()
                try:
                    if instruction:
                        stream = model.inference_instruct2(
                            speech_text, f"{prompt_prefix}{instruction}", str(reference_audio),
                            zero_shot_spk_id=prompt_spk_id, stream=False, speed=speed,
                        )
                    else:
                        stream = model.inference_zero_shot(
                            speech_text, f"{prompt_prefix}{reference_text}", str(reference_audio),
                            zero_shot_spk_id=prompt_spk_id, stream=False, speed=speed,
                        )
                    chunks = [item["tts_speech"] for item in stream]
                except Exception as exc:  # noqa: BLE001 - 单段失败记下来，不让整条流水线假装成功
                    failed.append({"id": segment_id, "error": f"合成失败：{exc}"})
                    continue
                wall = time.perf_counter() - started
                if not chunks:
                    failed.append({"id": segment_id, "error": "合成的音频为空"})
                    continue
                wav = torch.concat(chunks, dim=1) if len(chunks) > 1 else chunks[0]
                audio = np.asarray(wav.squeeze(0), dtype=np.float32)
                try:
                    entry = contract.emit_segment(audio, sample_rate, out_path, trim_config, wall_s=wall)
                except (OSError, RuntimeError, ValueError) as exc:
                    failed.append({"id": segment_id, "error": f"写音频/裁剪失败：{exc}"})
                    continue
                results.append({
                    "id": segment_id, "chars": len(speech_text),
                    "rendered_speech_text": speech_text, "pinyin_applied": readings, **entry,
                })

    peak_vram_mib = torch.cuda.max_memory_allocated() / 1024**2 if torch.cuda.is_available() else 0
    peak_vram_reserved_mib = torch.cuda.max_memory_reserved() / 1024**2 if torch.cuda.is_available() else 0
    result_path = contract.write_result(
        job_path,
        {
            "job_version": job.get("job_version", "1.0.0"),
            "engine": engine,
            "audio_trim": trim_config,
            "device_requested": args.device,
            "device_used": device_used,
            "sample_rate": sample_rate,
            "fp16": fp16,
            "half_weights": use_half_weights,
            "cudnn": cudnn,
            "acoustic": acoustic,
            "decoder": decoder,
            "synthesis": synthesis,
            "host_memory_before_load": host_memory,
            "text_frontend": model.frontend.text_frontend,
            "text_frontend_source": wetext_source,
            "reference_features_cached": all(source in {"disk", "computed"} for source, _ in references),
            "reference_cache": references[0][0] if len(references) == 1 else [source for source, _ in references],
            "reference_s": round(sum(elapsed for _, elapsed in references), 3),
            "load_s": round(load_s, 2),
            "load_vram_mib": round(vram_after_load_mib, 1),
            "peak_vram_mib": round(peak_vram_mib, 1),
            "peak_vram_reserved_mib": round(peak_vram_reserved_mib, 1),
            "segments": results,
            "failures": failed,
        },
    )
    contract.log(f"written {result_path.name} ok={len(results)} failed={len(failed)}")
    if failed or len(results) != len(segments):
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
