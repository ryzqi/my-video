# 按选题选择视觉主题与动效工艺

每期先确定观众要完成的任务、输入对象、关键操作、输出及最难看懂的地方，再选主题。主题决定信息层级、主体、比较方式和镜头关系，不只是换背景色。同一个工具讲不同任务可以用不同主题；“AI”“开源”或来自 GitHub 不能直接推出科技风。

## 主技能内部选择

1. **OpenMotion 定方向。** 读 [OpenMotion 本地入口](../../../reference-library/openmotion/SKILL.md)，按下表选一个主主题；确有独立信息职责时才加一个辅助主题，并指出用于哪镜。只读选中的一至两份 `DESIGN.md`。用户已指定或已确认的风格优先，修订沿用未受影响的决定。
2. **motion-design-skill 定焦点。** 读 [motion-design](../../../reference-library/motion-design-skill/skills/motion-design/SKILL.md) 的 Three Pillars、Motion Personality 与 Choreography Essentials；按需要补[主体与编排](../../../reference-library/motion-design-skill/skills/motion-design/director/choreography.md)。选一项动效性格作为设计意图，每镜明确主体、先后阅读顺序和一次要解释的状态变化，再写图层、坐标和触发语句。性格名称不是可执行参数，采用的效果须有本地实现。
3. **onetake 定承接。** 多镜叙事读 [onetake 本地入口](../../../reference-library/onetake/SKILL.md)，先按其中的许可条件判断能否采用。适用时安排同一输入如何进入操作、比较和结果，必要时读其承接参考；简单单场或局部改字无需整套加载。用途未明或不具备许可时，在内部记明未采用，继续按本地[分镜与动效](motion-design.md)和 [vidmoat production-motion](../../../reference-library/vidmoat/skills/vidmoat/production-motion/SKILL.md)的一镜一动作、句意承接原则设计。读取许可说明不记成已应用 onetake 工艺。
4. **落到当前能力。** 按[逐镜编写画面](visual-recipes.md#逐镜编写画面)写 `episode.json`，在同目录 `visual-direction.md` 或已有设计记录中，把所读参考对应到具体镜头和字段。其他技能只在解决明确问题时使用，见[技能分工](skill-routing.md)。

这里使用本地已安装技能的工艺指导。默认仍由 `life-video-pipeline` 一次完成，不让操作者逐个调用，不启动旧专项流程。上游网页字体、色板、交互毫秒值、音频、云渲染、外部服务与审片阈值不自动进入生产；实际字幕和镜头时长仍按固定 CosyVoice3 基线生成的语音计算。

## 从任务选主题

下表是选题到构图的起点，不是关键词分类器。最终理由须指出本期的具体输入、难点和观众要读清的内容；不要逐期复制同一理由。

| 选题中的主要任务 | OpenMotion 主题原文 | 本地画面落点 |
| --- | --- | --- |
| 文件整理、搜索、日程、邮件等短操作 | [clean](../../../reference-library/openmotion/upstream/library/design/systems/clean/DESIGN.md) | 让归档对象、去向与选中范围一目了然 |
| 阅读、OCR、笔记、摘要、写作校对 | [editorial](../../../reference-library/openmotion/upstream/library/design/systems/editorial/DESIGN.md) | 保留原文的上下文，标注遗漏处和字词边界 |
| 表格提取、数字核对、数据整理 | [dashboard](../../../reference-library/openmotion/upstream/library/design/systems/dashboard/DESIGN.md) | 保留单位、坐标和同一尺度，用已核数字或明确的演示输入推导几何关系 |
| 图片、设计、视频、演示等创作任务 | [creative](../../../reference-library/openmotion/upstream/library/design/systems/creative/DESIGN.md) | 把作品主体留给观众看，需要真实作品差异时使用同尺度、可核验的裁片 |
| 学习、生活、首次使用工具的分步任务 | [friendly](../../../reference-library/openmotion/upstream/library/design/systems/friendly/DESIGN.md) | 把操作结果放在实际对象旁，给初次使用者留出阅读时间 |
| 会议、团队协作、业务交接、隐私设置 | [professional](../../../reference-library/openmotion/upstream/library/design/systems/professional/DESIGN.md) | 先看权限、范围和输出，明确哪些内容无法取得 |
| 活动、音乐、运动等本身需要鲜明视觉表达的任务 | [energetic](../../../reference-library/openmotion/upstream/library/design/systems/energetic/DESIGN.md) | 用节奏或动势强调任务本身的变化，避免每镜重复装饰 |
| 已获选题授权、确需展示命令或代码的开发任务 | [mono](../../../reference-library/openmotion/upstream/library/design/systems/mono/DESIGN.md) | 命令与结果对位，长命令放笔记，开源来源本身不决定视觉方向 |

同一选题有多种可能时，按“最需要被看懂的内容”选择。例如网页剪藏主要核对正文与旁注时用 editorial，主要教文件归档顺序时用 clean。同一个视觉方向也能产生完全不同的画面。主题只帮助取舍，不分配模板、颜色、镜数或镜头顺序。

## 主题必须变成字段

`life direction` 只读近期导出和已入围数据，不上网、不配音、也不生成整份稿件。由主技能读当期 `shot_brief`，从证据推导画面，再编写本期专用的指令。旧稿仍可按已有 `video_look` 与面板渲染。

| 设计决定 | 实际生效的位置 | 如何检查 |
| --- | --- | --- |
| 观众跟随哪个对象 | `visual.prop` 记录对象类别，`visual.canvas.layers[].draw` 绘制实际对象 | 挡住标题还能分清输入与结果 |
| 证据的尺度、密度和留白 | `canvas.background`、坐标、字号和颜色 | 不同数值、文本长度和裁片是否改变了构图 |
| 哪个动作会改变判断 | `cue`、`from` 与动作前后的图层 | 读到对应语句时能看清条件怎样变化 |
| 上一镜如何引出下一镜 | 后续镜头 `bridge` 与对象的坐标、取景和状态 | 上镜停稳处与下镜起点是否吻合，转移焦点要能说明原因 |
| 小红书如何独立阅读 | 五页标题层级、对照、示例与行动内容，独立选 `cover_layout` | 单看图文能找到操作条件和例子 |

`theme/style_id/personality/camera/transition` 均不是当前生活稿件字段。主题与技能选择写内部记录，生产 JSON 只用已支持字段。必要效果缺少实现时记录差距并用准确的现有表达；离开该效果就无法讲清的任务须换表达或另做明确范围的实现，不能仅在笔记宣称完成。

## 配音前核对

在一份内部设计记录中保留以下内容，无需新审批或新 CLI 阶段：

- 本期任务、输入、输出、主体和最难理解的地方。
- 主主题、可选辅助主题及其使用镜头；针对本期的选择理由，并记录关键图层及小红书 `cover_layout`。
- 实际读取的技能/章节，采用的方法及其对应的镜头和字段；未采用 onetake 等候选的原因。
- 代表镜头如何展示输入、关键条件和结果；相邻镜头承接对象、实际变化及能力差距。
- `check` / `layout` 结果，`storyboard` 的抖音 PNG、小红书 JPG 路径，以及封面选择、查看发现与改正。

检查静态样张时对照主题理由：editorial 是否读得到原文和关键行，dashboard 是否保留单位和同尺度比较，friendly 是否步骤少而清楚。每项采用的方法都应能指到字段和样张，不能只列技能名称或“更高级、更精美”。布局、主体或内容修改后更新同一设计记录。

静态样张只能核对排版与内容落点。通过后仍按已确认的参数做一次正式批量配音。普通期不增加连续审片，新模板和复杂镜头按[动效验收](motion-design.md#让画面推进任务)核对。
