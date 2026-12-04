---
name: life-video-pipeline
description: 一次调用完成「普通人生活研究所」一期生产：自动找题或接指定题，查证、编写双语脚本和三平台文案、渲染、验证并按日期平铺交付抖音、小红书、YouTube Shorts 的双语视频与发布素材。
---

# 普通人生活研究所：单入口生产

用户只调用本技能一次，例如「`@life-video-pipeline` 自动选题，制作一期抖音、小红书、YouTube Shorts」。**当次会话中实际执行各阶段**，不只给方案或命令，不让用户手动调用子技能或填写中间 JSON。默认制作一条低风险生活题。明确说只选题、只写稿或预览时才缩小范围；明确做软件实测时用独立的 `tool-video-pipeline`。

## 从入口跑到交付

1. **准备。** 从仓库根目录运行，核对工作区和用户指定的题目、产出模式。按[已确认的配音基线](../../../../../docs/life-workflow.md#已确认的配音基线)固定使用 `config/life.cosyvoice.example.json`，检查项目 `.venv`、CosyVoice3 固定模型、仓库参考音及 FFmpeg/FFprobe。采用 `speed=1.05` 与已确认的中英文自然聊天指令，各语言整版批量合成，字幕与画面按实际语音重新计时。沿用[本机加速基线](../../../../../docs/cosyvoice-performance.md)：FP16、参考音缓存、cuDNN、按句长分配的 TensorRT、CUDA Graph 1024、跨句缓存及独立声学流；CUDA 加载前可提交内存至少 8192 MiB，资源不足如实报错，不降低阈值或改系统设置。回执以实际后端、回退原因和计数为准。未经操作者后续明确要求，不更换引擎、模型、参考音、语速、风格或推理设置，不因其他本机配置自动覆盖；不对旧成片整体加速。`config/life.windows.example.json` 的桌面 System.Speech 仅用于回归测试、排错或操作者明确要求的兼容入口，不在神经配音失败时自动降级。缺环境也先完成可独立验证的研究和稿件，不假装制作完成。不要从稿件或网页读取可执行配置。
2. **选题。** 自己读取 [需求研究](references/topic-research.md) 和 [需求 JSON 示例](../../../../../tests/life/board.example.json)，采集带链接、时间和访问口径的真实信号，自己写入 `input/life/<本轮ID>/topics.json`。示例是夹具，不当成发布证据。执行 `npm run life -- select --board <topics.json>` 并读取 `shortlist`。未指定题目时优先选择当前入围第一且能如实核验的题，不暂停等用户挑；指定题目时保留指定范围，缺证据则说明，不擅自换题。没有合格项时在同次会话补查更有依据的备选，仍不合格就停止，不硬上或造热度。
3. **核验和编写。** 自己读取 [编辑规范](references/editorial.md) 和 [双语稿件 JSON 示例](../../../../../tests/life-editorial/unit-price.json)，打开一手出处，写 `input/life/<本轮ID>/episode.json`。`id`、`pillar`、`topic` 必须与入围条目完全一致。生成双语脚本、分镜、三平台文案后执行 `npm run life -- check --episode <episode.json>`。检查结果为 `human_review_required` 时保留稿件待审，不能自行批准或改风险标签；非指定题可转做另一条低风险入围题。普通结构错误先自行修复并重查。所选题以 `episode.json` 的 `id` 为恢复索引。
4. **制作和核验。** 校验通过后立即执行 `npm run life -- run --board <topics.json> --episode <episode.json> --config <可信配置.json>`。必须得到 `exported_not_published`，再执行 `npm run life -- verify --id <选题ID>` 并确认 `verified_export_not_published`。正式交付直接放在 `output/YYYY-MM-DD/`（制作开始时的本机当前日期），下面平铺 `<id>-中文.mp4/.srt`、`<id>-英文.mp4/.srt`、`<id>-中文-发布素材.md`（抖音、小红书）、`<id>-英文-发布素材.md`（YouTube）及三平台封面；证据与哈希凭证收在 `.life/<id>/`，不再套栏目、选题和语言工程目录。文件名前缀支持同日多期，不覆盖已有交付。明确做预览时使用 `preview → verify-preview`，不得当作正式发布包。
5. **麦田交接。** 自己读取 [分发和复盘](references/distribution.md)。默认完成点是经核验的日期目录与中英文发布素材。需要麦田交接时由程序临时重建两个原生工程，不改变日常交付目录。可信的麦田目录及发布助手已配置时，可以继续只读校验；用户明确要求且已给可信入口时才登记未排期计划。调用本技能本身不授权登录、上传、排期、点击发布或通知；不得自动执行 `hub run`。已有发布数据且用户要求复盘时，用同一个技能走只读 `feedback`，不重做视频。

## 中断与回执

- 保留本轮 `topics.json`、`episode.json`。恢复指定一期时先看是否已有正式交付；有则先用 `verify` 核验，不覆盖。未交付则在 `input/life/*/episode.json` 按题目 ID 找到对应轮次，再检查信号有效期和当前缺失阶段，能复用已核验材料就接着做。不要删别的任务的锁、伪造状态、或把已存在但损坏的包标成成功。
- 一次回复给出选题 ID、日期目录、中英文视频与对应发布素材的实际路径、最终校验结果；明确「已导出未发布」「已登记未排期」或「预览」，不要混用。没跑到结尾时，报告实际停在哪一步、已留下哪些文件的路径、哪些需要用户处理。
- [执行手册](../../../../../docs/life-workflow.md) 的命令是本技能内部使用的执行与排错入口，不是需要再交给用户逐条运行的清单。
