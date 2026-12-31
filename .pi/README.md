# Pi 项目技能

在仓库根目录启动 Pi。日常在输入框执行 `/skill:life-video-pipeline 自动选题并制作一期`；默认 AI 工具和 Skill 的内容实测也在主入口；只有明确要求旧版安装、源码取证等专项流程才调用 `/skill:tool-video-pipeline`。

交互式 Pi 的命令补全中已有 `/ego-check` 时，执行它可离线核对工作台程序路径及当前会话的 MCP 候选工具。`/skill:workbench-ego` 是操作指南，不是连接回执。见[工作台手册](../docs/workbench.md)。两者均不参与日常视频生产。

- `skills/<name>/SKILL.md` 是 Pi 可发现的入口；各自的 `references/` 是按需加载的工作说明。
- `reference-library/` 在发现目录之外。它保存固定版本的规范、工艺参考和旧工具辅助材料；主技能只按题型读取适用的文档，不调用第三方命令、不执行上游流程。
- `scripts/` 是维护脚本，不是日常操作步骤；`skills-lock.json` 和 `skills-manifests/` 记录入口、来源和完整性。

从项目根执行 `node scripts/maintenance/verify-skills.ts` 检查发现目录与锁定文件。
