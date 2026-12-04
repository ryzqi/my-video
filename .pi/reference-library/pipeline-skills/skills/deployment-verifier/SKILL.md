---
name: deployment-verifier
description: 审阅安装和启动脚本，在独立工作区真实运行，保存报错、解决与功能复验记录；需要教程时再依据真实记录编写。
---

# 安装与教程

输入 `repository.json`、固定提交的 README 原文与实际源码；已有中文译文时一并核对，不要求先全文翻译。权限、目录、命令格式见项目 `AGENTS.md`，字段见 `schemas/install_plan.schema.json` 和 `schemas/tutorial.schema.json`。

只适用于 `subject.kind === 'repo'`。网站与 App 主体没有本机安装这回事：它们用 `site-check` 真实打开官方页面，教程绑定 `site_check.json` 的页面与限制，不写 `npm install`／`docker compose` 之类的命令，也不假装装过；`troubleshooting` 必须为空，`facts.json` 不得出现 `observed_result`。

1. 阅读 README、安装脚本和依赖声明，确认系统、磁盘、内存/GPU、网络、账号及费用要求。对不可用的默认安装方式，调查官方支持的工作区内局部安装、源码、便携版和最小功能测试等路径，核实其前提和实际写入；不要把 PATH 未找到命令或某个安装器不适用直接当作全部路径不可行。新增系统组件或超出既有授权的依赖先问人。
2. 编写自包含启动器：固定完整提交、局部依赖、失败退出码，注释说明用法和必要的实现原因。取得源码须支持 `git clone` 失败后下载 `https://codeload.github.com/<owner>/<repo>/tar.gz/<sha>`，解压后执行 `git init`、`git add -A`，以支持依赖 `git ls-files` 的工具。将网络和运行时前提写入计划及教程。
   启动器找宿主工具（git/uv/node）时直接扫 `PATH` 逐目录拼可执行文件，并确认命中的是文件：`where.exe` 的输出在本机是 OEM 代码页，中文用户名会变成乱码查不到；`PATH` 里还可能有同名目录（本机 `D:/uv` 就是个目录）。不要依赖 `USERPROFILE` 下的固定安装位置：执行器把 `HOME`/`USERPROFILE` 指到项目内 `.cache/home`。降级路径要能真降级：没有 git 或 git 取不到时直接改用源码包，而不是报错退出。
   **PowerShell 启动器的本机实测坑（写脚本时一次避开）**：
   - 计划里的 `executable` 要写 `C:\WINDOWS\...`（与 `process.env.SystemRoot` 的大小写一致）：可执行白名单拿 `realpathSync` 结果做字符串比较，写成 `C:\Windows\...` 会被判成「拒绝宿主任意程序」，四个步骤一起失败。
   - `Get-FileHash` 可能不存在（本机 PSModulePath 不含系统模块目录）：改用 .NET `[Security.Cryptography.SHA256]` 算哈希，不依赖 cmdlet 是否加载。
   - `tar.exe` 显式用 `$env:SystemRoot\System32\tar.exe`：PATH 里 Git for Windows 的 MSYS tar 排在前面时会把 `G:\...` 当远程主机，报 `Cannot connect to G:`；两种 tar 都接受正斜杠，传参统一转 `/`。
   - `$home`/`$HOME` 是只读自动变量，`$home = ...` 直接抛「无法创建变量 HOME」；HTTP 响应用 `$probeResponse` 之类命名。
   - 函数用 `Write-Output` 打进度时，`return $值` 会和这些行一起被调用方当数组收走：要回传的路径/对象放 `$script:` 变量，日志继续用 `Write-Output`。
3. 在 `workspaces/<content>/<run>/` 内创建空目录作为一键测试 cwd，启动器放在另一个目录。填写计划的审阅人、时间、风险、前提、限制、步骤，以及启动器路径和 SHA-256。
   路径基准是**工作区**（`workspaces/<content>/<run>/`），不是 run 目录：`one_click.path`、步骤 args 里的启动器路径、步骤 cwd 都相对工作区，交付组包也按同一基准取文件。`check-plan` 会对每个 cwd 做 `realpath`，所以那些目录必须事先建好（一步 `mkdir` 都不会替你做），而且 cwd 不能写 `.`（工作区根）：每步要写各自已建好的子目录，例如 `install`、`verify`、`oneclick-test`。
4. 步骤使用绝对 executable、args 数组、工作区相对 cwd、超时、expected_exit、expected_output、explanation 和 resolves。必须包含 install、one_click 及其后成功的 verify。Windows npm 使用 node.exe + npm-cli.js；Python 项目可用已有 uv 在工作区建环境。代理由 deploymentEnv 透传无凭证的变量。
5. 审阅命令及其调用脚本后，先 `node 'G:\mmm\src\cli.ts' check-plan --run '<绝对run目录>'` 做只读体检（它同时打印批准用的命令哈希），冷启动下载路径需要排错时才执行下述预演，再用 `node 'G:\mmm\src\cli.ts' install --run '<绝对run目录>' --approved-plan <命令哈希> --register-test-record` 执行。修改命令或启动器后重新审阅。验证实际功能，例如对样例文件产生预期输出。
   **批准前把启动器定稿**：`install` 一旦 `passed`，同一 run 拒绝再跑（「安装已经通过，不再重跑」），改启动器就只剩新建 run 一条路。所以批准前把读者会用到的模式一次写全——取源码、空目录一键、安装后复验，以及读者浏览/退出用的前台服务模式；每个模式都配一条会自己退出的检查动作（例如 `-Action servecheck`：用读者同一模式起服务 → HTTP 200 → 自行停止 → 打印 `SERVE_OK`），否则教程「接下来怎么用」那一步没有执行记录支撑。
   **`--register-test-record` 要在第一次 `install` 就带上**：facts 里 `observed_result` 的 `test_record_id` 绑定 `input.test_records`，漏了之后再执行会被「安装已经通过」挡住，只能新建 run 重装。
   **冷启动预演（按需排错）**：`check-plan --run "<目录>" --smoke` 会在 `.scratch` 里、**不设 `ARTIFACT_DIR`** 的条件下真跑首个 install 步骤。先完成与正式安装相同的命令、脚本和权限审阅；该命令没有 `--approved-plan` 门槛，不代表只读或免审。预演失败先修脚本，再重新检查和取得正式安装命令哈希。它只验证此次 install 的退出码与预期输出；构件下载、校验和解压须由脚本真正走到，不能推定其他模式或最低系统要求也已通过。临时 cwd 结束即删除，不产生 installation.json；将命令、项目根 cwd、退出码、输出与结果留在 run 内审阅记录，不能冒充正式安装或功能复验。启动器不能假设 cwd 就是计划中的目录，也不能依赖用户级配置。
   **构件约定**：计划声明 `artifacts` 时，执行器把文件按 `plan.artifacts[].id` 命名放进 `ARTIFACT_DIR`（不是 URL 里的文件名）；脚本必须按哈希匹配，不要硬编码 zip 名。`stability` 标出构件地址的更新方式：`rolling`（如 git-release 开发构建，同名文件会被下次 CI 覆盖，实测半小时即 404）优先换成 `tagged`/`stable`。
   网络/超时这类可恢复失败：同一 run 用 `install --retry --approved-plan <哈希> --register-test-record`（或 `repository --retry`）只重跑未成功的步骤；旧日志保留原名，新执行写 `-r2` 等文件，清掉的半成品记进 `installation.retry.cleared_paths`，失败记录进 `retry.history`。后续步骤即使参数不变，只要它用的启动器或声明构件变了就要重跑，不能沿用旧成功记录。执行器计算 `step_hashes`（命令、相关启动器与构件）并复核沿用日志与截图哈希，不由操作者填写复用结论。详细决策见 [恢复与重跑](../../../../skills/tool-video-pipeline/references/recovery.md)。
   大文件下载须可恢复：计划声明 `artifacts`（url + sha256 + bytes）时，执行器先流式写入 `.partial`，中断后按已有长度发 `Range` 续传，并核对 `Content-Range` 起止与总长；服务器不支持续传（返回 200）时从头重写，不会拼出错文件。脚本自己也应支持从 `ARTIFACT_DIR` 读取已校验构件，读者机器无缓存时按同一 URL 自行下载。
6. 保存 installation.json、环境、真实退出码、日志和 PNG。命令截图由浏览器渲染真实日志，标为“非终端原屏”；需要应用 UI 时另行真实运行截图并登记 assets。
7. 未预期失败时保留 blocked run。分析原因，完成独立核查和计划准备；按恢复参考选择同 run 重试或新 run，不把网络失败一律重装。计划内修复步骤的 resolves 只引用本计划实际失败步骤；跨 run 的旧错误保留在旧记录，不伪造为新 run 中发生。若需要外部条件或授权，给出具体方案及已验证依据；未解决错误阻断交付。
8. 成功后直接准备视频事实与内容；只有明确需要教程时才编写 tutorial.json：用途、前提、reader_guide、每个实际步骤的解释、真实报错的原因/解决步骤/复验结果、限制与退出方式。保留计划全部前提和限制；无报错时 troubleshooting 为空。
   `inherit_plan_notes: true` 时计划的前提与限制会自动追加，**去重只认完全相同的字符串**：教程自己的前提/限制要写计划里没有的互补项（读者侧注意事项），把计划的条目换个说法再写一遍会出现整段重复——交付前用 `deliver --preview` 读渲染稿当场就能看到。实测踩过两处：把「下载 47.7MB 源码包」这类计划前提又写了一遍，以及把「18 个朝代未逐项走查」的限制换个说法重复了一次。
   `install --register-test-record` 会把本次 installation 幂等登记进 `input/<content>/input.json` 的 `test_records`（时间取自真实记录），不必手抄。
   **教程文本会被机器校验**（`check` 与 `deliver` 都会跑）：TD-01 启动器文件名必须与 `one_click.path` 一致且带目录分隔符；TD-02 不许出现盘符吞分隔符（`D:mpv-run`）或紧邻重复（`launcherlauncher`）；TD-03 `launch`/`verification` 必须写出计划里的 `expected_output`；TD-04 每个实际执行步骤都要有解释。写 Windows 路径时优先用 `/`，别用 shell heredoc 生成含反斜杠的 JSON。

   同一 run 里 `--retry` 成功时，前一次失败也属于真实报错：`installation.retry.history` 会保留那些失败记录，教程必须为每条补 troubleshooting（用 `failed_log_path` 指回原始日志），内部预览保留这些证据对应关系，成功后随现场清理。历史不完整、日志/截图哈希不符或复用结论不含启动器变更时阻断交付，不能写“本次安装未发生报错”。

## 本机没有设备或系统时的 documented 范围

需要 iPhone、Apple Watch 这类本机没有的硬件才能完成的步骤，经用户明确授权（`config/discovery.json` 的 `allow_documented_verification`）后可走 documented 范围：

1. 计划标 `verification_scope: "documented"`，`limitations` 必须写明未在本机验证；`screening` 的 `verifiable` 仍按实际填 `no`，不改成 yes。
2. `install`/`one_click`/`verify` 三类步骤照旧必须是本机能真实执行的命令（例如取官方构件、校验 SHA-256、解包并检查包结构），执行记录只包含真跑过的步骤。
3. 未执行的设备侧步骤写进 `install_plan.documented_sources`（`doc_id`、URL、获取时间、run 内原文路径、SHA-256、可逐字找到的摘录）；官方依据照旧保存并校验。需要教程时再写入 `tutorial.json.documented_steps` 一一对应；已有教程漏引用、摘录不符或没写「未在本机」仍阻断。
4. 教程正文把「本机真实执行」和「依据官方说明」分成两段写，不把官方步骤写成实测结果；`deliver --preview` 读渲染稿时重点看这两段是否分开、限制是否齐全。

## Compose / 容器类项目

官方自托管方式就是 Docker Compose 的应用（如 we-promise/sure）：

1. 计划里只留一条真实命令族：系统 PowerShell 执行 `launcher/<name>.ps1`，由脚本自己找 `docker` 或 `podman` 与 compose 提供者。容器运行时是读者侧前提，写进计划前提与教程，不在 install 步骤里安装，也不申请管理员权限。
2. 脚本要能：按固定提交取 `compose.example.yml`（raw 失败降级 codeload 源码包，只解压该文件）、生成只含随机 `SECRET_KEY_BASE` 与数据库密码的 `.env`、`compose up -d`、轮询 `/up` 到 200 并打印成功标志；另留 `stop`（`compose down`）给读者退出。
3. Windows 上的 Podman：machine 连接在 `%APPDATA%\containers\podman-connections.json`，执行器把 HOME/USERPROFILE 指到项目内，脚本要从 `HKCU:\Volatile Environment` 还原 APPDATA/LOCALAPPDATA，连不上再 `podman machine start`。compose 项目名按安装目录哈希生成；不同目录共用数据卷会表现为 `PG::ConnectionBad: password authentication failed`。
4. 一键步骤在空目录里跑；端口被占用、容器 `Exited/Restarting` 要快速失败并打印 `compose ps` 与 web 日志尾部，不等到满超时。
5. verify 用应用自己的流程做功能复验（注册表单 + CSRF + 会话 + 登录后可访问页面），容器内再用应用自带命令确认迁移数、缓存 PING、数据库写入读回；只证明端口打开不算验过。
6. 把「Docker Desktop 路径脚本已实现但本次未实跑」写进教程限制，不把 Podman 的实测结论套到 Docker 上。

## 读者操作指南

reader_guide 四个字段分别写清：

- preparation：按真实验证记录准备运行时、终端与空目录。
- launch：如何引用 launcher/ 中的脚本及可复制命令。
- verification：对应实际记录的成功输出和功能结果。
- next_steps：接下来如何使用、停止服务或退出。

内部教程使用相对路径，列明本次系统、运行时、固定提交与测试时间。从零说明已验证的运行时准备、免费账号要求、终端位置和每一步的作用；需要尚未实际验证的系统安装步骤时明确限制，不虚构验证。读者操作须有真实记录支持；测试机命令和输出截图放在后面的验证记录。

## 交付

准备好内容包后，容器先按已审阅计划停止，再 `run --run <run> --bundle <项目内JSON>` 自动制作、QA、交付、清理和复核。正常流程无需另跑 check/qa/deliver/delivery-check；单阶段和 review、render --cover、deliver --preview 仅供主动排错。教程预览要求先有真实教程。仅保留视频与标题。

安装观察进入 facts 时，claim.test_record_id 和 input.test_records 绑定本次 installation.json；视频内容仍按 zh-scriptwriter 的项目介绍范围撰写。
