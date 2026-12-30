# 普通人的 AI 实操实验室 · 生产与分发

用 AI 工具、Skill 和开源项目帮普通人做完一件事。只从 X、Reddit 及技术论坛近 14 日公开原帖找题，不读取个人经历；一条可读原帖只入候选池，立项再核独立中文需求、竞品缺口、事实与成本，本机复现可选；没有可用社区原帖才用公开同行和热点找线索。以前的生活选题研究只作历史参考，不再按教育、收入、健康的配额找题。详见 [选题与来源记录](ai-practice-workflow.md)；Pi 如何发现技能见[技能目录](../.pi/README.md)。

日常只调用一次 `/skill:life-video-pipeline 自动选题并制作一期`，也可在同一句指定公开搜索的题材，不必先填表。主 Skill 负责调研、按公开原帖整理内容、写稿、生成两端本地素材并核验，不发布；本机实测为可选项。也可用「续跑 <选题 ID>」恢复本轮尚未交付的材料；已交付后的改稿按[续跑与修订](#续跑与修订)另存版本，历史成片不覆盖。过时或旧版未交付选题须重新过现行闸门，不仅换标题。另一个工具 Skill 仍只在明确指定执行旧的专项工具路径时使用，不作为默认第二入口。

以下为技能内部命令，以及手动排错入口：

```powershell
npm run life -- select --board input/life/topics.json
npm run life -- direction --board input/life/topics.json --id <id>
npm run life -- check --episode input/life/episode.json --board input/life/topics.json
npm run life -- layout --episode input/life/episode.json
npm run life -- storyboard --episode input/life/episode.json --out .scratch/本轮新样张目录
npm run life -- run --board input/life/topics.json --episode input/life/episode.json --config config/life.cosyvoice.example.json
npm run life -- verify --id <id>
```

## 需求输入与事实账本

本轮用 [7.0.0 选题板](../tests/life/board.creator.json)和 [2.0.0 扩展稿件](../tests/life/episode.creator.json)。`content_pillar` 记录任务、工作流、踩坑或新发现，`pillar` 继续表示应用场景。只有 `selection_brief.decision=greenlight` 才制作。`check --episode` 可单独校稿，配音前带 `--board` 复核入围资格、两端承诺、机制和例子引用、正文事实、可见证据与可选实测回执。通过会返回 `preflight_passed`，实际 `run` 重新检查。夹具通过不授予正式制作资格。

带板检查还会输出 `evidence_map`。按镜号核对画面中应出现的文字或差异（`visual_proof`）、事实（`claim_ids`）、出处（`source_urls`）和共用这些事实的图文页（`note_pages`）。例如例子镜显示门牌时，检查少掉的那个数字是否看得见，图文是否指导读者回看原文。没有引用的承接镜保留空数组。映射只表示稿件中的关联，仍需看图确认。

见 [选题与来源记录工作流](ai-practice-workflow.md)和[主 Skill 采集规范](../.pi/skills/life-video-pipeline/references/topic-research.md)。`npm run life -- sources` 给出按平台、任务和信号用途拆开的采集路线，不会自行爬取；登录不可达时回退其他公开入口。`select` 返回 `selection_brief`，把任务、可演示差异、第一步和边界一起交给写作；用 `audience_fit` 看门槛与日常场景，`source_coverage` 只汇报提交材料，不是全网采样；条目分数不是传播预测。来源、官方事实与可选测试范围分开记入内部档案；两端分享从原帖整理的方法、条件和替代步骤，不写成创作者亲历。没有本机实测时，不使用“亲测”等表述；原帖链接随交付提供。公开文案、图片和视频不加「自造」「自绘示意」「练习页」「不是软件截图」等样本制作标签，样本性质与实测范围如实留内部；不因此假称真实案例、实拍界面或亲历。孩子、健康、财务和涉及敏感数据的主题仍按风险审查，不能以 AI 工具包装绕过。

## 已确认的配音基线

生活视频固定使用下表中的配音与加速设置。未经操作者后续明确要求，不更换下列设置；不因其他本机配置、题材变化、维护或合成失败自动改配音方案。

| 项目 | 固定要求 |
| --- | --- |
| 正式入口 | `config/life.cosyvoice.example.json` → `scripts/life/tts-cosyvoice.ts {jobFile}` |
| 模型 | 本地 CosyVoice3，`FunAudioLLM/Fun-CosyVoice3-0.5B-2512`；使用项目 `.venv`，不自动更新模型 |
| 参考音 | `third_party/cosyvoice/asset/zero_shot_prompt.wav`；参考文本「希望你以后能够做的比我还好呦。」 |
| 合成速率 | `speed=1.05`，由生活适配器明确固定，不随旧工具流程的语速配置改变 |
| 合成方式 | 一次中文批量任务，只加载一次模型；按新音频重算字幕与画面，不对旧成片整体加速 |
| 本机推理 | 低内存初始化、mmap 半精度直接搬运、参考音缓存；开启 cuDNN、动态内存 TensorRT、1024 token CUDA Graph、非流式批量缓存与独立声学流，保留 `CUDA_MODULE_LOADING=LAZY`、`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1` |
| 资源记录与显存检查 | 2026-12-11 按操作者要求取消 Windows 可提交内存门槛；加载前内存快照只记入回执，采样失败不拦截。保留独立显存检查，实际加载或分配失败如实报告，不自动修改分页文件或切换配音引擎 |

共同提示前缀为 `You are a helpful assistant. `（保留末尾空格），再接对应指令和 `<|endofprompt|>`：

- 中文：`请用自然、轻快的日常聊天语气，稍快的语速说话，重音清楚，避免播音腔。`

按实际生成的音频确定语速和时长，给数字、单位和复杂内容留出理解时间。自然程度由操作者试听判断。

资源边界和复测命令见 [CosyVoice3 本机配置](cosyvoice-performance.md)。TensorRT 计划不可用时记录原因并沿用同一模型的 PyTorch 声学计算；实际后端以 `tts_result.json` 为准，不能把已回退的运行计为 TensorRT 通过。

缺模型或合成失败须报告实际阻塞，不自动切回桌面语音。`config/life.windows.example.json` 与 `tts-windows.ps1` 仅保留为回归测试、排错或操作者明确要求的兼容入口；不能被其他本机配置自动选为正式配音。

## 中文成片

自动选题时，`sources`、`select` 提供最近八条可读的本地导出，`shortlist[].topic_overlap` 提示相同选题键、任务、判断条件或第一步。先核对近义改写和同题修订，记录本期改变的判断、做法及依据。导出记录不算发布记录，不影响证据门槛和候选排序。开稿前把 `direction` 返回的近四期开头和已有封面并排看，记录这次由什么对象、什么动作带出答案。首两镜交付一次有用判断。中段用同一任务的细节或例外推进，没有新信息就删。看缩小的静态分镜时，遮住字幕仍应能指出发生了什么变化。若换个工具名就像上期，重选切入点或改构图。连续对照同一细节时保持取景稳定，不强制轮换风格。

需要演示真实可见的状态变化时，按[同一取景对照](../.pi/skills/life-video-pipeline/references/visual-recipes.md#用同一取景展示变化)提供两张同尺寸、同取景的 PNG。视频随语句揭示终图，静态分镜与封面采用终图。复核图像来源、变化前后和缩略图可读性，保留原有静态检查范围。

每期先按[选题与主题路由](../.pi/skills/life-video-pipeline/references/theme-routing.md)选择视觉方向：文件操作可用 clean，文字核对用 editorial，数字整理用 dashboard，创作用 creative，入门步骤用 friendly；以本期任务和阅读难点决定，不由工具名称或 AI 标签决定。主 Skill 自行读取 OpenMotion、motion-design-skill，以及适用且许可满足时的 onetake，分别落实主题、焦点与承接。选择理由、实际参考及镜头字段记入本轮 `visual-direction.md` 或已有设计记录，配音前对照样张核对；主题名称不是新增渲染预设。

用[任务分镜和本地动效](../.pi/skills/life-video-pipeline/references/motion-design.md)及[逐镜编写画面](../.pi/skills/life-video-pipeline/references/visual-recipes.md#逐镜编写画面)。新一期由主技能根据 `shot_brief` 编写 `visual.canvas`，省略 `video_look`。按任务拆成 4–12 镜，开头与结尾各一镜，中段可以先演示再解释，允许交叉讲解。画面按本期图层构图，`cue`、`from` 控制按句显示或位移。`check` 中的 `direction.repeats_composition_of` 提示近四期内整片图层结构与运动相同的稿件，忽略颜色、文案和图片内容。仍须复核视觉近似。`run` 与 `preview` 共用同一个渲染器。已有面板稿可照常渲染。特别是结果镜之后，机制镜仍要展示参与判断的文字、单位或文件，避免再切回无信息的图标。目标是观众看得出哪一处改变了，而不是每一层都在动。让强调落在决定下一步的可见那一行；口播解释条件和行动，别同时在说明区把它完整再念一遍。画质、排版或工具界面需要看清具体细节时，可在独立图片层引用经过哈希核验的[同尺度本地 PNG 裁片](../.pi/skills/life-video-pipeline/references/visual-recipes.md#需要看见真实差异时用本地证据裁片)；样张和视频共用该画面。`storyboard` 使用交付用的版式和字体，在配音前输出抖音停稳分镜 PNG（含每镜最长字幕），以及 `小红书/` 下的五页 JPG 和一张备选封面。预览目录须为项目内的新目录。

`layout` 和成图共用已选主题与断行。第二页的 `comparison_layout` 标出左右双栏或上下对照。打开 `storyboard` 返回的 `overview.muted`（去字幕分镜.png）看每格 360 像素宽的主体区，检查只看画面能否判断下一步。`overview.note`（图文总览.png）并排显示五页与备选首图。两份总览仅供内部查看。逐镜原图用于检查最长字幕、安全区和小字。旧稿缺图文时只生成视频分镜和对应总览。

比较小红书两张封面并在稿件锁定 `xhs_cards[0].cover_layout`。常见选择包括并列对照、档案、字体海报和接触表；旧稿的两种布局仍支持。开稿前用 `life direction --board <topics.json> --id <ID>` 取两端开头备选、`hooks.writing_brief` 和最近四条生产记录。旧稿若暂缺 `xhs_cards`，仍可查看抖音样张。详见[图文样张检查](../.pi/skills/life-video-pipeline/references/image-note.md#配音前看五页样张)。

- 使用仓库现有 Node.js、含 `drawtext` 的 FFmpeg、FFprobe、项目字体和上述已确认配音配置。
- 可信本地 TTS 适配器支持两种调用：参数单独传入 `{language}`、UTF-8 `{textFile}` 与 `{output}`，或只传一个 `{jobFile}` 批量合成；不能混用或重复占位符。批量 JSON 为 `{schema_version:"1.0.0", language, segments:[{id,text,output}]}`，适配器必须逐项生成 PCM WAV，缺失、静音或超长仍会阻断。配置不是外部稿件，不能来自不可信内容，也不把旁白拼入命令。
- 抖音为 1080×1920（9:16）中文 H.264/AAC 视频，继续使用[手机安全区](life-mobile-layout.md)；小红书为独立的 1080×1440（3:4）五页 JPG 图文。只复用主题、事实与视觉语言，不复用成片。见[调研与落地](life-platform-formats.md)。

    output/YYYY-MM-DD/<id>/抖音/成片.mp4
    output/YYYY-MM-DD/<id>/抖音/封面.jpg
    output/YYYY-MM-DD/<id>/抖音/发布素材.md
    output/YYYY-MM-DD/<id>/小红书/01-封面.jpg ... 05-行动.jpg
    output/YYYY-MM-DD/<id>/小红书/笔记.md

life verify 按日期定位并校验 8.0.0 本地回执（含抖音封面），并继续支持无封面的 7.0.0 回执；更早版本保持原样。未交付旧稿需按现行规则补齐来源记录和五页图文；本机实测仅在确实做过时记录，不重置原始证据时间。preview 同样出两种格式但不可登记。

内部 `selection.json` 在 `production.scenes` 保存上面的画面和出处对应关系，`cues` 为逐句时间。起止毫秒与 SRT 共用视频帧边界，`spoken_ms` 来自原始 WAV，差值来自补到完整帧。收到 CosyVoice3 的批量回执后，渲染器核对逐句 ID、路径和数量，在清理临时作业前把模型、后端、计数和资源摘要写入 `production.voice`。回执不匹配会中止本轮导出。无回执的通用音频提供方不填此字段。

## 发布与复盘

常规制作由主技能自行选题、改稿、看样张和选封面，遇到 `review_queue` 跳过并继续选题。`verify` 一次核对两端路径、文件清单与 SHA-256。成功返回 `verified_export_not_published`，按 `public_files` 两组项目相对路径交付，无需人工确认。`source_url` 给出已有的社区原帖或同行原作链接。旧回执缺少原帖字段时查内部来源。`files` 包括内部证据，`delivery_sha256` 对应整套文件哈希。失败时按原因修复或报告缺口，不能以确认代替校验。平台声明和历史记录见[经营手册](creator-business.md)。工具不登录、发布或连接账号。

发布后可使用 [发布数据复盘](life-metrics.md) 追加真实数据快照，并生成按平台、内容支柱与观察时长分组的报告。第 7 天千赞达标单独按平台统计，同时观察收藏和关注转化；没有实际观测就不下结论。数据只保存在本机 `input/life/metrics/`，不会改动正式交付回执。

## 生产核验与恢复

- 对照[选题角度](../.pi/skills/life-video-pipeline/references/topic-research.md#比较选题角度)比较是否少一次返工、结果是否看得见。独立中文需求按来源、页面、渠道和摘录去重。保留原文、时间、缺口与淘汰原因。已有正文时回读记录，避免重复抓取。
- 先按[公开字段预检](../.pi/skills/life-video-pipeline/references/editorial.md#公开表达与内部证据)检查两端文案、旁白、画面字（含内容面板）和五页卡片，再用 `life check` 查稿件（`visual_notes` 提示哪些主镜缺可读证据，不阻断旧稿）、`life layout` 展开实际字幕行和图文断行。用 `life storyboard` 在配音前检查抖音各镜和小红书各页的主体、可读性和具体例子。填完两端再制作；主技能还要核对语义和实际画面。视频预览仅用于明确预览或排错。
- `run` 成功后按[交付规范](../.pi/skills/life-video-pipeline/references/distribution.md)验收一次：已有完整解码证据，再做 `verify` 哈希核验，读两端文案、看五张实际 JPG；无变化或疑点就停止。不为补元数据重跑成功的配音，模型真实后端如未留存就记未知。
- `selection.json` 中的 `production` 保存时长、音频峰值和逐镜帧范围，起始帧计入，结束帧不计入。`beats_seconds` 为镜内计划节拍，具体图层可能另有限时。全片解码同时检查持续至少 0.10 秒且 99% 近黑的片段、成片峰值是否高于 −55 dB。检查不能证明内容易懂。新模板首次完整验收，复杂镜头抽看开头、关键动作、遮挡及结果停留，普通期保留静态排版复核。
- 交付核验通过即视为本轮中间产物的清理授权：每期 `verify` 成功后删除本轮 `.scratch/life/<id>` 残留、`preview` 的 `.scratch/life-preview`、`storyboard --out` 样张目录及临时抓取/中间 JSON、HTML、抽帧等，保留 `output/` 正式产物与 `.life/<id>/` 回执、`input/life/<id>/` 内部存档；需长期留存的样张或回执先归档再删。正式素材、模型、字体、TensorRT 引擎及归属不明文件不在清理范围；其他仍在进行的 run 的 `.scratch` 不动。历史执行记录可在 Git 历史查看，不作为现行操作步骤。

### 续跑与修订

- **新一期：** 重新走公开选题、原帖整理和 `select → direction → check → layout → storyboard → run → verify`；维护工作流不触发这条生产链。
- **同轮未交付续跑：** 用原 ID 恢复最新版板、稿件、证据与作业状态，先确认旧进程是否退出。复核来源时效；缺什么补什么，不用旧信号刷新日期。过时或旧版材料重新过现行闸门。
- **已有交付且没有修改：** 确认当前文件未变且已有有效核验记录；没有可用记录或有变动疑点时才执行一次 `verify`。不重做成功的配音、渲染或调研。
- **明确要求修订：** 先列原 ID、改动字段与未改范围，在未占用的新版本 ID（如 `<id>-r2`）及独立输入目录中改稿，板和稿件的 ID 同步，入口变动同步 `entry`；不直接编辑已哈希的交付文件或收据。保留父版本和修改记录，不覆盖原交付。
- **修订证据复用：** 任务、事实、测试条件未变且来源仍有效时，继续引用原研究、实践回执路径和哈希，保留 `published_at`、`observed_at`、`tested_at`，不伪装成新选题。事实、输入条件或方法变化才补相应核验；时效不合格须补当前证据，不能只改时间。制作入口仍会重新检查选题和回执。
- **修订制作范围：** 改稿先做公开字段预检、`check` 和 `layout`。当前 CLI 没有仅重渲染画面或复用既有音频的入口；只改画面文字也可能再次合成。需要新素材时仍用固定配置执行一次正式批量任务并验收，不临时更换适配器、伪造实测回执或手工替换成片来绕过。仅维护规则或检查已有文件时不执行 `run`。

## 验证

`npm run test:life` 包含[按题构图的端到端测试](../tests/life/canvas.test.ts)，检查镜头顺序、可见证据、画布边界以及预览中的图层动作。`npm run test:life:variety` 用不同任务的旧稿检查原有画面的兼容性。

`npm run test:life:design` 从完整稿件经过 CLI 检查、真实排版与双平台静态渲染，并用 PCM 夹具走正式视频渲染器。它覆盖内容面板长行、高亮行号、未知字段、公开文字、事实约束和旧样张防覆盖，也逐字节核对选中的备选封面及其余四页能否按样张交付。命令、退出码、日志、PNG、JPG 和 MP4 留在 `.scratch/life-design-e2e-*/`。

`npm run test:life` 运行选题、中文编辑、按日期交付、抖音视频与小红书五图、内部字幕、真实 CLI 预览渲染、同日多期、旧目录防覆盖、哈希篡改/路径映射阻断、文件冲突回滚和本地交付回归。CLI 预览使用短音调夹具，只证明导出链路，不证明正式配音质量。`npm run test:life:media` 需要含 `drawtext` 的 FFmpeg；使用可移植 PCM 夹具。测试音频只用于真实渲染、批量与逐句接口、封面尺寸、缺失及静音输出检查，不作为正式发布建议。`npm run test:voice` 用小型真实 Qwen2 检查低内存初始化、严格权重加载与推理一致性；这些夹具不证明正式配音的自然程度。

### 文案改稿和检查（前 3 秒 · 标题封面 · 单爽点删废话）

已整合 [xiaohongshu-skills](../.pi/reference-library/xiaohongshu-skills/SKILL.md) 的标题、封面、前 3 秒强钩子、单爽点去废话与五页滑屏流工艺：`life direction` 会在 `hooks.writing_brief` 中同时下发 `single_payoff`、`first_3s_gate`、`title_cover_gate` 与 `edit_pass.cut_fluff`；`life check` 的 `writing.issues` 新增对报幕垫词（`filler_throat_clearing`）、多卖点堆砌（`multi_payoff_bloat`）、首句超 3 秒窗口（`opening_too_slow`）、封面大字过长（`cover_headline_too_long`）和标题封面完全复读（`title_cover_duplicate`）的精炼提醒。

主 Skill 先确定分享或踩坑主线：分享先工具与用途、再痛点、后深入；踩坑先点坑、再办法、后原因与验证。按这条主线写口播，再独立写完整的抖音介绍和小红书可查笔记，按[项目文案规范](../.pi/skills/life-video-pipeline/references/editorial.md)写好五页图文。每次写稿和改稿，主技能都按 [Humanizer 回读](../.pi/skills/life-video-pipeline/references/editorial.md#humanizer-回读)处理本次公开文字。`life direction` 提供两份本地参考路径和改稿提示，实际改写由主技能完成。`life check` 输出 `writing.issues`（字段、原因、修改建议）；出现 `revise_writing` 时，`run` 和 `preview` 不会开始配音。标题词或事实可以跨平台共用，机器阻止可识别的套话、作者经历或核验叙事、正文近似复用及整段搬旁白等问题。文本好不好、事实真不真，仍要对照稿子和证据判断。
