import test from 'node:test';
import assert from 'node:assert/strict';
import type { MetricsSnapshot, Playbook, PublishJob } from '../../../../packages/schema/src/index.ts';
import { diagnoseMetrics, parseMetricsCsv } from '../../../../packages/workbench-core/src/domain.ts';
import { parsePlaybook } from '../../../../packages/workbench-core/src/validation.ts';
import { prefillMetricsCsv, reviewInsights, reviewRows } from '../review.ts';

const job: PublishJob = {
  id: 'dy-job', platform: 'douyin', scriptId: 'script', status: 'published', mode: 'draft_confirm',
  payload: { title: '同名作品', body: '', hashtags: [], declaration: '' }, mediaPaths: [], coverPath: '',
  scheduledAt: null, publishedAt: '2026-12-28T12:00:00Z', platformPostId: 'post', screenshotPath: null,
  errorCode: null, errorLog: null
};
const xhs: PublishJob = { ...job, id: 'xhs-job', platform: 'xiaohongshu' };
const metric: MetricsSnapshot = {
  id: 'metric', publishJobId: job.id, checkpoint: '24h', capturedAt: '2026-12-29T12:00:00Z',
  views: 1000, ctr: 0.02, retention2s: 0.2, retention5s: null, completionRate: null, avgWatchSec: null,
  likes: 5, comments: 0, collects: 0, shares: 1, newFollowers: 0
};

test('reviewRows 仅为已发布且有同任务 24h 数据的作品预填，不借用其他检查点或任务', () => {
  const rows = reviewRows({
    publishJobs: [job, { ...xhs, status: 'pending' }], playbooks: [],
    metrics: [{ ...metric, checkpoint: '2h' }, { ...metric, publishJobId: xhs.id }]
  }, Date.parse(metric.capturedAt));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].job.id, job.id);
  assert.equal(rows[0].draft, null);
});

test('reviewRows 同名双平台按任务分别诊断，预填为全新可提交草稿', () => {
  const metrics = [metric, { ...metric, publishJobId: xhs.id }];
  const rows = reviewRows({ publishJobs: [job, xhs], playbooks: [], metrics }, Date.parse(metric.capturedAt));
  assert.deepEqual(rows.map(row => row.draft?.bottleneckStage), ['hook', 'cover']);
  for (const [index, { job, draft }] of rows.entries()) {
    assert.ok(draft);
    const diagnosis = diagnoseMetrics(job.platform, metrics[index]);
    assert.equal(draft.publishJobId, job.id);
    assert.equal(draft.platform, job.platform);
    assert.equal(draft.rootCause, diagnosis.rootCause);
    assert.equal(draft.reusableRule, diagnosis.suggestedRule);
    assert.equal(Object.hasOwn(draft, 'id'), false);
    assert.equal(parsePlaybook(draft).reusableRule, diagnosis.suggestedRule);
  }
});

test('reviewRows 仅同平台同任务规则算已复盘，停用保留复盘记录；零播放或阅读量不作质量归因', () => {
  const saved: Playbook = {
    id: 'rule', publishJobId: job.id, platform: job.platform, active: false, weight: 1,
    sentiment: 'negative', bottleneckStage: 'hook', rootCause: '原判断', reusableRule: '原规则', createdAt: metric.capturedAt
  };
  const [row] = reviewRows({
    publishJobs: [job], metrics: [{ ...metric, views: 0 }],
    playbooks: [saved, { ...saved, id: 'general', publishJobId: null }, { ...saved, id: 'wrong', platform: xhs.platform }]
  }, Date.parse(metric.capturedAt));
  assert.deepEqual(row.rules, [saved]);
  assert.equal(row.draft?.bottleneckStage, 'data');
  assert.equal(saved.rootCause, '原判断');
});

const published = Date.parse('2026-12-28T12:00:00Z');
const hour = 3_600_000;
const history = { publishJobs: [job], metrics: [metric], scripts: [] };

test('reviewInsights 以收据时间为准，含到期瞬间，按时间列出同任务尚缺的检查点', () => {
  const data = { ...history, publishJobs: [job, { ...xhs, publishedAt: '2026-12-28T21:00:00+08:00' }] };
  assert.deepEqual(reviewInsights(data, published + 2 * hour - 1).due, []);
  const { due } = reviewInsights(data, published + 168 * hour);
  assert.deepEqual(due.map(d => [d.job.id, d.checkpoint, (d.dueAt - published) / hour]), [
    [job.id, '2h', 2], [xhs.id, '2h', 3], [xhs.id, '24h', 25], [job.id, '72h', 72], [xhs.id, '72h', 73], [job.id, '7d', 168]
  ]);
});

test('24h 对照排除提前填入的指标，满 24 小时以有效记录为准', () => {
  const due = published + 24 * hour;
  assert.deepEqual(reviewInsights(history, due - 1).groups, []);
  const early = { ...metric, capturedAt: new Date(due - 1).toISOString() };
  const result = reviewInsights({ ...history, metrics: [early] }, due);
  assert.equal(reviewRows({ ...history, metrics: [early], playbooks: [] }, due)[0].draft, null);
  assert.deepEqual(result.groups, []);
  assert.deepEqual(result.due.map(d => d.checkpoint), ['2h', '24h']);
  assert.equal(reviewInsights(history, due).groups.length, 1);
});

test('reviewInsights 不用排期、未发布任务、无效或未来收据作待办或历史样本', () => {
  for (const change of [{ status: 'pending' }, { platformPostId: null }, { platformPostId: 'bad id' },
    { publishedAt: null }, { publishedAt: '2026-12-01' }, { publishedAt: '2027-01-01T00:00:00Z' }] as const) {
    const data = { ...history, publishJobs: [{ ...job, scheduledAt: '2026-12-01T00:00:00Z', ...change }] };
    assert.deepEqual(reviewInsights(data, published + 24 * hour), { due: [], groups: [] });
  }
});

test('prefillMetricsCsv 只补空编辑框，保留空计数，补齐后可由现有导入器解析', () => {
  const { due } = reviewInsights(history, published + 72 * hour);
  assert.equal(prefillMetricsCsv('已有输入', due), '已有输入');
  assert.equal(prefillMetricsCsv('', []), '');
  const csv = prefillMetricsCsv('', due);
  assert.deepEqual(csv.split('\n').slice(1), ['dy-job,2h,,,,,,,,,,,', 'dy-job,72h,,,,,,,,,,,']);
  assert.throws(() => parseMetricsCsv(csv), /views/);
  const completed = csv.replaceAll(',,,,,,,,,,,', ',100,,,,,,1,0,0,0,0');
  assert.deepEqual(parseMetricsCsv(completed).map(m => m.checkpoint), ['2h', '72h']);
});

test('reviewInsights 只在同平台按 24h 互动与播放或阅读之比排序，保留小样本及原脚本，不借用新版', () => {
  const second = { ...job, id: 'other', scriptId: 'missing' };
  const zero = { ...job, id: 'zero' };
  const missing = { ...job, id: 'no-day' };
  const { groups } = reviewInsights({
    publishJobs: [job, second, zero, missing, xhs],
    scripts: [{ id: 'new', chosenHook: '新版', version: 2 }, { id: job.scriptId, chosenHook: '原稿', version: 1 }],
    metrics: [metric, { ...metric, publishJobId: second.id, views: 2, likes: 1, comments: 1, collects: 1, shares: 1, newFollowers: 20 },
      { ...metric, publishJobId: zero.id, views: 0 }, { ...metric, publishJobId: missing.id, checkpoint: '72h' },
      { ...metric, publishJobId: xhs.id, likes: 0, shares: 0 }]
  }, published + 72 * hour);
  assert.deepEqual(groups.map(g => [g.platform, g.samples.map(s => [s.job.id, s.interactions, s.ratio, s.script?.chosenHook])]), [
    ['douyin', [[second.id, 4, 2, undefined], [job.id, 6, 0.006, '原稿']]],
    ['xiaohongshu', [[xhs.id, 0, 0, '原稿']]]
  ]);
});
