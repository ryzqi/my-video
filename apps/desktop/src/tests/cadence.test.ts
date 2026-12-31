import assert from 'node:assert/strict';
import test from 'node:test';
import { cadence, localDay, weekOf } from '../cadence.ts';

const topic = { id: 'dual', scheduledDate: '2027-01-03', targetPlatforms: ['douyin', 'xiaohongshu'], status: 'production' } as const;
const latest = { id: 'v2', topicId: topic.id, version: 2, qaPassed: true };
const old = { ...latest, id: 'v1', version: 1 };
const settings = { dailyDouyin: 1, weeklyXhs: 3 };

test('周一到周日按本机日历显示，跨年、闰日和前后周不丢天', () => {
  assert.equal(localDay(new Date(2027, 0, 1, 0, 1)), '2027-01-01');
  const week = weekOf('2027-01-03');
  assert.deepEqual(week, ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.deepEqual(weekOf('2027-01-04', -1), week);
  assert.equal(weekOf('2027-01-03', 1)[0], '2027-01-04');
  assert.equal(weekOf('2024-03-03')[3], '2024-02-29');
});

test('周历含所有已排期选题；只把封装成片/待终审最新通过稿计入各平台库存', () => {
  const topics = [topic, ...(['idea', 'editing', 'review_pending', 'archived'] as const).map(status => ({ ...topic, id: status, status })),
    { ...topic, id: 'pending', status: 'publish_pending' as const, scheduledDate: null, targetPlatforms: ['douyin'] as const }];
  const scripts = [latest, old, ...topics.slice(1).map(t => ({ ...latest, topicId: t.id, id: t.id }))];
  const result = cadence({ topics, scripts, publishJobs: [], settings });
  assert.equal(result.scheduled.get(topic.scheduledDate), 5);
  assert.deepEqual(result.stock, { douyin: 2, xiaohongshu: 1 });
  assert.deepEqual(result.minimum, { douyin: 3, xiaohongshu: 2 });
  const rejected = cadence({ topics: [topic], scripts: [{ ...latest, qaPassed: false }, old], publishJobs: [], settings });
  assert.deepEqual(rejected.stock, { douyin: 0, xiaohongshu: 0 });
});

test('重复任务不加库存，双平台仅扣除已发布的一端；周目标向上取整，零目标不预警', () => {
  const published = { platform: 'douyin', scriptId: latest.id, status: 'published' } as const;
  const result = cadence({ topics: [topic], scripts: [old, latest], publishJobs: [published, published, { ...published, status: 'pending', platform: 'xiaohongshu' }], settings: { dailyDouyin: 0, weeklyXhs: 7 } });
  assert.deepEqual(result.stock, { douyin: 0, xiaohongshu: 1 });
  assert.deepEqual(result.minimum, { douyin: 0, xiaohongshu: 3 });
  const prior = cadence({ topics: [topic], scripts: [old, latest], publishJobs: [{ ...published, scriptId: old.id }], settings });
  assert.deepEqual(prior.stock, { douyin: 0, xiaohongshu: 1 }, '同一选题发布旧版后，不能把新版重复算作可用库存');
});
