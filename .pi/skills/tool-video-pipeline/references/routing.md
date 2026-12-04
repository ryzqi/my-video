# 工具实测参考路由

工具实测的中间合同见 [完整工作流](../../../../docs/production-workflow.md)。资料位于 `.pi/reference-library/`，不需要逐个运行技能命令：

- 选题：`pipeline-skills/skills/source-radar/SKILL.md` → `topic-screen/SKILL.md`；角度交给 `topic-selector/SKILL.md`。
- 核验及内容：`deployment-verifier`、`tool-factcheck`、`zh-scriptwriter`；只有明确需要全文翻译才读 `readme-translator`。
- 分镜和真实素材：`video-art-direction`、`storyboard-planner`、`asset-planner`；辅助网页按需读 `playwright-cli` 的独立会话做法。
- 制作和排错：`voice-timing`、`content-qa`；只有已有导出统计且需要复盘才读 `metrics-review`。后续恢复见 [恢复指南](recovery.md)。
