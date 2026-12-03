import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { selectLifeTopics } from '../../src/life/selection.ts';

const fixture = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8'));
const example = fixture.topics[0];
const now = '2026-12-03T13:00:00Z';

test('retains evidence, shows decision, uses deterministic pillar shares', () => {
  const r = selectLifeTopics(fixture, now);
  assert.equal(r.shortlist[0]?.id, example.id);
  assert.equal(r.shortlist[0]?.usable.length, 1);
  assert.deepEqual(r.target_mix, { wealth: .3, health: .25, children: .25, society: .2 });
  assert.deepEqual(selectLifeTopics(fixture, now), r);
});
test('same-platform mirrors are not independent; future and stale observations never count', () => {
  const mirror = { ...example.observations[0], provenance: 'archive', platform: 'douyin' };
  const examples = [
    { ...example, observations: [mirror, { ...mirror, url: 'https://example.net/' }] },
    { ...example, track: 'event', observations: [
      { ...example.observations[0], observed_at: '2026-11-24T13:00:00Z' },
      { ...example.observations[0], observed_at: '2026-12-04T13:00:00Z' }
    ] }
  ];
  assert.deepEqual(selectLifeTopics({ ...fixture, topics: [examples[0]] }, now).shortlist, []);
  assert.equal(selectLifeTopics({ ...fixture, topics: [examples[1]] }, now).rows[0]?.usable.length, 0);
});
test('delivered topic IDs are excluded and platform duplicates do not fill mix quotas', () => {
  const history = [
    { id: example.id, pillar: example.pillar, published_at: '2026-12-02T14:00:00Z' },
    { id: example.id, pillar: example.pillar, published_at: '2026-12-01T14:00:00Z' },
  ];
  const rest = ['wealth','children'].map((pillar, i) => ({ ...example, id: 'new-' + i, pillar, topic: '新题' + i }));
  const result = selectLifeTopics({ ...fixture, topics: [example, ...rest], history }, now);
  assert.deepEqual(result.shortlist.map(x => x.id), ['new-1', 'new-0']);
  assert.equal(result.rows.find(x => x.id === example.id)?.eligible, false);
});
test('same topic wording with cosmetic punctuation is short-listed just once', () => {
  const r = selectLifeTopics({ ...fixture, topics: [example, { ...example, id: 'alternate', topic: example.topic.replace('？','?') }] }, now);
  assert.equal(r.shortlist.length, 1);
  assert.ok(r.rows.some(x => x.reasons.includes('本轮相同题目已占位')));
});
test('bad ID, duplicate ID and non-HTTPS source are rejected', () => {
  for (const topics of [[example, example], [{ ...example, id: '../unsafe' }], [
    { ...example, observations: [{ ...example.observations[0], url: 'http://example.com' }] }
  ]]) assert.throws(() => selectLifeTopics({ ...fixture, topics }, now));
});
