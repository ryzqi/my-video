"""对齐器回归用例：拉丁词、大小写、数字里的点、标点 token。

复现来源：中英混排稿在 `align` 阶段可能出现多段 partial——
ASR 把 `Slides`/`GEMINI`/`SHEETS` 识别成**一个多字母 token**，把 `4.99` 的 `.` 单独成 token 且常常没有时间戳；
映射不能要求「一个 token = 一个字符」。
这里锁住修复后的行为：仍以批准文本为准，对不上必须返回 None（不许用估算时间轴蒙混）。
"""

from __future__ import annotations

import sys
from pathlib import Path

# Windows 控制台默认 GBK，勾叉符号打不出来就换成 UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]

ROOT = Path(__file__).resolve().parents[2]


def load_aligner():
    """按文件路径加载对齐器：它不是包里的模块（scripts/ 是脚本目录），静态 import 解析不到。"""
    import importlib.util

    spec = importlib.util.spec_from_file_location("align_sentences", ROOT / "scripts" / "voice" / "align_sentences.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("加载 align_sentences.py 失败")
    module = importlib.util.module_from_spec(spec)
    sys.modules["align_sentences"] = module
    spec.loader.exec_module(module)
    return module.align_tokens


align_tokens = load_aligner()

RESULTS: list[tuple[str, str, bool, str]] = []


def record(case_id: str, scenario: str, ok: bool, observed: str) -> None:
    RESULTS.append((case_id, scenario, ok, observed))


def ms_pairs(count: int, step_ms: int = 100) -> list[list[int]]:
    return [[index * step_ms, (index + 1) * step_ms] for index in range(count)]


def check_full(case_id: str, scenario: str, model_text: str, approved: str, stamps) -> None:
    tokens, reason = align_tokens(model_text, stamps, approved)
    if tokens is None:
        record(case_id, scenario, False, f"期望 full，实际 None（{reason}）")
        return
    texts = [token["text"] for token in tokens]
    monotonic = all(
        tokens[index]["end_s"] <= tokens[index + 1]["start_s"] + 1e-9 for index in range(len(tokens) - 1)
    )
    ok = "".join(texts) == approved and monotonic
    record(
        case_id,
        scenario,
        ok,
        f"token {len(tokens)}/{len(approved)} 字，单调递增={monotonic}",
    )


def check_span(case_id: str, scenario: str, model_text: str, approved: str, stamps, word: str, start: float, end: float) -> None:
    tokens, reason = align_tokens(model_text, stamps, approved)
    if tokens is None:
        record(case_id, scenario, False, f"期望 full，实际 None（{reason}）")
        return
    first = next((token for token in tokens if token["text"] == word[0]), None)
    last = next((token for token in tokens if token["text"] == word[-1]), None)
    ok = (
        first is not None
        and last is not None
        and abs(first["start_s"] - start) < 1e-6
        and abs(last["end_s"] - end) < 1e-6
    )
    record(case_id, scenario, ok, f"{word[0]} 起 {first['start_s'] if first else '?'} → {word[-1]} 止 {last['end_s'] if last else '?'}")


def check_reject(case_id: str, scenario: str, model_text: str, approved: str, stamps) -> None:
    tokens, reason = align_tokens(model_text, stamps, approved)
    observed = f"None（{reason}）" if tokens is None else "tokens"
    record(case_id, scenario, tokens is None, f"返回 {observed}")


# AL-01 纯中文 + 标点：标点不占时长
check_full(
    "AL-01",
    "纯中文与标点",
    "幻 灯 片 先 出 大 纲 再 看 版 式",
    "幻灯片先出大纲，再看版式。",
    ms_pairs(11),
)

# AL-02 拉丁词是一个多字母 token，且大小写与批准文本不一致
check_full(
    "AL-02",
    "GEMINI 对齐 Gemini",
    "官 方 介 绍 GEMINI 应 用 能 用",
    "官方介绍：Gemini 应用能用。",
    ms_pairs(9),
)

# AL-03 多字母 token 的时长按字符等分，且不越出该 token 的真实区间
check_span(
    "AL-03",
    "多字母 token 的字内切分",
    "导 进 Google Slides 排 版",
    "导进 Google Slides 排版。",
    ms_pairs(6),
    "Slides",
    0.300,
    0.400,
)

# AL-04 数字里的点单独成 token 且没有时间戳：先剔除再配对，点记零时长
check_full(
    "AL-04",
    "4.99 的点没有时间戳",
    "ai plus 4 . 9 9 美 元",
    "AI Plus 4.99 美元",
    ms_pairs(7),
)

# AL-05 对不上必须拒绝：模型多念了一个字
check_reject("AL-05", "模型多念了两个字", "表 格 数 据 来 源", "表格数据", ms_pairs(6))

# AL-06 对不上必须拒绝：token 与字符完全不同
check_reject("AL-06", "字符完全对不上", "表 格 完 全", "文档内容", ms_pairs(4))

failed = [row for row in RESULTS if not row[2]]
for case_id, scenario, ok, observed in RESULTS:
    print(f"{'✓' if ok else '✗'} {case_id} {scenario}：{observed}")
print(f"\n共 {len(RESULTS)} 项，通过 {len(RESULTS) - len(failed)}，失败 {len(failed)}")
sys.exit(0 if not failed else 1)
