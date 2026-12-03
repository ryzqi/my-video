/** 最终交付生命周期回归：真实文件/哈希/清理，不生成生产视频或调用模型。 */
import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import { at, ensureDir, pathExists, readJson, writeJson, writeText } from '../../src/lib/fsx.ts';
import { sha256File, sha256Text } from '../../src/lib/hash.ts';
import { RunContext } from '../../src/lib/run.ts';
import { FINAL_FOOTER, finalPaths, titleDirectory, verifyFinalDelivery, type FinalDelivery } from '../../src/lib/final-delivery.ts';
import { applyCleanup, checkDelivered, cleanupDelivered, planCleanup } from '../../src/stages/cleanup.ts';
import { buildDeliveredHistory } from '../../src/lib/revision.ts';
import { cleanupTestRuns } from '../helpers/cleanup.ts';

const ctx = await RunContext.create(`wf-final-${process.pid}-${Date.now()}`, 'dev');
const shared = await RunContext.create(`${ctx.contentId}-shared`, 'dev');
const other = await RunContext.create(shared.contentId, 'dev');
const contexts = [ctx, shared, other];
const directory = titleDirectory(ctx.deliverableVideo());
const paths = finalPaths({ content_id: ctx.contentId, run_id: ctx.runId });
const scanId = 'scan-2099-12-30t235959z';
try {
  await ctx.writeJson('repository.json', { workspace: `workspaces/${ctx.contentId}/${ctx.runId}` });
  await ensureDir(at(`workspaces/${ctx.contentId}/${ctx.runId}/repo`));
  await ctx.writeJson('discovery/trending.json', { scan_id: scanId });
  await writeJson(at('scan', scanId, 'fixture.json'), { note: 'offline cleanup regression' });
  await writeJson(at('input', ctx.contentId, 'input.json'), { scan_id: scanId });
  await writeText(at('.scratch', ctx.contentId, ctx.runId, 'tmp/test.txt'), 'temporary fixture');
  await writeText(at(paths[0]!), 'offline fixture, not a playable video');
  await writeText(at(paths[1]!), '抖音标题\n\n1. 离线测试\n');
  await writeText(at(paths[2]!), '小红书标题\n\n1. 离线测试\n');
  const record: FinalDelivery = {
    schema_version: '2.0.0', verification: 'production', content_id: ctx.contentId, run_id: ctx.runId,
    subject_id: 'test/final-lifecycle', generated_at: new Date().toISOString(), status: 'passed',
    artifacts: Object.fromEntries(await Promise.all(paths.map(async path => [path, await sha256File(at(path))]))),
    qa_hash: sha256Text('offline QA fixture, not production verification'), sources_hash: sha256Text('offline sources'),
    cleanup: (await planCleanup(ctx)).entries,
  };
  const title = '抖音标题\n\n1. 离线测试\n';
  const save = async (value: unknown = record) => writeText(at(paths[1]!), title + FINAL_FOOTER + JSON.stringify(value) + '\n');
  await save();
  await verifyFinalDelivery(directory);
  await assert.rejects(checkDelivered(directory), /清理未完成/);
  console.log('✓ 最终清单仅含视频与两个标题，未清理不能报告完整交付');

  await writeText(at(paths[2]!), 'corrupted title');
  await assert.rejects(cleanupDelivered(directory), /交付物已变化/);
  assert.equal(await pathExists(ctx.dir), true);
  await writeText(at(paths[2]!), '小红书标题\n\n1. 离线测试\n');
  await writeText(at(directory, 'unexpected.json'), '{}');
  await assert.rejects(cleanupDelivered(directory), /混入非最终产物/);
  await rm(at(directory, 'unexpected.json'));
  console.log('✓ 标题篡改或混入中间文件时阻断删除，保留恢复现场');

  await save({ ...record, cleanup: [...record.cleanup, { path: 'output', kind: 'run' }] });
  await assert.rejects(cleanupDelivered(directory), /拒绝删除顶层目录/);
  assert.equal(await pathExists(ctx.dir), true);
  await assert.rejects(applyCleanup({ entries: [{ path: `workspaces/${ctx.contentId}/${ctx.runId}`, kind: 'workspace' }, { path: 'src/stages', kind: 'input' }], destination: directory, destinationAbs: at(directory) }), /非标准/);
  assert.equal(await pathExists(at(`workspaces/${ctx.contentId}/${ctx.runId}`)), true);
  await save();
  console.log('✓ 全清单预检阻止错误目录删除，不会删到一半才发现非法目标');

  await writeJson(at('input', shared.contentId, 'input.json'), { scan_id: scanId });
  await shared.writeJson('discovery/trending.json', { scan_id: scanId });
  const sharedPlan = await planCleanup(shared);
  assert.equal(sharedPlan.entries.some(entry => entry.kind === 'input' || entry.kind === 'scan'), false);
  assert.equal((await planCleanup(ctx)).entries.some(entry => entry.kind === 'scan'), false);
  await assert.rejects(cleanupDelivered(directory), /清单已过期.*共享扫描/);
  assert.equal(await pathExists(ctx.dir), true);
  assert.equal(await pathExists(at(`workspaces/${ctx.contentId}/${ctx.runId}`)), true);
  await rm(at('input', shared.contentId), { recursive: true });
  console.log('✓ 共用输入/扫描保留；交付清单生成后新增的引用也会阻断删除');

  // 模拟上次已删除工作区后中断；剩下的条目应可继续清理，也可反复执行。
  await rm(at(`workspaces/${ctx.contentId}/${ctx.runId}`), { recursive: true });
  await cleanupDelivered(directory);
  await cleanupDelivered(directory);
  await checkDelivered(directory);
  for (const entry of record.cleanup) assert.equal(await pathExists(at(entry.path)), false);
  assert.deepEqual((await readdir(at(directory))).sort(), ['标题-小红书.txt', '标题-抖音.txt'].sort());
  const history = await buildDeliveredHistory();
  assert.equal(history.sources.some(source => source.content_id === ctx.contentId && source.subject_id === record.subject_id), true);
  assert.equal(await pathExists(ctx.dir), false);
  console.log('✓ 中断后重复清理成功；run 删除后仍能校验和选题去重，无额外记录文件');
  await save({ ...record, verification: 'legacy-files', subject_id: 'legacy:unknown-fixture', qa_hash: null });
  const legacyHistory = await buildDeliveredHistory();
  assert.equal(legacyHistory.sources.some(source => source.content_id === ctx.contentId), false);
  await save();
  console.log('✓ 历史主体缺失时不猜 GitHub 仓库，也不阻断正常选题账本');

  await shared.writeJson('stage-input.json', { revision: 1 });
  const options = { name: 'fixture', executor: 'tests/final-delivery', executorVersion: '1.0.0', inputs: ['stage-input.json'] };
  await shared.runStage(options, async () => { await shared.writeJson('stage-output.json', { result: 1 }); shared.noteOutputs(['stage-output.json']); });
  const reopened = await RunContext.open(shared.dir);
  assert.equal(await reopened.stageIsCurrent('fixture', options.inputs), true);
  await shared.writeJson('stage-input.json', { revision: 2 });
  assert.equal(await reopened.stageIsCurrent('fixture', options.inputs), false);
  await shared.writeJson('stage-input.json', { revision: 1 });
  await shared.writeJson('stage-output.json', { result: 2 });
  assert.equal(await reopened.stageIsCurrent('fixture', options.inputs), false);
  await shared.writeJson('stage-output.json', { result: 1 });
  assert.equal(await reopened.stageIsCurrent('fixture', options.inputs), true);
  assert.equal((await readJson<{ stages: unknown[] }>(shared.abs('run.json'))).stages.length, 1);
  console.log('✓ 阶段复用绑定输入与输出哈希，改稿和文件损坏都会触发重建');
} finally {
  await cleanupTestRuns(contexts);
  for (const path of [directory, paths[0]!, `workspaces/${ctx.contentId}`, `input/${ctx.contentId}`, `input/${shared.contentId}`, `.scratch/${ctx.contentId}`, `scan/${scanId}`]) await rm(at(path), { recursive: true, force: true });
}
