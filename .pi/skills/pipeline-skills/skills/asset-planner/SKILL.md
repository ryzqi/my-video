---
name: asset-planner
description: 仅显式工具实测介绍流程。为分镜准备真实截图、原创信息卡或示意图；按整屏/特写/拼贴三种取景采集，产出带来源、抓取时间、哈希和场景引用的 assets.json。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 准备素材

优先真实交互片段，先读 docs/production-workflow.md，审阅 recording_plan.json 后执行 record。agent-browser 的定位/滚动方法由项目既有 Playwright 实现，不另装运行时；记录实测源帧率并输出 30fps。recordings.json 绑定源网址、操作、重点区、时间和哈希，storyboard.clip 引用真实片段。仅截图或缺设备时明确 documented 限制，不冒充操作演示。

record 先检查所有片段的初始页面，汇总问题后才启动任何录像，不执行预检动作。focus_selector 必须唯一可见、宽高至少 100px 且完整位于 viewport；所有 hover/click 目标在初始页面也须唯一可见。采用稳定属性，避免每次加载改变的生成 ID；只在前序动作后出现的目标不能通过当前预检。真正操作前重新检查，出现重复匹配就失败，不自动取第一项。RP-01 仅核对合同、片段 ID、模式和动作总时长，不能替代真实浏览器预检。

输入 script.json、facts.json，与 storyboard-planner 先约定 scene_id 和 asset_id，再完成两份清单并核对引用。输出字段见 schemas/assets.schema.json。

读取 visual-direction.md 中按 [OpenMotion 风格选择](../../../openmotion/references/style-routing.md) 确定的工具用途与主风格：阅读类看文字内容，数据类看表格/数字层级，创作类看真实作品/编辑界面，生活与协作类看任务步骤。按 [video-art-direction](../video-art-direction/SKILL.md) 的阅读中心选择页面状态与取景：先保存真实来源，再采集能读清重点的视口/元素。采用 [onetake](../../../onetake/SKILL.md) 的任务同时读取同一笔记中的承接对象与所需素材：为相邻全景/特写采集同一真实任务的对应区域，保留状态和上下文；缺素材就补采或改场。不要靠堆截图或重绘界面制造效果；上游 product-demo 的 UI replica 不进入真实证据或操作演示。示意图保持主次，图片与最终素材哈希一并核对。

1. 根据场景内容选择真实官方截图或原创信息卡，每张只服务一个要点。登记 asset_id、kind、file、is_illustrative、scene_ids。official_screenshot / official_recording 同时填写 source_url、retrieved_at、文件 content_hash（AS-02 / AS-03）；不登记许可类型。
2. 用项目本地 playwright-cli 辅助采集真实页面，设置 PLAYWRIGHT_BROWSERS_PATH=0，先核对当前命令帮助与项目内缓存/输出路径；使用独立会话，避免私人账号及含凭证页面。先读页面快照，再用当前快照的元素引用操作；导航或界面变化后刷新引用。正式 claim 仍走 capture/text/，浏览器交互快照不是事实正文。
3. 按镜头取景，不要一律截 1280×800 的整页缩略图：
   - `screenshot-focus`（整屏平移）：仅采本场重点区域，必要时采 1080 宽的长截图，页面滚到要讲的位置；顶部留 0，避免浏览器地址栏/书签栏。
   - `ui-screenshot`（界面特写）：只截目标区域，或 1440×1200 视口让关键文字够大；画面里至少有一处文字在手机上能读。
   - `screenshot-grid`（2–3 张拼贴）：一张产品/定价页 + 一张实际功能界面，宽高比接近，别混用横竖图。
   - `hook` 的倾斜特写：优先用最有辨识度的界面元素，不要用 logo 墙。
4. 原生 2x 设备像素比采集；不要放大低分辨率截图。截图中若含个人信息、邮箱、令牌、内部地址，重新采集干净状态或裁掉，不能进入交付。
5. 原创信息卡用 kind=original_card，无需来源字段。概念图用 is_illustrative=true，对应场景 asset_kind=illustrative 并填写 display.illustrative_label。
6. 需要图解时可用 baoyu-diagram 制作确定性 SVG；先核对模板呈现能力：`hook`、`ui-screenshot`、`diagram`、`screenshot-focus`、`screenshot-grid` 会画图片，其他模板只排版文字。`screenshot-grid` 按 asset_ids 顺序使用前 3 张；其余单图模板使用第一张，多挂的素材会被登记但不出现。
7. 核对素材所示内容与脚本事实一致、关键文字可辨；截图缺失时重新正式采集或使用原创卡片。画面规则见项目 AGENTS.md。

截图记录 URL、抓取时间、可见状态和哈希；等待目标内容和字体加载完再截，采集完核对图片。Trace 仅在排查真实交互失败时按需使用，它会保存网络头、响应和 DOM；含账号凭证的流程不用 trace 作交付证据。结束只关闭本次会话，不运行全局 kill-all、全局安装或接管用户浏览器。

与 storyboard-planner 共同运行 `node src/cli.ts check --run "<目录>"`，处理 AS-01～AS-05。开发模板布局时按需参考 remotion-markup。
