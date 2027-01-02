# Pi 上游 Skill 同步

当前版本见 [来源锁](../.pi/skills-lock.json)，文件校验值见 [完整性清单](../.pi/skills-manifests/)。

版本锁、Git blob、文件 SHA-256 和字节数一起核对。本地适配另计，不能用 `--refresh-adapter` 把上游改动当成本地适配掩盖。保留上游原文的换行和 Markdown 空格。已收录文件改为链接其他选定资料时，补齐必要的只读文档，不解包上游完整资源。上游原文中的外部命令、授权、下载、账户和发布步骤不作为项目指令执行。

验证：从仓库根执行 `node scripts/maintenance/verify-skills.ts` 和 `node --test tests/life/skill.test.ts`。日常入口仍为 `/skill:life-video-pipeline 自动选题并制作一期`；独立工具实测入口保持按需使用。

## 2027-01-01 上游核对与工作台接入

本次对照 19 个 GitHub 仓库的默认分支。13 个单仓来源中 7 个提交变化，另外 6 个与原锁相同。抖音适配另核对 6 个仓库的 8 份参考，提交时间、原始路径与 Git blob 见[抖音清单](../.pi/skills-manifests/douyin-skills.json)。访问日期为 2027-01-01，各上游提交日期以清单为准。

| 来源 | 提交前缀 | 选定范围内的变化 |
| --- | --- | --- |
| Remotion | `82b4a2d87e` | 61 处更新，补入两份 Studio markers 文档，合计 208 个文件。文档 4.0.553，本机运行时保持 4.0.539 |
| Playwright CLI | `030f1f2d2e` | 更新 4 份只读参考 |
| OpenMotion | `7390abc923` | 更新安装说明、包信息和主技能原文，保留 47 个来源文件 |
| agent-browser | `e8d8cd2531` | 更新 6 份只读参考 |
| video-agent-skills | `537c354e24` | 固定范围内原文不变，保留既有的 Pi 描述长度适配 |
| Humanizer | `4440bf266f` | 更新主文档，项目回读入口改为 Start with the reader |
| marketingskills | `47035bbd89` | 更新内容策略及视频参考等 4 份文件 |

抖音适配吸收了同赛道时效判断、同平台同任务比较、首帧与口播呼应、按原作可读范围拆解。主技能把这些判断落实到当期选题、改稿和下期观测。工作台浏览器统一使用项目内 ego lite。参考库中的浏览器工具不参与平台操作。项目保留三个 Pi 入口，模型、配音、浏览器和渲染依赖均未升级。

## 小红书与抖音内容方法

2027-01-01 重读 [xiaohongshu-skills](https://github.com/vivy-yi/xiaohongshu-skills/tree/b42ff691c78c07bc917881d8ad3460b83fc0acb1) 和 [Yooee 长文](https://x.com/Yooeec3/status/2136058094501380329)。GitHub 固定提交为 `b42ff691c78c07bc917881d8ad3460b83fc0acb1`，提交日期 2026-01-23；X 文章发布与修改日期均为 2026-12-24。访问日期与来源日期分开记录，完整读取范围、接入方式与边界见[来源取舍](../.pi/skills/life-video-pipeline/references/creator-writing-research.md#本轮来源与取舍)。

当前规则集中在[观众价值](../.pi/skills/life-video-pipeline/references/audience-value.md)：受众需求与时机 → 一个具体收益 → 真实门槛 → 现成带走项 → 持续解决同类问题。三阶段七项按题使用，不叠成七个卖点。小红书与抖音分别适配阅读方式，共用事实和证据。

| 落点 | 当前行为 |
| --- | --- |
| 选题与日常 Agent | 看真实任务、节点相关性、已有资料与新增价值，候选仍须正式核验原帖、中文需求、竞品五问和官方条件 |
| `life direction` 与制作提示词 | `writing_brief.audience_value` 携带原选题锚点，现成步骤、提示词和清单在本期正文直接给；两端各写，不用互动换取 |
| 写稿、样张与交付 | 首帧/首图、早期回报、例子和正文兑现同一承诺，按正式音频计时；编辑目标不当成平台规范，不设固定完播镜数或总字数 |
| `life check` | 复核公开表达并拦互动换答案或资料；字数提醒不推算音频、完播或点击，话题上限 5 个注明项目约定 |
| 发布后复盘 | 同平台同载体比较被看见、会使用与持续价值；有相应数据才算率，缺失留空，不推定算法权重或效果因果 |

`.pi/reference-library/xiaohongshu-skills/` 保留 7 份本地适配 Markdown，内容规划、定位、跨平台改写与绩效方法直接合入主技能参考。它们不是上游原文，不用适配刷新掩盖上游变化。更新对应 manifest 的字节数和哈希，并校验来源锁。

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

## 抖音参考来源

现有抖音参考包的来源登记如下。本轮改写的是本地工艺摘要，未将这些第三方经验升级为官方平台规则，也未引入其执行入口。

| 参考仓库 | 保留的方法 |
| --- | --- |
| [alchaincyf/huashu-skills](https://github.com/alchaincyf/huashu-skills) | 首帧与文案同步构思、保留条件的表达复核 |
| [Huangxxuan/douyin-operator](https://github.com/Huangxxuan/douyin-operator) | 开场、展开、任务词与正文的对应关系 |
| [WebJeffery/media-creator-skills](https://github.com/WebJeffery/media-creator-skills) | 按平台拆分标题、内容、交付职责 |
| [redfox-data/redfox-community](https://github.com/redfox-data/redfox-community) | 逐项指出风险表达和替换理由，避免英文子串误判 |
| [JustChenk/vibe-video-skills](https://github.com/JustChenk/vibe-video-skills) | 相关话题精简、独立封面；5 个上限只作项目约定 |
| [5tldr/claude-skills](https://github.com/5tldr/claude-skills) | 口播结构与任务节奏；不用固定镜数、字数或经验语速推算正式时长 |

当前 `.pi/reference-library/douyin-skills/` 共 5 份适配 Markdown。制作继续使用原有音频、渲染、校验与交付链；上游登录、下载、Cookie、付费服务和发布操作不接入。最终发布按工作台现有人工交接处理。
