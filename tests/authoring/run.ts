/** 编写与筛选入口回归：真实本地公开页面 + 内容合同导入，不访问线上产品。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { at, ensureDir, pathExists, readJson, toRelative, writeJson } from '../../src/lib/fsx.ts';
import { sha256File } from '../../src/lib/hash.ts';
import { RunContext } from '../../src/lib/run.ts';
import { prepareScratch, scratchEnv, scratchRoot } from '../../src/lib/scratch.ts';
import { evidenceText } from '../../src/lib/workflow-io.ts';
import { mergeCandidates, type CandidateBoard } from '../../src/lib/candidates.ts';
import type { InstallPlan } from '../../src/lib/workflow.ts';
import { screenFetchStage } from '../../src/stages/screen-fetch.ts';
import { importDraft, importDraftBundle } from '../../src/stages/draft.ts';
import { planCommandsHash } from '../../src/stages/deployment.ts';
import { cleanupTestRuns } from '../helpers/cleanup.ts';

const ctx = await RunContext.create(`selftest-authoring-${process.pid}-${Date.now()}`, 'dev');
const scratch = scratchRoot(ctx.contentId, ctx.runId);
const today = new Date().toISOString().slice(0, 10);
const seconds = randomInt(86400);
const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join('');
const scanId = `scan-${today}t${time}z`;
const root = at('scan', scanId);
let ownsScan = false, checks = 0, blockedHits = 0;
const passed = (label: string): void => { checks++; console.log(`✓ AUTHORING ${label}`); };
const copy = '本地公开页面用于验证筛选资料的采集、正文、来源和失败账本，页面不是任何真实产品。'.repeat(12);
const credentialMarker = `ghp_${'a'.repeat(36)}`;
const server = createServer((req, res) => {
  if (req.url === '/robots.txt') { res.end('User-agent: *\nDisallow: /blocked\n'); return; }
  if (req.url === '/blocked') blockedHits++;
  if (req.url === '/redirect') { res.writeHead(302, { location: '/blocked' }); res.end(); return; }
  if (req.url === '/redirect-chain') { res.writeHead(307, { location: '/redirect' }); res.end(); return; }
  if (req.url === '/redirect-ok') { res.writeHead(302, { location: '/allowed-hop' }); res.end(); return; }
  if (req.url === '/allowed-hop') { res.writeHead(308, { location: '/good' }); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (req.url === '/short') { res.end('<html><body>页面不存在</body></html>'); return; }
  const prefix = req.url === '/challenge' ? 'Verify you are human. ' : '';
  const secret = req.url === '/secret' ? credentialMarker : '';
  res.end(`<html><head><title>公开页面夹具</title><meta property="product:website" content="https://official.example/"></head><body><main><p>${prefix}${copy}${secret}</p></main><script>const hidden='${credentialMarker}'</script></body></html>`);
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  await prepareScratch(scratch);
  assert.equal(await pathExists(root), false, '不覆盖现有扫描');
  await ensureDir(root);
  ownsScan = true;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('缺少本地测试端口');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const board: CandidateBoard = {
    schema_version: '1.2.0', scan_id: scanId, retrieved_at: new Date().toISOString(), merge: 'all',
    sources: [{ source_id: 'producthunt-daily', name: '本地发现夹具', url: `${baseUrl}/feed`, priority: 1, status: 'ok', items: 1 }],
    candidates: mergeCandidates([{ source_id: 'producthunt-daily', priority: 1, limit: 10, items: [{ name: '本地工具', url: `${baseUrl}/good`, source_rank: 1, description: '回归夹具' }] }]),
    note: '本地测试，不表示线上产品当前可用。',
  };
  await writeJson(at('scan', scanId, 'candidates.json'), board);
  const subjectId = board.candidates[0]!.subject_id;
  const requestFile = `${scratch}/request.json`;
  const targets = ['good', 'short', 'blocked', 'challenge', 'secret', 'redirect', 'after-failures', 'redirect-ok', 'redirect-chain'].map(page_id => ({ page_id, subject_id: subjectId, url: `${baseUrl}/${page_id}` }));
  await writeJson(requestFile, { schema_version: '1.0.0', targets });
  const result = await screenFetchStage(scanId, requestFile);
  assert.deepEqual(result.results.map(page => page.status), ['ok', 'failed', 'failed', 'failed', 'failed', 'failed', 'ok', 'ok', 'failed']);
  assert.equal(result.results[7]!.final_url, `${baseUrl}/good`);
  assert.equal(blockedHits, 0);
  assert.match(result.results[1]!.error!, /正文只有/);
  assert.match(result.results[3]!.error!, /验证限制/);
  assert.match(result.results[4]!.error!, /疑似密钥/);
  passed('真实 Chromium 保留成功与失败，拦住短正文、人机验证、正文凭证和 robots 禁止的直接及重定向访问');
  const good = result.results[0]!;
  assert.ok(good.path && good.sha256 && good.retrieved_at && good.excerpt);
  const body = await evidenceText(root, { path: good.path, sha256: good.sha256, retrieved_at: good.retrieved_at, url: good.url, excerpt: good.excerpt });
  assert.ok(body.includes(copy));
  assert.ok(!body.includes(credentialMarker));
  assert.deepEqual(good.official_hints, ['https://official.example/']);
  const batchDir = at('scan', scanId, good.path, '..');
  assert.deepEqual((await readdir(batchDir)).sort(), ['after-failures.txt', 'good.txt', 'manifest.json', 'redirect-ok.txt']);
  passed('正文、时间、URL、精确摘录和 SHA-256 可复核，仅写引用资料，隐藏脚本与原始 HTML 不落盘');

  const runCli = async (args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> => {
    const child = spawn(process.execPath, [at('src/cli.ts'), ...args], { cwd: at(), env: { ...process.env, ...scratchEnv(scratch) }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout += String(data); });
    child.stderr.on('data', data => { stderr += String(data); });
    return new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => resolve({ code, stdout, stderr }));
    });
  };
  const firstHash = await sha256File(at(result.manifest));
  await writeJson(requestFile, { schema_version: '1.0.0', targets: targets.slice(0, 2) });
  const cliFetch = await runCli(['screen-fetch', '--scan-id', scanId, '--request', requestFile]);
  assert.equal(cliFetch.code, 2, cliFetch.stderr);
  assert.match(cliFetch.stdout, /取证账本/);
  assert.equal(await sha256File(at(result.manifest)), firstHash);
  passed('CLI 有单页失败返回 2，新批次不覆盖既有证据');
  await writeJson(requestFile, { schema_version: '1.0.0', targets: [{ ...targets[0], subject_id: 'site:outside.example' }] });
  await assert.rejects(() => screenFetchStage(scanId, requestFile), /主体不在候选板/);
  await writeJson(at('scan', scanId, 'selection.json'), {});
  await assert.rejects(() => screenFetchStage(scanId, requestFile), /已经完成选题/);
  passed('榜外主体和已经选题的扫描在访问前阻断');

  const draftFile = `${scratch}/translation.json`;
  const translation = { schema_version: '1.0.0', content_id: ctx.contentId, source_sha256: '0'.repeat(64), sections: [{ source: 'Example', zh: '示例' }] };
  await writeJson(draftFile, translation);
  const cliDraft = await runCli(['draft', '--run', ctx.dir, '--artifact', 'translation', '--file', toRelative(at(), draftFile)]);
  assert.equal(cliDraft.code, 0, cliDraft.stderr);
  assert.deepEqual(await readJson(ctx.abs('translation.json')), translation);
  await assert.rejects(() => importDraft(ctx, 'translation', draftFile), /已存在/);
  const revised = { ...translation, sections: [{ source: 'Example', zh: '修订后的示例' }] };
  await writeJson(draftFile, revised);
  await importDraft(ctx, 'translation', draftFile, true);
  assert.deepEqual(await readJson(ctx.abs('translation.json')), revised);
  passed('CLI 按 Schema 原样导入，默认拒绝覆盖，显式 replace 才能修订');
  const draftHash = await sha256File(ctx.abs('translation.json'));
  for (const [invalid, pattern] of [
    [{ ...translation, sections: [] }, /契约失败/],
    [{ ...translation, content_id: 'different-content' }, /content_id 与 run 不符/],
    [{ ...translation, sections: [{ source: 'Example', zh: credentialMarker }] }, /疑似密钥/],
  ] as const) {
    await writeJson(draftFile, invalid);
    await assert.rejects(() => importDraft(ctx, 'translation', draftFile, true), pattern);
    assert.equal(await sha256File(ctx.abs('translation.json')), draftHash);
  }
  await assert.rejects(() => importDraft(ctx, 'qa', draftFile), /仅接受内容合同/);
  await assert.rejects(() => importDraft(ctx, 'facts', process.execPath), /拒绝/);
  assert.equal(await ctx.exists('qa.json'), false);
  passed('缺字段、错误主体、凭证、非内容合同和项目外文件不写入 run，原稿哈希保留');

  const plan: InstallPlan = {
    schema_version: '1.0.0', content_id: ctx.contentId, commit: 'a'.repeat(40), reviewed_by: '回归夹具', reviewed_at: new Date().toISOString(),
    risk_review: '仅验证导入规则，不执行命令。', prerequisites: ['夹具前提'], limitations: ['没有真实安装'],
    steps: (['install', 'one_click', 'verify'] as const).map(kind => ({ id: kind.replaceAll('_', '-'), kind, executable: process.execPath, args: ['--version'], cwd: kind, timeout_ms: 1000, expected_exit: 0, expected_output: 'v', explanation: '夹具说明', resolves: [] })),
    one_click: { path: 'launcher/start.ps1', sha256: 'b'.repeat(64), step_id: 'one-click' },
  };
  const planFile = `${scratch}/plan.json`;
  await writeJson(planFile, plan);
  await importDraft(ctx, 'install_plan', planFile);
  const bundleFile = `${scratch}/bundle.json`;
  const bundle = { schema_version: '1.0.0', content_id: ctx.contentId, artifacts: { translation: revised, install_plan: plan } };
  await writeJson(bundleFile, bundle);
  const cliBundle = await runCli(['draft', '--run', ctx.dir, '--bundle', toRelative(at(), bundleFile), '--replace']);
  assert.equal(cliBundle.code, 0, cliBundle.stderr);
  assert.match(cliBundle.stdout, /一次导入 2 份合同/);
  const preserved = await sha256File(ctx.abs('translation.json'));
  await writeJson(bundleFile, { ...bundle, artifacts: { translation, install_plan: { ...plan, content_id: 'different-content' } } });
  await assert.rejects(() => importDraftBundle(ctx, bundleFile, true), /content_id 与 run 不符/);
  assert.equal(await sha256File(ctx.abs('translation.json')), preserved, '后面的合同失败时不先改写前面的原稿');
  await writeJson(bundleFile, { ...bundle, artifacts: {} });
  await assert.rejects(() => importDraftBundle(ctx, bundleFile, true), /契约失败/);
  await writeJson(bundleFile, { ...bundle, artifacts: { qa: {} } });
  await assert.rejects(() => importDraftBundle(ctx, bundleFile, true), /契约失败/);
  passed('一次导入多合同；全量预检拒绝错误主体、空包和 QA，失败不改任何原稿');
  await ctx.writeJson('installation.json', { status: 'passed', commit: plan.commit, commands_hash: planCommandsHash(plan) });
  await writeJson(planFile, { ...plan, risk_review: '补充风险说明，不改变命令。' });
  await importDraft(ctx, 'install_plan', planFile, true);
  const planHash = await sha256File(ctx.abs('install_plan.json'));
  for (const altered of [
    { ...plan, steps: plan.steps.map((step, index) => index ? step : { ...step, args: ['changed-command'] }) },
    { ...plan, one_click: { ...plan.one_click, sha256: 'c'.repeat(64) } },
    { ...plan, commit: 'd'.repeat(40) },
  ]) {
    await writeJson(planFile, altered);
    await assert.rejects(() => importDraft(ctx, 'install_plan', planFile, true), /不能修改命令、构件或启动器/);
    assert.equal(await sha256File(ctx.abs('install_plan.json')), planHash);
  }
  await writeJson(draftFile, translation);
  await assert.rejects(() => importDraft(ctx, 'translation', draftFile, true), /已通过安装后不能修改译文/);
  passed('安装通过后允许补说明，命令、启动器、固定提交和译文变更要求新 run');
  await ctx.writeJson('installation.json', { status: 'passed', commit: plan.commit, plan_hash: planHash });
  await writeJson(planFile, plan);
  await importDraft(ctx, 'install_plan', planFile, true);
  passed('旧版只有整份计划哈希的安装记录先复核原件，再允许说明修订');
  await ctx.writeJson('final_delivery.json', {});
  await assert.rejects(() => importDraft(ctx, 'translation', draftFile, true), /已交付内容不可覆盖/);
  passed('已交付内容始终不可替换');
  console.log(`\n编写与筛选入口 ${checks} 项通过（仅本地页面与夹具，无线上生产）`);
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  if (ownsScan) {
    await rm(root, { recursive: true, force: true });
    await rm(at('.scratch', 'scan', scanId), { recursive: true, force: true });
  }
  await cleanupTestRuns([ctx]);
}
