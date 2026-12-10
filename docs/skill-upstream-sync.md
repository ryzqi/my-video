# Pi 上游 Skill 同步
同步日期：2026-12-09。范围是仓库原有 12 个第三方来源的默认分支；`pipeline-skills` 为本项目自有适配。没有向 Pi 全局安装，也不新增默认生产入口。

| 来源 | 原版本 → 新版本 | 本仓库采用范围 |
| --- | --- | --- |
| Remotion | [a3f4098 → 95b307d](https://github.com/remotion-dev/skills/compare/a3f4098...95b307d) | 同步既有 Remotion 参考；核对移动地图文档改指向的 MapTiler 参考仍存在。只供相关题型和专项流程查阅，不升级 Remotion、不接入购买或云端服务。 |
| OpenMotion | [05fc0d6 → 12596a3](https://github.com/nexu-io/openmotion/compare/05fc0d6...12596a3) | 同步已纳入的原文，本地仍映射到 `video_look` 和封面字段；新游戏、云服务与额外素材未纳入。 |
| onetake | [4ea4258 → 10ca725](https://github.com/feitangyuan/onetake/compare/4ea4258...10ca725) | 同步节奏资料。保留非商用限制与本地回退，不恢复连续运动和节奏审片。 |
| agent-browser | [3daa20a → 95bad4a](https://github.com/vercel-labs/agent-browser/compare/3daa20a...95bad4a) | 更新已收录的浏览器参考；不安装新版 CLI、不改变登录和会话权限。 |
| Playwright CLI | [dc5f4d5 → 57a222a](https://github.com/microsoft/playwright-cli/compare/dc5f4d5...57a222a) | 现有选入文档字节未变，只更新来源锁。 |
| video-agent-skills | [a14ea2d → e431aef](https://github.com/Melvynx/video-agent-skills/compare/a14ea2d...e431aef) | 现有上游文件未变，保留 Studio Script 的本地简介；不导入 YouTube 技能。 |
| Marketing Skills | [68882ca → 911ac97](https://github.com/coreyhaines31/marketingskills/compare/68882ca...911ac97) | 选用的内容策略及视频技能未变，只更新来源锁。 |

Baoyu Skills、Humanizer、Humanizer-zh、Motion Design Skill 和 Vidmoat 的上游默认分支与现有锁一致，无需动文件。

版本锁、Git blob、文件 SHA-256 和字节数一起核对。本地适配另计，不能用 `--refresh-adapter` 把上游改动当成本地适配掩盖。保留上游原文的换行和 Markdown 空格。已收录文件改为链接其他选定资料时，补齐必要的只读文档，不解包上游完整资源。上游原文中的外部命令、授权、下载、账户和发布步骤不作为项目指令执行。

验证：从仓库根执行 `node scripts/maintenance/verify-skills.ts` 和 `node --test tests/life/skill.test.ts`。日常入口仍为 `/skill:life-video-pipeline 自动选题并制作一期`；独立工具实测入口保持按需使用。
