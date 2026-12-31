import type { MetricsSnapshot, Playbook, PlaybookInput, PublishJob, Script, WorkspaceSnapshot } from '../../../packages/schema/src/index.ts';
import { checkpoints, checkpointTime, receiptTime, usableMetric } from '../../../packages/workbench-core/src/checkpoints.ts';
import { diagnoseMetrics } from '../../../packages/workbench-core/src/domain.ts';

export function reviewRows({ publishJobs, metrics, playbooks }: Pick<WorkspaceSnapshot, 'publishJobs' | 'metrics' | 'playbooks'>, now: number) {
  const dayMetrics = new Map(metrics.filter(m => m.checkpoint === '24h').map(m => [m.publishJobId, m]));
  const byJob = new Map<string, Playbook[]>();
  for (const rule of playbooks) {
    if (!rule.publishJobId) continue;
    const rules = byJob.get(rule.publishJobId) ?? [];
    rules.push(rule);
    byJob.set(rule.publishJobId, rules);
  }
  return publishJobs.filter(job => job.status === 'published').map(job => {
    // 与归档条件一致：停用只影响后续创作，不抹去已做过的复盘。
    const rules = (byJob.get(job.id) ?? []).filter(rule => rule.platform === job.platform);
    const metric = dayMetrics.get(job.id);
    if (!metric || !usableMetric(job, metric, now)) return { job, rules, draft: null };
    const diagnosis = diagnoseMetrics(job.platform, metric);
    const draft: PlaybookInput = {
      publishJobId: job.id,
      platform: job.platform,
      bottleneckStage: diagnosis.stage,
      rootCause: diagnosis.rootCause,
      reusableRule: diagnosis.suggestedRule,
      sentiment: diagnosis.stage === 'observe' ? 'positive' : 'negative',
      weight: 1,
      active: true
    };
    return { job, rules, draft };
  });
}

type Checkpoint = MetricsSnapshot['checkpoint'];
type DueMetric = { job: PublishJob; checkpoint: Checkpoint; dueAt: number };
type SourceScript = Pick<Script, 'id' | 'chosenHook' | 'version'>;
export type ReviewSample = {
  job: PublishJob; script: SourceScript | undefined; views: number; interactions: number; ratio: number;
};
type ReviewHistory = Pick<WorkspaceSnapshot, 'publishJobs' | 'metrics'> & { scripts: SourceScript[] };

export function reviewInsights({ publishJobs, metrics, scripts }: ReviewHistory, now: number) {
  const byScript = new Map(scripts.map(script => [script.id, script]));
  const byJob = new Map<string, Map<Checkpoint, MetricsSnapshot>>();
  for (const metric of metrics) {
    const entries = byJob.get(metric.publishJobId) ?? new Map<Checkpoint, MetricsSnapshot>();
    entries.set(metric.checkpoint, metric);
    byJob.set(metric.publishJobId, entries);
  }
  const due: DueMetric[] = [];
  const samples: ReviewSample[] = [];
  for (const job of publishJobs) {
    const published = receiptTime(job, now);
    if (published === null) continue;
    const entries = byJob.get(job.id);
    let day: MetricsSnapshot | undefined;
    for (const checkpoint of checkpoints) {
      const dueAt = checkpointTime(published, checkpoint);
      if (dueAt > now) continue;
      const entry = entries?.get(checkpoint);
      if (!entry || !usableMetric(job, entry, now)) due.push({ job, checkpoint, dueAt });
      else if (checkpoint === '24h') day = entry;
    }
    if (!day || day.views <= 0) continue;
    const interactions = day.likes + day.comments + day.collects + day.shares;
    samples.push({ job, script: byScript.get(job.scriptId), views: day.views, interactions, ratio: interactions / day.views });
  }
  const groups = (['douyin', 'xiaohongshu'] as const).map(platform => ({
    platform,
    samples: samples.filter(s => s.job.platform === platform).sort((a, b) => b.ratio - a.ratio)
  })).filter(group => group.samples.length);
  return { due: due.sort((a, b) => a.dueAt - b.dueAt), groups };
}

const columns = ['publishJobId', 'checkpoint', 'views', 'ctr', 'retention2s', 'retention5s', 'completionRate', 'avgWatchSec', 'likes', 'comments', 'collects', 'shares', 'newFollowers'];
export const metricsHeader = columns.join(',');

export function prefillMetricsCsv(current: string, due: DueMetric[]) {
  if (current || !due.length) return current;
  const blanks = ','.repeat(columns.length - 2);
  return [metricsHeader, ...due.map(({ job, checkpoint }) => `${job.id},${checkpoint}${blanks}`)].join('\n');
}
