# 按工具用途选择风格

本表是本项目的编排指导，不是 OpenMotion 官方分类器，也不是自动风格检查。上游设计文档的色值、字体、网页交互时长不直接导入视频；本地 theme.ts、项目字体、字幕、事实和模板约束优先。

## 选择顺序

1. 先提取 brief/facts 中的目标受众、一个具体日常任务与核验范围，查看真实官方页面/界面素材。有明确的用户风格要求就采用；与事实或现有能力冲突时说明可落实的部分。
2. 根据实际产品材料确定画面性格。已有品牌和已确认视觉决定优先延续；通用表只补足缺失选择，不把品牌文字、配色或交互重绘成虚假的产品界面。
3. 用下表选择一个主风格，并写出“此工具因为何种任务/材料适合它”；跨用途工具按本条视频的讲述重点选。有真实需要时选择一个辅助风格，并说明用于哪个段落。
4. 对用途、受众或视觉材料不充分的情况，以 clean 的清晰排版作为暂定方向，记录缺少什么；不能把暂定风格写成产品事实，也不能用风格补齐缺失的官方证据。
5. 确认可用模板、tone 与素材能表达选择，再做分镜。沿用已有多模板、至少两种色调与可读性要求，不把“统一风格”理解为全片同一模板/底色。

## 用途与构图映射

每行是起点；同一类别可因具体产品材料改变选择。模板按镜头信息形态取舍，不要求把表中模板全部使用。

| 真实任务/材料 | 主风格候选与本地原文 | 如何落实到现有视频 | 避免 |
| --- | --- | --- | --- |
| 日程、文件整理、搜索、邮件等通用效率任务 | [clean](../upstream/library/design/systems/clean/DESIGN.md) | 短结果标题、少量要点、清楚的界面特写；paper 与 dark 交替，hook/statement → ui-screenshot/steps → pricing-card | 每个效率工具都用霓虹终端；把所有信息塞进清单 |
| 阅读、笔记、知识整理、写作等以文字内容为主 | [editorial](../upstream/library/design/systems/editorial/DESIGN.md) | 内容与阅读顺序优先，章节式短标题、纸面段落、真实文本区域特写；statement、screenshot-focus、ui-screenshot、source-card | 照搬上游衬线字体；整篇小字缩进手机屏；虚构文章或摘要 |
| 表格、数据分析、预算与可视化看板 | [dashboard](../upstream/library/design/systems/dashboard/DESIGN.md) | 模块与数字层级，dark 信息场配 paper 数字场；ui-screenshot 展示真实表格，stat 只用有依据的数值，diagram 标明示意 | 编造 KPI、涨幅或动态图表；把上游玻璃面板说成本地已实现 |
| 设计、图片、视频、演示等创作工具 | [creative](../upstream/library/design/systems/creative/DESIGN.md) | 作品/编辑界面为主，大字结论与真实截图交替；hook、screenshot-grid、ui-screenshot，accent 用于重点，保持正文可读 | 生成虚假作品、下载他人成片；把产品宣传效果当作实测 |
| 学习、习惯、生活与入门任务 | [friendly](../upstream/library/design/systems/friendly/DESIGN.md) | 清楚的短步骤、低信息密度、可辨认的真实界面；paper/适量 accent，steps、fit-card、ui-screenshot | 把亲和等同于儿童化、卡通化；降低正文对比或隐去费用 |
| 运动、活动或本身视觉鲜明的创作/生活工具 | [energetic](../upstream/library/design/systems/energetic/DESIGN.md) | 有证据支持的结果标题、强弱段落交替；hook/statement 与 screenshot-grid/steps 组合，accent 限关键段 | 每场弹跳/闪动；用高音量伴奏抢口播；认为所有消费 App 都应高能量 |
| 团队协作、会议、业务流程、隐私或安全工具 | [professional](../upstream/library/design/systems/professional/DESIGN.md) | 信息有序、条件与边界清楚，真实工作界面和流程优先；tool-intro、ui-screenshot、diagram、pricing-card、fit-card，paper/dark 交替 | 没有依据的安全保证、合规认证或性能数字；强行改成金融大屏 |
| 已另获选题授权、实际面向开发者且有命令/代码证据的工具 | [mono](../upstream/library/design/systems/mono/DESIGN.md) | 技术内容与真实命令短片段优先；terminal、diagram、ui-screenshot，dark 配 paper；沿用项目字体 | 仅因开源/GitHub 就采用；把开发工具重新设为大众工具；展示本机生产/回归过程 |

截图保持产品实际外观；外层排版与 tone 表达风格，不强制给所有截图染色。风格中的“干净、亲和、专业”落实为取景、信息层级与段落节奏，不能承诺已经换上文档中的字库、色板或动效。

## 交接记录

沿用 run 内 visual-direction.md，用短文记录即可：

- 工具与这条视频的任务/受众；facts 的 claim_id 与所看的官方素材 ID。
- 主风格、可选辅助风格、选择理由；上游参考相对路径。
- 主体是什么、哪些内容需要读清；选哪些 template/tone/scroll，以及哪些真实取景支撑选择。
- 延续的品牌/已有决定、未实现效果及可行替代；与上一版的变更原因。
- 代表场景和审阅观察点：开头、一个功能场、费用/条件场；记录实际抽帧或播放情况。

这些是人工编排笔记，不增加 Schema 字段、CLI 阶段、QA 编号或自动评分。

## 选择复核示例

- 开源阅读器与开源图表工具都来自 GitHub：前者以阅读任务选择 editorial，后者以数据层级选择 dashboard；来源相同不决定风格。
- 同一 AI 助手讲邮件处理时可用 clean，讲设计创作时可用 creative；AI 标签本身不决定风格。
- 隐私工具即使官方界面是亮色，也可用 professional 的有序信息结构；不强制切成黑客终端。已有明确品牌材料时据此调整。

示例只说明选择逻辑，不是工具事实、自动测试结果或成片质量证明。
