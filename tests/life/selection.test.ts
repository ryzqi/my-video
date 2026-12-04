import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { selectLifeTopics } from '../../src/life/selection.ts';

const fixture = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8'));
const example = fixture.topics[0];
const [decision, query] = example.observations;
const now = '2026-12-03T13:00:00Z';
const select = (topics = [example], history: unknown[] = []) => selectLifeTopics({ ...fixture, topics, history }, now);

test('retains the story, gap, observed demand and deterministic pillar target', () => {
  const r = selectLifeTopics(fixture, now);
  assert.equal(r.shortlist[0]?.id, example.id);
  assert.equal(r.shortlist[0]?.usable.length, 2);
  assert.deepEqual(r.shortlist[0]?.corroborated_by, ['fixture-query', 'fixture-question']);
  assert.deepEqual(r.shortlist[0]?.angle, example.angle);
  assert.deepEqual(r.shortlist[0]?.markets, ['zh']);
  assert.deepEqual(r.target_mix, { wealth: .3, health: .25, children: .25, society: .2 });
  assert.deepEqual(selectLifeTopics(fixture, now), r);
});
test('rank and observations cannot imply reach; popular awareness does not beat a concrete decision', () => {
  const better = { ...example, id: 'b-direct', premise_key: 'direct-need', topic: '比较包装后的具体决定', clarity: 2, visual: 2 };
  const shallower = { ...example, id: 'a-curious', premise_key: 'thin-curiosity', topic: '只有一个真正的问题', clarity: 3, visual: 3,
    observations: [{ ...decision, kind: 'board', intent: 'curiosity', likes: 9_000_000 }, query] };
  assert.deepEqual(select([shallower, better]).shortlist.map(x => x.id), ['b-direct']);
  const boards = [{ ...decision, kind: 'board' }, { ...query, kind: 'board' }];
  assert.equal(select([{ ...example, observations: boards }]).shortlist.length, 0);
});
test('does not count mirrors marked with the same origin, platform, copied quote or canonical linked page', () => {
  const base = { ...decision, url: 'https://www.xiaohongshu.com/explore/test-note?source=test' };
  for (const other of [
    { ...query, origin: base.origin },
    { ...query, platform: base.platform },
    { ...query, excerpt: base.excerpt + '！' },
    { ...query, url: 'https://www.xiaohongshu.com/discovery/item/test-note?utm_source=duplicate' },
  ]) {
    const r = select([{ ...example, observations: [base, other] }]).rows[0]!;
    assert.equal(r.independent, 1);
    assert.equal(r.eligible, false);
  }
});
test('re-opening an old thread cannot turn it into a fresh signal, and future dates are excluded', () => {
  const older = { ...decision, signal_at: '2026-09-01T13:00:00Z' };
  const future = { ...query, observed_at: '2026-12-04T13:00:00Z' };
  assert.equal(select([{ ...example, observations: [older, future] }]).rows[0]?.usable.length, 0);
  assert.throws(() => select([{ ...example, observations: [{ ...decision, signal_at: '2026-02-30T13:00:00Z' }] }]), /signal_at/);
  assert.throws(() => select([{ ...example, observations: [{ ...decision, signal_at: '2026-12-04T13:00:00Z' }] }]), /晚于/);
});
test('event requires independent first-party corroboration', () => {
  const archive = { ...query, provenance: 'archive' };
  assert.equal(select([{ ...example, track: 'event', observations: [decision, archive] }]).shortlist.length, 0);
  assert.equal(select([{ ...example, track: 'event', observations: [decision, query] }]).shortlist.length, 1);
});
test('requires an observed content gap and distinct story beats, not one sentence repeated under many labels', () => {
  const [a, b] = example.gap.references;
  const repeat = { ...example.angle, stakes: example.angle.mechanism + '。' };
  const sameAnswer = { ...example.gap, new_angle: example.gap.common_answer + '。' };
  const samePage = { ...example.gap, references: [a, { ...b, url: a.url + '?utm_source=mirror' }] };
  assert.equal(select([{ ...example, angle: repeat }]).shortlist.length, 0);
  assert.equal(select([{ ...example, gap: sameAnswer }]).shortlist.length, 0);
  assert.equal(select([{ ...example, gap: samePage }]).shortlist.length, 0);
  assert.throws(() => select([{ ...example, angle: { ...example.angle, counterpoint: '无' } }]), /counterpoint/);
});
test('published premise survives aliases and duplicate history does not fill mix quotas', () => {
  const history = [
    { id: example.id, premise_key: example.premise_key, pillar: example.pillar, published_at: '2026-12-02T14:00:00Z' },
    { id: example.id, premise_key: example.premise_key, pillar: example.pillar, published_at: '2026-12-01T14:00:00Z' },
  ];
  const rest = ['wealth','children'].map((pillar, i) => ({ ...example, id: 'new-' + i, premise_key: 'other-' + i, pillar, topic: '新题' + i }));
  const renamed = { ...example, id: 'renamed', topic: '换个标题问同一件事' };
  const result = select([example, renamed, ...rest], history);
  assert.deepEqual(result.shortlist.map(x => x.id), ['new-1', 'new-0']);
  assert.equal(result.rows.find(x => x.id === 'renamed')?.eligible, false);
});
test('same wording or premise is short-listed only once', () => {
  const r = select([example, { ...example, id: 'alternate', premise_key: 'alias', topic: example.topic.replace('？','?') },
    { ...example, id: 'second-alternate', premise_key: 'alias', topic: '标题不同，仍是同一个决策' }]);
  assert.equal(r.shortlist.length, 1);
  assert.equal(r.rows.filter(x => x.reasons.includes('本轮相同题目已占位')).length, 2);
});
test('bad IDs, example domains in production, private URLs and legacy score-only boards are rejected', () => {
  for (const topics of [[example, example], [{ ...example, id: '../unsafe' }], [
    { ...example, observations: [decision, { ...query, id: decision.id }] }
  ], ...['http://example.com', 'https://192.168.0.90/a', 'https://example.test/a', 'https://user:pw@example.net/a'].map(url => [
    { ...example, observations: [{ ...decision, url }] }
  ])]) assert.throws(() => select(topics));
  assert.throws(() => selectLifeTopics({ ...fixture, fixture: false }, now), /示例域名/);
  for (const schema_version of ['1.0.0','2.0.0','3.0.0']) assert.throws(() => selectLifeTopics({ ...fixture, schema_version }, now), /重新采集需求板/);
});

test('rejects the reported USB-C checklist even with two valid signals and a filled decision form', () => {
  const usb = { ...structuredClone(example), id: 'usb-c-no-video', premise_key: 'usb-c-no-video-troubleshooting',
    topic: 'USB-C 能充电却没画面，先查哪三处', format: 'checklist', lane: 'basic-troubleshooting' };
  for (const topic of [usb, { ...usb, lane: 'life-decision' }, { ...usb, topic: '外接显示器接口常见问题' }]) {
    const result = select([topic]);
    assert.equal(result.rows[0]?.independent, 2);
    assert.equal(result.shortlist.length, 0);
    assert.match(result.rows[0]!.reasons.join(), /基础排查/);
  }
});
test('Chinese evidence, an independent cost case, separate facts and a genuine A/B reversal are required', () => {
  const cases = [
    { row: { ...example, observations: [{...decision, market:'global'}, query] }, failure: /中文受众需求证据/ },
    { row: { ...example, observations: [{ ...decision, consequence: undefined }, query] }, failure: /具体现实代价/ },
    { row: { ...example, decision: {...example.decision, case_id:query.id} }, failure: /具体现实代价/ },
    { row: { ...example, decision: {...example.decision, fact_basis: [{...example.decision.fact_basis[0],url:decision.url}]} }, failure: /事实依据/ },
    { row: { ...example, decision: {...example.decision, options: [example.decision.options[0], {...example.decision.options[1], action:example.decision.options[0].action}]} }, failure: /改变选择和结果/ },
  ];
  for (const { row, failure } of cases) {
    const result = select([row]);
    assert.equal(result.shortlist.length, 0);
    assert.match(result.rows[0]!.reasons.join(), failure);
  }
});
test('multiple discovery signals never displace independently sourced audience intent', () => {
  const clue = { ...query, id: 'large-trend', platform: 'douyin', kind: 'board', role: 'discovery', market: 'zh', origin: 'one-chart',
    url: 'https://example.org/trend-list', excerpt: '只在榜单看到热词，不知道观众为什么点开', likes: 100_000_000 };
  const same = select([{ ...example, observations: [clue, decision, query] }]);
  assert.deepEqual(same.shortlist[0]?.corroborated_by, ['fixture-query','fixture-question']);
  assert.equal(same.shortlist[0]?.score, select().shortlist[0]?.score);
  assert.equal(select([{ ...example, observations: [clue, decision] }]).shortlist.length, 0);
});

test('trend dashboards and help articles cannot masquerade as a first-person demand source', () => {
  for (const url of ['https://www.dell.com/support/kbdoc/zh-cn/000217958/',
    'https://support.apple.com/zh-cn/118223',
    'https://trends.google.com/trends/explore?q=usb-c']) {
    const result = select([{ ...example, observations: [{ ...decision, url }, query] }]);
    assert.equal(result.rows[0]?.independent, 1);
    assert.equal(result.shortlist.length, 0);
  }
  const a = {...decision, url:'https://global.v2ex.co/t/1261160'};
  const b = {...query, url:'https://www.v2ex.com/t/1261160?utm_source=copied'};
  assert.equal(select([{...example, observations:[a,b]}]).rows[0]?.independent, 1);
});
