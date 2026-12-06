# 发布数据复盘

本模块吸收了 [article2media](https://github.com/threerocks/article2media) 的发布后数据记录思路：一条内容保留多次观察快照，再按平台、内容支柱与发布后时长汇总。实现遵循 my-video 的本地优先原则，不复制其媒体引擎，不连接平台 API，也不自动读取账号数据。

## 设计边界

- **只录真实数据。** 操作者从抖音 / 小红书创作者后台或作品页读取后，手动填写。工具不抓取、估算、补齐或伪造指标。
- **一条内容、一个平台、一条帖子。** `content_id + platform` 唯一对应一个帖子 URL 和发布时间；跨平台分开记录。重复分发到不同帖子时，应使用独立选题 ID，避免把两条帖子合并。
- **快照追加，不覆盖。** 每次观察都记录 `observed_at` 与录入时间；同一观察时间不能重复添加。报告每条帖子只取最新快照，历史记录仍保留。
- **缺失不是 0。** 只填写平台真实展示的字段；没有收藏或涨粉数据就省略。互动率仅在播放、点赞、评论、分享四项齐全时计算。
- **比较必须同平台、同观察时长。** 报告按平台、内容支柱与发布后时长分组（0–24h、1–3d、3–7d、7d+），不跨平台比较。
- **样本量不是因果证明。** 组内帖子少于 5 条会显式标记“样本不足”；单项指标的有效记录少于 5 条也会单独提示。达到 5 条也只是最低比较门槛。仍需检查任务相似度、标题、内容质量、发布时间和分发环境。

## 录入格式

先确认该 `content_id` 已通过正式 `life run` 和 `life verify`，然后创建一个 JSON 文件。下面只展示字段结构，示例数值和链接必须替换为平台真实数据，例如 `input/life/metrics/inbox/ocr-note-xhs.json`：

```json
{
  "schema_version": "1.0.0",
  "content_id": "ocr-note",
  "platform": "xhs",
  "post_url": "https://www.xiaohongshu.com/explore/实际帖子ID",
  "published_at": "2026-12-04T18:00:00+08:00",
  "observed_at": "2026-12-05T18:00:00+08:00",
  "metrics": {
    "views": 1200,
    "likes": 86,
    "comments": 9,
    "shares": 4,
    "saves": 135,
    "follows": 8
  }
}
```

`platform` 只能是 `douyin` 或 `xhs`。`published_at` 和 `observed_at` 必须包含时区；观察时间不能早于发布时间。`metrics` 可用字段为 `views`、`likes`、`comments`、`shares`、`saves`、`follows`，全部为非负整数，至少提供一项。不要把未知、不可见或未统计的字段写成 0。

## 命令

```bash
# 录入一次平台快照；需要对应正式交付已存在且通过哈希核验
npm run life -- metrics add --record input/life/metrics/inbox/ocr-note-xhs.json

# 汇总本地全部记录，生成 Markdown 报告
npm run life -- metrics report
```

记录保存在被 `.gitignore` 忽略的 `input/life/metrics/history/<content_id>/<platform>.json`，报告写入 `input/life/metrics/report.md`。这些文件不会进入公开交付目录，也不会改变已签名哈希的交付物。

## 如何使用报告

- 先按同一平台、内容支柱和观察时长筛选，再比较相近任务；不同主题、发布时间和流量入口会影响结果。
- 只在两个选题 / 表达方向都同样符合受众需求、证据和制作条件时，把数据作为次级参考。
- 不因单条高播放就复制选题，不把相关性说成因果，也不把平台差异解释成内容质量差异。
- 互动率 =（点赞 + 评论 + 分享）/ 播放或阅读；收藏率、涨粉率分别独立计算。只有组成项齐全且分母大于 0 才计算。

## 与 article2media 的关系

借鉴其“发布后记数据、保留多次快照、样本不足时谨慎解释”的产品思想；这里使用独立的数据契约与 CLI 实现。没有复制 article2media 的代码、脚本或媒体资产。
