# Pi 上游 Skill 同步

当前版本见 [来源锁](../.pi/skills-lock.json)，文件校验值见 [完整性清单](../.pi/skills-manifests/)。

版本锁、Git blob、文件 SHA-256 和字节数一起核对。本地适配另计，不能用 `--refresh-adapter` 把上游改动当成本地适配掩盖。保留上游原文的换行和 Markdown 空格。已收录文件改为链接其他选定资料时，补齐必要的只读文档，不解包上游完整资源。上游原文中的外部命令、授权、下载、账户和发布步骤不作为项目指令执行。

验证：从仓库根执行 `node scripts/maintenance/verify-skills.ts` 和 `node --test tests/life/skill.test.ts`。日常入口仍为 `/skill:life-video-pipeline 自动选题并制作一期`；独立工具实测入口保持按需使用。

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
