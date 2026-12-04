# 普通人生活研究所 · 生产与分发

面向 25–45 岁职场人与年轻家庭：把生活中一个真实问题讲明白。默认不是软件介绍，不需要源码、实测录屏或真人出镜。旧工具流程见 [旧生产工作流](production-workflow.md)，仅在明确指定工具实测时用。

| 栏目 | 初始权重 | 先做什么 | 停止自动交付的例子 |
| --- | ---: | --- | --- |
| 财富与职场 | 30% | 单位价格、订阅成本、普通人工作习惯 | 投资标的、收益预测、个性化财务决策 |
| 健康与生活 | 25% | 用公共卫生资料解释常见生活现象 | 诊断、治疗、用药或夸大因果 |
| 孩子与家庭教育 | 25% | 非诊断的习惯与沟通情境 | 儿童心理个案、隐私、保证成绩 |
| 人性与社会观察 | 20% | 消费决策、沟通方式、家庭安排 | 真实人物的主观归因、违法建议 |

[首批 20 个选题备忘](life-topic-backlog.md)是待验证的备选，不是已经发现的热榜；可以从这里开始调研。

日常只调用一次 `@life-video-pipeline 自动选题，制作一期抖音、小红书、YouTube Shorts`。主技能自行收集信息、写入本轮两份 JSON、使用可用的本机配音配置并执行到核验；未要求发布时止于日期目录中的本地视频和发布素材。也可写「续跑 <选题 ID>」复用已留下的材料。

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
  <id>-YouTube封面.jpg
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

`feedback` 只读麦田 SQLite，按中英文工程 ID 汇总平台状态/链接和 (已有的) 日级播放、赞评、收藏与分享。麦田负责浏览器端分发、定时、采集与通知；本仓库不擅自启动后台。无字段不等于零；完播、搜索流量、关注转化如未由平台提供，不从其他指标推算。

## 验证

`npm run test:life` 运行选题、双语编辑、日期平铺交付、同日多期、旧目录兼容、哈希篡改/路径映射阻断、文件冲突回滚和原生发布工程重建回归。 `npm run test:life:media` 需要同时带 `libflite` 和 `drawtext` 的 FFmpeg，使用测试声音跑真实渲染、封面尺寸和异常语音路径；该声音不作为正式发布建议。
