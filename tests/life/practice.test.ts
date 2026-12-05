import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { practiceDraftProblems, type Practice } from '../../src/life/practice.ts';
import type { LifeEditorial } from '../../src/life/editorial.ts';

const draft: LifeEditorial = JSON.parse(await readFile(new URL('../life-editorial/screenshot-ocr.json', import.meta.url), 'utf8'));
const practice: Practice = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8')).topics[0].practice;
test('requires the measured result both spoken and visible early', () => {
  assert.deepEqual(practiceDraftProblems(practice, draft), []);
  const changed = structuredClone(draft);
  changed.scenes[0]!.headline = '结果其实很简单';
  assert.match(practiceDraftProblems(practice, changed).join(), /前两镜/);
});
test('cannot turn the agent test into creator experience or reuse an original peer title', () => {
  const changed = structuredClone(draft);
  changed.copy.douyin.body = '最近我亲测了一下这个工具。';
  const agent: Practice = { ...practice, route:'peer-trend', community:undefined, test:{...practice.test, by:'agent'}, peer:{
    url:'https://example.com/peer', source_title:draft.copy.douyin.title,
    hook:'先展示截图的识字输出', rhythm:'先给答案，再拆限制', observed_metric:'仅夹具不可对外引用',
    original_delta:'自己的低分辨率与清晰图对照', trend_url:'https://example.org/trending',
    trend_term:'搜到了截图识字', observed_at:'2026-12-03T12:00:00Z',
  }};
  assert.match(practiceDraftProblems(agent, changed).join(), /本人亲历/);
  assert.match(practiceDraftProblems(agent, changed).join(), /同行原标题/);
});
