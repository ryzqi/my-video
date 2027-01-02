# Pi 项目技能

在仓库根目录启动 Pi。日常在输入框执行 `/skill:life-video-pipeline 自动选题并制作一期`；默认 AI 工具和 Skill 的内容实测也在主入口；只有明确要求旧版安装、源码取证等专项流程才调用 `/skill:tool-video-pipeline`。

日常任务由工作台把本轮热点、检索、原作引用和脱敏复盘传给 Pi。独立运行主技能会从 `node scripts/workbench/cli.ts --editorial-brief` 读取同一格式的资料。工作台通过项目内 ego lite CLI 操作平台，制作会话不启用 MCP。交互式 Pi 的 `/ego-check` 可离线核对路径及候选工具，连接检查见 [workbench-ego](skills/workbench-ego/SKILL.md) 和[工作台手册](../docs/workbench.md)。

- `skills/<name>/SKILL.md` 是 Pi 可发现的入口；各自的 `references/` 是按需加载的工作说明。
- `reference-library/` 在发现目录之外。它保存固定版本的规范、工艺参考和旧工具辅助材料；主技能只按题型读取适用的文档，不调用第三方命令、不执行上游流程。
- `scripts/` 是维护脚本，不是日常操作步骤；`skills-lock.json` 和 `skills-manifests/` 记录入口、来源和完整性。

从项目根执行 `node scripts/maintenance/verify-skills.ts` 检查发现目录与锁定文件。
