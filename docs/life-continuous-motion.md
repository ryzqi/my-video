# 连续镜头：开源方案与默认实现

旧版已经能移动图层，但每场重新画一个固定圆角面板、从头摆放图标，观众仍在看一页页「标题＋图标＋说明」。各段保持静止的场景越相似，越像 PPT；给每段再加一次翻页或淡入没有解决物件身份被切断的问题。

| 开源项目或实现 | 可借鉴的做法 | 本次取舍 |
| --- | --- | --- |
| [Motion Canvas](https://github.com/motion-canvas/motion-canvas) 的[引用与场景对象](https://motioncanvas.io/docs/references/)和[动画流程](https://motioncanvas.io/docs/flow/) | 动作持续作用于同一个节点；独立安排顺序和并行动作，而非让整个页面一齐动 | 采用「主物件轨＋揭示轨＋字幕轨」；不引入编辑器或新的浏览器依赖。 |
| [3Blue1Brown Manim](https://github.com/3b1b/manim) 的[示例](https://github.com/3b1b/manim/blob/master/docs/source/getting_started/example_scenes.rst) | 只让真正有对应关系的元素继承位置或变形，观众才看得懂「这个变成了那个」 | 同一道具从前一镜末帧原位置续走；换实物则做接手，**不是**任意形状变形，也不照搬样片。 |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | 用统一 HTML 时间线组织画面、素材与叙事，适合复杂定制 | 可作为未来定制路线；不用第二套运行时，不替换现有 TTS、字幕及交付 QA。 |
| [Remotion 的 TransitionSeries](https://www.remotion.dev/docs/transitions/transitionseries) | 转场本身需要有节奏，但整屏淡入、滑动不等于物件连续 | 参考帧级时间；不给所有镜头叠同一个页面特效。 |
| [FFmpeg per-frame overlay](https://ffmpeg.org/ffmpeg-filters.html#overlay-1) | 按帧插值合成已有插画与文字，画面时间可和语音测时一致 | 继续使用现有 FFmpeg 与 TypeScript，不引入付费服务、不搬运第三方素材。 |

## 实际启用

`/skill:life-video-pipeline 自动选题并制作一期` → `life run` → 一次中文 `renderLifeVideo` → 核对 `motion.renderer = editorial-illustration-v3`、匹配与接手数量 → 交付校验。预览走同一个渲染入口，预览不能转成正式发布件。

- 全片沿用同一块出血布景，不换带编号的全屏卡片。同物件沿前一镜末帧的位置移动到新构图；不同物件保留旧件离场和新件入场。中间标题退为辅助信息，比较项和解释标签靠近对应物件。
- 动画时钟跨字幕续走。后一条说明和解释文字参考实际第一句音频时长分步揭示，不修改语音长度和 SRT 时间。不会自动上传或发布，公开交付为抖音中文 MP4 与文案，沿用 CosyVoice3；小红书另走图文。
- `npm run test:life:media` 检查真实 FFmpeg 帧：同物件跨镜位置保留、随后产生位移，另测不同物件接手、字幕时钟、轨道和静音拒绝。帧测只能说明动作真的发生，不代表观众一定喜欢。

## Editorial Illustration V3

改动不只在提示词：同一张生成的低对比纸感底板跨全片复用，比较不再画暗示结论的箭头，解释镜按道具选择需要看的部位，步骤改为逐步出现的路径，结尾保留安静停顿。第二项和步骤与相关标签使用同一个按实际语音计算的时间点，字幕切换不重新播放入场。动作、标签、标题和字幕继续被上一版手机安全区约束。

本地主流程会生成 `review`（第一帧、每镜揭示后和结尾的抽帧图）。这是 .scratch 下的审片辅助，不作为封面、发布附件或交付凭证；该抽帧只服务抖音审片，小红书直接审阅有序原图，不使用视频截图。不能用抽帧替代一次带声音的审片，也不能据此宣称在抖音真机中已核验。
