---
name: life-video-pipeline
description: 从近期公开原帖比较普通人能照做的任务，按可见结果设计开场与动效，核对官方条件与事实边界。本机测试可选。一次制作抖音中文视频与小红书原生图文，只导出本地素材，不发布。
---

# 普通人的 AI 实操

仓库根目录运行 `/skill:life-video-pipeline 自动选题并制作一期`。自行写文件、执行各步并交付，不让用户填板或调用第二个技能。指定题材只缩小公开搜索范围；只选题、只写稿、预览与续跑按明确范围做。仅维护工作流时不启动新一期。明确要求同时重做的，保留原交付，按修订流程另存。

**默认制作方法：先定观众要看懂的东西，再定封面与动效。** 用 `life direction` 取近期已交付组合与两端开头候选，再读[选题与主题路由](references/theme-routing.md)，由主技能使用 OpenMotion、motion-design-skill，以及适用且许可满足时的 onetake，把主题、焦点与镜头承接落实到字段。再读[五种画面配方和返修表](references/visual-recipes.md)，复制适用的 `visual`，不统一套科技风或固定五镜顺序。开头、机制与例子镜必须让观众读到正在处理的文字、数字、条件或结果，不能只放小图标加口播。`bridge` 只记承接意图，不会执行缩放、点击或拖动；缺少必要画面能力就改成当前能准确表达的任务，不以想象的效果交差。

**先比较观众为什么会停下来。** 从本轮线索中[比较选题角度](references/topic-research.md#比较选题角度)，一条原帖也能提出不同做法。优先选能在前两镜让观众亲眼判断、看完能避免返工的任务。把入选和放弃的理由记入设计记录。写稿按[本期带走什么](references/editorial.md#本期带走什么)：给全做法，画面展示判断依据，结尾留一条换个例子仍能用的规则；有真实相邻问题就记作后续候选。千赞是发出后的目标，不是制作承诺或入选分数。

仅改稿或做配音前设计时，从第 2 步开始。已有需求板才同步其中变动的 `entry`；没有板就记为设计稿，不为预览补造选题证据。正式制作前必须补齐并核验需求板。

1. **选一个任务。** 读[公开选题与内部取证](references/topic-research.md)，用 `npm run life -- sources` 查公开社区。先在近 14 日公开原帖找新工具、好用小技巧或意外踩坑；一条可读原帖即可进入选题，不要求本机复现、独立中文原问或另一个同题内容。记录来源、帖子条件、实际报告和官方工具条件；将帖子信息整理成观众能照着理解的方法，不照搬表达。实测可选：没有实测时明确只依据公开来源，不写成亲测；确实做过本机测试时才写实测回执，用 `npm run life -- practice-proof --receipt input/life/practice/<id>.json` 得哈希。个人经历不入选题，热榜不作原帖证据。按[需求板夹具](../../../tests/life/board.example.json)写 `topics.json`。执行 `npm run life -- select --board <topics.json>`；只做 shortlist，人工复核候选不出片。社区没有可用原帖时才看公开同行内容；一条可读的近期原作即可作为备用选题依据，热点和第二个独立需求来源可选。记录已读来源与淘汰原因，只补事实缺口。
2. **选画面语法与开头，按分享或踩坑主线写稿。** 有入围板时运行 `npm run life -- direction --board <topics.json> --id <ID>`，用每端两种开头思路拟两套候选：具体到任务对象、自带一个可检验的回报，不照抄命令返回的说明文字。只采用已有证据支持的思路；将实际采用的两个 ID 写入 `hook_lenses`（未采用建议则省略）。拿最近四期的开场、主体和主要动作做对照。若换掉工具名仍像上一期，回到任务改第一幅画和观众要做的判断。按[镜头承接](references/motion-design.md#让画面推进任务)安排变化，保留有用的同位对照。用样张里的 `direction.videoLook` / `noteCover` 确定后，将这两个值分别写回 `video_look` 与 `xhs_cards[0].cover_layout` 锁定，静态样张和最终交付用同一选择。 按[主题路由](references/theme-routing.md)先记录任务、主主题、选择理由及技能的实际用途，再读[文案](references/editorial.md)、[分镜与动效](references/motion-design.md)、[五页图文](references/image-note.md)，按[现有技能分工](references/skill-routing.md)只加载所需章节，参照[截图识字夹具](../../../tests/life-editorial/screenshot-ocr.json)写新一期 `episode.json`。按文案中的「从观众的问题推进」先定受众、一个可兑现承诺和必要前提，写两种开头择优，检查标题到例子是否兑现；[创作者经验取舍](references/creator-writing-research.md)只在需要追溯时读。先在内部记录主线：分享按工具与用途 → 痛点 → 深入用法，踩坑按具体坑 → 解决办法 → 必要原因与验证。抖音首句介绍工具或点坑，首屏展示具体用途或关键办法，前两镜给实用回报；小红书首图交代工具或坑、第二页给痛点对照或解决办法、第四页给例子。两端发布正文按同一主线独立写全背景与方法，不只补充视频，不靠图片补前提。用同一个任务的明确按钮、文件或照片展示变化。照片画质、排版或界面细节会改变判断时，用[同尺度本地裁片](references/visual-recipes.md#需要看见真实差异时用本地证据裁片)展示区别，不用「清晰／模糊」两个标签代替看得见的差别。文案不讲原帖作者经历、核验过程或个人亲历，不照搬他人表达、画面或素材。公开材料不加「自造」「自绘示意」「练习页」等制作标签；样本来源与实测范围留内部，不假称实拍或真实经历。两端各写，机制共用选题锚点支持的事实，行动保留第一步与不适用边界。
3. **检查稿件再合成。** 先按[逻辑与双平台复核](references/editorial.md#配音前的逻辑与双平台复核)检查四份稿的顺序、术语、步骤承接和事实一致性，再按[公开字段预检](references/editorial.md#公开表达与内部证据)逐项读公开文字（含 `panels.title/lines`），再执行 `npm run life -- check --episode <episode.json>`，修改错误；同步任何变动的 `entry`。执行 `npm run life -- layout --episode <episode.json>`，把两端真实断行落盘并看一遍。随后执行 `npm run life -- storyboard --episode <episode.json> --out <本轮新样张目录>`，按配方的[合成前检查](references/visual-recipes.md#合成前一次检查)查看每镜 PNG（同时看 `check` 是否提示 `repeats_opening_of`，如重复则从不同痛点重写），再按[图文规则](references/image-note.md#配音前看五页样张)查看五页 JPG、比较两版封面并记录选择。把本期分镜缩到手机宽度，遮住字幕，确认关键变化能直接看懂。若相邻几镜只换了字，合并或改用具体对象和状态，再看改过的样张。两项都不启动配音；静态样张只检查排版，不做连续运动或节奏审片。制作只用[已确认的 CosyVoice3 基线](../../../docs/life-workflow.md#已确认的配音基线)；缺工具或模型就留下可用稿件，不换引擎、语速或参考音。
4. **制作、核验、交付。** 执行 `npm run life -- run --board <topics.json> --episode <episode.json> --config config/life.cosyvoice.example.json`，再执行 `npm run life -- verify --id <ID>`。抖音 9:16 中文 MP4 + 独立封面 JPG + 发布素材，小红书独立 3:4 五张 JPG + 笔记。正常动效、字幕与手机安全区由本地渲染器负责，不启动连续运动或节奏审片。只有排错或明确预览时走 `preview → verify-preview`。见[交付与内部归档](references/distribution.md)：确认 `verified_export_not_published` 后给两个公开文件组，原帖链接另附；只提供本地文件，不登录、上传、排期或发帖。发布后如操作者提供真实数据，按[发布数据复盘](../../../docs/life-metrics.md)追加快照；仅作为同平台相近内容的次级反馈，不据小样本追逐爆款。

先区分新一期、未交付续跑与已交付修订，按[续跑与修订](../../../docs/life-workflow.md#续跑与修订)处理。已有正式交付先确认核验结果；明确改稿时另存新版本 ID，不覆盖原文件。同轮未交付用原 ID 恢复资料，复核来源时效和最新版文案；不用旧信号刷新日期。完整结果落盘，检查通过就停止；实际模型后端无回执时写未知，不为补数据重做成片。

交付前在本轮输入目录的 `visual-direction.md`（或已有同用途记录）留下：任务与主体、主题及理由、实际读取的技能参考和字段落点、未采用项及原因、看过的样张路径与修正、`verify` 结果。按[主题路由的验收要求](references/theme-routing.md#配音前核对)核对，记录一份即可。只通过结构检查或没有看图，不能写“视觉质量已验证”；不打主观高分代替具体发现。
