# 与工具介绍流水线交接

从本文件解析相对路径。总入口是 [tool-video-pipeline](../../pipeline-skills/skills/tool-video-pipeline/SKILL.md)；OpenMotion 在 script.json 后提供视觉决策，不取代官方证据、安装/页面核验或本地生产阶段。

| 时点 | 读取/决定 | 落点与下一步 |
| --- | --- | --- |
| 脚本完成 | facts/brief/script、真实界面与已有视觉笔记；按 [用途选风格](style-routing.md) 决定主/辅助风格 | 在 visual-direction.md 留理由；多场景介绍按 [onetake](../../onetake/SKILL.md) 许可条件补承接与节奏，再交给 video-art-direction；不适用时走已有本地工艺，无须新增风格确认 |
| 分镜前 | 主风格、观众要理解的变化、素材与能力差距 | storyboard-planner 只填现有 template、tone、scroll 与 display；没有 style_id 或自由镜头字段 |
| 素材准备 | 文字内容、数据、作品或工作界面各自的阅读重点 | asset-planner 按选定方向采集真实长图/特写/拼贴，核对来源、时间、哈希；不以参考素材冒充产品 |
| 配音与渲染 | 既有脚本、voice-timing 与实际字幕时间 | 沿用项目 CLI、字体、主题和 Remotion，不另建 OpenMotion 时间线 |
| 可选排错/返工 | 仅按需检查代表帧、手机尺寸及受影响片段；不作为交付条件 | content-qa 与恢复规则处理问题；保留已确认风格，只改本次有理由修改的部分 |
| 本地交付 | 自动 QA → deliver → delivery-check，无需审片或预览 | 仅视频与两平台标题落入 output，校验、自动清理后成功；内部教程/素材随现场删除；未验证的视觉效果不写通过 |

动作脚本借鉴上游的意图、可见变化、时间、承接与观察点；它在这里是现有视觉笔记的一部分。采用 onetake 时由其补充相邻镜头的承接、强调与阅读窗口，不再另建一份时间线或改选风格；完整交接见 [onetake 工作流映射](../../onetake/references/workflow-integration.md)。截图平移、步骤揭示、数字强调等只按本地已实现能力使用。对原本静止但需要阅读的镜头，允许有意静止，不为追求“始终在动”压缩阅读时间。

维护本接入时，原始参考由 [.pi/skills-lock.json](../../../skills-lock.json) 与 [来源清单](../../../skills-manifests/openmotion.json) 固定。修改工艺说明做路径/一致性核对；若真正改变契约、检查或渲染实现，才同步相应 Schema、checks 和运行时验证。
