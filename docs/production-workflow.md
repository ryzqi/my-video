> 此文只适用于显式工具实测；普通人生活研究所默认用 [生活研究所工作流](life-workflow.md)。

# 三阶段工具视频工作流

默认只按三个阶段推进：**选题 → 准备与核验 → 自动交付**。内容准备完成后执行一次 `run`，自动完成录屏、配音、字幕、时间线、混音、渲染、QA、交付、清理和最终复核。各阶段命令保留用于准备、定位失败与恢复，不要求逐条执行。

最终只保留一个 1080×1920 的竖屏 MP4，以及抖音、小红书两份标题 TXT。全文译文、完整教程和内部封面按需生成；真实证据、安装或页面核验、事实与口语审阅继续执行。流水线不连接发布平台。

## 三个阶段

| 阶段 | 需要完成的工作 | 入口与结果 |
| --- | --- | --- |
| 1. 选题 | 并行抓取当天三个登记来源，完整审阅全部未跳过候选，依据大众日常任务、受众、上手与费用比较；核对交付历史与仓库昨日榜首 | `scan` → 审阅/`screen-fetch` → `select`；随后 `new`、`capture` 建立同一个 run 和正式证据 |
| 2. 准备与核验 | 仓库固定提交，审阅安装计划并真实安装、空目录一键和功能复验；网站/App 真实打开官方公开页面。依据证据写事实、角度、脚本和审阅，规划真实素材 | 仓库使用 `repository`、`check-plan`、批准后的 `install --register-test-record`；网站/App 使用 `site-check`。内容可以在一个包内准备，交给 `run --bundle` 导入 |
| 3. 自动交付 | 复用有效产物，只重建过期阶段；真实媒体检查通过后交付，并自动清理、复核 | `run --run <run> [--bundle <项目内JSON>] [--replace]`；最终 MP4＋两份标题 TXT |

三个阶段表示操作组织方式，不将研究、安装审阅或事实核验伪称为自动完成。安装命令仍须事先审阅与精确哈希批准；`run` 不自动批准或执行第三方安装计划。容器类项目在进入自动交付前按已审阅的启动器停止。

## 最短常规路径

从项目根执行。占位符须替换，所有内容和临时文件都留在项目目录内：

```powershell
Set-Location 'G:\mmm'
node src/cli.ts scan
# 完整审阅候选和官方证据，填写 screening.json
node src/cli.ts select --scan-id '<scan_id>'
node src/cli.ts new --content '<content>' --from-scan '<scan_id>' --by '<触发人>'
node src/cli.ts capture --content '<content>'
# 仓库：固定提交、审阅计划、check-plan、按精确哈希 install --register-test-record
# 网站/App：site-check；不假装装过应用
# 准备事实、脚本、审阅和素材内容包；容器按计划停止
node src/cli.ts run --run '<run>' --bundle '<项目内内容包.json>'
```

内容已经导入时只需 `node src/cli.ts run --run '<run>'`。正常交付不再逐条调用 record、check、voice、align、timeline、mix、render、qa、deliver 或 delivery-check；`run` 在结束前会执行交付复核。需要单独检查最终文件时使用 `delivery-check --delivered '<标题目录>'`。

## 一次导入内容

内容包使用 `schemas/draft_bundle.schema.json`：顶层为 `schema_version: "1.0.0"`、本次 `content_id` 与 `artifacts`。`artifacts` 允许 facts、brief、script、editorial_review、recording_plan、storyboard、assets、install_plan，以及按需的 translation、tutorial；各值直接使用对应完整合同，不包额外字符串或文件路径。

`run --bundle` 和 `draft --bundle` 共用导入规则：全部合同先通过 Schema、主体、凭证和覆盖权限检查，才开始写入；预检任一失败不会改动原稿。文件系统写入故障仍须读取现场确认，不能把批量导入当成文件系统事务。已有文件须显式 `--replace`，已交付内容不可覆盖。安装通过后仅允许不改变命令哈希和固定提交的计划说明修订；译文或执行内容变更须新 run。导入不会代填事实、审阅通过或安装批准。

需要分批准备时使用 `draft --run <run> --bundle <项目内JSON>`，单份修改仍可用 `draft --artifact <名称> --file <项目内JSON>`。facts、brief、script、editorial_review、recording_plan、storyboard、assets 仍是各自的合同，但不再是七次必经导入。先核实事实，再写脚本，最后真实复核并记录哈希；批量导入不改变这些依赖关系。

README 仅按需全文翻译。默认仍读取固定提交的原文和源码来审阅安装；提供 translation 时照旧检查全文覆盖、代码和链接，并运行 translate 生成中文 README。教程仅在明确需要操作说明时编写；提供后仍须绑定全部真实步骤、错误与限制，不能用摘要或虚构步骤通过校验。无教程时，安装日志、截图、重试历史和核验范围仍逐项复核。

## 选题与正式证据

登记来源为小众软件最新 feed、Product Hunt 最新 feed、GitHub Trending daily。每渠道最多十条，全部返回后全量汇总去重，不能因首项合格提前结束；来源失败记账并继续，其余规则见[专项生产合同](tool-operation-contract.md)。昨天榜首去重仅覆盖仓库，已交付主体按 subject_id 去重。运营指定必须在当天候选板内并如实记录覆盖范围。

当天未选题扫描可用 `scan --reuse <scan_id>` 只读复核配置哈希、来源快照、候选重建、交付历史和已有证据。跨 UTC 日、缺绑定哈希、已有 selection 或历史变化时拒绝复用；复用不更新页面，不代替完整审阅。

筛选使用 `screen-fetch --scan-id <scan_id> --request <项目内JSON>`，请求遵守 schemas/screen_fetch_request.schema.json。仅接受板内主体；按批次保存正文、URL、时间、摘录、哈希和逐页失败，单页失败继续、最终返回 2。导航及重定向逐跳检查 robots，仅 GET/HEAD，不绕登录、验证码或付费墙，不保留原始 HTML。Product Hunt 官网标签和元数据只作线索；验证墙失败后查公开搜索及官方资料，不扩大候选。

入选后 capture 正式取证，发现快照不能直接作为 claim 证据。创建 run 时按引用复制全部来源快照、完整审阅的所有候选证据和实际历史依据，并重算 selection；不带未引用的研究 HTML 或临时脚本。正式取证失败且尚未安装通过时用 `capture --run <原run>` 恢复，保留失败历史。

`require_mainland_china` 默认 false；地区 yes/no/unknown 照实记录，no/unknown 不淘汰、不参与排序。必要账号、模型/API、网络、设备、部署和费用仍须说明，其他有效资格条件的 unknown 不能跳过。需要自己部署的大众应用按终端日常任务判断，开发基础设施仍排除。facts.availability 的已知结论绑定 verified 事实；unknown 可无 claim，肯定“境内可用”的表述仍须可信证据。固定声明为“可用地区、账号、部署和费用以官方说明及本次核验为准。”

大众任务包括赚钱增收、亲子育儿、健康生活、办公学习、家庭收支和生活安排。核对投入、抽成、收款、适龄、家长参与、儿童数据、设备与数据来源等实际条件，不从工具功能推导收益、提分或疗效。

## 内容与技能按需加载

Pi 入口位于 `.pi/skills/<name>/SKILL.md`；具体参考移到 `.pi/reference-library/`，按需读取而不作为额外入口。现行入口、来源和固定提交见 [.pi 的目录说明](../.pi/README.md) 和 `.pi/skills-lock.json`。日常中文双平台内容只用 `/skill:life-video-pipeline`；只有明确做工具实测才用本页的 `/skill:tool-video-pipeline`。

- 选题使用 source-radar、topic-screen；真实安装使用 deployment-verifier；需要全文翻译时才使用 readme-translator。
- 准备内容使用 tool-factcheck、topic-selector、zh-scriptwriter；口语润色选用所需的 studio-script、humanizer 或 humanizer-zh，在同一份脚本与 editorial_review 内完成，不为每个技能制造额外轮次。
- 脚本确认后 OpenMotion 选择主风格，本地 video-art-direction、storyboard-planner、asset-planner 落实分镜与真实素材，共用 visual-direction.md。多场景衔接有需要且许可适用时才加载 onetake。
- voice-timing、Remotion 与 vidmoat 的字幕、节奏、声音知识按问题参考，执行始终由本地 CLI 完成。标题使用本地脚本合同，选题只用本项目登记的来源；不调用第三方发布流程。

onetake 上游为 PolyForm Noncommercial 1.0.0，仅用于非商用或另有商业许可的任务；用途未明且无商业许可时沿用本地/vidmoat 工艺。当前场景独立渲染，没有跨场持久对象、变形或连续性评分，不承诺一镜到底。第三方独立配音、渲染、评分、升级、AI 画面、审批和审片脚本不进入生产。

## 真实素材与声音

recording_plan 先记录真实审阅人、时间、公开页面、focus_selector 和动作；storyboard/assets 可以先引用计划中的片段 ID，`run` 在实际采集后核对媒体绑定。需要根据采集结果调整取景时才单独执行 record，再更新分镜和素材。

record 开始前用无录像、无计划动作的会话检查全部片段，汇总定位问题。focus 必须唯一可见、宽高至少 100px 且完整在视口，hover/click 目标也须初始唯一可见；操作前再次检查，不能自动取首个匹配。只允许独立公开会话中的 hover、click、scroll、wait，不登录、不提交表单、不购买。RP-01 静态检查不代表浏览器预检通过。

交互模式采集 3–5 段真实片段，至少三场使用；输出 30fps，源帧率照实记录。clip 的 in/out 和 focus 坐标绑定实际素材，须覆盖整场时长，不能用冻帧、拖慢或微动静态卡冒充交互。只有公开说明页或缺设备时可用 documented，写清限制，不从介绍页推断真实功能可用。

CosyVoice3 配音与 FunASR fa-zh 共用项目 `.venv`。字幕沿用批准文本，ASR 只赋时间。英文原样朗读，数字和版本按 config/voice-lexicon.json 的 reading_rules 自动处理；只有规则无法判断的孤例才询问。真实声波决定句尾裁剪，不拖静音或调速凑时长。

声音为旁白、本地程序原创伴奏和轻音效，侧链闪避、双遍 loudnorm，目标 −16 LUFS / −1.5 dBTP，允许响度误差 1 LU。混音文件和 AAC 成片分别测量；最终编码后的结果写入 media_check.json。完整 FFmpeg/FFprobe 由 config/production.json.media 指定，不使用 Playwright 裁剪版或自动全局安装。

## 两平台共用视频与自动检查

尺寸和帧率唯一配置在 config/pipeline.json.content.video，布局唯一配置在 config/production.json.layout；模板直接读取这些值，旧检查字段由加载器派生。当前生产锁定 **1080×1920、9:16、30fps**，不是把小红书图文封面的 3:4 当成视频比例。两平台共用一个视频，共用时长目标为 30–60 秒；这是本地编辑目标，不是平台强制时长。

内容边界为上 250、下 430、右 168、左 64px，字幕独立 120px、每页最多 12 字。首场 ≤3 秒、单场 ≤8 秒、句尾空档 ≤0.35 秒，口播短句 ≤18 字、核心功能 ≤3、价格结论 ≤1 句。安全区是本地设计余量，不宣称为平台永久规范或所有界面布局的保证。

PQ-01 实际读取最终 MP4：宽高 1080×1920、SAR 1:1、DAR 9:16、无旋转、单路 H.264 4:2:0、标称及平均 30fps、单路 AAC 48kHz 双声道，并完整解码、复测响度。源合同、真实录屏、时间线和混音绑定每次复核。相同成片哈希、配置、执行器与媒体工具版本才复用已完成的解码/响度记录；记录自身被改也会失效，不将“文件存在”当成通过。

timeline/mix 按输入、输出和执行器指纹复用，render 不重复构建有效混音。实现指纹覆盖本地导入模块、锁文件和 Node 版本；配音/对齐还覆盖 Python 适配器与 uv.lock。没有新指纹的旧记录重新执行一次。QA 的 production_hash 绑定 media_check.json 和实际媒体字节，交付与清理边界仍核对全部哈希。

默认不生成内部封面。主动排错时用 `render --cover`，需要教程预览时用 `deliver --preview` / `--preview-pdf`；没有教程时预览明确拒绝。正常流程不生成 review.html、不调用多模态服务、不要求人工审片或听审。TP-01 仅证明模板字段接入，不能当成画面可读性或视觉质量通过声明。

## 恢复与收尾

修改内容后优先重新 `run --run <run>`，它自动选择受影响阶段；仅为定位失败才手动调用单阶段。事实或口播改变时先重新核对内容和 editorial_review，不能靠重跑 QA 修复过期依赖。网络/超时安装失败使用同一 run 的 `install --retry --approved-plan <哈希> --register-test-record`，旧日志保留；改提交、重建环境或修改已通过安装的命令/启动器时新建 run。已交付视频和标题不可覆盖。

成功交付自动清理本次工作区、run、scan、input 和 scratch，最后用标题尾部校验信息复核三个最终文件。共享输入/扫描存在其他引用时保留，最后使用者收尾。清理失败返回非零并保留恢复现场；中断使用 `cleanup --delivered <标题目录>`，再 `delivery-check --delivered`。不探测已删除安装资料的构件地址，不创建额外 checks/ 或 JSON。模型、字体、浏览器、依赖和源码保留。

抖音标题尾部保留主体、文件哈希与清理信息，明确不属于标题。过程证据在成功后删除，因此最终复核证明交付文件完整和清理完成，不能从摘要还原全部原始研究。正式历史 MP4/TXT 原样保留，legacy-files 不参与新认证。

## 验证范围

`npm test` 覆盖类型、CLI、选择/站点、批量导入、工作流、最终交付、错误注入、robots、读音和对齐等回归。`npm run test:production` 使用真实本地页面、Chromium、FFmpeg 和 Remotion，检查采集、混音、渲染、实际比例、旋转/横屏负例、缓存复用和篡改阻断。`selftest` 另使用真实 CosyVoice3/FunASR 验证配音和对齐环境。夹具均不可正式交付，成功后删除自产视频和中间文件，失败保留现场。上述检查不证明真实第三方工具可用或平台上传成功。

2026-12-03 优化后已在 `G:/mmm` 执行并通过：

| 命令 | 实际结果 |
| --- | --- |
| `npm test` | 全量回归退出码 0；golden 暂无真实 case，仅证明结构检查通过 |
| `npm run test:production` | 18 项通过；真实采集、12 秒渲染、媒体格式、解码、响度、缓存与篡改检查 |
| `node src/cli.ts selftest` | 真实 CosyVoice3、FunASR 与 17.27 秒渲染通过；QA 整体通过，短夹具存在非阻断时长提示 |
| `npm run typecheck`、`npm run test:workflow`、`npm run test:site` | 最后修订后分别通过类型检查、57 项工作流检查、15 项站点检查 |
| `node scripts/maintenance/verify-skills.ts` | 核对现行技能入口和锁定文件完整性 |
| `node src/cli.ts help` | 新入口、批量导入和按需封面帮助输出通过 |

未执行正式选题生产或向抖音、小红书上传；未用夹具推断线上工具可用性或平台发布成功。
