/** CLI 编排回归；替换配音/QA/交付边界，不调用模型、网络或生成正式内容。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { at, readJson, writeJson, writeText, toRelative, pathExists, ensureDir } from '../../src/lib/fsx.ts';
import { TITLE_FILES } from '../../src/stages/titles.ts';
import { titleDirectory } from '../../src/lib/final-delivery.ts';
import { RunContext } from '../../src/lib/run.ts';
import { prepareScratch, scratchEnv, scratchRoot } from '../../src/lib/scratch.ts';
import { fixtureInput } from '../../src/stages/selftest-fixture.ts';
import { cleanupTestRuns } from '../helpers/cleanup.ts';

const ctx = await RunContext.create(`selftest-cli-${process.pid}-${Date.now()}`, 'dev');
const scratch = scratchRoot(ctx.contentId, ctx.runId);
const hook = ctx.abs('stage-stubs.mjs');
const contexts = [ctx];
try {
  await prepareScratch(scratch);
  await writeText(hook, `
import { registerHooks } from 'node:module';
const stubs = {
  'capture.ts': "export { loadToolInput } from './capture.ts?original'; export { mockCapture as captureStage }; async function mockCapture(ctx, input) { return ctx.runStage({ name: 'capture', executor: 'tests/cli', executorVersion: '1.0.0', inputs: [] }, async () => { if (process.env.WF_CAPTURE_FAIL) throw new Error('capture-test-failure'); await ctx.writeJson('capture/evidence.json', { recovered: true }); return { pages: [], failures: [] }; }); }",
  'voice.ts': "export async function voiceStage() { return { index: { segments: [{}, {}, {}] } }; } export async function loadPronunciationOverrides() { return []; }",
  'qa.ts': "export async function qaStage() { return { qa: { summary: { overall: 'pass' } } }; }",
  'review.ts': "export async function reviewStage() { throw new Error('自动流程不应生成审片页'); }",
  'record.ts': "export async function recordStage() {}",
  'timeline.ts': "export async function editorialGate() {} export async function timelineStage() {} export async function verifyTimeline() {}",
  'align.ts': "export async function alignStage() {}",
  'render.ts': "export async function renderStage() {} export async function renderIsCurrent() { return true; }",
  'cleanup.ts': "export async function cleanupAfterDelivery() { if (process.env.WF_CLEANUP_FAIL) throw new Error('cleanup-test-failure'); console.log('cleanup-finished'); } export async function checkDelivered() { console.log('final-files-checked'); } export async function cleanupDelivered() {} export async function applyCleanup() { return { failures: [] }; } export async function planCleanup() { return { entries: [] }; }",
  'delivery.ts': "export async function checkDelivery() { console.log('existing-delivery-checked'); } export async function deliveryStage() { if (process.env.WF_NEW_DELIVERY) { console.log('new-delivery-written'); return; } throw new Error('不应重新组包'); }",
};
registerHooks({ load(url, context, nextLoad) {
  for (const [file, source] of Object.entries(stubs)) {
    if (url.endsWith('/src/stages/' + file)) return { format: 'module', source, shortCircuit: true };
  }
  return nextLoad(url, context);
} });
`);
  const runCli = (args: string[], runDir = ctx.dir, env: Record<string, string> = {}) => {
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, at('src/cli.ts'), ...args, '--run', runDir], {
      cwd: at(), env: { ...process.env, ...scratchEnv(scratch), ...env }, encoding: 'utf8', timeout: 20000,
    });
    if (result.error) throw result.error;
    return result;
  };
  for (const file of ['script', 'facts', 'brief', 'storyboard', 'assets', 'voice_index', 'captions', 'selection', 'repository', 'translation', 'installation', 'tutorial', 'final_delivery']) {
    await ctx.writeJson(`${file}.json`, {});
  }
  await ctx.writeJson('capture/evidence.json', {});
  await ctx.writeJson('render/render_report.json', {});
  await writeJson(at('input', ctx.contentId, 'input.json'), { ...fixtureInput(), content_id: ctx.contentId });
  await writeText(ctx.artifactAbs(ctx.deliverableVideo()), 'CLI 编排夹具，非视频');
  await ensureDir(at(titleDirectory(ctx.deliverableVideo())));
  for (const name of TITLE_FILES) await writeText(at(titleDirectory(ctx.deliverableVideo()), name), '测试标题');

  for (const runDir of [ctx.dir, toRelative(at(), ctx.dir)]) {
    const status = runCli(['status'], runDir);
    assert.equal(status.status, 0, status.stderr);
  }
  console.log('✓ CLI --run 同时接受绝对路径和项目根相对路径');

  const captureCtx = await RunContext.create(`${ctx.contentId}-capture`, 'dev');
  contexts.push(captureCtx);
  await writeJson(at('input', captureCtx.contentId, 'input.json'), { ...fixtureInput(), content_id: captureCtx.contentId, subject: { subject_id: 'site:selftest.invalid', kind: 'site', name: '站点夹具', url: 'https://selftest.invalid/' } });
  const failedCapture = runCli(['capture'], captureCtx.dir, { WF_CAPTURE_FAIL: '1' });
  assert.equal(failedCapture.status, 1, failedCapture.stderr);
  assert.match(failedCapture.stderr, /capture-test-failure/);
  const recoveredCapture = runCli(['capture'], captureCtx.dir);
  assert.equal(recoveredCapture.status, 0, recoveredCapture.stderr);
  assert.match(recoveredCapture.stdout, /下一步.*site-check/);
  assert.doesNotMatch(recoveredCapture.stdout, /下一步.*repository/);
  const captureRun = await readJson<{ run_id: string; stages: { name: string; status: string }[] }>(captureCtx.abs('run.json'));
  assert.equal(captureRun.run_id, captureCtx.runId);
  assert.deepEqual(captureRun.stages.filter(stage => stage.name === 'capture').map(stage => stage.status), ['FAILED', 'OK']);
  assert.deepEqual(await readdir(at('runs', captureCtx.contentId)), [captureCtx.runId]);
  console.log('✓ CLI capture --run 在原 run 恢复取证并保留失败记录，站点提示 site-check');
  const mismatchedCapture = runCli(['capture', '--content', 'wrong-content'], captureCtx.dir);
  assert.equal(mismatchedCapture.status, 1);
  assert.match(mismatchedCapture.stderr, /--content 与既有 run 主体不符/);
  await captureCtx.writeJson('installation.json', { status: 'passed' });
  const installedCapture = runCli(['capture'], captureCtx.dir);
  assert.equal(installedCapture.status, 1);
  assert.match(installedCapture.stderr, /已通过安装/);
  await rm(captureCtx.abs('installation.json'));
  await captureCtx.writeJson('final_delivery.json', {});
  const deliveredCapture = runCli(['capture'], captureCtx.dir);
  assert.equal(deliveredCapture.status, 1);
  assert.match(deliveredCapture.stderr, /已交付内容不能重新取证/);
  console.log('✓ CLI 重新取证拒绝主体不符、已通过安装与已交付现场');
  await writeJson(at('input', captureCtx.contentId, 'input.json'), {});
  const newCapture = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, at('src/cli.ts'), 'capture', '--content', captureCtx.contentId], { cwd: at(), env: { ...process.env, ...scratchEnv(scratch) }, encoding: 'utf8', timeout: 20000 });
  assert.equal(newCapture.status, 1);
  assert.match(newCapture.stderr, /不符合契约/);
  assert.deepEqual(await readdir(at('runs', captureCtx.contentId)), [captureCtx.runId]);
  console.log('✓ CLI 首次取证先检查 input，错误输入不创建空 run');

  const schemaCtx = await RunContext.create(`${ctx.contentId}-schema`, 'dev');
  contexts.push(schemaCtx);
  await schemaCtx.writeJson('brief.json', {
    schema_version: '1.0.0', content_id: schemaCtx.contentId, generated_at: new Date().toISOString(),
    producer: { stage: 'brief', executor: 'tests/cli', executor_version: '1.0.0', mode: 'dev' },
    score: { scenario_need: 30, new_information: 10, scope_clarity: 10, material_sufficiency: 10, brand_fit: 0, total: 60 },
    scenario_tag: '其他', audience: '测试读者', angle: '测试缺字段',
  });
  const invalidContract = runCli(['check'], schemaCtx.dir);
  assert.equal(invalidContract.status, 2, invalidContract.stderr);
  assert.match(invalidContract.stdout, /brief 契约校验失败/);
  assert.doesNotMatch(invalidContract.stderr, /\[ERROR\]|TypeError/);
  console.log('✓ CLI check 在契约边界阻断缺字段，不调用语义检查器崩溃');

  let result = runCli(['voice']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /下一步.*align/);
  console.log('✓ CLI 配音成功返回 0，不把段数作为退出码');
  result = runCli(['voice', '--device', 'invalid']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /只接受 cpu 或 cuda/);
  console.log('✓ CLI 非法配音设备仍返回失败');

  result = runCli(['qa']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /下一步.*deliver/);
  assert.doesNotMatch(result.stdout, /下一步.*review/);
  console.log('✓ CLI 自动 QA 通过后直接提示交付，无需审片');

  const directCtx = await RunContext.create(`${ctx.contentId}-direct`, 'dev');
  contexts.push(directCtx);
  for (const file of ['script', 'facts', 'brief', 'storyboard', 'voice_index', 'captions', 'selection', 'repository', 'installation', 'editorial_review', 'recording_plan']) await directCtx.writeJson(`${file}.json`, {});
  await directCtx.writeJson('capture/evidence.json', {});
  await directCtx.writeJson('render/render_report.json', {});
  await writeJson(at('input', directCtx.contentId, 'input.json'), { ...fixtureInput(), content_id: directCtx.contentId });
  const bundleFile = directCtx.abs('bundle-source.json');
  await writeJson(bundleFile, { schema_version: '1.0.0', content_id: directCtx.contentId, artifacts: {
    assets: { schema_version: '1.0.0', content_id: directCtx.contentId, generated_at: new Date().toISOString(),
      producer: { stage: 'assets', executor: 'tests/cli', executor_version: '1.0.0', mode: 'dev' }, items: [] },
  } });
  result = runCli(['run', '--bundle', toRelative(at(), bundleFile)], directCtx.dir, { WF_NEW_DELIVERY: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /一次导入 1 份合同/);
  assert.match(result.stdout, /new-delivery-written/);
  assert.match(result.stdout, /本次生产现场已清理/);
  assert.equal(await pathExists(directCtx.abs('review.html')), false);
  assert.equal(await pathExists(directCtx.abs('visual_review.json')), false);
  assert.equal(await directCtx.exists('translation.json'), false);
  assert.equal(await directCtx.exists('tutorial.json'), false);
  console.log('✓ CLI run --bundle 一次导入并自动交付、清理，无需翻译、教程、审片或预览');

  // deliver / run 只做本地交付；历史无效参数不会跳过清理。
  for (const command of ['deliver', 'run']) {
    for (const legacy of [[], ['--no-cleanup'], ['--no-publish']]) {
      result = runCli([command, ...legacy]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /existing-delivery-checked/);
      assert.match(result.stdout, /成片：/);
      assert.match(result.stdout, /标题：/);
      assert.ok(result.stdout.indexOf('cleanup-finished') < result.stdout.indexOf('final-files-checked'));
      assert.ok(result.stdout.indexOf('final-files-checked') < result.stdout.indexOf('本次生产现场已清理'));
      assert.doesNotMatch(result.stdout, /教程包|published-stub|发布/);
      assert.equal(await pathExists(ctx.abs('publish.json')), false);
    }
    const failure = runCli([command], ctx.dir, { WF_CLEANUP_FAIL: '1' });
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /cleanup-test-failure/);
    assert.doesNotMatch(failure.stdout, /本次生产现场已清理/);
    console.log(`✓ CLI ${command} 只有校验与清理完成后才返回成功，清理失败返回非零`);
  }
} finally {
  await cleanupTestRuns(contexts);
  for (const context of contexts) await rm(at('input', context.contentId), { recursive: true, force: true });
  await rm(at('.scratch', ctx.contentId), { recursive: true, force: true });
}
