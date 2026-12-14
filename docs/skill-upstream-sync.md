# Pi 上游 Skill 同步

当前版本见 [来源锁](../.pi/skills-lock.json)，文件校验值见 [完整性清单](../.pi/skills-manifests/)。

版本锁、Git blob、文件 SHA-256 和字节数一起核对。本地适配另计，不能用 `--refresh-adapter` 把上游改动当成本地适配掩盖。保留上游原文的换行和 Markdown 空格。已收录文件改为链接其他选定资料时，补齐必要的只读文档，不解包上游完整资源。上游原文中的外部命令、授权、下载、账户和发布步骤不作为项目指令执行。

验证：从仓库根执行 `node scripts/maintenance/verify-skills.ts` 和 `node --test tests/life/skill.test.ts`。日常入口仍为 `/skill:life-video-pipeline 自动选题并制作一期`；独立工具实测入口保持按需使用。
