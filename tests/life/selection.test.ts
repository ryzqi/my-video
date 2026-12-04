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
  assert.deepEqual(r.shortlist[0]?.markets, ['en', 'zh']);
  assert.deepEqual(r.target_mix, { wealth: .3, health: .25, children: .25, society: .2 });
  assert.deepEqual(selectLifeTopics(fixture, now), r);
});
test('rank and observations cannot imply reach; popular awareness does not beat a concrete decision', () => {
  const better = { ...example, id: 'b-direct', premise_key: 'direct-need', topic: '比较包装后的具体决定', clarity: 2, visual: 2 };
  const shallower = { ...example, id: 'a-curious', premise_key: 'thin-curiosity', topic: '只有一个真正的问题', clarity: 3, visual: 3,
    observations: [{ ...decision, kind: 'board', intent: 'curiosity', likes: 9_000_000 }, query] };
  assert.deepEqual(select([shallower, better]).shortlist.map(x => x.id), ['b-direct', 'a-curious']);
  const boards = [{ ...decision, kind: 'board' }, { ...query, kind: 'board' }];
  assert.equal(select([{ ...example, observations: boards }]).shortlist.length, 0);
});
test('does not count mirrors marked with the same origin, platform, copied quote or canonical linked page', () => {
  const base = { ...decision, url: 'https://youtu.be/G3aBc9dE_F0?si=abc' };
  for (const other of [
    { ...query, origin: base.origin },
    { ...query, platform: base.platform },
    { ...query, excerpt: base.excerpt + '！' },
    { ...query, url: 'https://www.youtube.com/shorts/G3aBc9dE_F0?utm_source=duplicate' },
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
  assert.throws(() => selectLifeTopics({ ...fixture, schema_version: '1.0.0' }, now), /重新采集需求板/);
});
