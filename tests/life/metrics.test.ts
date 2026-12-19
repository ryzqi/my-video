import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendLifeMetricRecord,
  buildLifeMetricsReport,
  renderLifeMetricsMarkdown,
  validateLifeMetricRecord,
  type LifeMetricHistory,
  type LifeMetricRecord,
} from '../../src/life/metrics.ts';

const base: LifeMetricRecord = {
  schema_version: '1.0.0',
  content_id: 'ocr-note',
  platform: 'xhs',
  post_url: 'https://www.xiaohongshu.com/explore/abc123',
  published_at: '2026-12-01T00:00:00+08:00',
  observed_at: '2026-12-01T12:00:00+08:00',
  metrics: { views: 200, likes: 20, comments: 2, shares: 2, saves: 10, follows: 4 },
};

const content = { pillar: 'everyday' as const, topic: '图片 OCR 识别' };
const recordedAt = '2026-12-01T12:30:00+08:00';

test('funnel snapshots preserve measurement definitions and compare only observed, matched samples', () => {
  const context = {source:'后台作品分析',definition:'发布以来累计',denominators:{open_rate:'封面曝光', '5s_retention':'有效播放'},currency:'CNY'};
  const metrics = {impressions:2000,open_rate:0.1,'5s_retention':0.5,avg_watch_seconds:9.2,revenue:12.50,leads:2};
  const row = {...base,metrics,context,search_queries:['截图提取文字']};
  assert.throws(()=>validateLifeMetricRecord({...base,metrics}),/context/);
  assert.throws(()=>validateLifeMetricRecord({...row,metrics:{...metrics,open_rate:15}}),/0.*1/);
  assert.throws(()=>validateLifeMetricRecord({...row,context:{...context,denominators:{}}}),/分母/);
  assert.throws(()=>validateLifeMetricRecord({...row,context:{...context,currency:undefined}}),/币种/);
  assert.throws(()=>validateLifeMetricRecord({...row,metrics:{...metrics,leads:1.5}}),/整数/);
  const histories = Array.from({length:6},(_,i)=>{
    const item = validateLifeMetricRecord({...row,content_id:'ocr-'+i,post_url:base.post_url+i,
      metrics:{...metrics,open_rate:i===0?0.01:0.1}, context:i===5 ? {...context,definition:'自然日'} : context});
    return appendLifeMetricRecord(undefined,item,content,recordedAt);
  });
  const report = buildLifeMetricsReport(histories);
  assert.equal(report.groups.length,2);
  assert.equal(report.groups.find(g=>g.sample_count===5)?.medians.open_rate?.median,0.1);
  assert.deepEqual(report.posts[0]?.search_queries,row.search_queries);
  assert.match(renderLifeMetricsMarkdown(report),/封面曝光/);
  assert.match(renderLifeMetricsMarkdown(report),/12.50 CNY/);
  assert.deepEqual(report.diagnostics.map(d=>d.content_id),['ocr-0']);
  assert.deepEqual(buildLifeMetricsReport(histories.slice(0,4)).diagnostics,[]);
});

test('metric records require real non-negative values and explicit time zones', () => {
  assert.deepEqual(validateLifeMetricRecord(base), base);
  assert.throws(() => validateLifeMetricRecord({ ...base, metrics: { views: -1 } }), /非负安全整数/);
  assert.throws(() => validateLifeMetricRecord({ ...base, metrics: { likes: 1, unexpected: 2 } }), /未知指标/);
  assert.throws(() => validateLifeMetricRecord({ ...base, metrics: {} }), /至少填写一个/);
  assert.throws(() => validateLifeMetricRecord({ ...base, observed_at: '2026-12-01' }), /带时区/);
  assert.throws(() => validateLifeMetricRecord({ ...base, published_at: '2026-12-02T00:00:00+08:00' }), /不能早于发布时间/);
  assert.throws(() => validateLifeMetricRecord({ ...base, post_url: 'http://example.com/post' }), /HTTPS/);
  assert.throws(() => validateLifeMetricRecord({ ...base, invented: true }), /未知字段/);
});

test('snapshots append chronologically and reject duplicates or a different post', () => {
  const first = appendLifeMetricRecord(undefined, base, content, recordedAt);
  const later = { ...base, observed_at: '2026-12-02T00:00:00+08:00', metrics: { views: 500, likes: 40 } };
  const appended = appendLifeMetricRecord(first, later, content, '2026-12-02T00:30:00+08:00');
  assert.equal(appended.snapshots.length, 2);
  assert.equal(appended.snapshots[1]!.metrics.views, 500);
  assert.throws(() => appendLifeMetricRecord(appended, later, content, '2026-12-02T00:40:00+08:00'), /已有快照/);
  assert.throws(() => appendLifeMetricRecord(appended, { ...later, post_url: 'https://www.xiaohongshu.com/explore/other' }, content), /不一致/);
  assert.throws(() => appendLifeMetricRecord(appended, { ...later, content_id: 'other-topic' }, content), /不一致/);
});

test('reports use one latest snapshot per post, separate platform and age windows, and never fill missing metrics with zero', () => {
  const xhs = appendLifeMetricRecord(undefined, base, content, recordedAt);
  const douyinRecord = validateLifeMetricRecord({
    ...base,
    content_id: 'ocr-video',
    platform: 'douyin',
    post_url: 'https://www.douyin.com/video/123',
    published_at: '2026-12-01T00:00:00+08:00',
    observed_at: '2026-12-04T01:00:00+08:00',
    metrics: { views: 1000, likes: 50 },
  });
  const douyin = appendLifeMetricRecord(undefined, douyinRecord, content, '2026-12-04T01:30:00+08:00');
  const report = buildLifeMetricsReport([xhs, douyin], '2026-12-04T01:45:00+08:00');
  assert.equal(report.post_count, 2);
  assert.equal(report.posts.find(post => post.platform === 'xhs')!.window, '0-24h');
  assert.equal(report.posts.find(post => post.platform === 'douyin')!.window, '3-7d');
  const xhsGroup = report.groups.find(group => group.platform === 'xhs')!;
  assert.equal(xhsGroup.sample_count, 1);
  assert.equal(xhsGroup.small_sample, true);
  assert.equal(xhsGroup.rates.engagement!.median, 0.12);
  const douyinGroup = report.groups.find(group => group.platform === 'douyin')!;
  assert.equal(douyinGroup.rates.engagement, undefined);
  assert.equal(douyinGroup.medians.comments, undefined);
  const markdown = renderLifeMetricsMarkdown(report);
  assert.match(markdown, /样本不足，仅供参考/);
  assert.match(markdown, /缺失字段不补零/);
});

test('reports keep different content pillars in separate comparison groups', () => {
  const everyday = appendLifeMetricRecord(undefined, base, content, recordedAt);
  const wealthRecord = validateLifeMetricRecord({
    ...base,
    content_id: 'budget-note',
    post_url: 'https://www.xiaohongshu.com/explore/budget-note',
    metrics: { views: 300, likes: 30, comments: 3, shares: 3 },
  });
  const wealth = appendLifeMetricRecord(undefined, wealthRecord, { pillar: 'wealth', topic: '家庭预算' }, recordedAt);
  const report = buildLifeMetricsReport([everyday, wealth], '2026-12-01T13:00:00+08:00');
  assert.equal(report.groups.length, 2);
  assert.deepEqual(report.groups.map(group => group.pillar).sort(), ['everyday', 'wealth']);
  assert.throws(() => buildLifeMetricsReport([everyday, everyday]), /同一选题与平台只能有一条帖子记录/);
});

test('five comparable posts clear only the minimum sample warning', () => {
  const histories: LifeMetricHistory[] = Array.from({ length: 5 }, (_, index) => {
    const record = validateLifeMetricRecord({
      ...base,
      content_id: 'post-' + (index + 1),
      post_url: 'https://www.xiaohongshu.com/explore/post-' + (index + 1),
      metrics: { views: 100 + index * 10, likes: 10, comments: 1, shares: 1, ...(index < 2 ? { saves: 5 } : {}) },
    });
    return appendLifeMetricRecord(undefined, record, content, recordedAt);
  });
  const group = buildLifeMetricsReport(histories).groups[0]!;
  assert.equal(group.sample_count, 5);
  assert.equal(group.small_sample, false);
  assert.equal(group.medians.views!.median, 120);
  assert.equal(group.rates.save!.samples, 2);
  assert.match(renderLifeMetricsMarkdown(buildLifeMetricsReport(histories)), /收藏率中位数.*样本不足/);
});

test('day-7 target uses one historical observation and does not treat missing/out-of-window likes as misses', () => {
  const stamp = (day: string) => `2026-12-${day}T00:00:00+08:00`;
  const history = (content_id: string, snapshots: Array<[string, LifeMetricRecord['metrics']]>) => {
    let saved: LifeMetricHistory | undefined;
    for (const [day, metrics] of snapshots) {
      const observed_at = stamp(day);
      saved = appendLifeMetricRecord(saved, {
        ...base, content_id, observed_at, metrics,
      }, content, observed_at);
    }
    return saved!;
  };
  const report = buildLifeMetricsReport([
    history('hit', [['07', { likes: 900 }], ['08', { likes: 1000 }], ['10', { likes: 2500 }]]),
    history('miss', [['08', { likes: 0, views: 100 }]]),
    history('missing', [['08', { views: 50 }], ['10', { likes: 1200 }]]),
    history('future', [['09', { likes: 1200 }]]),
  ], stamp('08'));
  assert.deepEqual(report.likes_goal_groups, [{
    platform: 'xhs', pillar: 'everyday', recorded_posts: 4, observed_posts: 2, hits: 1,
  }]);
  assert.match(renderLifeMetricsMarkdown(report), /1\/2 条达标（样本不足）/);
  assert.equal(report.groups.find(group => group.window === '3-7d')?.rates.like?.median, 0);
});
