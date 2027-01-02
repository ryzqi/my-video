# OpenMotion 安装记录

- 上游：https://github.com/nexu-io/openmotion
- 固定提交为 7390abc9237e80bf1846d5975f00a532c5c5466c（2026-12-29T10:40:34+08:00），于 2027-01-01 核对。
- 本目录 SKILL.md 由主技能按需读取，中文说明在本地维护。目录内 upstream/ 保留上游原文。
- 安装范围：上游 4 组技能文档 openmotion / openmotion-director / openmotion-production / openmotion-design 及其完整随附文件、LICENSE、5 份官方文档、package.json，另选 8 份 DESIGN.md，共 47 个上游文件。完整应用、风格 CSS/字体、运行时依赖、其余模板与媒体库均未安装。
- 来源文件逐一对照固定提交的 Git tree blob SHA-1、字节数，并记录本地 SHA-256；见 [完整性清单](../../skills-manifests/openmotion.json) 与 [锁文件](../../skills-lock.json)。本地适配文件单独列入清单，不冒充上游原文。

本适配位于 `.pi/reference-library/`，不作为 Pi 独立命令。主技能选择适用章节；工具专项流程也可按需读取。没有修改用户全局配置。

本接入是技能安装与工作流编排，不包含 OpenMotion 云 MCP、OAuth、Studio 或完整应用的配置；上游服务能力没有通过安装文档自动启用。已采用的方法、8 类风格与当前能力映射见 [选择指导](references/style-routing.md)。

在项目根执行 `node scripts/maintenance/verify-skills.ts` 复核来源与本地适配文件的完整性；现行流程与验证命令见 [生产工作流](../../../docs/production-workflow.md)。上游原文仅摘取本项目所需文档，文内指向完整应用其余文件的链接不属于本地运行依赖。文件完整性检查不代表实际成片已经完成风格与听感审阅。
