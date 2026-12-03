# 与当前工作流交接

相对路径从本文件解析。先读 [本地入口与许可条件](../SKILL.md)，再按本表调用。许可不覆盖本次用途时，使用既有美术、分镜和 vidmoat 路径继续。

| 时点 | 负责技能与动作 | 交接结果 |
| --- | --- | --- |
| 事实与口语终稿 | tool-factcheck、zh-scriptwriter、studio-script、humanizer/humanizer-zh | facts/script/editorial_review 保持事实、价格、限制与哈希绑定；onetake 不增写产品主张 |
| 视觉方向 | [OpenMotion](../../openmotion/SKILL.md) | 依据任务、受众与真实界面选主风格，在 visual-direction.md 记录理由 |
| 多场景分镜前 | onetake | 同一笔记补每镜信息职责、前后承接、快慢与阅读窗口、所需真实素材及能力差距；不重新选风格或要求三案审批 |
| 美术与采集计划 | [video-art-direction](../../pipeline-skills/skills/video-art-direction/SKILL.md)、[asset-planner](../../pipeline-skills/skills/asset-planner/SKILL.md) | 将意图映射到已有模板、色调和真实取景；审阅 recording_plan 后由项目 record 真实录制 |
| 分镜与素材落地 | [storyboard-planner](../../pipeline-skills/skills/storyboard-planner/SKILL.md) 与 asset-planner | storyboard/assets 绑定实际 scene/asset/clip ID 和素材入出点；缺素材先补录或改场，不伪造操作 |
| 配音与时间线 | voice-timing；vidmoat 的 pacing、audio-ducking、music-bed | 实际 voice/align 后核对阅读窗口和素材覆盖；本地 timeline/mix 处理时长与声音 |
| 渲染与自动检查 | Remotion 技能、[content-qa](../../pipeline-skills/skills/content-qa/SKILL.md) | 项目 render/qa；自动检查不包含上游 carry score、still share 或审美判断 |
| 主动排错与交付 | 仅按需回到 onetake 的问题参考；正常交付沿用本地 CLI | 修正受影响产物后重跑对应阶段及 QA；通过后 deliver/cleanup/delivery-check |

## 将建议映射到现有能力

| onetake 工艺 | 当前可执行方法 | 限制 |
| --- | --- | --- |
| 上一镜引出下一镜 | 延续同一任务、关键词、真实界面区域或构图关系 | 独立场景不能保留同一个 DOM 对象；不承诺变形、遮罩或一镜到底 |
| 快慢与重音有变化 | 根据事实密度安排模板、景别、口播段落和真实片段 | 首场 ≤3 秒、单场 ≤8 秒；不复制 ≥4 倍时长比例，不拖静音 |
| 阅读时降低干扰 | 少正文、清晰取景，截图可选 scroll:none | 模板相机仍可能推进；没有逐镜完全静止开关，不宣称静止检查通过 |
| 从上下文进入细节 | 真实全景后接真实特写，clip.focus 或局部截图 | 不重绘 UI，不放大低清图，不伪造点击和结果 |
| 声音强调关键变化 | 原创程序伴奏、轻音效与人声侧链闪避 | 不启用上游下载、Kokoro、faster-whisper 或独立混音 |
| 编写可复现的动效 | 当前帧驱动的 Remotion 模板 | 无 motion/camera/transition 自由字段；开发需求另走代码、合同与验证 |

仅调整工艺与调度时做来源完整性、链接、技能发现和说明一致性核对。未改变生产合同、模板或检查器时，不新增 Schema、QA 编号、运行时评分或生产成功声明。
