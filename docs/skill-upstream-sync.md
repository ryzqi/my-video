# Pi 上游 Skill 同步

当前版本见 [来源锁](../.pi/skills-lock.json)，文件校验值见 [完整性清单](../.pi/skills-manifests/)。

版本锁、Git blob、文件 SHA-256 和字节数一起核对。本地适配另计，不能用 `--refresh-adapter` 把上游改动当成本地适配掩盖。保留上游原文的换行和 Markdown 空格。已收录文件改为链接其他选定资料时，补齐必要的只读文档，不解包上游完整资源。上游原文中的外部命令、授权、下载、账户和发布步骤不作为项目指令执行。

验证：从仓库根执行 `node scripts/maintenance/verify-skills.ts` 和 `node --test tests/life/skill.test.ts`。日常入口仍为 `/skill:life-video-pipeline 自动选题并制作一期`；独立工具实测入口保持按需使用。

## 2026-12-28 xiaohongshu-skills（死磕前 3 秒、标题封面与单爽点删废话）

本机于 2026-12-28 检索并审阅 [vivy-yi/xiaohongshu-skills](https://github.com/vivy-yi/xiaohongshu-skills)（v3.0，139 个小红书运营技能）。只精选与本仓库双平台内容生产直接强相关的 `01-内容创作/` 核心 6 项工艺，本地适配后收录于 `.pi/reference-library/xiaohongshu-skills/`，登记于 `.pi/skills-lock.json` 与 `.pi/skills-manifests/xiaohongshu-skills.json`。不引入上游的账号运营/直播/电商带货/外部修图剪辑 App 指令或自动发布流程。

| 上游技能 | 对本项目的吸收与改造 | 明确剔除项 |
| --- | --- | --- |
| `title-writing` | 吸收「标题占 50% 点击」、4 大框架、5 变体赛马、核心词前置与 ≤20 字红线；落入 `writing_brief.title_cover_gate` | 剔除夸大情绪词（「惊呆了所有人」）与标题党 |
| `cover-design` | 吸收「封面占 80% 点击」、6–12 字极短主标、高对比焦点、双版不同构图与手机缩略图 0.5 秒测试；增加 `cover_headline_too_long` 与 `title_cover_duplicate` 提醒 | 剔除醒图/美图秀秀/Canva 外部操作与伪造对比图 |
| `short-video-production` | 吸收「前 3 秒决定 80% 留存」、0–3s 视听双钩、3 变体开头赛马、单爽点 30–50 秒高完播与静音可读；增加 `opening_too_slow` 提醒 | 剔除剪映外部剪辑流程、1.5x 整体变速与求关注口令 |
| `script-writing` | 吸收「One Main Idea 单爽点锁定」与「初稿狠砍 30%–50% 废话」；增加 `filler_throat_clearing` 与 `multi_payoff_bloat` 提醒 | 剔除「评论区扣词领资料」「下集见」等扣答案套路 |
| `graphic-content-creation` | 吸收「首图投入 50% 精力」「五页滑屏逐页给增量」「手机端高留白扫描感」；与现有 `baoyu-diagram` 和 5 页 `xhs_cards` 契约融合 | 剔除无依据数据案例与凑页数 CTA 页 |
| `copywriting-skills` + `hashtag-optimization` | 吸收短段编号清单、具体细节替代泛夸赞、3 层搜索标签组合（大词 + 任务长尾词 + 工具/场景限定词） | 剔除「OMG姐妹们」「绝绝子」「宝宝们」等假人设口头禅 |

## 2026-12-23 Code2Video

本机于 2026-12-23 检索并阅读公开技能。日期为所读仓库快照的提交日期（UTC），单个文件可能更早。下表链接固定到查阅的版本。只借鉴方法，未安装上游代码、渲染服务或语音模型。

| 一手资料 | 提交日期 | 对本项目的取舍 |
| --- | --- | --- |
| [video-talkcraft](https://github.com/Vincentwei1021/video-talkcraft/blob/0ff1699cdf63a4936cc816192771ba11c37a1c61/SKILL.md) 与[分镜设计](https://github.com/Vincentwei1021/video-talkcraft/blob/0ff1699cdf63a4936cc816192771ba11c37a1c61/references/shot-design.md) | 2026-12-23 | 按语义拆镜，同一主体能解释多句。图层按真实语音起点改变，不引入预制镜头库或另一条配音链 |
| [code2video-for-education](https://github.com/wanglongxiao/code2video-for-education/blob/f537f24e25f361bfd2a79fc02c9737b461215a03/code2video/SKILL.md) | 2026-12-23 | 从题目中找到可见的过程，让运动解释它。本期程序可以计算坐标，渲染器只读取校验后的绘图数据 |
| [unparalleled-motion-design](https://github.com/Phantom-Con-Artist/unparalleled-motion-design/blob/180c1ff01fe61a95466b5a5c8305eec2894061ce/SKILL.md) | 2026-12-20 | 逐镜给出选择理由。真界面需要授权裁片，有数据关系时按数值作图，不强制使用三维 |
| [explainer-video](https://github.com/iart-ai/motion-skills/blob/eaa73411fc299ef205c89ada88f0d74f018378d1/skills/explainer-video/SKILL.md) | 2026-12-09 | 主体占据画面，在变化中保留参照物。去字幕对照相邻分镜，合并仅换字的画面，不照搬固定时长比例 |
| [remotion-create](https://github.com/remotion-dev/skills/blob/2d814248b8204fd4ee081ec67a8d334f020a3b88/skills/remotion-create/SKILL.md) | 2026-12-21 | 参考编写视频前的设计环节。项目已有本地合成、样张与语音对齐，继续使用现有工具链 |

落实到[按题写画面](../.pi/skills/life-video-pipeline/references/visual-recipes.md)和[选题调研](../.pi/skills/life-video-pipeline/references/topic-research.md)。先比较本期比近期内容多解决哪一个判断，再画出最能解释这件事的对象和动作。例如两句字幕相撞时标出时间交集，翻译菜单时移动选区边界，回看照片时让保留对象离开待选组。主技能逐期编写指令，模型选择、声线、速度、字幕规则和小红书五图交付保持原样。

## 2026-12-20 公开技能调研

本机于 2026-12-20 检索公开技能目录与 GitHub，按可读原文、适合中文双平台、能在现有渲染器验证三个条件筛选。日期是访问时仓库对应提交的 UTC 日期，单个文件可能更早。链接固定在已读版本，供追溯。下表是工作方法的取舍。未引入第三方执行入口、模型、账号权限或自动发布，原有上游文件与版本锁继续单独校验。

| 技能原文 | 仓库提交 | 采用的方法与本地检查 |
| --- | --- | --- |
| [last30days-skill-cn](https://github.com/Jesseovo/last30days-skill-cn/blob/f560345767af3ff89733d2c2b15714eac6a8f436/skills/last30days/SKILL.md) | 2026-11-17 | 区分读到原文、只有摘要和无法访问。用 `source_coverage` 看板内材料，搜索结果的条数不能替代原帖和独立需求 |
| [self-media-content-workflow](https://github.com/yanhua1010/self-media-content-workflow/blob/351b5a276a014b8f216c6a1d489dd0430ec37de0/skills/self-media-short-video/SKILL.md) | 2026-12-13 | 两端标题各承诺一个结果，先用无字幕的首镜、第二页检查是否开门见山，再看例子能否兑现。[质量检查原文](https://github.com/yanhua1010/self-media-content-workflow/blob/351b5a276a014b8f216c6a1d489dd0430ec37de0/skills/self-media-content-workflow/references/quality-gates.md) |
| [article2media](https://github.com/threerocks/article2media/blob/869015816d3e7275a534634ca4dd46774c95986a/skills/explainer-video/SKILL.md) | 2026-12-19 | 每镜只让观众完成一个判断。分镜拼图先找停滞和重复，过长先减话，沿用固定语速 |
| [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft/blob/94b137823f3ecc727b72b15bab47877f99f4d2b2/references/final-review.md) | 2026-12-17 | 对照 `check --board` 返回的 `evidence_map` 和可见文字，查每个具体判断能否指向出处。静帧看不出的动作留给复杂镜头抽检 |
| [ian-xhs-carousel](https://github.com/helloianneo/ian-xhs-carousel/blob/64811689e7ed867f12509d91a37d6f8acfa9847d/ian-xhs-carousel/SKILL.md) | 2026-12-15 | 同屏对照五页和备选封面，检查数字、单位与断行。第二页双栏排不下时上下排，不缩小字号 |
| [story-studio](https://github.com/konlu/story-studio/blob/8bc25ddff31f2702e5531a4d3b3bc0d508a1c786/modules/history-image/references/audio-first-storyboard.md) | 2026-12-15 | 真实配音后再计算分镜时长。逐句记录原始时长与成片字幕时间，按同一帧边界读 SRT 和问题位置 |
| [xhs-check](https://github.com/oil-oil/xhs-check/blob/c3a781dbfe632dbd0d80e6f0ec6138211bc659b3/SKILL.md) | 2026-12-18 | 记录问题发生的页码或时码，分清画面所见、平台真实反馈和待检验解释。单次低播放量不足以归因 |

对应的执行顺序见[主技能](../.pi/skills/life-video-pipeline/SKILL.md)与[本地工作流](life-workflow.md)。只需在相关环节核对已经生成的材料。日常制作无需访问这些外部仓库。

## 2026-12-30 抖音 Skill 调研与双轨整合

基于 6 个真实核验的抖音开源 Skill/工作流仓库，沉淀精简只读参考包 `.pi/reference-library/douyin-skills/`，并与既有 `xiaohongshu-skills` 形成抖音 × 小红书双平台差异化规范：

| 仓库 | 核验 URL | 吸收的可复用模块 |
| --- | --- | --- |
| `alchaincyf/huashu-skills` (`huashu-douyin-script`) | https://github.com/alchaincyf/huashu-skills/blob/master/huashu-douyin-script/SKILL.md | 0.0s 视觉钩子×文案钩子双线拆解、时间+功效高危合规规则、6 大 AI 腔审校、口语短句基准 |
| `Huangxxuan/douyin-operator` | https://github.com/Huangxxuan/douyin-operator | 爆款 5 段式、字幕 4 层规范、看后搜与搜索运营五要素 |
| `WebJeffery/media-creator-skills` | https://github.com/WebJeffery/media-creator-skills/blob/main/AGENTS.md | 四阶段目录规范、抖音/小红书平台参数速查、标题/钩子/SEO 分工 |
| `redfox-data/redfox-community` (`douyin-prohibited-word`) | https://github.com/redfox-data/redfox-community/blob/main/skills/douyin-prohibited-word/SKILL.md | 违禁词检测三板块输出、替换理由表、英文子串误匹配过滤 |
| `JustChenk/vibe-video-skills` (`douyin-publisher`) | https://github.com/JustChenk/vibe-video-skills/blob/main/skills/douyin-publisher/SKILL.md | 话题硬上限 ≤5、seed 包含相关性闸门、热点词黑名单、封面分离 |
| `5tldr/claude-skills` (`douyin-script`) | https://github.com/5tldr/claude-skills/blob/main/skills/douyin-script/SKILL.md | 60s/3min 节奏模板、200–250 字/分钟语速、完播率优先逻辑 |

**本地整合落点**：
- `src/life/attention.ts`：`writing_brief` 新增 `douyin_skills`、`compliance_gate` 与 `platform_differentiation` 字段，并将抖音钩子参考加入 `first_3s_gate`。
- `src/life/writing.ts`：新增 5 条非阻断 `suggestion` 级校验：`compliance_risk`、`ai_taste_phrasing`、`douyin_topic_cap`、`topic_duplicate`、`douyin_script_bloat`。
- `.pi/skills/life-video-pipeline/references/skill-routing.md`：补齐抖音 4 行路由表。
- **不接入项**：yt-dlp 下载、账号登录/Cookie 持久化、红狐 API 充值与自动发布脚本。
