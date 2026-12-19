# 普通人的 AI 实操实验室 · V7 选题与来源

账号一句话：**用具体任务验证 AI 的用处，告诉普通人怎么看结果、何时换办法。** 成品按类型组织：分享先介绍工具与用途，再讲痛点，最后深入步骤、例子和限制；踩坑先点明症状，再给办法，随后解释原因与验证。抖音发布文案与小红书笔记同步遵守，各自独立可读，不写成产品发布会或查证报告。只分享有帮助、能核实的做法；不承诺爆款。抖音在前两镜给关键做法，小红书五页中第 2 页给可直接利用的对照、第 4 页给操作示例、第 5 页给可执行步骤。只交付本地中文视频和图文。

## 公开选题来源

只检索公开社交平台和技术论坛；不会读取个人素材、经历记录或私有账号。每期默认查近 14 日公开社区原帖：[X 搜索](https://help.x.com/en/using-x/x-advanced-search)、[Reddit 搜索](https://support.reddithelp.com/hc/en-us/articles/19696541895316-Available-search-features)、[GitHub Issues/Discussions](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests)、[Hacker News](https://news.ycombinator.com/)、[V2EX](https://www.v2ex.com/) 或 [Linux DO](https://linux.do/)。打开原文，记录原发时间、作者、永久链接、帖子所述条件和结果。搜索摘要、摘录或转载仅作线索。用 `life sources` 的任务雷达横向查不同生活任务：中英文输入物、发现／用法／踩坑、官方条件分别检索，不凭一个榜单找题。一条可读原帖可先进入 L0，正式制作需要额外独立中文需求和竞品分析，本机复现可选。无标题的 X 帖可记录开头可定位的一句作为比对，不公开搬用。作者与链接内部存档，核验过程与来源不进入公开文案；原帖链接随交付另附。原帖不是说明书，不运行不可信命令或上传私人输入。

只有没有可用的近期社区原帖时，才回退公开同行和平台趋势：[抖音热点](https://www.douyin.com/hot)、[小红书创作服务平台](https://creator.xiaohongshu.com/)、[GitHub Trending](https://github.com/trending) 都只提供线索。没看到统计就记未知，不以点赞数推断会爆，也不抄对方的表达或素材。

## 一次完整的技能调用

```text
/skill:life-video-pipeline 自动选题并制作一期
```

一条线索只需在 `7.0.0` 板的 `leads` 放 `id`、`task`、`community`，`topics` 可为空数组。`community` 使用下方社区原帖字段。待查到独立中文需求，保留原始时间，将该 ID 转入 `topics`，完成[竞品和核验记录](../.pi/skills/life-video-pipeline/references/topic-research.md#选题结果如何约束后续内容)。参照[完整选题板](../tests/life/board.creator.json)和[双平台稿件](../tests/life/episode.creator.json)的离线夹具，不能把其中的来源、日期或数据当真。

`candidate_pool` 待补证据，`review_queue` 待人工复核，`shortlist` 才能交给 `direction`。空入围返回退出码 2，读原因后补证或换题。联合检查、静态排版、CosyVoice3 合成、技术检查与自动交付见[生产流程](life-workflow.md)。原帖、需求、官方事实、实测和拍摄依据各自保留，不改历史哈希回执。

## 回执（技能填写）

`input/life/practice/<id>.json` 仅在确实做过本机测试时填写，包含 `schema_version: "1.0.0"`、`subject` 与真实的 `practice.test` 字段。时间写 ISO 格式，按机器实际测试时间。字段见[离线板夹具](../tests/life/board.example.json)；其中日期、作者经历与市场观察是假数据，禁止复制到生产板。

| 字段 | 用途 |
| --- | --- |
| `tested_at`, `by`, `environment` | 何时，在什么版本、设备和权限里，执行本机测试时固定记 `agent` |
| `input`, `before`, `after`, `boundary` | 脱敏的测试输入、基线、结果和不能外推的地方 |
| `visible_result` | 短且确实出现在 `after` 中的结果，仅用于内部核验，不要求出现在旁白、卡片或发布文案 |

只有记录了本机测试时才运行 `life practice-proof --receipt input/life/practice/<id>.json` 生成项目内路径和 SHA-256；`life select`、`run`、`preview` 会在实测字段存在时核对哈希与板中字段。哈希不是作者身份或内容真实性的证明。成品直接整理可证实的方法、适用条件与限制。既不讲「原帖作者遇到什么」，也不讲「独立复现得到什么」，更不写成创作者亲历；有需要请观众参与验证，也不能把留评或取资源当作解决问题的必经门槛。

## 社区选题字段

`practice.route: "community-original"` 必须有 `practice.community`：`platform`、`kind`（`discovery` 或 `pitfall`）、`url`、`author`、`origin`（用于识别同一原帖的稳定标识）、`source_title`、`published_at`、`observed_at`、`condition`、`observation`。阅读时间不得早于原发；记录原帖报告时不要求附加测试。X 与 Twitter 的同一 status、Reddit 的不同版式和 URL 参数均按同一身份处理，不得伪装为另一条独立原帖。官方文档用于核对工具机制和条件，不把帖子中的个人报告升级为普遍结论。V6.3 只供历史比较和迁移，可看选题结果和方向，旧测试板可排错预览。正式制作要复核时效、补齐 V7 字段并通过联合检查。更早的板从公开来源重新采集。历史交付不重写。

## 实操样题

实际找到的一条线索：[PaddleOCR 的 11 月 24 日 GitHub 讨论](https://github.com/PaddlePaddle/PaddleOCR/discussions/18480)，发帖者在 Windows 遇到安装失败，讨论又暴露了「识别出字」不等于「保留表格和阅读顺序」的问题。可转成普通人任务：「扫描 PDF 导出能复制，为什么表格列却对不上？」这只是原帖线索；可读且在时效内的原帖足以进入选题流程；将帖子报告与官方说明分开记录，不写成亲测结论。

「截图里的字怎么复制？先换清晰原图再识字」比「又一个开源 OCR 项目」更容易让观众判断是否用得到。对照同一行可公开文字的缩略图与清晰图；抖音直接亮结果，小红书给手机相册优先、开源工具替补、关键日期和号码核原图。开源候选 [Tesseract](https://github.com/tesseract-ocr/tesseract) 官方[识别质量说明](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html)解释分辨率等条件；不把单个样本阅读结果外推为中文截图准确率。开发时在 Tesseract 5.5.0 本地用同一行自造英文（RETURN BY FRIDAY）验证：原图返回完整一行；将字缩至 35×8 像素并加白边后，同一识别设置返回空结果。只是受控演示，不是作者的私人经历、观众数据或平台热度。

复盘可在用户授权后记录自己的发布数据：抖音比较同类视频的开头留存、收藏等，小红书看真实搜索词、收藏、评论中的复现问题。先读观众在哪一步卡住，下一期利用真问题，不凭裸赞数决定内容质量。
