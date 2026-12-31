import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ToolInfo } from '@earendil-works/pi-coding-agent';
import * as ego from '../../.pi/extensions/workbench/ego-check.ts';
import workbench, { executeWorkbenchTool, workbenchToolNames, type WorkbenchToolContext, type WorkbenchToolName } from '../../.pi/extensions/workbench/index.ts';
import { inspectRecipe, parseRecipeManifest } from '../../packages/ego-recipes/src/index.ts';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';

const project = resolve(import.meta.dirname, '../..');
function temporary(): string {
  const parent = join(project, '.scratch/workbench');
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, 'extensions-contract-'));
}
function context(cwd: string, hasUI = false, confirmed = false, onConfirm?: (message: string) => void): WorkbenchToolContext {
  return { cwd, hasUI, ui: { async confirm(_title, message) { onConfirm?.(message); return confirmed; } } };
}
function call(name: WorkbenchToolName, value: unknown, ctx: WorkbenchToolContext) {
  return executeWorkbenchTool(name, { json: JSON.stringify(value) }, ctx);
}
const topic = { title: '本地整理文档', singlePayoff: '更快找到原始文件', evidenceUrl: 'https://example.org/evidence', sourceViralId: null, contentFormat: 'dual', status: 'idea', priority: 2, scheduledDate: null, targetPlatforms: ['douyin', 'xiaohongshu'] };
const script = { topicId: 'preview', hookVariants: [], chosenHook: '大家好今天聊聊整理文档', firstFrameSpec: '', coverSpec: { headline: '文档整理一步到位', subtitle: '', theme: 'blue' }, dyTitle: '整理文档', xhsTitle: '整理文档', rawBody: '先打开文件夹。再核对来源。', trimmedBody: '打开文件夹。' };

test('extensions factory 仅注册六工具和离线命令，加载时不查会话、不启动任务', () => {
  const root = temporary();
  try {
    const before = readdirSync(root);
    const environment = { ...process.env };
    const cwd = process.cwd();
    const resources = process.getActiveResourcesInfo().sort();
    const tools: { name: string; description: string; executionMode?: unknown; parameters: unknown }[] = [];
    const commands: string[] = [];
    const api: Parameters<typeof workbench>[0] = {
      registerTool(tool) { tools.push(tool); },
      registerCommand(name) { commands.push(name); },
      getAllTools() { throw new Error('加载时不读工具'); },
      getActiveTools() { throw new Error('加载时不读会话'); },
    };
    workbench(api);
    assert.deepEqual(commands, ['ego-check']);
    assert.deepEqual(tools.map(tool => tool.name), workbenchToolNames);
    for (const tool of tools) {
      assert.equal(tool.executionMode, 'sequential');
      assert.ok(tool.description.length > 20);
      assert.deepEqual(JSON.parse(JSON.stringify(tool.parameters)), { type: 'object', properties: { json: { type: 'string', description: '严格 JSON 对象；具体格式见工具说明。', maxLength: 200000 } }, required: ['json'], additionalProperties: false });
    }
    assert.deepEqual(readdirSync(root), before);
    assert.equal(JSON.stringify({ ...process.env }) === JSON.stringify(environment), true, '工厂不得修改进程环境');
    assert.equal(process.cwd(), cwd);
    assert.deepEqual(process.getActiveResourcesInfo().sort(), resources);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('ego-check 按单个 Pi MCP 命名空间匹配，拒绝拼接、同名扩展和隐藏工具', () => {
  const tool = (namespace: string, id: string, exposure: ToolInfo['exposure'] = 'codemode') => ({
    name: namespace + '__' + id, namespace: { name: namespace }, exposure,
    sourceInfo: { path: 'builtin:mcp', source: 'builtin', scope: 'temporary', origin: 'top-level' } as const,
  });
  const open = tool('mcp__example', 'space_open');
  const run = tool('mcp__example', 'code_run', 'deferred');
  const other = tool('mcp__other', 'code_run');
  const active = ['codemode'];
  assert.equal(ego.inspectEgoTools([], active).state, 'missing');
  assert.equal(ego.inspectEgoTools([open], active).state, 'partial');
  assert.match(ego.inspectEgoTools([open], active).message, /缺少 code_run/);
  assert.equal(ego.inspectEgoTools([open, other], active).state, 'partial');
  assert.equal(ego.inspectEgoTools([open, { ...run, namespace: other.namespace }], active).state, 'partial');
  assert.equal(ego.inspectEgoTools([open, { ...run, sourceInfo: { ...run.sourceInfo, path: 'other.ts', source: 'local' } }], active).state, 'partial');
  assert.equal(ego.inspectEgoTools([open, { ...run, exposure: 'hidden' }], [...active, run.name]).state, 'restricted');
  assert.equal(ego.inspectEgoTools([open, run], []).state, 'restricted');
  const direct = { ...open, exposure: 'direct' } as const;
  assert.equal(ego.inspectEgoTools([direct, run], active).state, 'restricted');
  for (const routes of [[open.name, run.name], [open.name, 'tool_search'], [open.name, 'codemode']]) {
    const candidate = ego.inspectEgoTools([direct, run], routes);
    assert.equal(candidate.state, 'candidate');
    assert.match(candidate.message, /候选/);
    assert.doesNotMatch(candidate.message, /已连接|已接通/);
  }
  assert.equal(ego.inspectEgoTools([other, open, run], active).state, 'candidate');
});

test('ego-check 验证工作台实际配置与成套路径，不运行程序、不暴露配置内容', () => {
  const root = temporary();
  try {
    const base = join(root, '.tools/ego/Application');
    const version = join(base, '0.6.6.32');
    mkdirSync(version, { recursive: true });
    writeFileSync(join(version, 'ego-browser.exe'), 'not executable');
    assert.match(ego.inspectEgoFiles(root), /ego.exe/);
    writeFileSync(join(base, 'ego.exe'), 'not executable');
    writeFileSync(join(version, 'ego-browser-mcp.exe'), '');
    assert.match(ego.inspectEgoFiles(root), /ego-browser-mcp.exe/);
    writeFileSync(join(version, 'ego-browser-mcp.exe'), 'not executable');
    assert.match(ego.inspectEgoFiles(root), /路径齐全.*未验签/);
    mkdirSync(join(root, 'config'));
    const file = join(root, 'config/workbench.local.json');
    writeFileSync(file, JSON.stringify({ egoExecutable: '.tools/ego/ego-browser.exe', egoGuideVerified: true }));
    assert.match(ego.inspectEgoFiles(root), /egoExecutable/);
    writeFileSync(file, '{"private":"DO_NOT_ECHO"');
    const message = ego.inspectEgoFiles(root);
    assert.match(message, /配置/);
    assert.doesNotMatch(message, /DO_NOT_ECHO/);
    assert.deepEqual(readdirSync(root).sort(), ['.tools', 'config']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Pi RPC 实载 /ego-check：不信任目录时跳过文件，不启动模型或 MCP', async () => {
  const root = temporary();
  try {
    const node = join(root, 'node.exe');
    linkSync(join(project, '.tools/node/node.exe'), node);
    const result = await runLocal(root, node, [
      join(project, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'),
      '--mode', 'rpc', '--offline', '--no-session', '--no-approve', '--no-mcp', '--no-extensions',
      '--no-context-files', '--no-skills', '--no-prompt-templates', '-e', join(project, '.pi/extensions/workbench/index.ts'),
    ], { timeoutMs: 30_000, input: JSON.stringify({ id: 'diagnostic', type: 'prompt', message: '/ego-check' }) + '\n' });
    assert.equal(result.code, 0);
    const events = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.some(row => row.type === 'agent_start' || row.type === 'tool_execution_start'), false);
    assert.equal(events.find(row => row.id === 'diagnostic')?.data?.disposition, 'handled');
    const notice = events.find(row => row.type === 'extension_ui_request' && row.method === 'notify');
    assert.equal(notice?.notifyType, 'warning');
    assert.match(notice.message, /未受信任/);
    assert.match(notice.message, /未发现 space_open 和 code_run/);
    assert.match(notice.message, /未执行搜索/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 坏 JSON、未知字段、未知动作返回可恢复 JSON 错误', async () => {
  const root = temporary();
  try {
    const ctx = context(root);
    for (const name of workbenchToolNames) {
      const bad = await executeWorkbenchTool(name, { json: '{' }, ctx);
      assert.equal(bad.isError, true);
      assert.equal(bad.details.ok, false);
      assert.match(bad.content[0].text, /JSON/);
      assert.equal(JSON.parse(bad.content[0].text).ok, false);
      assert.equal((await executeWorkbenchTool(name, { json: '{}', extra: true }, ctx)).isError, true);
    }
    for (const [name, value] of [
      ['compliance_guard', { text: '正常', extra: true }],
      ['quality_gates', { script, topic: { ...topic, unknown: true } }],
      ['retro_injector', { platform: 'douyin', extra: true }],
      ['workbench_db', { action: 'snapshot', sql: 'SELECT 1' }],
      ['workbench_db', { action: 'unknown' }],
    ] satisfies [WorkbenchToolName, unknown][]) assert.equal((await call(name, value, ctx)).isError, true);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 质量与合规无 UI 只读，复用门禁反馈而非平台签发', async () => {
  const root = temporary();
  try {
    const quality = await call('quality_gates', { script, topic }, context(root));
    assert.equal(quality.details.ok, true);
    const result = JSON.parse(quality.content[0].text);
    assert.equal(result.data.report.passed, false);
    assert.ok(result.data.report.issues.some((issue: { code: string }) => issue.code === 'filler_opening'));
    assert.ok(result.data.report.issues.some((issue: { code: string }) => issue.code === 'first_frame_required'));
    const valid = JSON.parse((await call('quality_gates', { script: { ...script, chosenHook: '先找文件再整理', firstFrameSpec: '文件夹列表中高亮来源列' }, topic }, context(root))).content[0].text);
    assert.equal(valid.data.report.passed, true);
    const compliance = JSON.parse((await call('compliance_guard', { text: '全网第一，私信领取' }, context(root))).content[0].text);
    assert.ok(compliance.data.issues.some((issue: { code: string }) => issue.code === 'absolute_claim'));
    assert.match(compliance.data.scope, /不是平台审核/);
    const clean = JSON.parse((await call('compliance_guard', { text: '核对来源和适用条件' }, context(root))).content[0].text);
    assert.deepEqual(clean.data.issues, []);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 写入必须 hasUI 且明确确认，拒绝前不建库', async () => {
  const root = temporary();
  try {
    let confirmations = 0;
    const onConfirm = () => { confirmations++; };
    const request = { action: 'save_topic', data: topic };
    const noUI = await call('workbench_db', request, context(root, false, true, onConfirm));
    assert.equal(noUI.isError, true);
    assert.match(noUI.content[0].text, /无 UI/);
    assert.equal(confirmations, 0);
    const refused = await call('workbench_db', request, context(root, true, false, onConfirm));
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /未确认/);
    assert.equal(confirmations, 1);
    assert.deepEqual(readdirSync(root), []);
    const accepted = await call('workbench_db', request, context(root, true, true, message => { assert.match(message, /save_topic/); confirmations++; }));
    assert.equal(accepted.details.ok, true, accepted.content[0].text);
    assert.equal(confirmations, 2);
    // 能再次开库并读到唯一记录；finally close 不保留 Runtime 连接。
    const state = JSON.parse((await call('workbench_db', { action: 'snapshot' }, context(root))).content[0].text);
    assert.equal(state.data.topics.length, 1);
    assert.equal(state.data.topics[0].title, topic.title);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions snapshot/retro 缺库 Blocked，不初始化；规则仅当前平台 active', async () => {
  const root = temporary();
  try {
    for (const [name, request] of [['workbench_db', { action: 'snapshot' }], ['retro_injector', { platform: 'douyin' }]] satisfies [WorkbenchToolName, unknown][]) {
      const response = await call(name, request, context(root));
      assert.equal(response.isError, true);
      assert.match(response.content[0].text, /Blocked/);
      assert.deepEqual(readdirSync(root), []);
    }
    const runtime = new WorkbenchRuntime(root);
    try {
      for (const [id, platform, active] of [['dy-active', 'douyin', true], ['dy-inactive', 'douyin', false], ['xhs-active', 'xiaohongshu', true]]) {
        await runtime.execute({ action: 'save_playbook', data: { platform, active, publishJobId: null, bottleneckStage: 'hook', rootCause: id, reusableRule: '先核对原帖再写开场', sentiment: 'positive', weight: 1 } });
      }
    } finally { await runtime.close(); }
    const dbPath = join(root, '.workbench/workbench.sqlite');
    const before = readFileSync(dbPath);
    const retro = JSON.parse((await call('retro_injector', { platform: 'douyin' }, context(root))).content[0].text);
    assert.equal(retro.ok, true);
    assert.deepEqual(retro.data.playbooks.map((rule: { rootCause: string }) => rule.rootCause), ['dy-active']);
    assert.deepEqual(readFileSync(dbPath), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 不开放收据、模型、浏览器、安装和生产动作', async () => {
  const root = temporary();
  try {
    let confirmations = 0;
    const ctx = context(root, true, true, () => { confirmations++; });
    for (const request of [
      { action: 'record_publication', data: { id: 'job', platformPostId: 'fake', publishedAt: '2026-12-30' } },
      { action: 'ai_assist', data: { task: 'hooks', topicId: 'topic', text: 'test' } },
      { action: 'initialize_asr', data: { profile: 'sensevoice' } },
      { action: 'run_radar', data: { seedId: 'seed' } },
      { action: 'prepare_publish', data: { jobId: 'job' } },
      { action: 'collect_metrics', data: { jobId: 'job', checkpoint: '24h' } },
      { action: 'export_cover', data: { scriptId: 'script', platform: 'douyin' } },
    ]) assert.equal((await call('workbench_db', request, ctx)).isError, true);
    assert.equal((await call('radar_pipeline', { action: 'snapshot' }, ctx)).isError, true);
    assert.equal((await call('local_asr_tool', { action: 'snapshot' }, ctx)).isError, true);
    assert.equal(confirmations, 0);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 雷达仅 ingest，ASR 本地文件也须 UI；拒绝外部路径不启动 native', async () => {
  const root = temporary();
  try {
    const ingest = { action: 'ingest_radar', data: { seedId: 'seed', candidates: [] } };
    assert.match((await call('radar_pipeline', ingest, context(root))).content[0].text, /无 UI/);
    writeFileSync(join(root, 'media.wav'), 'contract-only; not audio');
    assert.match((await call('local_asr_tool', { action: 'transcribe', data: { path: 'media.wav' } }, context(root))).content[0].text, /无 UI/);
    for (const path of ['https://example.org/a.wav', '../outside.wav']) assert.equal((await call('local_asr_tool', { action: 'transcribe', data: { path } }, context(root, true, true))).isError, true);
    assert.deepEqual(readdirSync(root), ['media.wav']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensions 大输出保留合法 JSON，预先取消不确认不建库', async () => {
  const root = temporary();
  try {
    const result = await call('compliance_guard', { text: '全网第一'.repeat(1000) }, context(root));
    const visible = JSON.parse(result.content[0].text);
    assert.equal(visible.ok, true);
    assert.equal(visible.truncated, true);
    assert.ok(Buffer.byteLength(result.content[0].text) <= 48000);
    assert.equal(result.details.ok, true);
    let confirmations = 0;
    const controller = new AbortController();
    controller.abort();
    const cancelled = await executeWorkbenchTool('workbench_db', { json: JSON.stringify({ action: 'save_topic', data: topic }) }, context(root, true, true, () => { confirmations++; }), controller.signal);
    assert.equal(cancelled.isError, true);
    assert.equal(confirmations, 0);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const manifest: unknown = JSON.parse(readFileSync(join(project, 'packages/ego-recipes/recipes.json'), 'utf8'));
const selectors: unknown = JSON.parse(readFileSync(join(project, 'packages/ego-recipes/selectors.example.json'), 'utf8'));
test('ego-recipes 声明三 Space、四路发现、草稿终审、限流去重，全部未接通', () => {
  const config = parseRecipeManifest(manifest);
  assert.equal(config.verified, false);
  assert.equal(config.mode, 'draft_confirm');
  assert.equal(config.stopBeforePublish, true);
  assert.equal(config.entrypoint, 'ego-browser nodejs -e');
  assert.deepEqual(config.spaces, ['niche-radar', 'dy-creator', 'xhs-creator']);
  assert.equal(config.rateLimit.concurrency, 1);
  assert.deepEqual(config.deduplication, ['platform', 'platformItemId']);
  assert.deepEqual([...new Set(config.recipes.filter(recipe => recipe.stage === 'discover').map(recipe => recipe.route))], ['keyword', 'creator_discovery', 'watch_rising', 'trending']);
  for (const recipe of config.recipes) {
    assert.equal(recipe.connected, false);
    const result = inspectRecipe(manifest, selectors, { recipeId: recipe.id, platform: recipe.platform, stage: recipe.stage, date: '2026-12-30' });
    assert.equal(result.status, 'Blocked');
    assert.equal(result.exitCode, 2);
    assert.match(result.reason, /verified:false/);
  }
});
test('ego-recipes 空配置、坏字段、错平台阶段、假日期和 JS 注入均 Blocked', () => {
  const request = { recipeId: 'douyin-draft', platform: 'douyin', stage: 'draft', date: '2026-12-30' };
  for (const [config, selection, task] of [
    [{}, selectors, request], [manifest, {}, request],
    [{ ...parseRecipeManifest(manifest), verified: true }, selectors, request],
    [manifest, selectors, { ...request, date: '2026-02-30' }],
    [manifest, selectors, { ...request, platform: 'xiaohongshu' }],
    [manifest, selectors, { ...request, stage: 'metrics' }],
    [manifest, selectors, { ...request, js: 'process.exit(0)' }],
    [manifest, { contractVersion: 1, verified: false, officialVersion: null, selectors: { upload: '#invented' } }, request],
    [manifest, selectors, 'process.exit(0)'],
  ]) {
    const result = inspectRecipe(config, selection, task);
    assert.equal(result.status, 'Blocked');
    assert.equal(result.exitCode, 2);
    assert.match(result.reason, /合同输入无效/);
  }
});
