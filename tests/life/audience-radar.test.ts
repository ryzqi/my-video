import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { selectLifeTopics } from '../../src/life/selection.ts';
import { LIFE_TOPIC_SOURCES } from '../../src/life/topic-sources.ts';

const board = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8'));
const select = (...topics: unknown[]) => selectLifeTopics({ ...board, topics }, '2026-12-03T13:00:00Z');
function idea(id: string, change: { start?: string; source?: 'x' | 'linux-do'; task?: string } = {}) {
  const item = structuredClone(board.topics[0]);
  item.id = item.premise_key = id;
  item.topic = '模拟生活任务：' + id;
  item.observations = [];
  const p = item.practice;
  delete p.test;
  p.reach.start = change.start;
  if (change.task) {
    p.reach.search = change.task;
    p.task = '怎样解决' + change.task + '并核对具体结果';
  }
  const url = change.source === 'x' ? 'https://x.com/fixture/status/12345678' :
    change.source === 'linux-do' ? 'https://linux.do/t/topic/241667' :
    'https://www.reddit.com/comments/' + id + '/';
  Object.assign(p.community, { platform: change.source ?? 'reddit', url });
  return item;
}

test('search catalog pairs everyday tasks with complementary public search lanes', () => {
  const community = LIFE_TOPIC_SOURCES.community;
  assert.deepEqual([...new Set(community.search_lanes.flatMap(entry => entry.platforms))].sort(),
    [...community.platforms].sort());
  assert.ok(community.task_radar.length >= 4);
  for (const task of community.task_radar) {
    assert.match(task.zh, /\p{Script=Han}/u);
    assert.match(task.en, /[a-z]/i);
    assert.ok(task.payoff && task.check);
  }
});

test('access is an editorial preference, not a product blacklist or a requirement on old boards', () => {
  const specialist = idea('a', {start: 'specialist'});
  specialist.observations = board.topics[0].observations;
  const familiar = idea('z', {start: 'ready'});
  const guided = idea('g', {start: 'guided'});
  const r = select(specialist, familiar, guided);
  assert.deepEqual(r.shortlist.map(t => t.id), ['z', 'g', 'a']);
  const fit = r.shortlist[0]!.selection_brief.audience_fit;
  assert.equal(fit.start, 'ready');
  assert.equal(fit.barrier, familiar.practice.reach.barrier);
  assert.equal(fit.moment, familiar.angle.moment);
  assert.equal(fit.repeated_loss, familiar.depth.repeated_loss);
  assert.equal(select(idea('legacy')).shortlist[0]?.selection_brief.audience_fit.start, 'unknown');
  assert.throws(() => select(idea('fake', {start: 'guaranteed-popular'})), /reach.start/);
  assert.equal(select(specialist, { ...familiar, visual: 2 }).shortlist[0]?.id, 'a');
});

test('after the top pick, comparable slots favor new tasks, then new channels; there are no quotas', () => {
  const a = idea('a'), b = idea('b'), c = idea('c', {source:'x'});
  const d = idea('d', {task:'录音整理清单'});
  const e = idea('e', {source:'linux-do', task:'照片批量去重'});
  const ids = (...args: unknown[]) => select(...args).shortlist.map(t => t.id);
  assert.deepEqual(ids(a, b, c, d, e), ['a', 'e', 'd']);
  assert.deepEqual(ids(e, d, c, b, a), ['a', 'e', 'd']);
  assert.deepEqual(ids(a, b, c), ['a', 'c', 'b']);
  assert.deepEqual(ids(a, b, { ...e, visual:2 }), ['a', 'b', 'e']);
  assert.deepEqual(ids(a), ['a']);
  assert.deepEqual(ids(a, b, { ...e, review_flags:['unverified_sensitive_claim'] }), ['a', 'b']);
});

test('coverage counts board records, canonical pages and actual shortlist separately', () => {
  const first = idea('first');
  first.observations = board.topics[0].observations;
  const other = idea('same');
  other.practice.community.url = 'https://old.reddit.com/comments/first/?ref=alias';
  const stale = idea('stale', {source:'x'});
  stale.practice.community.published_at = '2026-11-01T00:00:00Z';
  const result = select(first, other, stale);
  const coverage = result.source_coverage;
  assert.equal(coverage.scope, 'board-only');
  assert.deepEqual(coverage.community.find(c => c.platform === 'reddit'),
    {platform: 'reddit', recorded_topics: 2, distinct_pages: 1, ready_topics: 1, shortlisted_topics: 1});
  assert.equal(coverage.community.find(c => c.platform === 'x')!.ready_topics, 0);
  assert.equal(coverage.community.find(c => c.platform === 'linux-do')!.recorded_topics, 0);
  const fit = result.shortlist[0]!.selection_brief.audience_fit;
  assert.deepEqual(fit.demand.map(s => s.role).sort(), ['audience_case','audience_intent']);
  assert.deepEqual(select(idea('alone')).shortlist[0]!.selection_brief.audience_fit.demand, []);
  assert.equal(select().source_coverage.community.every(c => !c.recorded_topics), true);
});

test('a repackaged peer video or trend is not independent audience evidence or a fact anchor', () => {
  const peer = idea('peer');
  const url = 'https://www.bilibili.com/video/BV1CC41137su/';
  const mirror = 'https://www.bilibili.com/list/385670211?bvid=BV1CC41137su&oid=1953375842';
  const trend = 'https://www.douyin.com/hot';
  delete peer.practice.community;
  peer.practice.route = 'peer-trend';
  peer.practice.peer = { url, source_title: '模拟同行分享一个截图任务', hook: '从一张缩略图开始给出问题',
    rhythm: '先指出错字随后展示如何核对', original_delta: '新加通知日期和门牌号的核对步骤',
    observed_at: '2026-12-03T12:00:00Z', trend_url: trend };
  peer.gap.references[0].url = url;
  peer.observations = board.topics[0].observations.map((s: { kind: string }) =>
    ({...s, url: s.kind === 'comments' ? mirror : trend + '?source=search'}));
  const r = select(peer);
  assert.equal(r.shortlist[0]?.independent, 0);
  assert.equal(r.source_coverage.peer.shortlisted_topics, 1);
  peer.observations = [];
  peer.decision.fact_basis[0].url = peer.depth.explanation.fact_url = mirror;
  assert.match(select(peer).rows[0]!.reasons.join(), /事实依据/);
  peer.practice.peer.url = peer.gap.references[0].url = trend;
  assert.match(select(peer).rows[0]!.reasons.join(), /热点看板/);
  const onlyChart = idea('chart');
  onlyChart.observations = [{...board.topics[0].observations[1], url:'https://github.com/trending?since=daily'}];
  assert.equal(select(onlyChart).shortlist[0]?.independent, 0);
});

test('known community pages cannot manufacture two independent channels by relabeling the platform', () => {
  const topic = idea('channels');
  topic.observations = board.topics[0].observations.map((s: { kind: string }) =>
    ({ ...s, url: s.kind === 'comments' ? 'https://x.com/hot/status/123456' : 'https://twitter.com/other/status/987654' }));
  const picked = select(topic).shortlist[0]!;
  assert.equal(picked.independent, 1);
  assert.deepEqual(picked.selection_brief.audience_fit.demand, [
    { id: 'fixture-question', channel: 'x', role: 'audience_case' },
  ]);
});
