# 创作者工作台 · Windows x64

## 先打开哪一个文件

- **这台电脑直接用**：双击 `G:\mmm\创作者工作台.exe`。不需要开发服务器、管理员权限、登录或付费模型。窗口标题出现“本地资料已连接”才表示已读到本项目的资料库。
- **另开一套独立工作区**：运行 `G:\mmm\dist\workbench\CreatorWorkbench-x64-setup.exe`。它是本地自解压包，默认在包旁新建 `CreatorWorkbench`，可选择项目内另一个**尚不存在**的短路径。解包后双击该目录下的 `创作者工作台.exe`。已存在的目录会被拒绝，不能覆盖升级。不会注册系统卸载项或创建桌面快捷方式。
- 两者都需要 Windows x64 和系统已有的 **Microsoft Edge WebView2 Runtime**。不要只移动裸 EXE。工作区根目录是 EXE 所在目录，与从哪里启动无关。选用有写权限的本地目录，不要放进系统程序目录。

自解压包包含编译好的界面、Node、运行代码与依赖、Pi CLI、FFmpeg / FFprobe、SenseVoice、Silero 和离线封面渲染器。它不包含本机数据库、配置、视频、凭据、ego lite、Pi 项目扩展或编译工具。只用于本地验收；向外分发前要另核许可、再分发条件和代码签名。源码、锁文件与构建脚本进入 Git，两个 EXE 及依赖只留在本机。

## 第一条内容怎么做

1. **录入证据。** 有人工整理或授权材料时，在「发现雷达」保存赛道、导入候选，查看每批精选、全部入库作品或评论。授权视频放在工作区内，再做转写、核对首帧、补拆解。没有候选时，可直接在「选题排期」填写原帖、题目和一个具体结果。
2. **排期。** 逐格推进看板。锁定后可改日期、优先级，不能悄悄换来源或目标。周历的三天库存只算封装或待终审的合格最新版；已发布的平台不再计入。抖音目标是日更量 × 3，小红书是周更量 × 3 ÷ 7 向上取整。
3. **先包装，再精修。** 选开场、写首帧和两端标题、核对封面，保存包装版。包装合格即可空正文进精修，不能空正文去封装。导出使用已保存版本，抖音是 1080×1920 PNG，小红书是 1080×1440 PNG。只在本地渲染模板，不访问平台。
4. **精修和恢复。** 原稿每行一段，保留事实、费用和限制。可暂存、手改或另存精修版本。切换工作页保留未保存正文，但刷新、关窗前必须保存。历史对照只载入两栏正文，不覆盖当前包装，另存才产生新版本。通过质检后进入封装，成品仍由[原制作流程](life-workflow.md)生成。
5. **人工终审。** 只为最新定稿入队；原媒体与封面须在同一工作区内。相同未发布任务重复入队复用，内容冲突时先核对原任务。排期仅记录计划，不会触发上传。人实际发布并核对后，逐平台登记作品 ID 和含时区的时间；登记时会复验媒体文件。
6. **到期复盘。** 「数据复盘」按本机时间列出发布后 2h、24h、72h、7d 的缺项。用空的编辑框预填任务 ID 和检查点，再填真实数据。提前录入会被拒绝；晚录不能用当前累计量冒充历史时点。按平台对比同一 24h 检查点，回看当时版本和开场，写下下一期只改的一件事。每个目标平台都需要同一任务的 24h 数据与规则才能归档。

CSV 最小表头如下。计数填非负整数；可选列 `ctr,retention2s,retention5s,completionRate,avgWatchSec` 不知道就留空，比率可填小数或百分数。任务 ID 不是平台作品 ID。重复导入同一任务和检查点会更新该记录，先核对；一批最多 5000 行，超限请分批。

```csv
publishJobId,checkpoint,views,likes,comments,collects,shares,newFollowers
```

## 配置与数据

以下路径以本机项目为例；独立工作区换成它自己的根目录。

- [配置模板](../config/workbench.example.json) → `G:\mmm\config\workbench.local.json`。修改后重启。默认抖音每日 1 条、小红书每周 3 条；`dailyDouyin`、`weeklyXhs` 填 0 关闭对应提醒。工具显示“已安装”仅代表文件在项目内。
- `G:\mmm\.workbench` 保存 SQLite、证据、封面、WebView2 数据和隔离的 Pi 目录。备份先关窗，完整保留工作区和所引用的素材，妥善保管私有数据。新入队文件和新存案例图片使用相对路径，旧绝对路径不会被静默改写。不要删除日常数据库或将其打进安装包。若提示资料库版本不支持，请用匹配该版本的程序打开，不要手改版本号。
- ASR 使用本机 CPU，时间戳属于语音段，不是逐字对齐。仅保留模型实际返回的情绪、事件和可抽到的画面。转写或导出中请等任务结束再关闭。异常断电后若报旧锁，先确认本项目已无工作台和外部任务，仅在明确提示原所有者已退出时按提示处理 `.workbench/external-job.lock`；不删除存活或归属不明的锁。
- Pi 文字建议默认不开通。获准使用某个模型后，指定 `piProvider`、`piModel`，并单独为 `G:\mmm\.workbench\pi` 提供授权。不要把密钥写入项目配置或 Git。确认费用及允许外发范围后再请求；会按任务发送案例文字、选题和链接、脚本或匹配的复盘规则，运行上下文可能含绝对路径。未配置仍可手工编辑。
- ego lite 的程序、会话工具和实际搜索分开验收。见下方步骤、[项目 Skill](../.pi/skills/workbench-ego/SKILL.md)和[配方合同](../packages/ego-recipes/README.md)。
- 自动发现、登录、上传填表、定时发布和自动回采没有接通；`browserEnabled`、`schedulerEnabled` 或 `egoGuideVerified` 都不能解除阻断。模型与平台动作的 `Blocked` 不是成功回执。

```powershell
Set-Location -LiteralPath 'G:\mmm'
& 'G:\mmm\.tools\node\node.exe' 'G:\mmm\scripts\workbench\setup.ts' doctor
pwsh -NoProfile -File 'G:\mmm\scripts\workbench\prepare-ego.ps1' -CheckOnly
```

## ego lite：从离线检查到搜索验收

在源码项目 `G:\mmm` 的交互式 Pi 里，先看命令补全列表。已有 `/ego-check` 时直接执行，它只读取本地路径与当前会话登记的工具。自解压版不含项目扩展。**不要为离线检查执行 `/reload` 或 `pi mcp list`**：这两种操作都可能连接已启用的服务。

若当前会话还没有这个命令，可在 PowerShell 单独启动只加载工作台扩展的 Pi，再输入 `/ego-check`：

```powershell
Set-Location -LiteralPath 'G:\mmm'
& 'G:\mmm\.tools\node\node.exe' 'G:\mmm\node_modules\@earendil-works\pi-coding-agent\dist\cli.js' --offline --no-session --no-mcp --no-extensions -e 'G:\mmm\.pi\extensions\workbench\index.ts'
```

此独立进程禁用了 MCP，因此“未发现工具”是预期结果，不能用来判断其他会话的连接。项目未受信任时，命令不读取配置或程序路径，可用上方 PowerShell 文件自检。

| 看到什么 | 说明与下一步 |
| --- | --- |
| 程序路径缺失或不符 | 对照 [配置模板](../config/workbench.example.json) 的 `egoExecutable`。保留 `Application/ego.exe` 和同一版本目录下的 CLI、MCP 程序，单独复制 CLI 不够。仅在已授权且本机已有 0.6.6.32 时，可在项目 `Application` 目录不存在时去掉上方 `-CheckOnly` 复用程序文件。不会覆盖已有目录或迁移登录资料。 |
| 路径齐全 | 仅核对三个非空程序文件。用上方 PowerShell 自检验证程序签名与指南；两项检查都不测试浏览器。 |
| 未发现、缺少工具或不可见 | 若已启用内置 MCP，在 `/mcp` 查看服务状态、来源和工具可见性。服务若仍在初始化，完成后再检查。不要把不同服务的工具拼在一起。 |
| 同一服务有候选工具 | 核对 `space_open`、`code_run` 来自同一官方 ego-browser MCP。名称匹配不证明身份或实时连接；离线命令不调用工具、模型或浏览器。 |

[官方 Pi 插件](https://github.com/citrolabs/ego-lite/blob/main/plugins/ego/README.md#pi)提供 Skill，不等于浏览器服务。Pi 能读取可信项目的 [MCP 配置](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md)，但本机 ego 指南 v2.3.1 的自动注册名单不含 Pi。CLI 启动或连接失败后，只按 `G:\mmm\.tools\ego\Application\0.6.6.32\ego-skills\ego-browser\references\mcp.md` 处理。若当前 Pi 没有官方工具，停止浏览器操作；需官方提供适用于 Pi 的接入说明，或在已经加载官方 MCP 的受支持客户端继续。不要猜参数、冒用其他客户端、重试 CLI 或改用其他浏览器。

**以后需要实测时**，在已核实官方工具的会话中明确提出：“仅用 ego lite 搜索公开关键词 citrolabs ego-lite，返回一条相关结果的标题和公开链接。不要登录、上传或发布。” 使用一个 TaskSpace，先看当前页；能从实际结果页读到匹配项才算搜索通过，正常结束后另起一轮完成 `task.finish({ keep: [] })`。工具缺失、人工接管、网络异常、无匹配项和任务结束失败分别报告，不以其他搜索结果补齐。公开搜索通过也不证明平台配方可用。

## 源码构建与回归

日常使用无需重装。重建时在项目目录使用锁定依赖：npm 工作区在 `node_modules`，封面引擎在 `node_modules/playwright-core/.local-browsers`。构建与运行工具均放在 `G:\mmm\.tools`，不使用全局包代替。下列命令假定本机依赖已备齐。

| 目录 | 内容和恢复条件 |
| --- | --- |
| `node`、`ffmpeg`、`models` | 本机 Node 26、FFmpeg / FFprobe、SenseVoice int8 与 Silero。源码入口 `workbench:setup -- base` 复用已配置的二进制，`workbench:setup -- models` 校验官方文件大小与 SHA-256 |
| `cargo`、`rustup` | x86_64-pc-windows-msvc 工具链。便携准备入口 `workbench:setup -- rust`，不自动准备 SDK 或链接器 |
| `msvc`、`winsdk` | 需自行提供获许可的 MSVC x64（本机 14.44.35207）与 Windows SDK（本机 10.0.19041.0）。分别以工具版本根、SDK 版本根排布，具体路径检查见[启动器](../scripts/workbench/launch.ts) |
| `nsis` | NSIS 3.13，构建入口 `makensis.exe`。用[项目脚本](../scripts/workbench/portable.nsi)打包，不用会写系统安装状态的默认安装模板 |

```powershell
Set-Location -LiteralPath 'G:\mmm'
$env:Path = 'G:\mmm\.tools\node;' + $env:Path
$env:npm_config_cache = 'G:\mmm\.cache\npm'
$clip = 'G:\mmm\output\2026-12-27\wechat-gif-500kb-20261227\抖音\成片.mp4'
npm run workbench:typecheck
npm run test:workbench
npm run workbench:bundle
npm run test:workbench:windows -- $clip
npm run test:workbench:asr -- $clip --first-minute
```

- `workbench:bundle` 先编译前端和原生窗口，再按白名单组装、检查 Pi 依赖、离线打包。请先关闭本机旧窗口。只运行 `workbench:build` 不会生成 EXE。开发用 `workbench:dev` 监听 `http://127.0.0.1:1420`，Ctrl+C 停止。
- Windows 验收在 `G:\mmm\.scratch\workbench` 的一次性副本中启动真实窗口、检查依赖缺失反例、导出两种 PNG、核对关闭保护、重启和大库读取（含单条超过 32 MB 的历史记录），并自动清理。传入真实媒体才会做完整转写。`--first-minute` 不改原件，单独 ASR 验收的报告写入 `G:\mmm\.workbench\verification`。
- 网页 UI 夹具、模拟模型端点和本机大库样本均不能代表平台实盘。验收目标、比较口径与未实现内容见[工作台计划](../工作台计划.md)。
