# 技能编排：每个工艺只解决一个问题

主 Skill 调度全程，用户无需手动调用第二个技能。下面是仓库固定版本参考的阅读顺序，不是 shell 指令；不执行参考里要求的安装、联网、发布、模型切换、自动版权假设或外部渲染。路径均相对项目根目录。

| 时点 | 必须做的工艺 | 使用的现有 Skill 与交给下一步的结果 |
| --- | --- | --- |
| 选题 | 亲历归纳与普通人任务覆盖 | `marketingskills/skills/content-strategy` 的 Audience/Goals：得到两个共享任务的普通场景、一个可见卡点和自然任务词，用独立需求、实测和官方入口核验 |
| 落笔 | 先写具体画面和矛盾，再写口语旁白 | `video-agent-skills/skills/studio-script` 的钩子与场景；`humanizer-zh/skills/humanizer-zh/SKILL.md` 去公告腔。结果：开场动作、条件翻转、结尾的一步；删掉对旁白的标题复读 |
| 分镜 | 子弹时间不等于节奏；每次动画交付一条新信息 | `motion-design-skill/skills/motion-design` 的层级和缓动；`vidmoat/skills/vidmoat/pacing` 和 `production-motion` 的停顿、克制位移。结果：主道具连续轨、解释镜的注意落点、对比第二项或步骤接哪句旁白 |
| 出图解 | 取最少图形表达关系，不装饰事实 | `baoyu-skills/skills/baoyu-diagram` 的层级、间距与流程图；对比给同一参照，步骤用同线顺序，机制只圈要看的部位。没有「先后」就不用箭头，没有单一赢家就不用✅/❌ |
| 小红书图文 | 先脱离旁白审读，再排成可翻阅的笔记 | 使用 Baoyu Diagram 的图解与字阶，不启动外部生成；依据[图文规范](image-note.md)输出独立五页 |
| 合成前排版 | 手机缩略状态下看得清、知道读哪一项 | `vidmoat/skills/core/caption-styling` 的对比与阅读节奏，`vidmoat/skills/vidmoat/titles` 和 `reframing` 的主次、安全区。事实与数字用已核验文字，字幕不与平台界面抢空间 |
| 只在问题存在时 | 确需演示原生界面或行业任务 | 查看[工具实测路由](../../tool-video-pipeline/references/routing.md)。Remotion/OpenMotion 只作时间线参考；素材默认用自己的输入和可展示输出重新画成对照；自有脱敏录屏可作为核验素材，不默认拼入视频。别人的录屏和画面不能代替实测 |

每个名称补上前缀 `.pi/reference-library/`；如路径是技能目录则打开 `SKILL.md`，只读表中用得到的章节。同一原理已在编排表和[镜头规范](motion-design.md)落为项目规则时，按规范执行即可，不必为「加载成功」通读上游。镜头设计的产出是稿件里的具体道具、关系标签和动作，不是引用一串技能名。
