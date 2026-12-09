import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { practiceDraftProblems, type Practice } from '../../src/life/practice.ts';
import { reviewLifeWriting } from '../../src/life/writing.ts';
import type { LifeEditorial } from '../../src/life/editorial.ts';

const draft: LifeEditorial = JSON.parse(await readFile(new URL('../life-editorial/screenshot-ocr.json', import.meta.url), 'utf8'));
const practice: Practice = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8')).topics[0].practice;

test('public instructions can stand on their own without printing the lab result or source label', () => {
  assert.deepEqual(practiceDraftProblems(practice, draft), []);
  assert.deepEqual(reviewLifeWriting(draft).issues, []);
  assert.ok(practice.test, 'fixture includes a local test');
  assert.equal(JSON.stringify(draft).includes(practice.test.visible_result), false);
  assert.equal(JSON.stringify(draft.copy).includes('Reddit 原帖'), false);
  const changed = structuredClone(draft);
  changed.scenes[1]!.bridge = '内部核对：复现结果只用于校对这一镜。';
  assert.deepEqual(reviewLifeWriting(changed).issues, []);
});
test('flags a research report in narration, on-screen text, image notes and release copy', () => {
  const changed = structuredClone(draft);
  changed.scenes[0]!.narration += '原帖作者遇到识别错误。';
  changed.scenes[0]!.visual!.labels![0] = '实测结果';
  changed.xhs_cards![3]!.items[0]!.text = '独立复现得到同样结果。';
  changed.copy.xhs.body += '\n原帖作者遇到了这个问题。';
  changed.copy.douyin.body += ' 我刚踩完这个坑。';
  const errors = reviewLifeWriting(changed).issues.map(x => [x.path, x.code]);
  for (const path of ['scenes[0].narration', 'scenes[0].visual.labels[0]', 'xhs_cards[3].items[0].text', 'copy.xhs.body']) {
    assert.ok(errors.some(x => x[0] === path && x[1] === 'source_process'), path);
  }
  assert.ok(errors.some(x => x[0] === 'copy.douyin.body' && x[1] === 'firstperson_experience'));
});
test('cannot reuse an original headline even though credit moves off the public narration', () => {
  const copied = { ...practice, community: { ...practice.community!, source_title: draft.copy.douyin.title } };
  assert.match(practiceDraftProblems(copied, draft).join(), /照搬原帖/);
});
