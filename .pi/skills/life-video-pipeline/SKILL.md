---
name: life-video-pipeline
description: 从公开社区的 AI 工具、Skill 或开源项目中选一个普通人能照做的任务，独立核验后，一次制作抖音中文视频与小红书原生图文。只导出本地素材，不发布。
---

# 普通人的 AI 实操

仓库根目录运行 `/skill:life-video-pipeline 自动选题并制作一期`。自行写文件、执行各步并交付，不让用户填板或调用第二个技能。指定题材只缩小公开搜索范围；只选题、只写稿、预览与续跑按明确范围做。维护工作流时不启动新一期。

1. **选一个任务。** 读[公开选题与内部取证](references/topic-research.md)，用 `npm run life -- sources` 查公开社区。先在近 14 日公开原帖找新工具、好用小技巧或意外踩坑；先确认本机能独立核验，再补独立中文原问、同题内容和官方条件。记录已读证据与淘汰原因，只补缺口，满足门槛就停止扩展选题；个人经历不入选题，热榜不作证据。按[需求板夹具](../../../tests/life/board.example.json)写 `topics.json` 和实测回执，用 `npm run life -- practice-proof --receipt input/life/practice/<id>.json` 得哈希。执行 `npm run life -- select --board <topics.json>`；只做 shortlist，人工复核候选不出片。社区无合格题才看 AI 博主原视频和 AI 热点工具；补查一轮仍不合格就停止。
2. **直接写用法。** 读[文案](references/editorial.md)、[分镜与动效](references/motion-design.md)、[五页图文](references/image-note.md)，按[现有技能分工](references/skill-routing.md)只加载所需章节，参照[截图识字夹具](../../../tests/life-editorial/screenshot-ocr.json)写新一期 `episode.json`。抖音首屏同时看得到任务和关键做法，静音也读得懂，前两镜用口语说清；小红书封面给任务、第二页给判断、第四页给可照做的例子。用同一个任务的明确按钮、文件或照片展示变化。文案不讲原帖作者经历、核验过程或个人亲历，不照搬他人表达、画面或素材。公开材料不加「自造」「自绘示意」「练习页」等制作标签；样本来源与实测范围留内部，不假称实拍或真实经历。两端各写，机制共用选题锚点支持的事实，行动保留第一步与不适用边界。
3. **检查稿件再合成。** 先按[公开字段预检](references/editorial.md#公开表达与内部证据)逐项读公开文字，再执行 `npm run life -- check --episode <episode.json>`，修改错误；同步任何变动的 `entry`。执行 `npm run life -- layout --episode <episode.json>`，把两端真实断行落盘并看一遍。它不启动配音、渲染或审片。制作只用[已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线)；缺工具或模型就留下可用稿件，不换引擎、语速或参考音。
4. **制作、核验、交付。** 执行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再执行 `npm run life -- verify --id <ID>`。抖音 9:16 中文 MP4 + 发布素材，小红书独立 3:4 五张 JPG + 笔记。正常动效、字幕与手机安全区由本地渲染器负责，不启动连续运动或节奏审片。只有排错或明确预览时走 `preview → verify-preview`。见[交付与内部归档](references/distribution.md)：确认 `verified_export_not_published` 后给两个公开文件组，原帖链接另附；只提供本地文件，不登录、上传、排期或发帖。

先区分新一期、未交付续跑与已交付修订，按[续跑与修订](../../../docs/life-workflow.md#续跑与修订)处理。已有正式交付先确认核验结果；明确改稿时另存新版本 ID，不覆盖原文件。同轮未交付用原 ID 恢复资料，复核来源时效和最新版文案；不用旧信号刷新日期。完整结果落盘，检查通过就停止；实际模型后端无回执时写未知，不为补数据重做成片。
