# 按选题选择视觉主题与动效工艺

每期先确定观众要完成的任务、输入对象、关键操作、输出及最难看懂的地方，再选主题。主题决定信息层级、主体、比较方式和镜头关系，不只是换背景色。同一个工具讲不同任务可以用不同主题；“AI”“开源”或来自 GitHub 不能直接推出科技风。

## 主技能内部选择

1. **OpenMotion 定方向。** 读 [OpenMotion 本地入口](../../../reference-library/openmotion/SKILL.md)，按下表选一个主主题；确有独立信息职责时才加一个辅助主题，并指出用于哪镜。只读选中的一至两份 `DESIGN.md`。用户已指定或已确认的风格优先，修订沿用未受影响的决定。
2. **motion-design-skill 定焦点。** 读 [motion-design](../../../reference-library/motion-design-skill/skills/motion-design/SKILL.md) 的 Three Pillars、Motion Personality 与 Choreography Essentials；按需要补[主体与编排](../../../reference-library/motion-design-skill/skills/motion-design/director/choreography.md)。选一项动效性格作为设计意图，每镜明确主体、先后阅读顺序和一次要解释的状态变化，再写面板、重点行和动作标签。性格名称不是可执行参数，采用的效果须有本地实现。
3. **onetake 定承接。** 多镜叙事读 [onetake 本地入口](../../../reference-library/onetake/SKILL.md)，先按其中的许可条件判断能否采用。适用时安排同一输入如何进入操作、比较和结果，必要时读其承接参考；简单单场或局部改字无需整套加载。用途未明或不具备许可时，在内部记明未采用，继续按本地[分镜与动效](motion-design.md)和 [vidmoat production-motion](../../../reference-library/vidmoat/skills/vidmoat/production-motion/SKILL.md)的一镜一动作、句意承接原则设计。读取许可说明不记成已应用 onetake 工艺。
4. **落到当前能力。** 按[画面配方](visual-recipes.md)写 `episode.json`，在同目录 `visual-direction.md` 或已有设计记录中，把所读参考对应到具体镜头和字段。其他技能只在解决明确问题时使用，见[技能分工](skill-routing.md)。

这里使用本地已安装技能的工艺指导。默认仍由 `life-video-pipeline` 一次完成，不让操作者逐个调用，不启动旧专项流程。上游网页字体、色板、交互毫秒值、音频、云渲染、外部服务与审片阈值不自动进入生产；实际字幕和镜头时长仍按固定 CosyVoice3 基线生成的语音计算。

## 从任务选主题

下表是选题到构图的起点，不是关键词分类器。最终理由须指出本期的具体输入、难点和观众要读清的内容；不要逐期复制同一理由。

| 选题中的主要任务 | OpenMotion 主题原文 | 本地画面落点 |
| --- | --- | --- |
| 文件整理、搜索、日程、邮件等短操作 | [clean](../../../reference-library/openmotion/upstream/library/design/systems/clean/DESIGN.md) | 以 `screen` / `document` 为主体，宽面板给当前文件和目标；`steps` 写关键动作，`resolve` 给完成条件 |
| 阅读、OCR、笔记、摘要、写作校对 | [editorial](../../../reference-library/openmotion/upstream/library/design/systems/editorial/DESIGN.md) | `document` / `photo` 承载短原文；`compare` 同段对照，`explain` 的 `panels.focus` 指向遗漏或需核对的一行 |
| 表格提取、数字核对、数据整理 | [dashboard](../../../reference-library/openmotion/upstream/library/design/systems/dashboard/DESIGN.md) | `document` / `screen`，面板保留字段名、单位及条件，`compare` 同尺度比较；数值只来自证据或内部注明的演示设定 |
| 图片、设计、视频、演示等创作任务 | [creative](../../../reference-library/openmotion/upstream/library/design/systems/creative/DESIGN.md) | `photo` / `screen`，先明确要处理的对象与创作约束，比较条件和结果内容；必须靠真实作品差异才能讲清时先核对能力，文字面板不能替代作品实测 |
| 学习、生活、首次使用工具的分步任务 | [friendly](../../../reference-library/openmotion/upstream/library/design/systems/friendly/DESIGN.md) | `chat` / `phone` / 实际任务对象，少量短标签；`moment` 给第一步，`steps` 分解动作，`resolve` 保留不适用条件 |
| 会议、团队协作、业务交接、隐私设置 | [professional](../../../reference-library/openmotion/upstream/library/design/systems/professional/DESIGN.md) | `screen` / `document`，优先输入、权限、输出与边界；`explain` 突出条件，`steps` 展示顺序，不以主题替代事实或风险审查 |
| 活动、音乐、运动等本身需要鲜明视觉表达的任务 | [energetic](../../../reference-library/openmotion/upstream/library/design/systems/energetic/DESIGN.md) | 用短标题和明确的布局变化强调关键动作；只在已有动作范围内表达，不默认每镜弹跳、闪白或加速配音 |
| 已获选题授权、确需展示命令或代码的开发任务 | [mono](../../../reference-library/openmotion/upstream/library/design/systems/mono/DESIGN.md) | `screen` / `document` 放必要的短命令和对应结果；长命令留笔记，不仅因开源来源选 mono，不引入终端录屏的未实现承诺 |

同一选题有多种可能时，按“最需要被看懂的内容”选择。例如网页剪藏主要核对正文与旁注时用 editorial，主要教文件归档顺序时用 clean。至少三种适用布局仍按现行分镜规则执行；布局顺序随信息变化，不固定照抄五镜组合。

## 本地可执行的五套画面语法

选择源头是画面里的任务证据，而非随机换色。先看开场必须给观众读懂什么：

| `video_look` | 让画面说明什么 | 优先尝试的小红书封面 |
| --- | --- | --- |
| `documentary` | 原文、票据、档案或需要核对的一行 | `field-guide` 档案构图 |
| `proof-board` | 同尺度的两种条件或结果，观察差异 | `split-proof` 并列对照 |
| `kinetic-type` | 一条有证据的反常识判断或硬限制 | `type-poster` 字体海报 |
| `studio` | 照片、作品与裁片细节如何改变判断。单行图注可用大图构图 | `contact-sheet` 接触表 |
| `workflow` | 同一输入经过操作后发生什么变化 | `field-guide` 操作指南，也可按题独立选封面 |

`life direction` 只读已导出的本地制作记录与已入围数据，不调用模型、不查账号、不上网、不配音。推荐只是写作与构图起点；`life layout` 显示当前实际采用的两端选择。旧稿没填 `video_look` 时结合首两镜主体与布局、全片有无前后图选其一；已有明确版式优先，近四期仅影响有证据的候选排序。不轮换本不适用的版式。特殊效果不能替代真实证据。

## 主题必须变成字段

| 设计决定 | 实际生效的位置 | 能力边界 |
| --- | --- | --- |
| 观众跟随哪个对象 | `visual.prop`；各镜面板中的同一文件、文字或条件 | 主体跟随镜头任务；`video_look` 决定构图与动效表达。不要为追色换掉真实任务对象 |
| 先看内容、差异还是操作顺序 | `visual.layout`、`panels.title/lines`、`labels` | 只用现有 `moment/compare/explain/steps/resolve`；主题名不能作为新 layout |
| 同取景怎样展示变化 | [起图与终图](visual-recipes.md#用同一取景展示变化)的 `before_sha256` 和 `image_sha256` | 同像素尺寸，同一画面里只改变要说明的条件。更换构图另切一镜 |
| 哪一行最重要 | `panels[].focus`；同一份材料逐句核对可在 `explain` 加 `focus_path` | 只填行号；[逐句领读](visual-recipes.md#同一面板逐句领读)随语音定位，不是放大、框选坐标或自由动画 |
| 上一镜如何引出下一镜 | 后续镜头 `bridge` + 实际 `prop`、面板内容、布局变化 | `bridge` 是内部说明；通用交接由渲染器负责，自由文字不会生成鼠标、变形或镜头轨迹 |
| 动效支持哪次理解 | 主体、步骤标签顺序、内容重点及分镜拆分 | 随 `video_look` 应用本地实现，语义动作配合实际语音切点；无需自写动画参数 |
| 小红书如何承接视觉语言 | 五页独立的标题层级、比较关系、示例与行动内容 | 两端分别排版，封面可独立选 `cover_layout`；五图不是视频截帧 |

`theme/style_id/personality/camera/transition` 均不是当前生活稿件字段。主题与技能选择写内部记录，生产 JSON 只用已支持字段。必要效果缺少实现时记录差距并用准确的现有表达；离开该效果就无法讲清的任务须换表达或另做明确范围的实现，不能仅在笔记宣称完成。

## 配音前核对

在一份内部设计记录中保留以下内容，无需新审批或新 CLI 阶段：

- 本期任务、输入、输出、主体和最难理解的地方。
- 主主题、可选辅助主题及其使用镜头；针对本期的选择理由，并记录已锁定的 `video_look` 与 `cover_layout`。
- 实际读取的技能/章节，采用的方法及其对应的镜头和字段；未采用 onetake 等候选的原因。
- 代表镜头如何展示输入、关键条件和结果；相邻镜头承接对象、实际变化及能力差距。
- `check` / `layout` 结果，`storyboard` 的抖音 PNG、小红书 JPG 路径，以及封面选择、查看发现与改正。

检查静态样张时对照主题理由：editorial 是否读得到原文和关键行，dashboard 是否保留单位和同尺度比较，friendly 是否步骤少而清楚。每项采用的方法都应能指到字段和样张，不能只列技能名称或“更高级、更精美”。布局、主体或内容修改后更新同一设计记录。

静态样张只能核对排版与内容落点。通过后仍按已确认的参数做一次正式批量配音。普通期不增加连续审片，新模板和复杂镜头按[动效验收](motion-design.md#让画面推进任务)核对。
