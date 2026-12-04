# 普通人生活研究所 · 生产与分发

面向 25–45 岁职场人与年轻家庭：把生活中一个真实问题讲明白。默认不是软件介绍，不需要源码、实测录屏或真人出镜。旧工具流程见 [旧生产工作流](production-workflow.md)，仅在明确指定工具实测时用。

| 栏目 | 初始权重 | 先做什么 | 停止自动交付的例子 |
| --- | ---: | --- | --- |
| 财富与职场 | 30% | 单位价格、订阅成本、普通人工作习惯 | 投资标的、收益预测、个性化财务决策 |
| 健康与生活 | 25% | 用公共卫生资料解释常见生活现象 | 诊断、治疗、用药或夸大因果 |
| 孩子与家庭教育 | 25% | 非诊断的习惯与沟通情境 | 儿童心理个案、隐私、保证成绩 |
| 人性与社会观察 | 20% | 消费决策、沟通方式、家庭安排 | 真实人物的主观归因、违法建议 |

[首批 20 个选题备忘](life-topic-backlog.md)是待验证的备选，不是已经发现的热榜；可以从这里开始调研。

日常只调用一次 `@life-video-pipeline 自动选题，制作一期抖音、小红书、YouTube Shorts`。主技能自行收集信息、写入本轮两份 JSON、使用可用的本机配音配置并执行到核验；未要求发布时止于可交接的麦田工程。也可写「续跑 <选题 ID>」复用已留下的材料。

以下为技能内部命令，以及手动排错入口：

```powershell
npm run life -- select --board input/life/topics.json
npm run life -- check --episode input/life/episode.json
npm run life -- run --board input/life/topics.json --episode input/life/episode.json --config config/life.windows.example.json
npm run life -- verify --id <id>
```

## 需求输入与事实账本

1. 由主技能读取[需求研究参考](../.pi/skills/pipeline-skills/skills/life-video-pipeline/references/topic-research.md)调研。可用 [抖音官方热点](https://www.douyin.com/share/billboard)、经授权的官方 API、小红书站内创作灵感与真实搜索、YouTube 本地市场或自己的 Studio；公开聚合与舆情用于旁证。默认没有联网采集守护进程，也不需要进入私人后台。来源取不到就保留未知，不补造数据。示例 [需求输入形状](../tests/life/board.example.json) 是离线夹具；固定时间戳会过期，不要重置时间冒充新观测。夹具只走 `life preview` / `life verify-preview`，只写 `.scratch/life-preview`，无法通过正式交付入口登记麦田。
2. 每条留 `id`、栏目、受众、任务结论、画面形式和观察。不同转载服务的相同原榜只计一个平台。事件/季节/常青的证据最多用 48 小时/7 天/30 天。保留真发布历史，同一内容的多平台记录不重复计数；栏目权重只用于同分，并不保证 30/25/25/20 机械排期。
3. 由主技能读取[双语编辑参考](../.pi/skills/pipeline-skills/skills/life-video-pipeline/references/editorial.md)写稿。结构样本见 [单位价格示例](../tests/life-editorial/unit-price.json)。中英文应独立自然、使用相同事实 ID；文案分别服务抖音、小红书和 YouTube。程序会核对证据字段、重复、事实 ID 覆盖和部分高风险信号，不能证明一手身份、文字含义、翻译或医学结论；撰稿者必须真实打开并核对出处和对外文案。需要人工复核的条目不会导出，不提供脚本自批或通过改标签绕过检查的路径。
4. 首批 21 条可把财富职场、健康生活、孩子教育各做 7 条，独立于平时四栏目初始权重。保持近似时长、制作质量、发布时段。第 1/3/7 天同平台对比背后的实际分母和指标，成熟后再测试 70/20/10；没有足够数据不自动下结论。

## 双语成片

- 使用 Node.js（沿用仓库环境，生活模式用 Node 24 实测）、含 `drawtext` 的 FFmpeg、FFprobe 和可用字体。Windows 样例调用本地桌面 System.Speech，必须真的装好 `zh-CN` 与 `en-US` 语音；语音缺失就失败，不用英音念中文，也不拿项目旧中文对齐器硬跑英文。实机预览后选择合适语音。其他系统配置可信的本地适配器：参数单独传入 `{language}`、UTF-8 `{textFile}` 与 `{output}`，适配器生成 WAV，不把旁白作为命令。配置不是外部稿件，不能来自不可信内容。
- 画面是原创排版、可视化文字与条卡；默认不调用外部图像、视频服务，不下载竞品素材。自动输出两支竖屏 H.264/AAC 成片、两份按语音测量时间的 SRT、抖音 4:3、小红书 3:4 和 YouTube 16:9 PNG/JPG 封面素材。YouTube Shorts 的封面和字幕最终能力以 Studio 实际选项为准。声学检测不能证明语音自然或每字音准，尤其是产品名、数字和单位。
- 交付 `output/life/<id>/` 同时保留最小选题证据、稿件与文件哈希。成片和创作素材不写入 Git。失败不产生正式交付；已有同 ID 成片不会覆盖。

## 麦田交接

上游：[mdldm-maitian](https://github.com/CzzzzzzJ/mdldm-maitian)，参考接口代码提交 [a582a48](https://github.com/CzzzzzzJ/mdldm-maitian/commit/a582a48663463d9bf78211afdc3245f3a80ae2da)。复用其本地发布工程、分发计划和统计关系，没有复制、安装或修改任何 Chrome 插件。

| 工程 | 视频与字幕 | 平台 |
| --- | --- | --- |
| `output/life/<id>/<id>/<id>-zh` | 中文 | 抖音、小红书 |
| `output/life/<id>/<id>/<id>-en` | 英语 | YouTube Shorts |

麦田工程原生只共享一份主视频与字幕，因此必须分两个工程，而非让三个适配器共用中文片。目录内有 `publish.json`、视频、SRT、封面和可读的发布素材。生产不设置 `schedule`，不调用 `hub run`，也不登录、上传、安装扩展或发送飞书通知。

确认麦田已安装、官方扩展可用，且已经准备好位于麦田 `rootPath` 中的独立工作目录以后，才在操作者的电脑执行：

```powershell
npm run life -- maitian-check --id <id> --maitian-root <信任的麦田本地安装目录>
npm run life -- maitian-plan --id <id> --maitian-root <同一目录> --inbox <麦田发布根或其子目录>
npm run life -- feedback --id <id> --db <麦田目录>/data/hub.db
```

`maitian-check` 调用上游本地校验器。扩展或 schema 未安装时应明确失败。`maitian-plan` 把发布工作副本复制到麦田目录，再显式登记两个**未排期**的工程（麦田回写不会改动原始交付），不打开浏览器。不要把登记、上传通过或回执未确认写作已发布。上线由操作者在麦田侧对其工作副本运行 `node src/hub.mjs run <中文工程> --only douyin,xhs` 或 `node src/hub.mjs run <英文工程> --only youtube`：抖音、小红书填好后由本人点击最后一步；YouTube 的 `hub run` 可能提交，不用该命令做预览。处理登录、验证码和平台规定走各平台正常授权流程。

`feedback` 只读麦田 SQLite，按中英文工程 ID 汇总平台状态/链接和 (已有的) 日级播放、赞评、收藏与分享。麦田负责浏览器端分发、定时、采集与通知；本仓库不擅自启动后台。无字段不等于零；完播、搜索流量、关注转化如未由平台提供，不从其他指标推算。

## 验证

`npm run test:life` 运行选题、双语编辑和发布包回归。 `npm run test:life:media` 需要同时带 `libflite` 和 `drawtext` 的 FFmpeg，使用测试声音跑真实渲染、封面尺寸和异常语音路径；该声音不作为正式发布建议。
