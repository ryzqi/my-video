# 安装范围与来源

本目录是项目本地 Pi 适配。入口 SKILL.md 与 references/workflow-integration.md 按本项目的真实媒体、Remotion 和自动交付规则编写；upstream/ 是保留原貌的上游资料。

| 项目 | 固定值 |
| --- | --- |
| 仓库 | [feitangyuan/onetake](https://github.com/feitangyuan/onetake) |
| 提交 | 10ca725efa17697e31fd48394df0921b18509d97 |
| 提交时间 | 2026-12-03T05:35:48-08:00 |
| Git tree | 2cc734e974f18884889b99c26f837d25b57b0f43 |
| 本地入口 | .pi/reference-library/onetake/SKILL.md（按需读取，不独立发现） |
| 来源清单 | [.pi/skills-manifests/onetake.json](../../skills-manifests/onetake.json) |
| 版本锁 | [.pi/skills-lock.json](../../skills-lock.json) |

安装 11 份原始文档：LICENSE、README.md、SKILL.md，以及 references/ 下的 3d.md、composition.md、motion-library.md、product-demo.md、reference-deconstruction.md、rhythm.md、sound.md、ui-reel.md。逐文件核对固定 Git tree 的 blob SHA-1、字节数、模式与本地 SHA-256，原文不换行归一化。适配文件另记 origin 与 SHA-256。

未安装上游 scripts/、lib/、templates/、字体、视频、音轨或应用依赖；文档中指向这些资源的命令不具备本地执行条件。运行时继续使用项目已有 Node、Playwright、Remotion、CosyVoice3、FunASR 与 FFmpeg，不新增依赖或全局配置。

Pi 不扫描本参考目录；本地适配由主入口按范围和许可选择，`upstream/SKILL.md` 不作为指令执行或第二个入口。

## 许可证

Required Notice: Copyright (c) 2026 Patrick. onetake is free for noncommercial use only.

保留完整 [PolyForm Noncommercial 1.0.0](upstream/LICENSE) 与上游 README。仅可在许可范围内使用；商业用途需要另行取得有效授权。本地适配与工作流登记不扩大上游许可，也不声明取得商用权。商用或用途未明且没有商业许可的任务按本地技能路由继续，不调用 onetake。

## 维护检查

从项目根 G:\mmm 执行 node scripts/maintenance/verify-skills.ts，核对固定原文与适配文件。只修改已审阅适配文件后，可用 --refresh-adapter 更新适配哈希，再执行默认只读校验；该参数不更新上游版本或原文哈希。改动执行能力或合同才同步 Schema、checks 与相应运行测试。
