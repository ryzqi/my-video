---
name: openmotion
description: 按选题任务、受众与可用证据选择视频主题，安排信息层级与动作意图。默认接入 life-video-pipeline 的本地画面字段；明确专项工具流程时使用既有 Remotion 适配与固定提交参考。
---

# OpenMotion · Pi 本地适配

这是 nexu-io/openmotion 的项目适配入口。上游原文保存在 upstream/，来源与安装范围见 [INSTALLATION.md](INSTALLATION.md)；本入口保留其产品优先、动作脚本、决策延续与可选画面排错方法，按本项目已有能力执行。自动 QA 通过后直接交付，不要求审片或多模态服务，上游审阅流程不作为本项目的交付条件。

## 先读什么

**先区分入口。** 默认 AI 实操由 [life-video-pipeline](../../skills/life-video-pipeline/SKILL.md) 调度，按[生活入口主题路由](../../skills/life-video-pipeline/references/theme-routing.md)读取选中的 `DESIGN.md`，输入为本期需求板、`episode.json`、实测依据及设计记录。将风格落到 `video_look`、`xhs_cards[0].cover_layout` 与 `visual.layout/prop/labels/panels`，只使用生活入口的渲染能力及静态样张检查，不加载下述旧专项链。主题选择明确时直接执行，不新增审批。

以下 `facts.json`、`template/tone`、Remotion 与工作流交接要求仅适用于明确调用 `tool-video-pipeline` 的专项任务。

1. 读本项目 AGENTS.md，以及本次 facts.json、brief.json、script.json、已有 assets.json 和视觉笔记。维护技能时只核对流程，不启动视频生产。
2. 读 [按工具用途选风格](references/style-routing.md)，确定主风格与选择依据；只加载选中的一至两份上游 DESIGN.md，不整套加载风格库。
3. 读 [工作流交接](references/workflow-integration.md)。主风格确定后，多场景介绍按 [onetake](../onetake/SKILL.md) 的许可条件补充镜头承接、快慢与阅读窗口；不适用时沿用本地工艺继续。随后与 [video-art-direction](../pipeline-skills/skills/video-art-direction/SKILL.md)、[storyboard-planner](../pipeline-skills/skills/storyboard-planner/SKILL.md)、[asset-planner](../pipeline-skills/skills/asset-planner/SKILL.md) 落实到当前字段。
4. 按问题读取工艺参考：
   - 动作与时间、镜头承接：[动作脚本](upstream/skills/openmotion-director/references/action-script.md)。
   - 运动为何发生、何时保持安静：[动态工艺](upstream/skills/openmotion-director/references/motion-craft.md)。
   - 中英文与数字实际可读性：[排版](upstream/skills/openmotion-production/references/typography.md)。
   - 返工延续已确认决定：[决策记录](upstream/skills/openmotion-production/references/decisions.md)。
   - 画面质量与实际播放：[审阅](upstream/skills/openmotion-production/references/review.md)。

## 执行

- 先明确观众的日常任务、工具的实际价值、官方界面的视觉特征与可用证据，再选风格。repo/site/app、AI 标签或 GitHub 来源都不能直接决定“科技风”。
- 每个工具选择一个主风格；有明确的信息职责时才用一个辅助风格。已确认的品牌、风格与素材决定在局部返工时延续，改动须有本次任务的理由。
- 在 run 内已有 visual-direction.md 记录用途、受众、证据、主/辅助风格、取景、模板/色调、当前能力限制；采用 onetake 时由它在同一笔记补承接与节奏，延续这里的风格决定。清楚可判定的选择直接执行，不新增风格审批节点。
- 每镜写清“观众理解什么、画面实际发生什么、何时可读、如何承接、看片观察什么”。只展开有歧义的动作，简单镜头可用一句话；不要为了填表虚构点击或结果。
- 通过模板、色调组合、信息层级、真实素材取景和现有运动体现风格。风格名称只在人工笔记中使用，不向生产 JSON 添加 style_id、motion、camera 或 transition。
- 生产沿用本地自动 QA 和直接交付；仅主动排错时对照风格依据检查实际视频帧、手机尺寸可读性及受影响片段，记录实际观察，不要求审片后才能交付。

## 项目能力边界

- 保持本地 Remotion、theme.ts、config/fonts.json、voice-timing、captions.json、content-qa 与本地 deliver 链路。此安装提供技能和参考文档；8 份 DESIGN.md 是构图参考，不是已接入的 CSS 主题、字体或视频模板。
- upstream/ 是保留原貌的资料，不是独立执行入口。其中 OpenMotion 云 MCP/OAuth、Design Studio、媒体生成、外部音频、游戏、模板下载、上传和云导出不进入当前流程；读取交叉引用不获得新执行权限。
- 画面仅用真实截图、项目 Remotion/HTML/确定性 SVG；费用、范围、claim_id、AI 标识与安全区保持本项目规则。动作脚本不能把官方介绍改写成本机操作或实测。
- 当前没有任意品牌色、逐镜字体、对象变形或自由镜头字段。需新能力时先说明与当前实现的差距，走已授权的开发修改与相应验证；不得在分镜中承诺尚未实现的效果。
