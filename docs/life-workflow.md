# 普通人生活研究所 · 生产与分发

方法来源与案例拆解见 [选题研究](life-topic-research-study.md)；Pi 如何发现技能、如何分离只读参考见 [技能目录说明](../.pi/README.md)。

面向 25–45 岁职场人与年轻家庭：把生活中一个真实问题讲明白。默认不是软件介绍，不需要源码、实测录屏或真人出镜。旧工具流程见 [旧生产工作流](production-workflow.md)，仅在明确指定工具实测时用。

| 栏目 | 初始权重 | 先做什么 | 停止自动交付的例子 |
| --- | ---: | --- | --- |
| 财富与职场 | 30% | 单位价格、订阅成本、普通人工作习惯 | 投资标的、收益预测、个性化财务决策 |
| 健康与生活 | 25% | 用公共卫生资料解释常见生活现象 | 诊断、治疗、用药或夸大因果 |
| 孩子与家庭教育 | 25% | 非诊断的习惯与沟通情境 | 儿童心理个案、隐私、保证成绩 |
| 人性与社会观察 | 20% | 消费决策、沟通方式、家庭安排 | 真实人物的主观归因、违法建议 |

[首批 20 个选题备忘](life-topic-backlog.md)是待验证的备选，不是已经发现的热榜；可以从这里开始调研。

日常只调用一次 `/skill:life-video-pipeline 自动选题，制作一期抖音、小红书、YouTube Shorts`。主技能自行收集信息、写入本轮两份 JSON、使用已确认的配音基线并执行到核验；未要求发布时止于日期目录中的本地视频和发布素材。也可写「续跑 <选题 ID>」复用已留下的材料。

以下为技能内部命令，以及手动排错入口：

```powershell
npm run life -- select --board input/life/topics.json
npm run life -- check --episode input/life/episode.json
npm run life -- run --board input/life/topics.json --episode input/life/episode.json --config config/life.cosyvoice.example.json
npm run life -- verify --id <id>
```

## 需求输入与事实账本

1. 由主技能读取[需求研究参考](../.pi/skills/life-video-pipeline/references/topic-research.md)调研。可用 [抖音官方热点](https://www.douyin.com/share/billboard)、经授权的官方 API、小红书站内创作灵感与真实搜索、YouTube 本地市场或自己的 Studio；公开聚合与舆情用于旁证。默认没有联网采集守护进程，也不需要进入私人后台。来源取不到就保留未知，不补造数据。示例 [需求输入形状](../tests/life/board.example.json) 是离线夹具；固定时间戳会过期，不要重置时间冒充新观测。夹具只走 `life preview` / `life verify-preview`，只写 `.scratch/life-preview`，无法通过正式交付入口登记麦田。
2. 每条留 `id`、栏目、受众、任务结论、画面形式和观察。同一原发、榜单镜像和重复页面不得算多份证据。事件/季节/常青证据按实际信号分别最多使用 48 小时/7 天/90 天；重开网页不刷新。需两个独立需求信号，至少一个具体问题或决策，以及两条可追溯的竞品对照。保留真发布历史，同一内容的多平台记录不重复计数；栏目权重只用于同分，并不保证 30/25/25/20 机械排期。
3. 由主技能读取[双语编辑参考](../.pi/skills/life-video-pipeline/references/editorial.md)写稿。结构样本见 [单位价格示例](../tests/life-editorial/unit-price.json)。中英文应独立自然、使用相同事实 ID；文案分别服务抖音、小红书和 YouTube。程序会核对证据字段、重复、事实 ID 覆盖和部分高风险信号，不能证明一手身份、文字含义、翻译或医学结论；撰稿者必须真实打开并核对出处和对外文案。需要人工复核的条目不会导出，不提供脚本自批或通过改标签绕过检查的路径。
4. 首批 21 条可把财富职场、健康生活、孩子教育各做 7 条，独立于平时四栏目初始权重。保持近似时长、制作质量、发布时段。第 1/3/7 天同平台对比背后的实际分母和指标，成熟后再测试 70/20/10；没有足够数据不自动下结论。

## 已确认的配音基线

2026-12-04 操作者确认采用 `oats-unit-price-20261204-voice-v2` 的方案，随后明确将 `speed` 从 `1.08` 调整为 `1.05`，作为后续生活视频制作基线。同日按操作者的本机深度优化要求启用下表加速设置，引擎、模型、参考音、语速与风格指令沿用已确认方案。未经操作者后续明确要求，不更换下列设置；不因其他本机配置、题材变化、维护或合成失败自动改配音方案。

| 项目 | 固定要求 |
| --- | --- |
| 正式入口 | `config/life.cosyvoice.example.json` → `scripts/life/tts-cosyvoice.ts {jobFile}` |
| 模型 | 本地 CosyVoice3，`FunAudioLLM/Fun-CosyVoice3-0.5B-2512`；使用项目 `.venv`，不自动更新模型 |
| 参考音 | `third_party/cosyvoice/asset/zero_shot_prompt.wav`；参考文本「希望你以后能够做的比我还好呦。」 |
| 合成速率 | `speed=1.05`，由生活适配器明确固定，不随旧工具流程的语速配置改变 |
| 合成方式 | 中英文独立批量任务，每种语言只加载一次模型；按新音频重算字幕与画面，不对旧成片整体加速 |
| 本机推理 | 低内存初始化、mmap 半精度直接搬运、参考音缓存；开启 cuDNN、动态内存 TensorRT、1024 token CUDA Graph、非流式批量缓存与独立声学流，保留 `CUDA_MODULE_LOADING=LAZY`、`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1` |
| 资源检查 | CUDA 加载前检查 Windows 可提交内存，`minimum_commit_mib=8192`；不足则明确失败，不自动修改分页文件或切换配音引擎 |

共同提示前缀为 `You are a helpful assistant. `（保留末尾空格），再接对应指令和 `<|endofprompt|>`：

- 中文：`请用自然、轻快的日常聊天语气，稍快的语速说话，重音清楚，避免播音腔。`
- 英文：`Speak English naturally in a warm, lively conversational voice, at a brisk but clear pace.`

已有 `speed=1.08` 确认版中文 140 个汉字、29.7 秒，约 283 字/分；英文 90 词、27.0 秒，约 200 词/分，均按包含停顿的成片总时长计算。这些是历史实测参照，不是 `speed=1.05` 的测量结果，也不是所有稿件的固定时长或自动调参阈值；调整后的语速以新生成音频的实际测量为准。数字、单位和复杂内容保留理解时间。主观听感以操作者本次确认及后续反馈为准，自动检查不判定自然程度。

本次对照、资源边界和复测命令见 [CosyVoice3 本机优化记录](cosyvoice-performance.md)。TensorRT 计划不可用时记录原因并沿用同一模型的 PyTorch 声学计算；实际后端以 `tts_result.json` 为准，不能把已回退的运行计为 TensorRT 通过。

缺模型或合成失败须报告实际阻塞，不自动切回桌面语音。`config/life.windows.example.json` 与 `tts-windows.ps1` 仅保留为回归测试、排错或操作者明确要求的兼容入口；不能被其他本机配置自动选为正式配音。

## 双语成片

### 为什么让 AI 编分镜，让本地程序做关键画面

[YouTube 的 Shorts 创作者案例](https://blog.youtube/creator-and-artist-stories/youtube-shorts-deep-dive/)用一个完整小故事兑现开场；[TikTok Creative Codes](https://ads.tiktok.com/business/en-US/creative-codes)的钩子、主体与收束可参考，但它是广告创作建议，不是抖音自然流量规则。这里采用五个叙事节拍和可见物件回扣。选题板中的“第一帧”和“揭晓”应能画成两张不同的图，动画只用来说明中间发生了什么。

| 路线 | 适用 | 当前取舍 |
| --- | --- | --- |
| AI 写镜头与图解，本地原生动效 | 比较、演算、生活流程，需要精确文字与重复渲染 | 默认启用；同一镜头的图层时钟跨字幕延续，两个语种按本地实际语音计时 |
| 图像分层再做 2.5D | 需要特定原创场景、能保住主体一致性 | 可作为未来资产扩展；先定统一构图、材质与调色，不把合成图当实拍 |
| 生成式视频短镜头 | 情绪或场景氛围，允许不确定运动 | 不纳入默认链路；参考[分镜式提示指南](https://developers.openai.com/cookbook/examples/sora/sora2_prompting_guide)的一个主体动作、一个机位变化。外部服务、授权和费用需另行确定；不让生成模型写价格、字幕或凭证 |

- 使用仓库现有 Node.js、含 `drawtext` 的 FFmpeg、FFprobe、项目字体和上述已确认配音配置。
- 可信本地 TTS 适配器支持两种调用：参数单独传入 `{language}`、UTF-8 `{textFile}` 与 `{output}`，或只传一个 `{jobFile}` 批量合成；不能混用或重复占位符。批量 JSON 为 `{schema_version:"1.0.0", language, segments:[{id,text,output}]}`，适配器必须逐项生成 PCM WAV，缺失、静音或超长仍会阻断。配置不是外部稿件，不能来自不可信内容，也不把旁白拼入命令。
- 画面以短故事、对照、解释、步骤、收束五种镜头布局表现原创物件动作；不调用外部图像、视频服务，不下载竞品素材。自动输出两支竖屏 H.264/AAC 成片、两份按语音测量时间的 SRT，以及抖音 4:3、小红书 3:4、麦田兼容的 YouTube 16:9 和独立 YouTube Shorts 9:16 封面。竖封面不混入麦田工程，上传或选择首镜头帧以账号实际 Studio 选项为准。声学检测不能证明语音自然或每字音准，尤其是产品名、数字和单位。
- 正式交付直接平铺到 `output/YYYY-MM-DD/`，日期取制作开始时本机当前日历日期。中英文 MP4、SRT、对应发布文案和三平台封面都在这一层，文件名带选题 ID，支持同日多期。最小选题证据、稿件、原生交接配置和哈希凭证收在 `.life/<id>/`；不再嵌套生活栏目、选题、中英文工程目录。成片和创作素材不写入 Git。已有同 ID 成片或同名文件不会覆盖，导出失败会撤回本次新增文件。

```text
output/YYYY-MM-DD/
  <id>-中文.mp4
  <id>-英文.mp4
  <id>-中文.srt
  <id>-英文.srt
  <id>-中文-发布素材.md        # 抖音、小红书各自的标题、正文、话题
  <id>-英文-发布素材.md        # YouTube 标题、简介、标签
  <id>-抖音封面.png
  <id>-小红书封面.png
  <id>-YouTube封面.jpg         # 麦田兼容的 16:9
  <id>-YouTube-Shorts竖封面.jpg # 9:16，供本人在 Studio 选用
  .life/<id>/                 # 内部证据、交接配置与 receipt.json
```

`life verify --id <id>` 自动查找日期目录，逐项检查映射、完整性和哈希；仍支持读取原 `output/life/<id>/` 的历史交付。同一 ID 出现多份时停止并要求核对。预览也按日期平铺，但只写 `.scratch/life-preview/YYYY-MM-DD/`，不能通过正式核验或登记入口。

## 麦田交接

上游：[mdldm-maitian](https://github.com/CzzzzzzJ/mdldm-maitian)，参考接口代码提交 [a582a48](https://github.com/CzzzzzzJ/mdldm-maitian/commit/a582a48663463d9bf78211afdc3245f3a80ae2da)。复用其本地发布工程、分发计划和统计关系，没有复制、安装或修改任何 Chrome 插件。

| 日期目录中的文件 | 发布语言 | 平台 |
| --- | --- | --- |
| `<id>-中文.mp4`、`<id>-中文.srt`、`<id>-中文-发布素材.md` | 中文 | 抖音、小红书 |
| `<id>-英文.mp4`、`<id>-英文.srt`、`<id>-英文-发布素材.md` | 英语 | YouTube Shorts |

日常交付以这些平铺文件为准。需要麦田交接时，程序从已核验文件在项目内临时重建 `<id>-zh` 和 `<id>-en` 两个原生工程，保留独立视频、SRT、封面、发布素材和 `publish.json`，使用后清理临时目录。生产不设置 `schedule`，不调用 `hub run`，也不登录、上传、安装扩展或发送飞书通知。

确认麦田已安装、官方扩展可用，且已经准备好位于麦田 `rootPath` 中的独立工作目录以后，才在操作者的电脑执行：

```powershell
npm run life -- maitian-check --id <id> --maitian-root <信任的麦田本地安装目录>
npm run life -- maitian-plan --id <id> --maitian-root <同一目录> --inbox <麦田发布根或其子目录>
npm run life -- feedback --id <id> --db <麦田目录>/data/hub.db
```

`maitian-check` 临时重建两个原生工程并调用上游本地校验器。扩展或 schema 未安装时应明确失败。`maitian-plan` 把重建的发布工作副本复制到麦田目录，再显式登记两个**未排期**的工程（麦田回写不会改动原始交付），不打开浏览器。不要把登记、上传通过或回执未确认写作已发布。上线由操作者在麦田侧对其工作副本运行 `node src/hub.mjs run <中文工程> --only douyin,xhs` 或 `node src/hub.mjs run <英文工程> --only youtube`：抖音、小红书填好后由本人点击最后一步；YouTube 的 `hub run` 可能提交，不用该命令做预览。处理登录、验证码和平台规定走各平台正常授权流程。

`feedback` 只读麦田 SQLite，按中英文工程 ID 汇总平台状态/链接和 (已有的) 日级播放、赞评、收藏与分享。麦田负责浏览器端分发、定时、采集与通知；本仓库不擅自启动后台。无字段不等于零；完播、搜索流量、关注转化如未由平台提供，不从其他指标推算。YouTube 分析隔开普通播放、Engaged views 和 Stayed to watch；后两项需要 Studio 实际导出，不假设麦田已经采集。

## 验证

`npm run test:life` 运行选题、双语编辑、日期平铺交付、同日多期、旧目录兼容、哈希篡改/路径映射阻断、文件冲突回滚和原生发布工程重建回归。`npm run test:life:media` 需要含 `drawtext` 的 FFmpeg；Windows 使用已安装的英文 System.Speech，其他系统还需要 FFmpeg 的 `libflite`。测试声音只用于真实渲染、批量与逐句接口、封面尺寸、缺失及静音输出检查，不作为正式发布建议。`npm run test:voice` 用小型真实 Qwen2 检查低内存初始化、严格权重加载与推理一致性；这些夹具不证明正式配音的自然程度。
