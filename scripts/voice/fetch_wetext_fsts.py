"""把 wetext 的中/英文文本归一 FST 固定到项目内，消除运行期对 modelscope 的依赖。

为什么必须固定：wetext 0.0.4 的 `Normalizer` 默认走 `snapshot_download("pengzhendong/wetext")`。
那个接口时好时坏。它失败时 CosyVoice 前端静默退到 `text_frontend=''`：数字不归一
（「增长 3.5 倍」被读成「增长三五倍」），而且每次模型加载都要多等重试。
「这句话有没有被归一过」不能取决于一次网络失败。

来源：wetext 0.1.9 的 PyPI wheel（同一个上游项目、同一位作者构建）。wheel 里这 5 个 FST
与 modelscope 仓库的同名文件 sha256 一致，可作为可复现的公开来源，且不依赖 modelscope 账号。
HuggingFace 上没有完整镜像：`aireel/wetext` 只有后处理 FST（缺 zh/en 的 tagger/verbalizer），
`M5Stack/CosyVoice2-scripts` 里的 `pengzhendong/wetext` 只是空 submodule 占位。

用法：
  uv run --no-sync python scripts/voice/fetch_wetext_fsts.py          # 缺就下载并校验
  uv run --no-sync python scripts/voice/fetch_wetext_fsts.py --check  # 只校验，不下载
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
CACHE_ROOT = PROJECT_ROOT / ".cache"
FSTS_ROOT = CACHE_ROOT / "wetext-fsts"
WHEEL_DIR = CACHE_ROOT / "wheels"

# 固定版本与哈希：改了就得重新审阅，不允许「下载到啥算啥」。
WHEEL_NAME = "wetext-0.1.9-py3-none-any.whl"
WHEEL_URL = (
    "https://files.pythonhosted.org/packages/47/68/863ef63815d13b5930870b464bc7eaa848b8c7c0d3545a2a065bcd288193/"
    + WHEEL_NAME
)
WHEEL_SHA256 = "5ead0770f2e82f93966852fcb563390985fa19575e0a15c53168dfc331e356de"

# 目标路径 → （wheel 内路径, sha256, 字节数）。只需要 tn（CosyVoice 前端建的是 tn 归一器）。
FSTS: dict[str, tuple[str, str, int]] = {
    "zh/tn/tagger.fst": (
        "wetext/fsts/zh/tn/tagger.fst",
        "cf341314c51f7ce59049f3b2c42f0ce8fd71e6d08d4d6969613aad384a5e2ae8",
        527178,
    ),
    "zh/tn/verbalizer.fst": (
        "wetext/fsts/zh/tn/verbalizer.fst",
        "5a13cd679dd54637d12d2bd1bd33ee2165d91c867e14468c93195af02256e5da",
        1069758,
    ),
    "zh/tn/verbalizer_remove_erhua.fst": (
        "wetext/fsts/zh/tn/verbalizer_remove_erhua.fst",
        "4ecdea636b97cb7dff2637499713815836ec703d29cf044f17106d428f258ee5",
        1069842,
    ),
    "en/tn/tagger.fst": (
        "wetext/fsts/en/tn/tagger.fst",
        "7f76afefcab6cb21dcd8ce16a8993375e68b8833b206cabb375c767ea2dfaec2",
        5588194,
    ),
    "en/tn/verbalizer.fst": (
        "wetext/fsts/en/tn/verbalizer.fst",
        "ec90e2522545deefbb92bb0db8f15019e786f466fc27843a9d6edf2186d42158",
        6392814,
    ),
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with open(path, "rb") as fh:
            for block in iter(lambda: fh.read(1 << 20), b""):
                digest.update(block)
    except OSError as exc:
        raise SystemExit(f"[wetext] 读不了 {path}：{exc}") from exc
    return digest.hexdigest()


def verify() -> list[str]:
    """返回不合格的条目说明；空列表表示本地副本齐备且哈希正确。"""
    problems: list[str] = []
    for rel, (_, want_hash, want_size) in FSTS.items():
        path = FSTS_ROOT / rel
        if not path.is_file():
            problems.append(f"缺少 {rel}")
            continue
        if path.stat().st_size != want_size:
            problems.append(f"{rel} 大小不符：{path.stat().st_size} != {want_size}")
            continue
        got = sha256_file(path)
        if got != want_hash:
            problems.append(f"{rel} 哈希不符：{got} != {want_hash}")
    return problems


def fetch_wheel() -> Path:
    WHEEL_DIR.mkdir(parents=True, exist_ok=True)
    wheel = WHEEL_DIR / WHEEL_NAME
    if wheel.is_file() and sha256_file(wheel) == WHEEL_SHA256:
        print(f"[wetext] 复用已下载的 wheel {wheel.name}", flush=True)
        return wheel
    print(f"[wetext] 下载 {WHEEL_URL}", flush=True)
    started = time.time()
    tmp = wheel.with_suffix(".part")
    try:
        with urllib.request.urlopen(WHEEL_URL, timeout=180) as response, open(tmp, "wb") as fh:
            shutil.copyfileobj(response, fh)
    except OSError as exc:  # URLError 是 OSError 的子类，网络与落盘失败一并报
        tmp.unlink(missing_ok=True)
        raise SystemExit(
            f"[wetext] 下载失败：{exc}\n"
            f"[wetext] 可手动把 {WHEEL_NAME}（sha256 {WHEEL_SHA256}）放到 {WHEEL_DIR}，再重跑本脚本"
        ) from exc
    got = sha256_file(tmp)
    if got != WHEEL_SHA256:
        tmp.unlink(missing_ok=True)
        raise SystemExit(f"[wetext] wheel 哈希不符：{got} != {WHEEL_SHA256}（拒绝使用未校验的产物）")
    tmp.replace(wheel)
    print(f"[wetext] wheel 就绪 {time.time() - started:.1f}s", flush=True)
    return wheel


def extract(wheel: Path) -> None:
    FSTS_ROOT.mkdir(parents=True, exist_ok=True)
    try:
        archive_handle = zipfile.ZipFile(wheel)
    except (OSError, zipfile.BadZipFile) as exc:
        raise SystemExit(f"[wetext] {wheel} 不是可用的 wheel 压缩包：{exc}") from exc
    with archive_handle as archive:
        names = set(archive.namelist())
        for rel, (member, want_hash, _) in FSTS.items():
            if member not in names:
                raise SystemExit(f"[wetext] wheel 里没有 {member}；固定版本变了，需要重新审阅")
            target = FSTS_ROOT / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                with archive.open(member) as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
            except (OSError, KeyError, zipfile.BadZipFile) as exc:
                raise SystemExit(f"[wetext] 解包 {member} 失败：{exc}") from exc
            got = sha256_file(target)
            if got != want_hash:
                raise SystemExit(f"[wetext] {rel} 解包后哈希不符：{got} != {want_hash}")


def write_provenance() -> None:
    manifest = {
        "purpose": "wetext 文本归一 FST 的项目内固定副本，供 CosyVoice 前端离线加载",
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "decision": {
            "adopted": "pypi-wheel",
            "decided_on": "2026-10-30",
            "why": "触发人确认采用 PyPI wheel（同上游作者构建）；HF 无完整镜像，modelscope 需账号且接口时好时坏",
        },
        "source": {
            "kind": "pypi-wheel",
            "name": WHEEL_NAME,
            "url": WHEEL_URL,
            "sha256": WHEEL_SHA256,
            "note": "同一上游项目（pengzhendong/wetext）的作者构建；实测与本机 modelscope 副本逐字节一致",
        },
        "cross_check": {
            "modelscope_repo": "pengzhendong/wetext",
            "result": "5/5 文件 sha256 一致（2026-10-30）",
            "why": "只在取证时比过一次；运行期不读 modelscope，也不依赖它是否 403",
        },
        "huggingface_search": "无完整镜像：aireel/wetext 缺 zh/en 的 tagger/verbalizer；M5Stack/CosyVoice2-scripts 只有空 submodule",
        "files": {rel: {"sha256": want_hash, "size": want_size} for rel, (_, want_hash, want_size) in FSTS.items()},
    }
    (FSTS_ROOT / "provenance.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="固定 wetext 文本归一 FST 到项目内")
    parser.add_argument("--check", action="store_true", help="只校验本地副本，不下载")
    args = parser.parse_args()

    problems = verify()
    if not problems:
        write_provenance()
        print(f"[wetext] 本地副本齐备且哈希正确：{FSTS_ROOT}", flush=True)
        return 0
    if args.check:
        for item in problems:
            print(f"[wetext] {item}", flush=True)
        return 1
    for item in problems:
        print(f"[wetext] {item}", flush=True)
    extract(fetch_wheel())
    write_provenance()
    remaining = verify()
    if remaining:
        for item in remaining:
            print(f"[wetext] {item}", flush=True)
        return 1
    print(f"[wetext] 已固定到 {FSTS_ROOT}（{len(FSTS)} 个 FST）", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
