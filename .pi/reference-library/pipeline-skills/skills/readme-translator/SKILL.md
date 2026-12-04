---
name: readme-translator
description: 为已选定 GitHub 仓库的固定提交完整翻译 README，保留代码、链接、风险与限制，通过 translation.json 和 translate 命令交付中文译文。
---

# 输入与操作

仅在明确需要全文译文时使用；默认介绍视频不要求 translation 或 translate。提供译文后仍按下述规则完整核验，不能用摘要替代。

1. 先运行 `node src/cli.ts repository --run "<run>" --commit <完整40位SHA>`。读取 repository.json、readme/original.md；不直接翻译会漂移的默认分支页面。仓库根目录没有 README.md 时（例如 sherlock 的 README 在 docs/README.md），先按 GitHub 仓库页面里官方标记的 README 路径人工核验，再用 `--readme <仓库内相对路径>` 重跑 repository；不得自行猜文件名，也不改写第三方源码树。
2. 输出 translation.json（schemas/translation.schema.json）：content_id、source_sha256、sections[]，每段有 source 与 zh。source 连起来必须与原 README 逐字一致，包括换行与空白；不许用摘要代替完整翻译。
3. 翻译正文、标题、表格、图片说明；代码块、命令、环境变量名、文件路径和 Markdown 链接原样保留。官方未写的功能不要补。原文风险/收费/平台限制不删，未知仍然未知。外部链接不自动抓取执行。
4. 保留原文段落对应关系，尽量不拆跨代码块；每段需有中文解释。译文不声称本机已成功安装，实测结果写在教程而非混进官方 README。
5. 运行 `node src/cli.ts translate --run "<run>"` → readme/README.zh-CN.md；哈希、全文覆盖、代码块和链接缺失会阻断。

结构检查不能证明翻译语义正确。交付前逐段对照，保留“官方称/演示/预览/条件”等限定。可用 humanizer-zh 润色，但不改事实、代码、数字或确定程度。
