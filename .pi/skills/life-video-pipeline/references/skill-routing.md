# 主 Skill 调用已有工艺，不叠加独立工作流

每期先走[选题与主题路由](theme-routing.md)：OpenMotion 负责主题，motion-design-skill 负责主体与动效重点，onetake 按适用范围与许可负责承接。主技能自行读取并落实；不是让用户调用多个入口。只读本项用到的章节，不执行上游的安装、联网、发布、配音、评分、审片或渲染。以下路径相对 `.pi/reference-library/`。

| 需要解决的问题 | 读哪份参考 | 必须落到产物上的改变 |
| --- | --- | --- |
| 社区术语怎么变成大众任务 | `marketingskills/skills/content-strategy` 的受众与目标 | 两个共用同一任务的普通场景，一个人会真的搜的词 |
| 开头能否立刻听懂 | `video-agent-skills/skills/studio-script` 的场景组织 | 分享首句介绍工具与用途，踩坑首句点坑、随后给办法 |
| 每次写稿和改稿 | `humanizer/SKILL.md` 的 How to work 与 `humanizer-zh/skills/humanizer-zh/SKILL.md` 的工作流程、中文表达和交付前核对 | 按 [Humanizer 回读](editorial.md#humanizer-回读)改口播、两端发布稿和画面字。整段读一遍，拿原稿核对信息和语气 |
| 选题应使用什么视觉主题 | [OpenMotion](../../../reference-library/openmotion/SKILL.md) 与选中主题的 `DESIGN.md` | 任务与主题理由；对应的主体、布局、内容层级与比较方式，记录在本轮 `visual-direction.md` |
| 看不懂按了哪里、同一文件怎么变化 | [motion-design-skill](../../../reference-library/motion-design-skill/skills/motion-design/SKILL.md) 的主体、视觉层级与编排 | 用 `visual.canvas.layers` 绘制输入、操作和结果，把 `cue` 与 `from` 对齐决定下一步的语句 |
| 多镜头割裂、像机械翻页 | [onetake](../../../reference-library/onetake/SKILL.md) 的本地入口和适用参考；许可不满足时用本地动效与 vidmoat | 同一任务对象的承接和实际内容变化，落实后续镜头 `bridge` 及对应 `visual`；不能把说明文字当已执行的动画 |
| 两种条件如何一眼看懂、五图如何独立阅读 | `baoyu-skills/skills/baoyu-diagram` 的比较与步骤图 | 相同尺度的对照，两到三步顺序图；用 `cover_layout` 选择真正不同的封面构图，五页独立，不截视频帧 |
| 标题没点击、搜不到 | [xiaohongshu-skills / title-writing](../../../reference-library/xiaohongshu-skills/skills/title-writing/SKILL.md) | 5 选 1 标题赛马、核心爽点前置、小红书 ≤20 字、自然嵌入任务检索词，与封面错位互补 |
| 封面在信息流里不抓眼 | [xiaohongshu-skills / cover-design](../../../reference-library/xiaohongshu-skills/skills/cover-design/SKILL.md) | 封面主标压到 6–12 字（建议 ≤14 字）、单一高对比焦点、双版不同构图对比与 180px 缩略图 0.5 秒测试 |
| 抖音前 3 秒留不住人、节奏拖沓 | [xiaohongshu-skills / short-video-production](../../../reference-library/xiaohongshu-skills/skills/short-video-production/SKILL.md) | 前 3 秒 3 变体赛马（痛点叫停/结果反差/动作直给）、首句 12–24 字、0.0s 视觉冲突直出、黄金 30–50 秒紧凑完播 |
| 卖点太散、废话太多 | [xiaohongshu-skills / script-writing](../../../reference-library/xiaohongshu-skills/skills/script-writing/SKILL.md) | 锁死「一期只讲一个爽点」，砍掉次要功能堆砌与报幕垫词，初稿狠砍 30%–50% 废话 |
| 小红书五图滑屏率低、标签不准 | [xiaohongshu-skills / graphic-content-creation](../../../reference-library/xiaohongshu-skills/skills/graphic-content-creation/SKILL.md) 与 [copywriting-and-hashtags](../../../reference-library/xiaohongshu-skills/skills/copywriting-and-hashtags/SKILL.md) | 首图投入 50% 精力、五页逐页给增量、正文短段清单体、大词+长尾任务词+精准场景词 3 层搜索标签 |
| 抖音完播率低、前 3 秒拖沓 | [douyin-skills / douyin-hook-and-pacing](../../../reference-library/douyin-skills/skills/douyin-hook-and-pacing/SKILL.md) | 0.0s 视觉冲突×12–24 字口播双钩、短句 ≤15–20 字、200–250 字/分钟语速、4–6 镜黄金完播（160–280 字） |
| 抖音违禁词/时间+功效承诺/AI 腔 | [douyin-skills / douyin-compliance-gate](../../../reference-library/douyin-skills/skills/douyin-compliance-gate/SKILL.md) | 扫雷绝对化用语、时间+功效高危承诺与 6 大 AI 腔；英文词按单词边界校验，保留原有事实确定程度 |
| 抖音话题超限、看后搜不准 | [douyin-skills / douyin-seo-and-hashtags](../../../reference-library/douyin-skills/skills/douyin-seo-and-hashtags/SKILL.md) | 话题硬上限 ≤5 个、无重复、seed 语义强相关防歧义跑偏、首镜自然埋搜索词 |
| 抖音成片发布前自检 | [douyin-skills / douyin-publishing-checklist](../../../reference-library/douyin-skills/skills/douyin-publishing-checklist/SKILL.md) | 9:16 安全区、独立封面分离、无第三方水印/logo、文案脱离视频自足、核验后清理临时文件 |
| 手机上有字撑破安全区 | `vidmoat/skills/core/caption-styling` 的可读性；`vidmoat/skills/vidmoat/titles` 与 `reframing` 的信息层级 | 短标签与清晰字幕，用 `life layout` 的真实换行决定改哪句 |

[按题编写画面的调研](../../../../docs/skill-upstream-sync.md#2026-12-23-code2video)与[双平台公开技能调研](../../../../docs/skill-upstream-sync.md#2026-12-20-公开技能调研)落实在原有步骤中。选题时区分材料可读性，写稿时核对承诺与画面依据，样张时对读两端总览，排错时查真实句时和页码。沿用一份设计记录，写下具体改动即可。

写作经验与不采用项见[创作者公开经验取舍](creator-writing-research.md)；实际执行以[文案规范](editorial.md)为准，不另加一套名人模板。

项目的[画面指令](visual-recipes.md)、[动效渲染规则](motion-design.md)和[图文规则](image-note.md)负责把选择落到当前能力。先定主题，再按本期输入与变化编写 `visual.canvas`，用 `storyboard` 对照选择理由查看真实排版。技能的应用须记录实际章节、镜头和字段，不以“已经吸收”替代本期选择；无需额外细节时不读整套上游资源。专项软件安装或现场核验不是默认制作的子技能。

上游更新不等于打开新能力。若参考里出现新安装、浏览器登录、外部指令、云服务、付费或发布，只读可用的设计/写作方法；当前任务按本地字段和媒体链做。OpenMotion 不连接云 MCP 或启动游戏流程；onetake 商用或用途未明且无许可时，用本地分镜与 Vidmoat。详见[上游同步记录](../../../../docs/skill-upstream-sync.md)。
