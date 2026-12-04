---
name: life-video-pipeline
description: 为普通人生活研究所自动选题、查证、写稿、制作并核验抖音中文视频与小红书原生图文。用于制作一期或续跑，不自动发布。
---

# 生活研究所 · 一次调用做完一期

从仓库根目录执行 `/skill:life-video-pipeline 自动选题并制作一期`，在当前会话实际完成以下工作。不让用户挑默认选题、填 JSON、调用第二个技能或复制命令。指定选题则按原范围做；指定只选题、只写稿、预览、续跑、复盘时才缩小范围。分析或维护工作流时只回看记录并更新获授权的说明或实现，不启动新一期制作。

1. **准备。** 确认项目与可信工具。正式配音只用仓库 [已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线) `config/life.cosyvoice.example.json`。不自动换引擎、语速、参考音或模型。环境不足，先完成可核验的研究与稿件，说明实际阻塞。
2. **找真问题。** 读[需求研究](references/topic-research.md)和[板形状](../../../tests/life/board.example.json)。先执行 `npm run life -- sources`，从原发经历和真实长尾找 a) 有代价的生活决策、b) 条件变化时会选不同方案的题。不从榜单词或厂商排错文档直接写稿。先并行发现候选，再按缺口补证。原页失败时按需求研究参考补查一次公开全文，记录实际获取方式。本轮自行写入 `input/life/<轮次>/topics.json`；运行 `npm run life -- select --board <topics.json>`。默认选当前最优且能核验、能原创演示、也能用静态对照或步骤讲清楚的低风险选题。未入围先补证据或换低风险候选；没有可验证需求就如实停止，不把夹具、旧数据或转载当新证据。
3. **把一个冲突讲完整。** 按[编辑规范](references/editorial.md)和[镜头设计](references/motion-design.md)制作 `episode.json`；参考[中文示例](../../../tests/life-editorial/unit-price.json)的字段，不复用它的主题、台词或证据。把入围主题的 `decision` 明确写进故事与对照。在 mechanism 分镜引用需求板 `decision.fact_basis` 中至少一个实际用到的一手来源，写清什么条件会改变选择，分别写抖音分镜、旁白和小红书 xhs_cards。两端机制需引用同一需求板的一手事实。按[图文工艺](references/image-note.md)写五页；图文独立可读，不从视频截图或贴字幕。按[技能编排](references/skill-routing.md)做受众定位、口语钩子、道具轨、图解和字幕；每一步交付一项实际结果，不另起技能。按[改稿台](references/editorial.md#先写得对再写得像人说话)逐句改一次：先定两端各自的开场和结论，再改口播、图文与发布文案，最后分轨复看。运行 `npm run life -- check --episode <episode.json>`，读 `writing.issues`。有错误自行修改并复查；建议需结合语境处理。按[合成前断行复核](references/editorial.md#合成前展开真实断行)检查实际标题、正文和每句字幕的断行，修掉孤字、纯标点和难读的数字单位拆分，再进入制作。健康、财务、儿童等审核要求仍生效，需人工复核时不能自己解除。
4. **生成两种成品。** 完成断行复核和[渲染能力核对](references/motion-design.md#能力核对与新画面检查)后，运行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再运行 `npm run life -- verify --id <ID>`。检查 `run` 的`motion.renderer=editorial-illustration-v3` 与承接计数，再确认 `verified_export_not_published` 才汇报正式交付；明确预览用 `preview → verify-preview`。抖音为 1080×1920、9:16 中文 MP4 和独立发布文案，保留手机安全区与字幕；小红书为 1080×1440、3:4 的 5 张 JPG（首张即封面）和独立笔记，不复用 MP4。图文逐页检查手机字号、事实与阅读顺序。读取 `run` 输出的 `review` 抽帧路径，按[成片审片](references/skill-routing.md#出片后的实际检查)核对真实首帧、逐镜揭示和结尾；预览仅在需要排错或明确要求时使用，不默认先完整制作预览再重做正式版。可见标题或标签改动后重新检查对应排版，不能沿用旧画面的检查结论，也不能用字节校验替代审美检查。
5. **交付及续跑。** 最终给两个平台的目录或文件组：抖音视频与文案，小红书五图与笔记。不要把内部字幕和视觉抽帧当交付。已有正式交付则先 verify，不覆盖；历史交付保留原状，不用新版回执强行转换；未交付从对应 `input/life/*/episode.json` 的稿件 ID 和需求板续跑，核对信号时效。旧版选题板若缺真实证据、镜头或内容对照，补做研究并改为新版，不重置旧信号日期。麦田和复盘按[分发手册](references/distribution.md)按需走。默认只交本地文件，不登录、上传、排期、发帖；不得自动执行 `hub run`。

缺数据或工具时，准确说停在哪一步、已有文件和恢复方法，不声称跑完或虚报质量。长任务优先用工具原生完成事件，否则用一次本地作业记录跟踪启动、日志和退出码。实际后端按取得的模型回执报告，缺回执时记为未知。操作细节见[工作流复盘](../../../docs/life-workflow.md#减少重复研究和返工)。
