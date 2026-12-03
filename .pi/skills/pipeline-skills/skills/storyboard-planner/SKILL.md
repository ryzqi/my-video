---
name: storyboard-planner
description: 仅显式工具实测介绍流程。将脚本、事实与素材编排为 storyboard.json，按 16 种已实现模板安排画面、色彩与镜头节奏，价格与限制同屏。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 编排分镜

输入 script.json、facts.json，与 asset-planner 联合约定场景和素材 ID。输出字段见 schemas/storyboard.schema.json，实际模板见 templates/remotion/。先读取 run 内 visual-direction.md，缺少方向时按 [OpenMotion 风格选择](../../../openmotion/references/style-routing.md) 依据工具任务、受众与真实界面确定主风格，多场景介绍在风格确定后按 [onetake](../../../onetake/SKILL.md) 的许可条件补充镜头承接、快慢与阅读窗口；不适用时沿用现有本地与 vidmoat 工艺。再按 [video-art-direction](../video-art-direction/SKILL.md) 定每镜的阅读中心、景别变化和动效用途。风格落实为现有模板/色调/素材取景；不新增 style_id 或自由镜头字段，不以统一风格为由取消模板与色调变化。

## 操作

1. 场景填写 scene_id、template、claim_ids（至少一条 verified claim）、asset_ids、voice_segment_id、min_duration_s、display；可选 `tone`、`scroll`、`clip`；clip 绑定 recordings 的真实片段 ID、入出点和 0–1 focus 矩形，素材必须覆盖整场时长。
2. 每个配音段对应一个场景，每句念白都有画面；脚本使用的每条 claim 至少出现在一个场景。
3. 每场只讲一个重点。视频介绍项目用途、功能及必要条件；安装日志和验证过程留在教程。
4. 素材 ID 与 assets.json 对得上；`asset_kind=illustrative` 时填 `display.illustrative_label`。

## 模板选择

| 模板 | 用途 | 必填/可用字段 |
| --- | --- | --- |
| hook | 开头 0–3 秒的钩子 | headline（结果或冲突）、subtitle（具体任务）；可挂 1 张截图做倾斜特写 |
| statement | 一句观点/结论，像杂志跨页 | headline（≤12 字最佳）、subtitle 可选 |
| tool-intro | 项目定位 | headline、subtitle、body_lines ≤3 |
| feature-card | 能力清单 | headline、body_lines ≤3，每条一个能力 |
| ui-screenshot | 官方界面特写 | headline、1 张官方截图、body_lines ≤2 |
| screenshot-focus | 整屏截图缓慢平移，读细节 | headline、body_lines ≤2、1 张截图；`scroll: down/up/none` |
| screenshot-grid | 2–3 张截图错落拼贴，表现广度 | headline、2–3 张截图 |
| diagram | 示意流程/结构 | headline、1 张示意图、illustrative_label |
| stat | 一个大数字打穿画面 | headline、stat_value（如「13 种」「$8/月」）、stat_label、stat_note 可选 |
| steps | 2–3 步操作/路径 | steps 2–3 条、headline、subtitle 可选 |
| terminal | 一条命令/配置，逐字打出 | headline、code_lines 1–4 条 |
| pricing-card | 价格与范围 | price_text、billing_note、limitations 同屏 |
| fit-card | 适合/不适合 | headline、fit_in、fit_out |
| cta | 结尾行动卡 | headline、subtitle、body_lines ≤2（条件）、source_line |
| source-card | 来源与核验 | headline、body_lines ≤3（来源/日期） |
| title-cards | 三条标题备选 | headline、body_lines 3 条 |

- 所有场景都必须有 `headline`（schema 全局必填）；表格里未列出的字段才是该模板不需要的。
- 截图只会出现在 `hook`（倾斜特写）、`tool-intro` / `feature-card`（body_lines ≤2 时补一张证据图）、`ui-screenshot`、`diagram`、`screenshot-focus`、`screenshot-grid`；其他模板不画图片，别把关键证据挂过去。
- `screenshot-focus` 在安全内容框中缓慢移动真实截图；关键文字必须在手机预览中可读，不得把桌面整页直接缩成竖屏。`screenshot-grid` 至少 2 张，建议一张产品页 + 一张实际界面。
- `terminal` 只放真正会执行的命令或配置片段；画面会逐字打出，不写解释性中文。
- 新模板都有构图上限（见 schema）：steps 2–3 条、code_lines 1–4 条、stat 必须有值+标签、cta 必须有 subtitle。不要用旧模板硬凑新语义。

## 色彩与基调

`tone` 默认 `auto`，不要全片手填同一个值：

| tone | 画面 | 适合 |
| --- | --- | --- |
| accent | 整屏强调色底 + 近黑字 | hook、cta、statement（交替） |
| paper | 暖白纸面 + 深色字 | stat、fit-card、diagram、statement（交替） |
| dark | 深色底 + 强调色 | 多数信息场、截图、终端 |
| auto | 按模板和场次自动分配 | 默认 |

自动分配已让 ≥5 场的片子至少出现两种色调（SB-15）。想强调某场可显式写 `tone`，但别连续三场同色。

## 排版与节奏

| 项目 | 当前配置 |
| --- | --- |
| 成片 | 1080×1920 @30fps；内部封面随现场清理，不要求成片审片 |
| 安全区 | 上 250、下 430、右 168、左 64px；字幕另占 120px |
| 正文 | ≤16 字/行、≤3 行、≤60 字/屏 |
| source_line | ≤48 字 |
| 钩子时长 | timeline 硬门禁 ≤3 秒 |
| 单场时长 | ≥1.2 秒，timeline 硬门禁 ≤8 秒；尾部空档 ≤0.35 秒 |
| 模板种类 | ≥5 场至少 3 种；≥7 场至少 4 种；≥10 场至少 5 种（SB-11） |
| 连续同模板 | 最多 2 场（SB-14 blocker） |
| 终端命令 | 每条 ≤40 字符（SB-16 warning） |

节奏建议：钩子（1 场，≤3 秒）→ 定位/痛点（1 场）→ 2–3 个能力，每个能力配一次景别变化（文字卡 ↔ 截图/数字/终端）→ 价格与限制 → 适合谁 → 来源/CTA。不要每场都排成「标题 + 三行 + 小图」。

同一件事需要两场时换构图，不换同义词：一屏大字结论，下一屏整屏截图或大数字。相邻两场至少有一项变化——景别、底色、信息形态（文字/截图/数字/命令）之一。沿用 visual-direction.md 的镜头职责，记录共同任务、关键词或真实界面区域怎样承接；保留价格/条件的阅读窗口。当前场景独立切换，不承诺对象变形；不照搬上游时长比例或连续性阈值。voice/align 后再按真实口播与素材长度核对，缺素材先补录或改场。

动效由模板固定：首场直接完整出现，其余入场（上浮/侧滑/落定）、数字滚动/逐字打字、缓慢推近或平移、强调色扫过、进度条。分镜只填内容参数，clip.focus 可对真实片段聚焦，当前没有自由 motion/camera/transition 字段；不要承诺模板没实现的运镜。字幕在场景容器外的固定字幕带中分页高亮。

字数合格不代表版面合格：等仓库字体加载后看实际画面，按最终字号、字重和间距核对标题、正文与来源行。过长标题先缩短措辞，保持字号下限；不能靠自动缩字号硬塞。

## 校验与交接

交互录屏模式至少三场挂真实 clip；documented 模式必须如实说明没有交互验证。按 docs/production-workflow.md 先审阅 recording_plan 并 record，禁止冻帧/慢放填时长。

与 asset-planner 完成清单后运行 `node src/cli.ts check --run "<目录>"`，通过后进入 voice-timing。渲染后执行 content-qa 的本地自动检查；首帧、手机尺寸可读性和镜头承接只在主动画面排错时实际观察，不新增审片前置步骤。发现错配时修正对应产物并重跑受影响阶段及 QA。
