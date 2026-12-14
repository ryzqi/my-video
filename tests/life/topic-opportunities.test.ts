import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { LIFE_TOPIC_RANKING_POLICY, selectLifeTopics } from '../../src/life/selection.ts';
import { LIFE_TOPIC_SOURCES } from '../../src/life/topic-sources.ts';

const board = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8'));
const example = board.topics[0];
const now = '2026-12-03T13:00:00Z';
const make = (id: string) => ({ ...structuredClone(example), id, premise_key: id, topic: `任务方案 ${id}`,
  practice: { ...structuredClone(example.practice), test: undefined,
    community: { ...example.practice.community, url: `https://www.reddit.com/r/fixture/comments/${id.replaceAll('-', '')}/example/` } } });
const select = (topics: unknown[]) => selectLifeTopics({ ...board, topics }, now);

test('a clear visible task from one community post beats a less clear task with more optional links', () => {
  const useful = { ...make('clear-task'), observations: [] };
  const popular = { ...make('more-links'), clarity: 2, visual: 2 };
  const result = select([popular, useful]);
  assert.deepEqual(result.shortlist.map(x => x.id), ['clear-task', 'more-links']);
  assert.ok(result.shortlist[0]!.score < result.shortlist[1]!.score);
  assert.deepEqual(result.ranking_policy, LIFE_TOPIC_RANKING_POLICY);
  // Evidence is a secondary tie-breaker, not discarded or inferred from likes.
  assert.equal(select([{ ...popular, clarity: 3, visual: 3 }, useful]).shortlist[0]?.id, 'more-links');
});

test('repeated contexts with only punctuation or width changes do not inflate audience breadth', () => {
  const base = make('context-count');
  const sentence = base.practice.reach.contexts[0];
  const duplicate = { ...base, practice: { ...base.practice, reach: { ...base.practice.reach,
    contexts: [sentence, sentence + '！', sentence + '。', sentence] } } };
  const one = select([{ ...base, practice: { ...base.practice, reach: { ...base.practice.reach, contexts: [sentence] } } }]).rows[0]!;
  const padded = select([duplicate]).rows[0]!;
  assert.equal(padded.score_parts.breadth, one.score_parts.breadth);
  assert.equal(padded.selection_brief.distinct_contexts.length, 1);
  assert.equal(select([{ ...base, practice: { ...base.practice, reach: { ...base.practice.reach, contexts: [] } } }]).shortlist.length, 1);
});

test('canonical source plus task and decision blocks title-only clones without imposing source quotas', () => {
  const first = make('first-idea');
  const clone = { ...structuredClone(first), id: 'second-idea', premise_key: 'new-premise', topic: '换个标题重新讲截图识字',
    practice: { ...structuredClone(first.practice), community: { ...first.practice.community,
      url: 'https://old.reddit.com/comments/firstidea/?utm_source=other', source_title: '同一原帖换了标题和链接表现形式' } } };
  const result = select([clone, first]);
  assert.equal(result.shortlist.length, 1);
  assert.match(result.rows.find(x => !x.eligible)!.reasons.join(), /同一原帖、工具、任务与判断条件/);
  const anotherTask = { ...structuredClone(clone), practice: { ...clone.practice,
    task: '用图片里的文字找回截图，而不是只提取当前图片里的内容',
    reach: { ...clone.practice.reach, search: '文字找回截图' } } };
  assert.equal(select([first, anotherTask]).shortlist.length, 2);
  const anotherCondition = { ...clone, decision: { ...clone.decision, hinge: '是否需要保留段落顺序，决定逐行识别还是整页识别' } };
  assert.equal(select([first, anotherCondition]).shortlist.length, 2);
});

test('original publication breaks ties; optional local testing and rereading do not', () => {
  const old = { ...make('older-tested'), practice: { ...make('older-tested').practice,
    test: example.practice.test,
    community: { ...make('older-tested').practice.community, published_at: '2026-12-01T10:00:00Z' } } };
  const recent = make('newer-reported');
  assert.deepEqual(select([old, recent]).shortlist.map(x => x.id), ['newer-reported', 'older-tested']);
  const reread = { ...old, practice: { ...old.practice, community: { ...old.practice.community, observed_at: '2026-12-03T12:59:00Z' } } };
  assert.deepEqual(select([reread, recent]).shortlist.map(x => x.id), ['newer-reported', 'older-tested']);
  const offset = { ...old, practice: { ...old.practice, community: { ...old.practice.community,
    published_at: '2026-12-03T17:00:00+08:00' } } };
  // 17:00 +08 is 09:00 UTC, still older than recent's 10:00 UTC.
  assert.deepEqual(select([offset, recent]).shortlist.map(x => x.id), ['newer-reported', 'older-tested']);
});

test('selection hands concrete task, source claim and boundary to copy without inventing proof', () => {
  const row = make('handoff');
  const brief = select([row]).shortlist[0]!.selection_brief;
  assert.equal(brief.task, row.practice.task);
  assert.equal(brief.payoff, row.payoff);
  assert.equal(brief.first_step, row.solution.first_step);
  assert.equal(brief.limit, row.solution.limit);
  assert.equal(brief.source?.basis, 'community-report');
  assert.equal(brief.local_test_recorded, false);
  assert.equal(brief.entry_mode, 'problem-then-fix');
  assert.deepEqual(brief.fact_urls, row.decision.fact_basis.map((x: { url: string }) => x.url));
});

test('source catalog exposes task-first discovery passes, not a popularity or mandatory test gate', () => {
  assert.deepEqual(LIFE_TOPIC_SOURCES.community.search_passes.map(x => x.kind), ['discovery', 'technique', 'pitfall']);
  assert.ok(LIFE_TOPIC_SOURCES.community.search_passes.every(x => x.queries.length > 0 && x.extract.length > 0));
  assert.match(LIFE_TOPIC_SOURCES.community.sampling, /一条/);
});
