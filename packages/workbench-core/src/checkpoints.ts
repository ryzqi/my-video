import type { MetricsSnapshot, PublishJob } from '../../schema/src/index.ts';

export const checkpoints = ['2h', '24h', '72h', '7d'] as const;
type Checkpoint = MetricsSnapshot['checkpoint'];
const hours: Record<Checkpoint, number> = { '2h': 2, '24h': 24, '72h': 72, '7d': 168 };

// 所有入口按带时区的真实收据计时，排期不能代替发布时间。
export function receiptTime(job: Pick<PublishJob, 'status' | 'platformPostId' | 'publishedAt'>, now: number) {
  if (job.status !== 'published' || !job.platformPostId || !/^[A-Za-z0-9_-]{1,256}$/u.test(job.platformPostId)) return null;
  if (!job.publishedAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(job.publishedAt)) return null;
  const time = Date.parse(job.publishedAt);
  const date = job.publishedAt.slice(0, 10);
  return time <= now && new Date(date).toISOString().slice(0, 10) === date ? time : null;
}

export function checkpointTime(published: number, checkpoint: Checkpoint) {
  return published + hours[checkpoint] * 3_600_000;
}

// capturedAt 是本地入库时间，只能排除过早记录，不能证明平台统计口径。
export function usableMetric(job: PublishJob, metric: MetricsSnapshot, now: number): boolean {
  const published = receiptTime(job, now);
  const recorded = Date.parse(metric.capturedAt);
  return metric.publishJobId === job.id && published !== null
    && recorded >= checkpointTime(published, metric.checkpoint) && recorded <= now;
}
