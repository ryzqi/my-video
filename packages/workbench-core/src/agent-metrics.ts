import { createHash } from 'node:crypto';
import type { WorkReview } from '../../schema/src/agent.ts';
import type { Indicator, PlatformData } from '../../schema/src/platform.ts';

// 保留平台单位；缩写数值只能得到页面展示精度，不补造未展示的位数。
export function metricNumber(value: string): number | null {
  const match = /^([+-]?[\d,]+(?:\.\d+)?)(万|亿|%|秒|s)?$/u.exec(value);
  if (!match) return null;
  const n = Number(match[1].replaceAll(',', '')) * (match[2] === '万' ? 10_000 : match[2] === '亿' ? 100_000_000 : match[2] === '%' ? 0.01 : 1);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function metric(rows: Indicator[], labels: string[]) {
  const row = rows.find(row => labels.includes(row.label));
  return row ? metricNumber(row.value) : null;
}
export function currentWorkReviews(data: PlatformData): WorkReview[] {
  const rows: WorkReview[] = [];
  for (const platform of data.synced ?? []) {
    const account = data.accounts[platform];
    if (!account?.works) continue;
    for (const work of account.works) {
      const views = metric(work.metrics, ['播放', '观看']);
      const likes = metric(work.metrics, ['点赞']);
      const comments = metric(work.metrics, ['评论']);
      const collects = metric(work.metrics, ['收藏']);
      const shares = metric(work.metrics, ['分享']);
      const completion = work.metrics.find(row => ['完播率', '视频完播率'].includes(row.label));
      const rawCompletion = completion?.value.endsWith('%') ? metricNumber(completion.value) : null;
      const completionRate = rawCompletion !== null && rawCompletion <= 1 ? rawCompletion : null;
      const interactions = likes !== null && comments !== null && collects !== null && shares !== null ? likes + comments + collects + shares : null;
      const missing = [views === null ? '播放或观看量' : views === 0 ? '播放或观看量为零，无法计算互动率' : '',
        completionRate === null ? '完播率（图文或页面未提供时不适用）' : '',
        ...[likes === null ? '点赞' : '', comments === null ? '评论' : '', collects === null ? '收藏' : '', shares === null ? '分享' : '']].filter(Boolean);
      const id = createHash('sha256').update(JSON.stringify([platform, account.name, work.title, work.published])).digest('hex').slice(0, 24);
      rows.push({ id, platform, account: account.name, title: work.title, published: work.published, capturedAt: account.capturedAt,
        views, completionRate, likes, comments, collects, shares, interactions, interactionRate: views && interactions !== null ? interactions / views : null,
        metrics: work.metrics, diagnosis: '', nextAction: '', missing });
    }
  }
  return rows;
}
