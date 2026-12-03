"""注音通道自检：把词表里的拼音写法渲染成本引擎的注音 token，并逐项对着模型 token 表校验。

用途（不加载声学模型，只加载 tokenizer，几秒钟）：

    uv run --no-sync python scripts/voice/engines/check_pinyin.py \
        --pair 行=hang2 --pair 重=chong2 --pair 差=chai1

输出一行一个 JSON：声母、带调韵母、渲染结果、是否在 token 表里。
任何一项渲染不出来（写法不合规、token 不存在）都会以退出码 2 结束并写进 errors，
让调用方（tests/pronunciation/run.ts 或人工排查）看得见，而不是猜一个读音过去。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # scripts/voice：audio_trim
sys.path.insert(0, str(HERE))  # scripts/voice/engines：_contract

import _contract as contract  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="注音通道自检")
    parser.add_argument("--pair", action="append", default=[], metavar="字=拼音", help="可重复，例如 --pair 行=hang2")
    parser.add_argument("--model-dir", default=None, help="不填就用 config/pipeline.json 里 cosyvoice3 的 model_dir")
    args = parser.parse_args()

    pairs = []
    for raw in args.pair:
        char, sep, pinyin = raw.partition("=")
        if not sep or not char or not pinyin:
            contract.log(f"--pair 格式应为 字=拼音，收到：{raw}")
            return 4
        pairs.append((char, pinyin))
    if not pairs:
        contract.log("至少要给一个 --pair")
        return 4

    # 借 config 拿模型目录，避免在测试里写死路径。
    contract.seed_env(contract.PROJECT_ROOT / ".cache")
    config_path = contract.PROJECT_ROOT / "config" / "pipeline.json"
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
        settings = config["voice"]["engines"]["cosyvoice3"]["settings"]
        model_dir = Path(args.model_dir) if args.model_dir else (contract.PROJECT_ROOT / settings["model_dir"]).resolve()
        contract.add_engine_import_paths(settings)
    except (OSError, KeyError, json.JSONDecodeError) as exc:
        contract.log(f"读取引擎配置失败：{exc}")
        return 4

    try:
        # cosyvoice 与 cosyvoice3（同目录模块）都需要在这里导入：路径已由 add_engine_import_paths 注入。
        import cosyvoice3  # pyright: ignore[reportMissingImports]
        from cosyvoice.tokenizer.tokenizer import get_qwen_tokenizer  # pyright: ignore[reportMissingImports]
    except ImportError as exc:
        contract.log(f"导入引擎模块失败：{exc}")
        return 4

    try:
        tokenizer = get_qwen_tokenizer(
            token_path=str(model_dir / "CosyVoice-BlankEN"), skip_special_tokens=True, version="cosyvoice3"
        )
    except Exception as exc:  # noqa: BLE001 - tokenizer 加载失败要原样上报
        contract.log(f"加载 tokenizer 失败（检查 model_dir 是否完整）：{exc}")
        return 4
    inventory = set(tokenizer.special_tokens["additional_special_tokens"])
    render = cosyvoice3.build_renderer(inventory)

    errors = []
    for char, pinyin in pairs:
        try:
            initial, final = cosyvoice3.split_syllable(pinyin)
            rendered = render(char, pinyin, "check")
        except contract.JobError as exc:
            errors.append({"char": char, "pinyin": pinyin, "error": str(exc)})
            print(json.dumps({"char": char, "pinyin": pinyin, "ok": False, "error": str(exc)}, ensure_ascii=False))
            continue
        print(
            json.dumps(
                {
                    "char": char,
                    "pinyin": pinyin,
                    "initial": initial,
                    "final": final,
                    "rendered": rendered,
                    "in_token_table": True,
                    "ok": True,
                },
                ensure_ascii=False,
            )
        )
    contract.log(f"token 表 {len(inventory)} 项；检查 {len(pairs)} 项，失败 {len(errors)} 项")
    return 2 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
