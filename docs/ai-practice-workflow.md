# AI 实操 V6

账号一句话：**实测 AI 工具、Skill 和开源项目，帮普通人做完一件事。** 把真实的“卡住 → 试了什么 → 现在怎样 → 哪些时候别这么做”留给观众，不做产品发布会。真正有帮助、任务广泛、结论是自己的才进入生产；不承诺爆款。抖音在前两镜给出结果，小红书五页中第 2 页给可直接利用的对照、第 4 页给实测、第 5 页给可执行步骤。只交付本地中文视频和图文。

## 平时怎样留素材

可以直接在 Pi 这次请求里说一句，也可把下面格式存到已忽略的 `input/life/inbox/<日期>-<主题>.md`，自动选题会先读这些。不要把私人文件放入仓库。

```text
哪天：……
我用的工具和版本：……
原本要做的日常任务：……
当时的问题／新学到的那一步：……
我实际怎么试的，前后结果：……
什么情况下不管用：……
可公开或重做的样本：……
```

无此类合格素材才回退同行和趋势：[抖音热点](https://www.douyin.com/hot)、[小红书创作服务平台](https://creator.xiaohongshu.com/)、[GitHub Trending](https://github.com/trending) 和 [Google Trends](https://trends.google.com/trends/) 都只是寻找线索的入口，不等于已取得热度。技术问题也可在 [GitHub Issues](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests) 追原发和版本，不能充当普通人受众规模。先开原作只拆切入、结论何时兑现和遗留问题，再自己准备输入，给新结果与限制；不逐句改写、不复刻画面。统计数字不可见就记未知，不能写“全网都在用”。

## 一次完整的技能调用

```text
/skill:life-video-pipeline 自动选题并制作一期
```

内部流程：亲历或备用种子 → 独立需求与同题对照 → 官方来源和实测 → V6 选题闸门 → 抖音/小红书分稿 → 现有动效、中文配音与安全区 → 本地文件核验。仍使用已有 CosyVoice3，仍不自动发布，不恢复连续运动与节奏审片。选题和原创证据收进现有内部 selection.json，不变更历史成片回执格式。

## 回执（技能填写）

`input/life/practice/<id>.json` 须包含 `schema_version: "1.0.0"`、`subject` 与 `practice.test` 除 `receipt` / `sha256` 之外的字段。时间写 ISO 格式，按机器实际测试时间。字段见[离线板夹具](../tests/life/board.example.json)；其中日期、作者经历与市场观察是假数据，禁止复制到生产板。

| 字段 | 用途 |
| --- | --- |
| `tested_at`, `by`, `environment` | 何时，在什么版本、设备和权限里，谁实际做的：`creator` 或 `agent` |
| `input`, `before`, `after`, `boundary` | 脱敏的测试输入、基线、结果和不能外推的地方 |
| `visible_result` | 短且确实出现在 `after` 中的结果，供前两镜与示例页逐字或等价标点展示 |

`life practice-proof --receipt input/life/practice/<id>.json` 返回项目内路径和 SHA-256；`life select`、`run`、`preview` 核对哈希与板中字段。哈希不是作者身份或内容真实性的证明。无真实记录就不说亲历；有需要请观众参与验证，也不能把留评或取资源当作解决问题的必经门槛。

## 实操样题

「截图里的字怎么复制？先换清晰原图再识字」比「又一个开源 OCR 项目」更容易让观众判断是否用得到。对照同一行可公开文字的缩略图与清晰图；抖音直接亮结果，小红书给手机相册优先、开源工具替补、关键日期和号码核原图。开源候选 [Tesseract](https://github.com/tesseract-ocr/tesseract) 官方[识别质量说明](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html)解释分辨率等条件；不把单个样本阅读结果外推为中文截图准确率。开发时在 Tesseract 5.5.0 本地用同一行自造英文（RETURN BY FRIDAY）验证：原图返回完整一行；将字缩至 35×8 像素并加白边后，同一识别设置返回空结果。只是受控演示，不是作者的私人经历、观众数据或平台热度。

复盘可在用户授权后记录自己的发布数据：抖音比较同类视频的开头留存、收藏等，小红书看真实搜索词、收藏、评论中的复现问题。先读观众在哪一步卡住，下一期利用真问题，不凭裸赞数决定内容质量。
