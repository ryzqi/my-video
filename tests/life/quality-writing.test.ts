import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { entryDraftProblems, entryPlanProblems, type LifeEntryPlan } from '../../src/life/attention.ts';
import type { LifeEditorial } from '../../src/life/editorial.ts';
import { reviewLifeWriting } from '../../src/life/writing.ts';

const root = new URL('../../', import.meta.url);
const fixture = async (): Promise<LifeEditorial> => JSON.parse(await readFile(new URL('tests/life-editorial/screenshot-ocr.json', root), 'utf8'));
const entry: LifeEntryPlan = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0].entry;

test('an extra stakes beat cannot delay the spoken payoff until the third scene', async () => {
  const draft = await fixture();
  draft.scenes[0]!.narration = entry.douyin.opening + '。';
  draft.scenes.splice(2, 0, {...draft.scenes[1]!, narration: entry.douyin.early_payoff + '。'});
  assert.match(entryDraftProblems(entry, draft).join(), /须在前两镜说出/);
  draft.scenes[1]!.narration += entry.douyin.early_payoff;
  assert.deepEqual(entryDraftProblems(entry, draft), []);
});

test('neither platform may pay off its opener with a standalone efficiency slogan', () => {
  const d = structuredClone(entry);
  d.douyin.early_payoff = '大幅提升效率';
  assert.match(entryPlanProblems(d).join(), /能指认/);
  const x = structuredClone(entry);
  x.xhs.page2_payoff = '一键解决问题';
  assert.match(entryPlanProblems(x).join(), /能指认/);
  assert.deepEqual(entryPlanProblems(entry), []);
});

test('distinguishes placeholder-only comparisons from concrete equal or empty results', async () => {
  const draft = await fixture();
  const example = draft.scenes.find(s => s.beat === 'example')!;
  const visual = example.visual!;
  const issue = () => reviewLifeWriting(draft).issues.filter(i => i.code === 'empty_example').map(i => i.path);
  assert.deepEqual(issue(), []);
  visual.labels = ['处理前', '处理后'];
  visual.panels = [{title: '使用前', lines: ['输入示例']}, {title: '使用后', lines: ['没有读出文字']}];
  assert.deepEqual(issue(), ['scenes[3].visual.panels[0]']);
  const textOnly = visual.panels[0]!;
  visual.panels[0] = Object.assign({}, textOnly, {image_sha256: 'not-a-hash'});
  assert.deepEqual(issue(), ['scenes[3].visual.panels[0]']);
  visual.panels[0] = Object.assign({}, textOnly, {image_sha256: 'a'.repeat(64)});
  assert.deepEqual(issue(), []); // the media layer verifies the crop separately
  visual.panels[0] = textOnly;
  visual.panels[0]!.lines = ['没有读出文字'];
  assert.deepEqual(issue(), []); // two equal observed values are not an editorial error
  delete visual.panels;
  assert.deepEqual(issue(), ['scenes[3].visual.labels']);
  visual.labels = ['无返回文字', '读到星期五'];
  assert.deepEqual(issue(), []);
  const card = draft.xhs_cards![3]!;
  card.items[1] = {label: '优化后', text: '结果展示'};
  assert.deepEqual(issue(), ['xhs_cards[3].items[1]']);
  card.items[1]!.text = '星期没有识别出来。';
  assert.deepEqual(issue(), []);
});

test('withheld solutions fail, but a complete answer and a real follow-up do not', async () => {
  const draft = await fixture();
  const fix = '把星期与原图对一遍。';
  draft.scenes[1]!.detail = '关注后才能领完整教程';
  draft.copy.douyin.body = fix + '点赞过一千再公布方法。';
  draft.xhs_cards![4]!.items[1]!.text = '先关注我才能解锁后续步骤。';
  const issues = reviewLifeWriting(draft).issues.filter(i => i.code === 'withheld_answer');
  assert.deepEqual(issues.map(i => i.path).sort(), ['copy.douyin.body', 'scenes[1].detail', 'xhs_cards[4].items[1].text']);
  assert.ok(issues.every(i => i.level === 'error'));
  for (const statement of [
    '确认星期后，再留意通知里的门牌号。',
    '不要相信“点赞过千再公布方法”。普通版就能打开图片。',
    '关注门牌号最后一位，模糊时请对方发文字。',
  ]) {
    draft.copy.douyin.body = fix + statement;
    assert.ok(!reviewLifeWriting(draft).issues.some(i => i.path === 'copy.douyin.body' && i.code === 'withheld_answer'));
  }
});

test('release check and production paths block withheld answers before TTS or board lookup', async () => {
  const cwd = process.cwd();
  await mkdir(join(cwd, '.scratch'), {recursive: true});
  const dir = await mkdtemp(join(cwd, '.scratch', 'quality-writing-'));
  try {
    const draft = await fixture();
    draft.copy.douyin.body += '关注我才能领完整教程。';
    const episode = join(dir, 'episode.json');
    await writeFile(episode, JSON.stringify(draft));
    const run = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], {cwd, encoding:'utf8'});
    const r = run('check', '--episode', episode);
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.equal(JSON.parse(r.stdout).decision, 'revise_writing');
    for (const mode of ['preview', 'run']) {
      const result = run(mode, '--episode', episode, '--board', 'missing-board.json', '--config', 'missing-tts.json');
      assert.equal(result.status, 1);
      assert.match(result.stderr, /copy\.douyin\.body：不要用点赞或关注解锁答案/);
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
