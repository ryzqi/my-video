"""让 wetext 从项目内固定的 FST 目录加载，不走 modelscope。

不这么做的后果：`Normalizer` 默认调 `snapshot_download("pengzhendong/wetext")`，
那个接口时好时坏。它一失败，CosyVoice 前端静默退到 `text_frontend=''`：
数字不归一（「增长 3.5 倍」被读成「增长三五倍」），每次加载还要多等重试。
同一份脚本音频到底是哪个前端合成的，不能取决于一次网络失败。

副本由 `scripts/voice/fetch_wetext_fsts.py` 准备（PyPI wheel，哈希固定，见 provenance.json）。
这里只做「有完整副本就指向它」，副本缺失时**不做任何猜测**，交回上游行为并由适配器记录来源。
"""

from __future__ import annotations

from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]
LOCAL_ROOT = PROJECT_ROOT / ".cache" / "wetext-fsts"

# 与 fetch_wetext_fsts.py 的 FSTS 对应：CosyVoice 前端建的是 tn（正向）归一器，
# lang="auto" 会同时加载 en 与 zh 两组。大小对得上就认为副本可用（哈希校验在那支脚本里做）。
_REQUIRED = {
    "zh/tn/tagger.fst": 527178,
    "zh/tn/verbalizer.fst": 1069758,
    "zh/tn/verbalizer_remove_erhua.fst": 1069842,
    "en/tn/tagger.fst": 5588194,
    "en/tn/verbalizer.fst": 6392814,
}

SOURCE_LOCAL = "local-fsts"
SOURCE_UPSTREAM = "upstream-modelscope"
SOURCE_UNAVAILABLE = "wetext-not-installed"


def local_copy_ready(root: Path = LOCAL_ROOT) -> bool:
    for rel, size in _REQUIRED.items():
        path = root / rel
        if not path.is_file() or path.stat().st_size != size:
            return False
    return True


def use_local_fsts(root: Path = LOCAL_ROOT) -> str:
    """可以就用项目内副本时，把 `wetext.wetext.snapshot_download` 指过去。

    返回本次实际会用的来源，写进 tts_result.json 供审计；不改语义的地方不在这里兜底。
    """
    if not local_copy_ready(root):
        return SOURCE_UPSTREAM
    try:
        import wetext.wetext as wetext_mod  # pyright: ignore[reportMissingImports]
    except Exception:  # noqa: BLE001 - 没装 wetext 是合法情况（前端本来就有多级回退）
        return SOURCE_UNAVAILABLE
    wetext_mod.snapshot_download = lambda *args, **kwargs: str(root)  # type: ignore[assignment]
    return SOURCE_LOCAL
