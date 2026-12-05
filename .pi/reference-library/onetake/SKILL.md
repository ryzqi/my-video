---
name: onetake
description: 在 OpenMotion 选主题后，为多镜头视频安排任务对象承接与阅读顺序。默认通过 life-video-pipeline 映射到实际分镜字段；专项工具任务沿用 Remotion 适配。仅在非商用或另有商业许可时采用上游工艺。
license: PolyForm Noncommercial 1.0.0; see upstream/LICENSE
---

# onetake · Pi 本地适配

本入口将 feitangyuan/onetake 的镜头承接、节奏与可读性方法接入当前工具介绍流程。固定提交的原文和许可证在 upstream/，安装范围见 [INSTALLATION.md](INSTALLATION.md)。先读本地入口，再按问题取上游参考。

Required Notice: Copyright (c) 2026 Patrick. onetake is free for noncommercial use only.

上游采用 [PolyForm Noncommercial 1.0.0](upstream/LICENSE)。非商用任务可使用；商用任务须有另行取得的有效许可。用途尚未明确且没有商业许可时，继续使用已有 video-art-direction、storyboard-planner 和 vidmoat 工艺，不将 onetake 列为本次采用的来源。安装本技能不代表取得商业许可。

## 调度与输入

**默认生活入口。** 由 [life-video-pipeline](../../skills/life-video-pipeline/SKILL.md) 按[主题路由](../../skills/life-video-pipeline/references/theme-routing.md)调度，输入为 `episode.json`、事实依据和本轮 `visual-direction.md`。满足上述许可条件时，使用本技能安排同一对象、信息变化与阅读顺序，落实后续镜头 `bridge` 及实际 `visual` 字段；不满足时记录未采用并继续本地工艺。只用生活入口已有动效，不因读取本技能增加连续运动或节奏审片，不照搬下述时长上限。

以下调度、字段、时长和验证链仅适用于明确调用 `tool-video-pipeline` 的专项任务。

1. 总入口为 [tool-video-pipeline](../../skills/tool-video-pipeline/SKILL.md)。维护接入时只核对流程。
2. 先完成事实与口语脚本复核，再由 [OpenMotion](../openmotion/SKILL.md) 根据工具任务、受众和真实界面确定主风格。读取本次 facts.json、brief.json、script.json、visual-direction.md 及已有真实素材。
3. 多场景介绍在分镜前使用本入口安排承接与节奏；简单单场或局部措辞修改无需加载整套参考。随后交给 [video-art-direction](../pipeline-skills/skills/video-art-direction/SKILL.md)、[storyboard-planner](../pipeline-skills/skills/storyboard-planner/SKILL.md) 和 [asset-planner](../pipeline-skills/skills/asset-planner/SKILL.md)。交接细则见 [工作流映射](references/workflow-integration.md)。
4. 仅在主动排查画面问题时再读有关参考，延续已有事实、风格和素材决定。

## 执行方法

- 先为每镜写明观众要理解的一条信息，再选运动。为相邻镜头找一个可延续的任务、关键词、真实界面区域或构图关系，写清上一镜如何引出下一镜；没有实际因果时不虚构点击或结果。
- 将节奏分成强调、解释、阅读、收束等职责。根据口播与信息量安排长短和景别，避免每镜同长、同一推近、同一张卡。价格、条件与来源保留阅读时间。
- 先交代界面上下文，再展示真实细节；同一任务可由全景接特写，下一镜继续该任务的结果。截图与录屏保持来源、状态和比例，不拉伸文字，不重绘产品界面充当真实操作。
- 沿用 run 内 visual-direction.md，补充“scene_id / 信息职责 / 承接对象或关系 / 实际变化 / 阅读窗口 / 下一镜 / 所需素材 / 能力差距”。这些是交接笔记，无需新增 JSON、CLI 阶段或逐镜审批。
- 生产仅使用现有 template、tone、scroll、clip.focus 和素材引用。当前场景独立渲染，没有跨场持久对象、变形、遮罩或自由镜头字段；需要这些效果时记录差距，使用已实现的构图与信息承接，不宣称已实现连续一镜到底。
- 以实际配音、字幕和 timeline 为准调整：首场 ≤3 秒、单场 ≤8 秒、素材覆盖整场；不以静音、冻帧或慢放凑时长。保留项目模板种类、色调、安全区和事实要求。
- 参考中的完全静止、最短最长镜头比例、still share、carry score 和运动模糊指标均不是本项目检查项。scroll:none 只能关闭截图平移，现有模板仍可能推进；缺少逐镜静止开关时如实记录，不能写成已测得静止占比或连续性分数。

## 按问题读取

| 当前问题 | 固定上游参考 | 本地采用范围 |
| --- | --- | --- |
| 镜头像逐页展示、长短均匀 | [rhythm.md](upstream/references/rhythm.md) | 记录承接、解释与阅读的节奏，避免机械轮播；不执行 probe 或复制其阈值 |
| 已有用户指定参考片 | [reference-deconstruction.md](upstream/references/reference-deconstruction.md) | 拆意图、尺度与节奏；不搬运参考片、音轨或品牌资产 |
| 界面主体缺少动作目的 | [ui-reel.md](upstream/references/ui-reel.md) | 每拍有明确的信息变化；只用真实截图/录屏和当前模板，不采用重绘 UI 或强制闪白 |
| 界面细字不清、细节与全景脱节 | [product-demo.md](upstream/references/product-demo.md) | 借鉴可读性与取景方法，执行仍走真实采集；不采用 UI replica、Kokoro 或其字幕工具 |
| 需要说明复杂运镜的实现差距 | [motion-library.md](upstream/references/motion-library.md)、[composition.md](upstream/references/composition.md)、[3d.md](upstream/references/3d.md) | 仅限已授权开发的设计参考；本次未安装这些文件引用的脚本、库或模板 |
| 节奏与声音如何配合 | [sound.md](upstream/references/sound.md) | 说明声音职责，交给现有 voice-timing 和本地 mix；不下载配乐或更换配音 |

## 验证与交付

storyboard/assets 完成后由项目 CLI check，再走 voice → align → timeline → mix → render → content-qa。阅读笔记不会自动改变模板效果；调整脚本、素材或实现后按恢复规则重建受影响产物。

自动 QA 通过后直接 deliver 和 delivery-check，不新增上游 verify_promo/probe、外部模型、人工审片或发布环节。视觉问题仅按需实际检查受影响片段，未执行的观察不写通过。维护接入时检查技能发现、固定来源与本地链接；不以安装成功推断成片质量。
