# 普通人的 AI 实操实验室

用一项具体任务讲清 AI 能帮谁、怎样做、从哪里核对、何时该停。默认入口为 `/skill:life-video-pipeline 自动选题并制作一期`，无需另调子技能。主技能会先比较近期选题，再根据本期任务[逐镜编写画面](.pi/skills/life-video-pipeline/references/visual-recipes.md)。

1. [选题](docs/ai-practice-workflow.md)先找近 14 日公开原帖，一条进入候选池。另有独立中文需求、明确竞品缺口和已核事实才立项。未实测不称亲测。
2. [制作](docs/life-workflow.md)将口播、证据、画面动作一起写，配音前联合检查选题板与稿件，查看去字幕分镜、五图和备选封面。可按实际语音时间回查画面、出处和图文页。抖音交付视频、竖封面和文案，小红书交付五张图和笔记。一次核验两端文件后直接本地交付，无需人工确认。
3. [复盘](docs/life-metrics.md)看同平台、同栏目和同口径的真实数据。[经营手册](docs/creator-business.md)说明如何把人工改稿、评论和实验带回下一期。赞助、佣金和实收与选题排序分开。

**[创作者工作台 · Windows 本地版](docs/workbench.md)** 双击 `G:\mmm\创作者工作台.exe`，Agent 自动监控热榜与技术社区，再同步两端作品，逐条复盘完播率与互动率，读取同赛道原作并拆解可核对结构，再维护选题库。今日目标未完成时，每轮最多自动制作一期；复盘结论和同行方法会进入选题与写稿，核验双端 9 份文件后交还浏览器预发布，最终由你核对并手动发布。

执行期间显示当前步骤与「请勿关闭软件」，窗口拦截任务中的关闭请求。同日重开复用进度，失败不自动追加调用；验证后点「继续任务」，制作或上传已启动则先核对交付，不重复执行。两端缺失数据保留为空，图文不编造完播率。桌面与网页统一为创作中心、数据复盘、设置，旧手工作业页已移除。默认模型为 magpie 的 auto/deepseek-v4.1-flash、思考档位 max；启动任务可能消耗模型额度。独立自解压包不含个人资料、ego lite 或制作模型，默认浏览器与采集关闭。

以下是原工具实测流水线，仅在明确制作软件、App 或仓库的实测介绍时使用。

# 工具介绍视频生产线

从当天三渠道候选板选题，最终只交付竖屏 MP4 和抖音、小红书两份标题 TXT。`run` / `deliver` 在校验、清理和最终复核全部成功后返回 OK。流水线只在本机工作，不连接发布平台。

发现来源为 `config/sources.json` 登记的三条：小众软件最新 feed、Product Hunt 最新 feed 和 [GitHub Trending daily](https://github.com/trending?since=daily)。每次并行获取全部登记渠道，等待全部结果后完整汇总、去重并审阅全部未跳过候选，再比较普通人的日常用途、受众广度、上手与实际免费条件，选出一个；不因首项合格提前结束。移除苹果 App Store 中国区、美国区免费榜，TopAI 暂停；其他登记渠道发现的苹果平台应用或跨平台工具仍按实际路径审阅。小众软件 feed 只提取文章中明确标注的产品外链并保留文章出处，候选链接仍须独立核验。来源失败记录原因并降级，全部为空停止；失败来源仍计入覆盖记录。目录与推广标签不能替代官方功能、价格证据。GitHub 仅取 daily 原榜最多十条，不按语言过滤、不从榜外补充。

每渠道最多 10 项，全部进入汇总后去重，当前最多 30 项；这是三个渠道额度之和，不另设全局截断。来源优先级只稳定登记顺序和完全同条件排序，不决定是否进入比较。来源配置和筛选规则见[选题渠道](docs/discovery-channels.md)。

保留免费优先、付费可选的现有规则：允许核心功能依赖付费 AI 或付费平台，须如实说明账号、费用和免费边界；免费条件仍在受众与上手比较之后参与排序。缺设备或系统时保留官方资料核验例外，明确未实测范围。

选题面向大众，`config/discovery.json` 的 `require_mainland_china` 默认为 false。地区 no/unknown 不淘汰或阻断比较，仍如实记录必要账号、下载、模型/API、网络和地区条件，不能自动写成境内可用；其余有效资格条件的未知仍须解决。需要自己部署的笔记、文档、图片、资料管理等大众应用可以入选，须说明环境、步骤和费用；SDK、框架、数据库等开发基础设施仍按开发工具处理。

大众用途覆盖赚钱增收、亲子育儿、健康生活，以及办公学习、家庭收支和生活安排等日常需求。例如接单与小店管理、亲子阅读与儿童作息、运动饮食与睡眠记录。按具体任务和证据比较，工具辅助不等于收益、提分或疗效保证；核对投入、费用、适龄范围、家长参与和数据处理等实际条件。

主体支持仓库、网站与 App。仓库固定完整提交、审阅并真实执行安装和功能复验；网站/App 真实打开公开官方页面，保存正文和截图哈希。README 全文翻译、完整教程和内部封面改为按需材料，默认不生成；提供时仍完整核验。证据、配音、字幕、预览和日志等过程资料成功交付后清理。

## 使用

默认只按三阶段推进：**选题 → 准备与真实核验 → run 自动交付**。在项目会话触发 `tool-video-pipeline`，例如“从今天的候选板选一个大众工具，可以需要自己部署，制作介绍视频和两平台标题”。技能提供结构化内容，CLI 执行扫描、核验、配音、渲染和检查；一次只加载当前阶段所需技能。

从项目根执行；替换下列占位符，始终使用 capture 输出的同一个 run 路径：

```powershell
Set-Location 'G:\mmm'
node 'G:\mmm\src\cli.ts' scan
# topic-screen 完整审阅三个登记渠道、保存官方证据与 comparison
node 'G:\mmm\src\cli.ts' select --scan-id <scan_id>
node 'G:\mmm\src\cli.ts' new --content <id> --from-scan <scan_id> --by '<触发人>'
node 'G:\mmm\src\cli.ts' capture --content <id>
# 仓库：repository --commit <40位SHA> → 审阅 install_plan → check-plan
# 按精确命令哈希 install --approved-plan <命令哈希> --register-test-record
# 网站/App：site-check；不执行仓库安装
# 准备 facts/brief/script/editorial_review/recording_plan/storyboard/assets 内容包
# 容器按计划停止后，一次导入并自动制作、校验、交付和清理
node 'G:\mmm\src\cli.ts' run --run '<run目录>' --bundle '<项目内内容包.json>'
```

内容包见 [draft_bundle.schema.json](schemas/draft_bundle.schema.json)：顶层为 schema_version、content_id、artifacts，artifacts 中直接放各份完整合同。全部预检通过才写入，已有内容须显式 `--replace`；可用 `draft --bundle` 分批导入，单份修改入口仍保留。已导入内容时执行 `run --run <目录>` 即可。批量导入不会代填事实、批准或审阅。

`run` 按输入、输出、执行器实现与运行时指纹复用或重建录屏、配音、对齐、时间线、混音和渲染。旧记录缺指纹会重新执行一次，模板变更自动使渲染失效。成片宽高、SAR/DAR、旋转、帧率、编码、完整解码及响度由实际 FFprobe/FFmpeg 检查，同一成片、配置、检查器和工具版本才复用实测结果，交付与清理仍核对哈希。自动检查通过后直接交付，不配置多模态服务，不要求人工审片。

正常流程不逐项执行媒体阶段命令，也不生成封面、教程或 PDF。需要排错时才使用 `render --cover`、`review` 或 `deliver --preview`；教程预览要求先提供真实教程。标题直接采用 `script.json` 已检查的候选。恢复规则见 [recovery.md](.pi/skills/tool-video-pipeline/references/recovery.md)。

## 最终文件与清理

```text
output/<UTC日期>/<content>-<run>.mp4
output/<UTC日期>/<content>-<run>-titles/
  标题-抖音.txt
  标题-小红书.txt
```

抖音 TXT 末尾的“交付校验信息（不属于标题）”保留主体、三个文件的哈希、核验摘要和精确清理清单，用于 run 删除后的复核与选题去重；取用标题时只复制前面的候选。自身哈希计算到该分隔线之前，另两份文件计算全文哈希。历史正式文件原样保留；`legacy-files` 档案不作为当前生产认证或新账本依据。旧选题模式、旧教程交付和格式推断已移除。

成功交付自动删除本次 `workspaces/`、`runs/`、`scan/`、`input/`、`.scratch/` 现场。共享输入或扫描仍有其他运行引用时保留，不误删其他工作；相关运行结束后再收尾。项目代码、依赖、字体、模型、浏览器与回归夹具源码属于运行环境，保留。Remotion bundle 放在本次 `.scratch/<content>/<run>/`，随生产现场回收；下载缓存可用 `--purge-cache` 额外清理。自检通过后也删除本次生成的夹具视频与中间文件，失败时保留排查现场。

清理前先验证最终文件，整份删除清单先校验目录边界，run 最后删除。失败保留现场并返回非零，不报告完成。清理中断后可反复执行：

```powershell
node 'G:\mmm\src\cli.ts' cleanup --delivered 'output/<日期>/<content>-<run>-titles'
node 'G:\mmm\src\cli.ts' delivery-check --delivered 'output/<日期>/<content>-<run>-titles'
```

安装网络/超时失败用同 run 的 `repository --retry` 或 `install --retry --approved-plan <哈希> --register-test-record`；已通过安装后改启动器、提交或环境必须新建 run。旧日志在交付完成前保留。返工现场用 `runs --content <id> --prune-superseded --dry-run` 核对后收尾。

## 环境与验证

本项目使用 Node 26、Git、npm 本地依赖和 Chromium。配音使用 CosyVoice3，字幕使用 FunASR fa-zh。两者共用项目根的 `.venv`，由 uv 按 `pyproject.toml` 和 `uv.lock` 同步。默认在 CUDA 上用半精度配音，在 CPU 上用批准文本做强制对齐。

配音权重目录由 `config/pipeline.json` 的 `voice.engines.cosyvoice3.settings.model_dir` 指定。fa-zh 离线读取项目内的 `.cache/models/iic--speech_timestamp_prediction-v1-16k-offline/snapshots/master/`，其中包含解包后的 `config.yaml`、`model.pt` 和词表等模型文件。

同一条视频的旁白共用一次模型加载，后续启动从 `.cache/cosyvoice-reference/` 复用参考音特征。RTX 3060 Laptop 使用本机编译的 TensorRT FP16 声学引擎。换显卡、换模型或清理 `.cache/cosyvoice-trt/` 后，在项目根运行下面的构建命令。计划缺失或输入超出编译范围时，配音自动使用 PyTorch 并记录原因。

RTX 3060 Laptop 6 GB 默认同时启用 Qwen2 单 token CUDA Graph，减少逐 token 的 CPU 调度；图和静态 KV 在同一作业内跨句复用。`voice.engines.cosyvoice3.settings.cuda_graph` 控制开关，`cuda_graph_max_tokens` 默认 1024。长句达到容量后保留全部 KV 继续普通解码；图初始化失败时记录原因并使用普通解码，运行中的错误仍按合成失败处理。`tts_result.json` 的 `decoder` 保存实际后端、图执行次数、普通解码次数、容量与捕获时间。

正式 Python 入口与烟测统一把字节码缓存写入 `.cache/python/`，避免重复编译 PyTorch、Transformers、FunASR 及其依赖。首次生成缓存，以后由 Python 按源码校验；删除该目录后会自动重建。音色、采样、语速和声波裁剪沿用原配置。

生活视频使用已确认的配音方案，语速为 `1.05`。Windows 加载前只记录可提交内存，采样失败也会继续加载。独立显存检查仍生效。加速设置、实际后端和复测命令见 [CosyVoice3 本机配置](docs/cosyvoice-performance.md)，[中文 40 句实测](docs/benchmarks/cosyvoice-2026-12-20.json)保留逐轮数据。

运行临时文件进入 `.scratch/<content>/<run>/`，子进程 HOME 进入 `.cache/home`。第三方安装须经过脚本审阅和精确计划批准。需要操作系统级隔离时使用容器或虚拟机。

```powershell
Set-Location 'G:\mmm'
uv sync --locked
uv run --no-sync python -B 'G:\mmm\scripts\voice\build_cosyvoice_trt.py'
node 'G:\mmm\src\cli.ts' help
npm test
# 用正式适配器生成四句样音，并用原稿检查逐字对齐
npm run smoke:tts
npm run smoke:align
# 需要验证实际配音、对齐和视频环境时另跑夹具：
node 'G:\mmm\src\cli.ts' selftest
```

`npm test` 包含类型检查、CLI、选题/站点、工作流、最终交付生命周期、错误注入、robots、对齐和读音回归。`npm run test:voice` 另用小型真实 Qwen2 检查解码等价、采样和停止边界、显式掩码、字节码缓存及失效，并检查批量错误传播、TensorRT 回退与 Windows 提交额度；有 CUDA 时再检查图复用、长句回退和图初始化失败。该离线回归不加载正式配音权重，真实样音仍用上面的烟测验证。金标准尚无真实案例时会明确提示，不当作真实工具质量已验证。报告只说明实际执行的自动检查，不生成或要求人工审片结论。

三阶段工作流、内容包、真实录屏、口语审阅、三层混音、安全区和自动媒体检查见 [生产工作流](docs/production-workflow.md)。规则见 [AGENTS.md](AGENTS.md)，合同见 [schemas/](schemas/)。

完整 FFmpeg/FFprobe 路径配置在 `config/production.json`，人设在 `config/voice.md`。视频统一 1080×1920、9:16、30fps，指下文工具实测的旧视频规格；生活主线只把这种比例交给抖音，小红书使用独立 3:4 图文。尺寸和帧率来自 pipeline.content.video，安全区来自 production.layout，模板与检查共用。伴奏与轻音效由本地程序原创，侧链闪避后双遍 −16 LUFS，并在 AAC 成片实测。字幕按真实时间轴分页逐字高亮，避开底部 430px 与右侧 168px；这些是本地设计余量，不是平台永久界面规范。

`npm run test:production` 使用真实 Chromium、FFmpeg 和 Remotion 验证动态媒体链路。`selftest --run <自检run>` 恢复中断自检；自检要求自动 QA 通过后清理夹具，无需审片记录。review 和 deliver --preview 仅用于按需诊断，不是交付步骤。
