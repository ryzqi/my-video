---
name: life-video-pipeline
description: 从公开原帖发现真实任务，核对独立中文需求、内容缺口和事实，对照近期选题，逐期编写文案和画面代码。一次交付抖音视频及小红书图文，自动核验本地文件，按真实反馈复盘。只导出本地素材。
---

# 普通人的 AI 实操实验室

仓库根目录运行 `/skill:life-video-pipeline 自动选题并制作一期`。主技能自行选题、写稿、看图、修订和交付。常规制作全程不等人工确认，不让用户填板、选封面或调用第二个技能。指定题材只缩小公开搜索范围；只选题、只写稿、预览与续跑按明确范围做。仅维护工作流时不启动新一期。明确要求同时重做的，保留原交付，按修订流程另存。

**每期按题编写视频。** 用 `life direction` 取得本期 `shot_brief`、近四期记录与两端开头候选，再读[选题与主题路由](references/theme-routing.md)，由主技能使用 OpenMotion、motion-design-skill，以及适用且许可满足时的 onetake，把主题、焦点与镜头承接落实到字段。按[逐镜编写画面](references/visual-recipes.md#逐镜编写画面)从任务推导构图与动作，自己编写本期绘图指令，存成 `episode.json` 的 `visual.canvas`。不从旧片、夹具或配方复制整片结构，旧稿续跑保留原渲染路径。开头、机制与例子镜必须让观众读到正在处理的文字、数字、条件或结果，不能只放小图标加口播。`bridge` 只记承接意图，不会执行缩放、点击或拖动；缺少必要画面能力就改成当前能准确表达的任务，不以想象的效果交差。

**栏目由任务决定。** 任务解决、工作流、踩坑、新发现初试 40/30/20/10，按[12 期实验配置](../../../config/life.creator.example.json)回看，不凑比例。先看已有的脱敏 `editorial-feedback.json` 中未解决的提问，以及 `style-profile.md` 中适用的真实改稿。没有就跳过。反馈只提供搜索方向，赞助、线索和收入不进入判断。

**先挑能改变做法的题。** 在已读的合格原帖里，优先选普通人反复遇到、能在屏幕上证明、看完能马上做的任务。从本轮线索中[比较选题角度](references/topic-research.md#比较选题角度)，记录取舍和相邻问题。一个工具可以有多期，不把同一动作和结果换个说法算新题。写稿按[本期带走什么](references/editorial.md#本期带走什么)：给全做法，画面展示判断依据，结尾留一条换个例子仍能用的规则。千赞是发布后才观测的目标。

仅改稿或做配音前设计时，从第 2 步开始。已有需求板才同步其中变动的 `entry`；没有板就记为设计稿，不为预览补造选题证据。正式制作前必须补齐并核验需求板。

1. **先收线索，再决定制作。** 读[选题与取证](references/topic-research.md)，运行 `npm run life -- sources`。从 `recent_exports` 看最近在反复解决什么，去掉工具名后若仍是同一判断和结果，就把搜索转向另一种任务或有新依据的例外。用日常任务词打开近 14 日的社区原帖。先用 `leads` 保存一条可读原文，不写私人经历。没有可用社区原帖才查同行原作。两条路线都要另找独立中文需求、核对同类内容、查官方条件。标明哪些来源读到原文、哪些只见摘要或无法访问。只有摘要的线索继续查原文，不能算独立佐证。页面不可达就换公开渠道或留下缺口，不能绕过登录或验证码。

   按[新版需求板](../../../tests/life/board.creator.json)写 `topics.json`。确有本机测试才运行 `npm run life -- practice-proof --receipt input/life/practice/<id>.json`。执行 `npm run life -- select --board <topics.json>`，只从新版 `shortlist` 的 L1/L2 里选。看 `selection_brief` 的任务、痛点、证据、成本和限制，优先具备结果依据的 L2。核对 `topic_overlap` 与最近八条导出的实际语义，在合格题中优先选能让人改变做法的题。把最相似一期及本期新增价值记在内部。`source_coverage` 只计板内材料。退出码 2 时读 `candidate_pool` 和 `rows[].reasons`，补缺口或换题，保留线索。跳过 `review_queue`，保留风险标记，在指定范围内继续找合格题。没有可核实的合格题就记录缺口并停止，不请求放行。
2. **死磕前 3 秒与标题封面，只讲一个爽点、狠删废话。** 有入围板时运行 `npm run life -- direction --board <topics.json> --id <ID>`，从 `shot_brief` 的首帧对象、关键判断和可见变化起稿，先读 `hooks.writing_brief` 的 `single_payoff`、`first_3s_gate`、`title_cover_gate` 与 `edit_pass`，并按需读取 [xiaohongshu-skills](../../reference-library/xiaohongshu-skills/SKILL.md) 精选工艺：
   - **锁死唯一爽点**：本期只打透「1 个具体对象 + 1 个痛点卡点 + 1 个立竿见影的爽点结果」。凡是不服务于这个爽点的第二个功能、背景故事或次要选项一律砍掉。
   - **前 3 秒 3 选 1 赛马**：抖音首句严格压在 **12–24 字**（约 2–3.5 秒），0.0s 首帧直接亮出视觉冲突或结果反差；写稿前必须拟 **3 版不同切入角度的开头**（痛点叫停 / 结果反差 / 动作直给），淘汰 2 版，只留 0.5 秒最抓人且有画面证据的 1 版。
   - **标题 5 选 1 + 封面极短强钩子**：小红书与抖音各拟 **5 版不同框架的候选标题**（痛点叫停 / 具体结果 / 反差疑问 / 精准检索 / 数字步骤）赛马，小红书 ≤20 字且前 12 字露爽点；封面大字压到 **6–12 字**（建议 ≤14 字），与发布标题错位互补绝不复读，不照抄命令返回的说明文字。只采用已有证据支持的思路；将实际采用的两个 ID 写入 `hook_lenses`（未采用建议则省略）。近四期不是强行轮换表，题材相近也不能仅换颜色、换道具名或复用整句开头。按[镜头承接](references/motion-design.md#让画面推进任务)安排变化，保留有用的同位对照。视频按本期图层渲染，省略 `video_look`。小红书独立比较样张，把选定的 `cover_layout` 写回 `xhs_cards[0]`。

   按[主题路由](references/theme-routing.md)先记录任务、主主题、选择理由及技能的实际用途，再读[文案](references/editorial.md)、[分镜与动效](references/motion-design.md)、[五页图文](references/image-note.md)，按[现有技能分工](references/skill-routing.md)只加载所需章节，写新一期 `episode.json`。[截图识字夹具](../../../tests/life/episode.creator.json)只参考事实与图文结构。按文案中的「从观众的问题推进」先定受众、一个可兑现承诺和必要前提，写两种开头择优，检查标题到例子是否兑现；[创作者经验取舍](references/creator-writing-research.md)只在需要追溯时读。

   先在内部记录主线：分享按工具与用途 → 痛点 → 深入用法，踩坑按具体坑 → 解决办法 → 必要原因与验证。抖音首句介绍工具或点坑，首屏展示具体用途或关键办法，前两镜给实用回报；小红书首图交代工具或坑、第二页给痛点对照或解决办法、第四页给例子。两端发布正文按同一主线独立写全背景与方法，不只补充视频，不靠图片补前提。

   各镜把 `narration`、`claim_ids`、`visual_action` 和 `visual` 同步填写。按承诺、证据、解释、边界和行动检查是否兑现。两个 `copy` 各写 `claim_ids`。机制镜和第 3 页、例子镜和第 4 页分别至少共享一条事实。

   用同一个任务的按钮、文件或照片展示变化。机制镜继续给实际在算的数字、匹配的文字或正在选择的项目，不退回图标加口播；同一张图可解释多句，视线或对象真的需要变化时再切镜。图层用 `cue` 对齐实际旁白句，用 `from` 移动对象，也可以直接揭示差异。无需手写时间戳。照片画质、排版或界面细节会改变判断时，用[同尺度本地裁片](references/visual-recipes.md#需要看见真实差异时用本地证据裁片)展示区别，不用「清晰／模糊」两个标签代替看得见的差别。

   每次写稿或改稿都连做 **「砍废话闸门 + Humanizer 回读」**：先按 [script-writing](../../reference-library/xiaohongshu-skills/skills/script-writing/SKILL.md) 对初稿狠砍 **30%–50% 废话**（删报幕垫词、删空形容词、删多卖点堆砌、删音画复读、合并无增量镜头，默认收紧至 **4–6 镜、总口播 160–280 字**的黄金完播区间），再做 [Humanizer 回读](references/editorial.md#humanizer-回读)（读 Humanizer 和 Humanizer-zh 的指定章节，有 `direction` 时路径见 `hooks.writing_brief.edit_pass.humanizer.references`）。逐份改好本次涉及的公开文字再交稿。只写稿、没有选题板时也照做。

   文案不讲原帖作者经历、核验过程或个人亲历，不照搬他人表达、画面或素材。公开材料不加「自造」「自绘示意」「练习页」等制作标签；样本来源与实测范围留内部，不假称实拍或真实经历。两端各写，机制共用选题锚点支持的事实，行动保留第一步与不适用边界。
3. **检查稿件再合成。** 先按[逻辑与双平台复核](references/editorial.md#配音前的逻辑与双平台复核)检查四份稿的顺序、术语、步骤承接和事实一致性，再按[公开字段预检](references/editorial.md#公开表达与内部证据)逐项读公开文字（含图层里的每条 `text`），再执行 `npm run life -- check --episode <episode.json> --board <topics.json>`，须返回 `preflight_passed`。用 `evidence_map` 逐镜对读 `visual_proof`、`source_urls` 和 `note_pages`，确认两端例子兑现标题承诺、同一事实的适用条件没有改变。单独设计可省 `--board`。如有 `visual_notes`，先补这一镜能看见的状态或判断依据，再同步任何变动的 `entry`。执行 `npm run life -- layout --episode <episode.json>`，把两端真实断行落盘，先集中修正字幕孤字、选项名和封面关键词断开等问题。修改后同步板与稿，重查受影响步骤，通过后再生成样张。随后执行 `npm run life -- storyboard --episode <episode.json> --out <本轮新样张目录>`，按[合成前检查](references/visual-recipes.md#合成前一次检查)查看每镜 PNG（同时看 `check` 的 `repeats_opening_of` 和 `direction.repeats_composition_of`。套用旧骨架时重新设计，再对照近期首镜和整组去字幕图，排查换词、微调位置等未命中的重复），再按[图文规则](references/image-note.md#配音前看五页样张)查看五页 JPG、比较两版封面并记录选择。看 `overview.muted` 中去掉字幕区的分镜和 `overview.note` 中五页加备选封面。指着每一格说出这一步要看什么、据此做什么。相邻几镜只换字就合并或展示对象的具体变化。说不完先精简口播，保留决定选择的条件，再看改过的样张。两项都不启动配音；静态样张只检查排版，不做连续运动或节奏审片。制作只用[已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线)；缺工具或模型就留下可用稿件，不换引擎、语速或参考音。
4. **制作、核验、交付。** 执行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再执行 `npm run life -- verify --id <ID>`。抖音 9:16 中文 MP4 + 独立封面 JPG + 发布素材，小红书独立 3:4 五张 JPG + 笔记。正常动效、字幕与手机安全区由本地渲染器负责，解码同步检查连续黑屏和音轨，普通期不逐帧审片。新模板首次完整验收，复杂镜头抽看动作和证据。只有排错或明确预览时走 `preview → verify-preview`。见[交付与内部归档](references/distribution.md)：取得 `verified_export_not_published` 后按 `public_files` 核对实际素材，直接交付两组文件和 `source_url` 原帖链接，注明本地未发布。旧回执缺原帖字段时回查已存来源。无需另跑 `publish-check` 或填写声明清单；只提供本地文件，不登录、上传、排期或发帖。**每次交付核验通过即清理本轮中间产物：** `verify` 返回 `verified_export_not_published` 后立即删除本轮 `.scratch/life/<id>` 残留工作目录、`preview` 用的 `.scratch/life-preview`、本轮 `storyboard --out` 样张目录，以及临时抓取或中间的 JSON/HTML、抽帧文件，并报告删除路径与释放空间；需长期留存的样张或核验摘要先归档到 `input/life/<id>/` 再删。保留 `output/` 正式产物与 `.life/<id>/` 回执、模型/字体/TensorRT 引擎、其他 run 的 `.scratch` 及归属不明文件。发布后如操作者提供真实数据，按[发布数据复盘](../../../docs/life-metrics.md)追加快照；仅作为同平台相近内容的次级反馈，不据小样本追逐爆款。

5. **有真实反馈时再复盘。** 平台声明和商业披露留在实际发布环节，不自动确认。发布后按[经营手册](../../../docs/creator-business.md)用 `metrics add/report` 和 `creator report` 整理真实快照、匿名提问、单变量实验和人工改稿。把问题落到具体页码或 `production.scenes[].cues` 的时间区间。分开写画面里能看到什么、平台反馈是什么、下期只改哪一项验证。缺数据就留空，不从播放量推断原因，不把点击或咨询当收入。

先区分新一期、未交付续跑与已交付修订，按[续跑与修订](../../../docs/life-workflow.md#续跑与修订)处理。已有正式交付先确认核验结果；明确改稿时另存新版本 ID，不覆盖原文件。同轮未交付用原 ID 恢复资料，复核来源时效和最新版文案；不用旧信号刷新日期。完整结果落盘，检查通过就停止；实际模型后端无回执时写未知，不为补数据重做成片。

交付前在本轮输入目录的 `visual-direction.md`（或已有同用途记录）留下：任务与主体、主题及理由、实际读取的技能参考和字段落点、未采用项及原因、看过的样张路径与修正、`verify` 结果。按[主题路由的验收要求](references/theme-routing.md#配音前核对)核对，记录一份即可。只通过结构检查或没有看图，不能写“视觉质量已验证”；不打主观高分代替具体发现。
