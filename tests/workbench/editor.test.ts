import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { PiBridge } from '../../packages/workbench-core/src/pi-bridge.ts';

const first = { line: 1, suggestion: '按动作分组。', reason: '去掉套话', offTopic: false };
const other = { line: 3, suggestion: '', reason: '另一项任务，考虑另立选题', offTopic: true };
const original = '首先，建议大家按动作分组。\r\n\r\n顺便讲一下怎么导出。';

test('精修：逐段核对行号、范围与类型，模型建议不写库；兼容文字版 trim', async t => {
  const root = mkdtempSync(join(localDirectory(process.cwd(), '.scratch/workbench'), 'edit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new WorkbenchRuntime(root, { dbPath: ':memory:' });
  t.after(() => runtime.close());
  await runtime.execute({ action: 'save_topic', data: { title: '清单整理', singlePayoff: '按动作分组', evidenceUrl: 'https://example.org/example', sourceViralId: null, contentFormat: 'dual', status: 'idea', priority: 2, scheduledDate: null, targetPlatforms: ['douyin', 'xiaohongshu'] } });
  const topicId = runtime.service.store.all('topics')[0].id;
  const before = await runtime.execute({ action: 'snapshot' });
  let reply = JSON.stringify([first, other]);
  const prompts: string[] = [];
  t.mock.method(PiBridge.prototype, 'prompt', async (prompt: string) => { prompts.push(prompt); return reply; });
  const request = (text = original, task = 'trim_paragraphs') => runtime.execute({ action: 'ai_assist', data: { task, topicId, text } });
  for (const input of [' ', '段'.repeat(30001), '段\n'.repeat(101)]) await assert.rejects(request(input), /原稿/);
  assert.equal(prompts.length, 0);
  assert.deepEqual(await request(), [first, other]);
  assert.ok(prompts[0].includes('"line":3,"text":"顺便讲一下怎么导出。"'));
  for (const result of [[other, first], [first], [first, first], [first, { ...other, line: 2 }], [first, { ...other, offTopic: 'true' }], [first, { ...other, suggestion: '两行\n合并' }], [{ ...first, activate: true }, other]]) {
    reply = JSON.stringify(result);
    await assert.rejects(request(), /逐段|不允许字段|布尔值/);
  }
  reply = '纯文字回复';
  await assert.rejects(request(), /逐段/);
  assert.equal(await request(original, 'trim'), reply);
  assert.deepEqual(await runtime.execute({ action: 'snapshot' }), before);
});
