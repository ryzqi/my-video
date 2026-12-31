# ego-browser 配方声明合同（未接通）

**平台配方尚未接通。** 本仓可以在项目内核对 ego lite 程序和 Skill，但没有经实盘验证的选择器或操作脚本。清单中的 `verified:false` 和 `officialVersion:null` 指配方兼容性，不记录开发机安装状态。

## 文件与安全边界

- `recipes.json`：声明两个平台、三个业务空间名、任务阶段及四路发现合同。不是脚本，禁止传给 `-e`、`eval`、`Function` 或 shell 执行。
- `selectors.example.json`：空选择器映射，不编造 DOM、操作 API、页面字段或平台审核结果。
- `src/index.ts`：`parseRecipeManifest(unknown)` 严格解析声明；`inspectRecipe(manifest, selectors, request)` 只核验并返回 `status:"Blocked", exitCode:2`。没有任意 JS 输入，没有执行器、子进程或网络访问；即便自行将 verified 改为 true 也会拒绝。空配置、未知字段、错平台/阶段、无效日期和缺少核验都不能执行。

## 官方入口与后续核验条件

按[项目 Skill](../../.pi/skills/workbench-ego/SKILL.md)先做只读文件检查。官方程序版本、指南版本、浏览器连接、账号身份和平台页面兼容性分别核实。项目不修改全局 PATH，不复制登录资料。CLI 启动或连接失败时按官方 MCP 指南处理；当前客户端不受支持且没有对应工具时，停止浏览器操作。

## 路线、阶段与数据合同

| 阶段 | Space | 声明能力 | 当前状态 |
| --- | --- | --- | --- |
| discover | niche-radar | keyword / creator_discovery / watch_rising / trending | 四路均未接通；只可从工作台人工/授权证据导入 |
| draft | dy-creator / xhs-creator | 对应平台的 draft_confirm 终审前填表 | 未接通；不登录、不上传、不点击发布 |
| metrics | dy-creator / xhs-creator | 对应平台的指标核对 | 未接通；不能伪造发布或采集回执 |

- 一个目标对应一个 TaskSpace；空间名不保证账号隔离。观测账号与正式创作者账号必须另行核验隔离；目前只声明 `niche-radar` / `dy-creator` / `xhs-creator`，没有创建 Space 或登录账号。
- `draft_confirm` 与 `stopBeforePublish:true` 固定，不支持自动发布。上传和对外写入均需单独授权。
- `exitCode:2` 统一表示阻塞、需人工处理，不表示运行成功。将来遇到登录失效、验证码、权限/字段变化必须停下交还人工，不能绕过。
- `rateLimit` 是未执行的合同预算：单并发、最小间隔 5000ms、每批最多 30 条；不宣称它是平台允许阈值，也不宣称已实现限流队列。禁止后台 timer 与偷偷巡检。
- 去重键固定为 `(platform, platformItemId)`；每项证据必须核对 `platform`、`platformItemId`、原帖 `url`、真实 `publishedAt` 和 `capturedAt`。不得猜日期、互动数、粉丝量或日期筛选生效情况。未来执行器须在入库前落实去重和时间窗，当前仅声明；工作台现有证据导入复用服务端去重/评分。
- 调用检查的请求仅接受 `{recipeId, platform, stage, date}`；date 必须为真实 `YYYY-MM-DD` 或 UTC ISO 时间。请求平台/阶段须与已声明配方一致；本检查不等于核验平台页面内容。

## 项目级 Pi 扩展

入口 `G:/mmm/.pi/extensions/workbench/index.ts` 使用 Pi 1.12.0 官方函数工厂、主机提供的 `typebox` 与 `registerTool`，注册一个本地命令 `/ego-check`（只看项目程序路径与本会话的 MCP 工具元数据，见[工作台手册](../../docs/workbench.md)）和六个工具：`workbench_db`、`quality_gates`、`compliance_guard`、`radar_pipeline`、`local_asr_tool`、`retro_injector`。所有工具输入均为 `{json:string}`，内部拒绝未知字段，返回 JSON 文本和 `details`；错误可修正重试。模型可见输出上限为 48000 字节，超限时返回合法 JSON 截断提示，完整数据保留在 `details`；不会为只读工具额外落盘。

写入/本地转写必须有交互 UI 并逐次 `confirm`，取消或无 UI 即拒绝。Runtime 动态按需创建且 `finally close`；工厂不建库、不启动进程、不加载 native、不改环境变量，不安装依赖。禁止发布收据登记、模型调用、导出生产、平台自动动作。ASR 可产生本地临时音频与证据文件，由已有 Runtime 管理，必须确认；非逐字对齐和未知标签不伪装为已识别。

snapshot 与 active 平台复盘规则读取采用 `DatabaseSync({readOnly:true})` 及固定表查询，验证共享 snapshot 结构，不执行 migration、不创建数据库；缺库返回 Blocked。SQLite 只读连接仍可能维护本地 WAL 派生文件，这不是操作系统级绝对无写沙箱。规则仅用户主动获取，未注册 before_agent_start，不全局注入。

质量闸和合规工具直接复用共享服务端 `qualityGate` / `scanCompliance`，只给本地编辑反馈，不代表平台审核或法律保证。

## 验证范围

[扩展测试](../../tests/workbench/extensions.test.ts)检查注册、只读、拒绝和确认行为；[工作台类型检查](../../tsconfig.workbench.json)包含扩展目录。要核对当前 Pi 的加载情况，在受信任的项目会话检查这六个工具，先用 `compliance_guard` 检查一句不含敏感信息的文字。工具能调用不代表浏览器已连接；无交互界面仍不允许写入。
