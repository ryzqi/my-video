---
name: life-video-pipeline
description: 把最近学到的 AI 工具、Skill、开源项目或真实踩坑变成对普通人有用的原创内容，自动查证、制作并核验抖音中文视频与小红书原生图文。用于制作一期或续跑，不自动发布。
---

# 普通人的 AI 实操 · 一次调用做完一期

从仓库根目录执行 `/skill:life-video-pipeline 自动选题并制作一期`，在当前会话实际完成以下工作。不让用户挑默认选题、填 JSON、调用第二个技能或复制命令。指定选题则按原范围做；指定只选题、只写稿、预览、续跑、复盘时才缩小范围。分析或维护工作流时只回看记录并更新获授权的说明或实现，不启动新一期制作。

1. **准备。** 确认项目与可信工具。正式配音只用仓库 [已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线) `config/life.cosyvoice.example.json`。不自动换引擎、语速、参考音或模型。环境不足，先完成可核验的研究与稿件，说明实际阻塞。
2. **先亲历，后找热点。** 读[选题规范](references/topic-research.md)和[V6 板形状](../../../tests/life/board.example.json)，用 `npm run life -- sources`。先从用户提供的材料和 `input/life/inbox/` 找最近 14 日刚学到的方法、好用技巧和踩坑；核一个独立中文原问，看普通人会在哪两个不同情境遇到同一任务。无合格亲历题才拆同行原作、核热点工具、找两条独立中文需求。原创增量是自己做的前后对照、安装或失败边界、替代办法，不搬运、不抄袭、不复制爆款脚本。工具必须能解决问题：查官方版本、费用、账号、授权、隐私，写明什么人不适合。测一次安全公开或合成输入，得出可见结果。保存实测回执，用 `npm run life -- practice-proof --receipt input/life/practice/<id>.json` 得哈希；代理复现不冒充创作者。写 `input/life/<轮次>/topics.json`，执行 `npm run life -- select --board <topics.json>`，只从 `shortlist` 自动制作。没有合格题就补一次缺口，仍无题说明原因，不用泛清单兜底。
3. **把一个可复现任务讲清楚。** 按[编辑规范](references/editorial.md)和[镜头设计](references/motion-design.md)制作 `episode.json`；参考[截图识字夹具](../../../tests/life-editorial/screenshot-ocr.json)的字段，不复用它的主题、台词或证据。实测结果 `practice.test.visible_result` 在抖音前两镜同一镜说出并展示，在小红书第 4 页也展示。用 `depth` 和 `decision` 说明出现失败的条件与替代选择；用同一输入的对照，不靠术语堆砌。在 mechanism 分镜引用 `depth.explanation.fact_url` 所支持的机制事实，写清什么条件会改变选择，分别写抖音分镜、旁白和小红书 xhs_cards。两端机制需共享由该锚点支持的同一条事实，并保留证据边界。在抖音结尾和小红书行动页写出 `solution.first_step` 和 `limit`，选了外部资源就给准确名称。按[图文工艺](references/image-note.md)写五页；图文独立可读，不从视频截图或贴字幕。按[技能编排](references/skill-routing.md)做受众定位、口语钩子、道具轨、图解和字幕；每一步交付一项实际结果，不另起技能。按[双端入口规范](references/editorial.md#先兑现第一口回报)把选题板入口落实到两端。按[改稿台](references/editorial.md#先写得对再写得像人说话)逐句改一次：先定两端各自的开场和结论，再改口播、图文与发布文案，最后分轨复看。运行 `npm run life -- check --episode <episode.json>`，读 `writing.issues`。有错误自行修改并复查；建议需结合语境处理。按[合成前断行复核](references/editorial.md#合成前展开真实断行)同时展开视频与五页图文，集中修掉孤字、纯标点和难读的数字单位拆分。入口变化同步板中 `entry`；本轮改稿完成后复查并保存最终断行，再进入制作。健康、财务、儿童等审核要求仍生效，需人工复核时不能自己解除。
4. **生成并核验两种成品。** 完成断行复核，确认[镜头所需能力](references/motion-design.md#渲染能力核对)后，运行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再运行 `npm run life -- verify --id <ID>`。抖音为 1080×1920、9:16 中文 MP4 和独立发布文案，保留正常动效、字幕和手机安全区；小红书为 1080×1440、3:4 的 5 张 JPG（首张即封面）和独立笔记，不复用 MP4，按图文规范检查手机字号、事实与阅读顺序。确认 `verified_export_not_published` 并完成[验收与内部归档](references/distribution.md#制作验收与内部归档)后交付；排错或明确要求预览时才用 `preview → verify-preview`。
5. **交付及续跑。** 最终给两个平台的目录或文件组：抖音视频与文案，小红书五图与笔记。如推荐了外部资源，可另给已核验的官网或出版社链接，不写入公开文案。内部字幕和回执不作为公开产物。已有正式交付则先 verify，不覆盖；历史交付保留原状，不用新版回执强行转换；未交付从对应 `input/life/*/episode.json` 的稿件 ID 和需求板续跑，核对信号时效。V5 历史板不用于新出片；重新做 V6 实操验证，不把旧题强改成自己踩过的坑，不重置旧信号日期。按[交付说明](references/distribution.md)只提供本地文件，不登录、上传、排期或发帖。

缺数据或工具时，准确说停在哪一步、已有文件和恢复方法，不声称跑完或虚报质量。长任务优先用工具原生完成事件，否则用一次本地作业记录跟踪启动、日志和退出码。完整结构化结果落盘后只返回摘要，不反向解析截断输出；检查通过且没有变化或新疑点时结束，不为补元数据重复制作。实际后端按取得的模型回执报告，缺回执时记为未知。操作细节见[工作流复盘](../../../docs/life-workflow.md#减少重复研究和返工)。
