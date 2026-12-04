---
name: life-video-pipeline
description: 为普通人生活研究所自动选题、查证、写稿、制作并核验抖音、小红书及英语 YouTube Shorts 成片和文案。用于制作一期或续跑，不自动发布。
---

# 生活研究所 · 一次调用做完一期

从仓库根目录执行 `/skill:life-video-pipeline 自动选题并制作一期`，在当前会话实际完成以下工作。不让用户挑默认选题、填 JSON、调用第二个技能或复制命令。指定选题则按原范围做；指定只选题、只写稿、预览、续跑、复盘时才缩小范围。

1. **准备。** 确认项目与可信工具。正式配音只用仓库 [已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线) `config/life.cosyvoice.example.json`。不自动换引擎、语速、参考音或模型。环境不足，先完成可核验的研究与稿件，说明实际阻塞。
2. **找真问题。** 读[需求研究](references/topic-research.md)和[板形状](../../../tests/life/board.example.json)。围绕生活时刻找人正在做的决定，不从榜单词直接写稿。本轮自行写入 `input/life/<轮次>/topics.json`；运行 `npm run life -- select --board <topics.json>`。默认选当前最优且能核验、能原创演示的低风险选题。未入围先补证据或换低风险候选；没有可验证需求就如实停止，不把夹具、旧数据或转载当新证据。
3. **把一个冲突讲完整。** 按[编辑规范](references/editorial.md)和[镜头设计](references/motion-design.md)制作 `episode.json`；参考[双语示例](../../../tests/life-editorial/unit-price.json)的字段，不复用它的主题、台词或证据。先打开独立事实来源，明确反例和可做的下一步，再写中英各自自然的分镜、配音与三平台文案。按[参考路由](references/skill-routing.md)只读适用工艺。运行 `npm run life -- check --episode <episode.json>`；有普通错误自己修正。健康、财务、儿童等审核要求仍生效，需人工复核时不能自己解除。
4. **做成片，而不是卡片轮播。** 运行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再运行 `npm run life -- verify --id <ID>`。确认 `verified_export_not_published` 才汇报正式交付；明确预览用 `preview → verify-preview`。成片包括中文 MP4/SRT、独立英文 MP4/SRT 和三平台独立文案、封面。不用竞品图、全屏字幕板、生成素材作事实证据。可看成片时核对首帧、转折帧与结尾在手机尺寸上的阅读、布局和动作；先用预览纠正明显问题，不能用字节校验替代审美检查。
5. **交付及续跑。** 给出 ID、日期目录、中英成片及文案的实际路径。已有正式交付则先 verify，不覆盖；未交付从对应 `input/life/*/episode.json` 的稿件 ID 和需求板续跑，核对信号时效。旧版选题板若缺真实证据、镜头或内容对照，补做研究并改为新版，不重置旧信号日期。麦田和复盘按[分发手册](references/distribution.md)按需走。默认只交本地文件，不登录、上传、排期、发帖；不得自动执行 `hub run`。

缺数据或工具时，准确说停在哪一步、已有文件和恢复方法，不声称跑完或虚报质量。
