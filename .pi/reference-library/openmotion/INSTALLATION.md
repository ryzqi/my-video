# OpenMotion 安装记录

- 上游：https://github.com/nexu-io/openmotion
- 固定提交：05fc0d6b9bac7f1cefec5e481d399dd0a47fc834（2026-12-01T14:03:51Z）。
- Pi 入口：本目录 SKILL.md，名称 openmotion，中文本地适配；目录内 upstream/ 为保持原样的来源资料。
- 安装范围：上游 4 组技能文档 openmotion / openmotion-director / openmotion-production / openmotion-design 及其完整随附文件、LICENSE、5 份官方文档、package.json，另选 8 份 DESIGN.md，共 47 个上游文件。完整应用、风格 CSS/字体、运行时依赖、其余模板与媒体库均未安装。
- 来源文件逐一对照固定提交的 Git tree blob SHA-1、字节数，并记录本地 SHA-256；见 [完整性清单](../../skills-manifests/openmotion.json) 与 [锁文件](../../skills-lock.json)。本地适配文件单独列入清单，不冒充上游原文。

Pi 1.7.0 默认递归发现项目 .pi/skills；遇到含 SKILL.md 的目录即加载该入口，不再深入。因而本包只暴露 openmotion 一个技能，嵌套保留的云服务原文不会变成独立技能或覆盖本地入口。没有修改用户全局配置，也不需要复制到其他客户端目录。

已运行会话使用 /reload 重新扫描，然后可用 /skill:openmotion 显式调用；新会话在本项目目录启动即可发现。也可继续使用 tool-video-pipeline，它在脚本后转入本技能选择风格。

本接入是技能安装与工作流编排，不包含 OpenMotion 云 MCP、OAuth、Studio 或完整应用的配置；上游服务能力没有通过安装文档自动启用。已采用的方法、8 类风格与当前能力映射见 [选择指导](references/style-routing.md)。

在项目根执行 `node scripts/maintenance/verify-skills.ts` 复核来源与本地适配文件的完整性；现行流程与验证命令见 [生产工作流](../../../docs/production-workflow.md)。上游原文仅摘取本项目所需文档，文内指向完整应用其余文件的链接不属于本地运行依赖。文件完整性检查不代表实际成片已经完成风格与听感审阅。
