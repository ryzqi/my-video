import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type { Browser } from 'playwright-core';
import type { AgentWorkspace } from '../../packages/schema/src/agent.ts';
import { AGENT_STAGES } from '../../packages/schema/src/agent.ts';
import { parseStudio, parseWorkspaceSnapshot } from '../../packages/schema/src/guards.ts';
import { localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment, stopTree } from '../../packages/workbench-core/src/process.ts';
import { runTrendMonitor } from '../../packages/workbench-core/src/trends.ts';

const root = resolve(import.meta.dirname, '../..');
const temporary = localDirectory(root, '.scratch/workbench/ui-' + randomUUID());
const artifact = localDirectory(root, '.workbench/verification/ui-' + randomUUID());
const database = join(temporary, 'workbench.sqlite');
const base = 'http://127.0.0.1:1420';
let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
let serverLog = '';
const errors: string[] = [];
const empty: AgentWorkspace = { version: 1, run: null, reviews: [], peers: [], topics: [], inputs: { platform: null, feed: null, evidence: [], inspectComplete: false } };
const capturedAt = '2026-12-31T02:00:00.000Z';
const peerUrl = 'https://www.douyin.com/video/1234567890123456789';
const workspace: AgentWorkspace = { ...structuredClone(empty),
  inputs: { ...empty.inputs, feed: { attemptedAt: capturedAt, queries: ['AI 录音 待办', '老照片修复', '图片转文字'], pages: 6, outcome: 'complete', items: [
    { platform: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567', title: '站内笔记样本', excerpt: '', query: '图片转文字', capturedAt, searchLikes: null },
    { platform: 'douyin', url: peerUrl, title: '历史公开索引样本', excerpt: '', query: 'AI 录音 待办', capturedAt },
  ] } },
  run: { id: randomUUID(), date: '2026-12-31', status: 'completed', startedAt: capturedAt, updatedAt: capturedAt, message: '今日资料整理完成，复盘和选题已保存。', productionStarted: false, productionReviewId: null, delivery: null,
    steps: AGENT_STAGES.map(stage => ({ stage, status: stage === 'production' ? 'skipped' : 'done', detail: stage === 'production' ? '今日目标已完成。' : '真实回执已保存。' })) },
  reviews: [
    { id: 'review-1', platform: 'douyin', account: '验收账号', title: 'AI 把录音整理成待办', published: '2026年12月30日 12:00', capturedAt, views: 1000, completionRate: 0.32, interactionRate: 0.08, interactions: 80, likes: 40, comments: 10, collects: 20, shares: 10, diagnosis: '本次完播率32%，需结合片长比较。', nextAction: '先展示待办清单，再解释录音导入。', missing: [] },
    { id: 'review-2', platform: 'xiaohongshu', account: '验收笔记', title: '手机照片整理成清单', published: '2026-12-29 10:00', capturedAt, views: 0, completionRate: null, interactionRate: null, interactions: null, likes: 0, comments: null, collects: null, shares: null, diagnosis: '尚无足够数据，不判断内容质量。', nextAction: '先核对平台是否展示完整数据。', missing: ['播放或观看量为零，无法计算互动率', '评论', '收藏', '分享'] },
  ],
  peers: [{ url: peerUrl, platform: 'douyin', title: '用 AI 把录音变成待办', text: '先展示清单，再导入录音，核对结果。', likes: 1200, capturedAt, basis: 'page_text', hook: '先展示清单', payoff: '把录音整理成待办', structure: ['展示清单', '导入录音', '核对结果'], interaction: '', evidence: ['先展示清单，再导入录音，核对结果。'], reusable: '先展示可用结果，再交代输入。', limitation: '只读取页面文字，未观看视频，无法确认镜头。' }],
  topics: [{ id: 'topic-1', title: '用 AI 把录音整理成待办', payoff: '录音变成待办清单', audience: '常记会议的人', firstStep: '准备一段已获授权的录音', sourceUrls: [peerUrl], reviewIds: ['review-1'], reason: '复盘建议先给结果，同行页也采用清单开场。', evidenceNeeded: ['核对官方文件大小限制', '补充独立中文需求'], priority: 4, createdAt: capturedAt }],
};
try {
  workspace.trends = await runTrendMonitor(temporary, {
    fetch: async () => new Response(JSON.stringify({ id: 'zhihu', status: 'cache', updatedTime: Date.now(), items: [{ title: 'AI 录音整理待办的条件', url: 'https://www.zhihu.com/question/123456789' }] })),
    ask: async input => JSON.stringify({ summary: '录音整理有具体收益，先核对工具条件。', queries: ['AI 录音 待办'], decisions: [{ itemIds: [JSON.parse(input).items[0].id], action: 'research', angle: '从录音提取可核对的待办', reason: '与日常任务有关，热榜本身不能替代原作。', evidenceNeeded: ['核对官方费用'] }] }),
  }, { sources: [{ id: 'zhihu', name: '知乎热榜', kind: 'newsnow', domain: 'zhihu.com', url: 'https://newsnow.busiyi.world/api/s?id=zhihu&latest' }] });
  try { await fetch(base, { signal: AbortSignal.timeout(500) }); throw new Error('1420 端口已占用，拒绝操作其他服务。'); }
  catch (reason) { if (reason instanceof Error && reason.message.startsWith('1420')) throw reason; }
  server = spawn(join(root, '.tools/node/node.exe'), [join(root, 'node_modules/vite/bin/vite.js'), '--config', join(root, 'apps/desktop/vite.config.ts')], { cwd: root, env: localEnvironment(root, temporary, { WORKBENCH_DB_PATH: database }), windowsHide: true, shell: false, stdio: 'pipe' });
  server.stdout.setEncoding('utf8'); server.stderr.setEncoding('utf8');
  server.stdout.on('data', chunk => { serverLog += chunk; }); server.stderr.on('data', chunk => { serverLog += chunk; });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(serverLog);
    try { if ((await fetch(base)).ok) break; } catch { /* 等待本次服务启动。 */ }
    await pause(100);
  }
  async function api(action: string) {
    const result = await fetch(base + '/api/workbench', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action }) });
    const body = await result.json(); assert.equal(body.ok, true); return body.data;
  }
  const library = parseStudio(await api('studio'));
  const snapshot = parseWorkspaceSnapshot(await api('snapshot'));
  const cleanLibrary = { ...library, items: [], creators: [], skipped: 0, missing: ['生活视频工程'], daily: { ...library.daily, verified: [], invalid: 0 } };
  Object.assign(process.env, localEnvironment(root, temporary));
  const { chromium } = await import('playwright-core');
  browser = await chromium.launch({ executablePath: localChromium(root), headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(10_000);
  let populated = false;
  const requests: string[] = [];
  await page.route('**/api/workbench', route => {
    const input = route.request().postDataJSON(); requests.push(input.action);
    if (input.action === 'agent_read') return route.fulfill({ json: { ok: true, data: { active: false, enabled: false, error: null, workspace: populated ? workspace : empty } } });
    if (input.action === 'studio') return route.fulfill({ json: { ok: true, data: cleanLibrary } });
    return route.continue();
  });
  await page.goto(base);
  await page.getByRole('heading', { name: '创作中心', exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation').getByRole('link').count(), 3);
  assert(await page.getByRole('button', { name: '制作视频', exact: true }).isDisabled());
  assert(!requests.some(action => /save_|ai_|produce|radar/.test(action)));
  await page.screenshot({ path: join(artifact, '1440-empty.png'), fullPage: true });
  const beforeNavigation = requests.length;
  await page.getByRole('link', { name: '工作台设置', exact: true }).click();
  await page.getByRole('heading', { name: '日常使用' }).waitFor();
  await page.getByText(snapshot.settings.piModel, { exact: true }).waitFor();
  await page.getByRole('link', { name: '创作中心', exact: true }).click();
  await page.getByRole('heading', { name: '创作中心', exact: true }).waitFor();
  assert.deepEqual(requests.slice(beforeNavigation).filter(action => ['studio', 'snapshot', 'snapshot_page'].includes(action)), []);
  const idleReads = requests.filter(action => action === 'agent_read').length;
  await pause(1800);
  assert.equal(requests.filter(action => action === 'agent_read').length, idleReads, '空闲时不应每秒读取整份工作区');
  populated = true;
  await page.getByRole('button', { name: '重新载入', exact: true }).click();
  await page.getByRole('heading', { name: '今日任务已完成', exact: true }).waitFor();
  await page.getByRole('heading', { name: '用 AI 把录音整理成待办', exact: true }).waitFor();
  assert.equal(await page.locator('.trend-raw article').count(), 0, '折叠时不挂载热榜明细');
  await page.getByRole('heading', { name: '从录音提取可核对的待办', exact: true }).waitFor();
  await page.getByText('全部热榜与来源状态', { exact: true }).click();
  await page.locator('.trend-raw article').first().waitFor();
  await page.getByText('知乎热榜：1 条 · 来源缓存', { exact: false }).waitFor();
  await page.screenshot({ path: join(artifact, '1440-trends.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(artifact, '390-trends.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '同行结构', exact: true }).click();
  await page.getByRole('link', { name: '用 AI 把录音变成待办', exact: true }).waitFor();
  await page.getByText('查看依据与分析范围', { exact: true }).click();
  await page.getByText('只读取页面文字，未观看视频，无法确认镜头。', { exact: true }).waitFor();
  await page.screenshot({ path: join(artifact, '1440-library.png'), fullPage: true });
  await page.getByRole('link', { name: '数据复盘', exact: true }).click();
  await page.getByRole('heading', { name: '逐条数据复盘', exact: true }).waitFor();
  assert.equal(await page.locator('.agent-review').count(), 2);
  await page.getByText('32.00%', { exact: true }).waitFor(); await page.getByText('8.00%', { exact: true }).waitFor();
  await page.getByLabel('复盘平台').selectOption('xiaohongshu');
  assert.equal(await page.locator('.agent-review').count(), 1);
  assert.equal(await page.getByText('未采集', { exact: true }).count(), 3);
  await page.getByLabel('复盘平台').selectOption('');
  await page.getByLabel('搜索复盘作品').fill('录音'); assert.equal(await page.locator('.agent-review').count(), 1);
  await page.getByLabel('搜索复盘作品').fill('');
  await page.getByLabel('复盘排序').selectOption('interaction');
  await page.screenshot({ path: join(artifact, '1440-review.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(artifact, '390-review.png'), fullPage: true });
  const native = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  native.on('pageerror', e => errors.push(e.message)); native.setDefaultTimeout(10_000);
  await native.addInitScript(({ workspace, library, snapshot, capturedAt }) => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { async invoke(command: string, args: Record<string, unknown> = {}) {
      if (command === 'workspace_ready') return;
      if (command === 'agent_state') {
        const phase = document.body?.dataset.phase ?? 'running';
        const run = structuredClone(workspace.run)!;
        const failedSync = phase === 'old_sync' || phase === 'recovered_sync';
        run.status = phase === 'running' ? 'running' : failedSync ? 'failed' : phase === 'human' || phase === 'production_review' ? 'needs_human' : 'completed';
        if (phase === 'running') run.startedAt = new Date().toISOString();

        run.message = phase === 'human' ? '平台需要登录或验证。' : '资料与复盘已保存。';
        if (['running', 'human', 'production_review'].includes(phase)) run.steps = run.steps.map((s, i) => ({ ...s, status: i === 0 ? phase === 'running' ? 'running' : 'blocked' : 'pending' }));
        if (failedSync) {
          run.message = '平台读取未正常结束，请检查浏览器。';
          run.steps = run.steps.map(s => ({ ...s, status: 'pending' }));
        }
        if (phase === 'human' || failedSync) {
          run.steps[0].status = 'done';
          run.steps[1].status = 'blocked';
        }
        if (phase === 'production_review') {
          const id = 'pi-20261231-abcdef01';
          const dir = 'output/2026-12-31/' + id;
          run.productionStarted = true;
          run.message = '本地交付已完成，预发布需人工处理。请核对浏览器，不要重复制作或上传。';
          run.steps = run.steps.map(s => ({ ...s, status: s.stage === 'production' ? 'blocked' : 'done' }));
          run.delivery = { id, status: 'verified_export_not_published', source_url: 'https://news.ycombinator.com/item?id=123',
            public_files: { douyin: ['封面.jpg','成片.mp4','发布素材.md'].map(f => dir + '/抖音/' + f),
              xhs: ['1.jpg','2.jpg','3.jpg','4.jpg','5.jpg','笔记.md'].map(f => dir + '/小红书/' + f) },
            prepublish: { douyin: 'unconfirmed', xiaohongshu: 'filled' } };
        }
        const trends = structuredClone(workspace.trends);
        if (phase === 'trend_error' && trends?.analysis) {
          trends.status = 'partial'; Object.assign(trends.analysis, { attemptedAt: capturedAt, completedAt: null, summary: '', queries: [], decisions: [], error: '分析回执中断，请明确继续。' });
        }
        return { active: phase === 'running', enabled: true, error: null, workspace: { ...workspace, trends, run } };
      }
      if (command === 'resume_agent') { document.body.dataset.resumes = String(Number(document.body.dataset.resumes ?? 0) + 1); document.body.dataset.phase = 'completed'; return; }
      if (command === 'finish_agent') { document.body.dataset.finishes = String(Number(document.body.dataset.finishes ?? 0) + 1); document.body.dataset.phase = 'completed'; return; }
      if (command === 'retry_trends') { document.body.dataset.trendRetries = String(Number(document.body.dataset.trendRetries ?? 0) + 1); document.body.dataset.phase = 'completed'; return; }
      if (command === 'platform_data') {
        const phase = document.body?.dataset.phase;
        if (phase === 'old_sync' || phase === 'recovered_sync') {
          const synced = ['douyin', 'xiaohongshu'];
          const accounts = Object.fromEntries(synced.map(site => [site, {
            name: '验收账号', period: site === 'douyin' ? '2026.12.24-2026.12.30' : '12-24 至 12-30',
            totals: [{ label: site === 'douyin' ? '粉丝' : '粉丝数', value: '10' }],
            metrics: [{ label: site === 'douyin' ? '播放量' : '曝光数', value: '10' }], works: [], source: 'sync',
            capturedAt: new Date(Date.parse(capturedAt) + (phase === 'old_sync' ? -60000 : 60000)).toISOString(),
          }]));
          return { ok: true, data: { enabled: true, data: { accounts, synced, search: null, pending: null, closed: true } } };
        }
        const pending = phase === 'human' || phase === 'standalone' ? { space: '工作台读取 abbccddeeff0', action: 'sync', platform: 'douyin' } : null;
        const search = { query: '手机录音转文字', completed: ['douyin', 'xiaohongshu'], source: 'search', items: [
          { url: 'https://www.douyin.com/video/1234567890123456789', platform: 'douyin', title: '早先站内搜索', author: '', likes: '10', capturedAt: '2026-12-30T02:00:00.000Z' },
        ] };
        return { ok: true, data: { enabled: true, data: { accounts: {}, synced: [], search, pending, closed: !pending } } };
      }
      if (command === 'workbench') {
        const req = args.request;
        if (typeof req === 'object' && req !== null && 'action' in req && req.action === 'snapshot_page') return { ok: true, data: { part: snapshot, next: null } };
        return { ok: true, data: { ...library, missing: [], autoDiscovery: true } };
      }
      if (command === 'produce_episode') { document.body.dataset.productions = String(Number(document.body.dataset.productions ?? 0) + 1); return { ok: true, data: '生成完成' }; }
      throw new Error('意外桌面命令：' + command);
    } } });
  }, { workspace, library: cleanLibrary, snapshot, capturedAt });
  await native.goto(base);
  await native.getByRole('heading', { name: 'Agent 正在处理今日任务', exact: true }).waitFor();
  assert(await native.getByRole('button', { name: '制作视频', exact: true }).isDisabled());
  await native.getByRole('button', { name: /站内笔记样本/ }).click();
  await native.getByText('来自小红书站内搜索，点击标题核对原帖。', { exact: true }).waitFor();
  await native.getByRole('button', { name: /历史公开索引样本/ }).click();
  await native.getByText('来自必应公开索引，点击标题核对原帖。', { exact: true }).waitFor();
  await native.getByRole('button', { name: '看搜索结果', exact: true }).click();
  await native.getByText('早先站内搜索', { exact: true }).waitFor();
  await native.getByRole('button', { name: '看推荐', exact: true }).click();
  await native.getByText('来自小红书站内搜索，点击标题核对原帖。', { exact: true }).waitFor();
  await native.getByRole('link', { name: '数据复盘', exact: true }).click();
  await native.getByRole('heading', { name: '逐条数据复盘', exact: true }).waitFor();
  assert(await native.getByText('请勿关闭软件。可以切页查看资料，任务会在后台继续。', { exact: true }).isVisible());
  await native.screenshot({ path: join(artifact, '1280-running.png'), fullPage: true });
  await native.evaluate(() => { document.body.dataset.phase = 'human'; });
  await native.getByRole('heading', { name: '任务暂停，需要你处理' }).waitFor();
  await native.getByText(/抖音.*登录或验证/).first().waitFor();
  assert.equal(await native.getByRole('button', { name: '已完成，继续' }).count(), 0, '同步验证必须由日常任务统一恢复');
  await native.getByRole('button', { name: '继续任务', exact: true }).click();
  await native.getByRole('heading', { name: '今日任务已完成', exact: true }).waitFor();
  assert.equal(await native.evaluate(() => document.body.dataset.resumes), '1');
  await native.evaluate(() => { document.body.dataset.phase = 'standalone'; });
  await native.getByRole('button', { name: '重新载入' }).click();
  await native.getByRole('button', { name: '已完成，继续' }).waitFor();
  assert.equal(await native.getByRole('button', { name: '继续任务', exact: true }).count(), 0);
  await native.evaluate(() => { document.body.dataset.phase = 'completed'; });
  await native.getByRole('button', { name: '重新载入' }).click();
  await native.getByRole('button', { name: '已完成，继续' }).waitFor({ state: 'detached' });
  await native.evaluate(() => { document.body.dataset.phase = 'old_sync'; });
  await native.getByRole('button', { name: '重新载入' }).click();
  await native.getByRole('alert').filter({ hasText: '请检查浏览器' }).waitFor();
  await native.evaluate(() => { document.body.dataset.phase = 'recovered_sync'; });
  await native.getByRole('button', { name: '重新载入' }).click();
  await native.getByRole('alert').filter({ hasText: /已单独同步.*重新同步.*复盘/ }).waitFor();
  assert.equal(await native.getByRole('button', { name: '继续任务', exact: true }).count(), 1);
  assert.equal(await native.evaluate(() => document.body.dataset.resumes), '1');
  await native.screenshot({ path: join(artifact, '1280-sync-recovery.png'), fullPage: true });
  await native.getByRole('link', { name: '创作中心', exact: true }).click();
  await native.evaluate(() => { document.body.dataset.phase = 'production_review'; window.dispatchEvent(new Event('focus')); });
  await native.getByRole('button', { name: '已核对，结束本轮', exact: true }).waitFor();
  assert(await native.getByRole('button', { name: '制作视频', exact: true }).isDisabled());
  await native.getByRole('heading', { name: '本地已交付，预发布待核对' }).waitFor({timeout:2500});
  await native.getByText('抖音 · 上传待确认', { exact: true }).waitFor();
  await native.getByText('小红书 · 已填好，待发布', { exact: true }).waitFor();
  await native.screenshot({ path: join(artifact, '1280-production-review.png'), fullPage: true });
  await native.setViewportSize({ width: 390, height: 844 });
  assert(await native.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await native.screenshot({ path: join(artifact, '390-production-review.png'), fullPage: true });
  await native.setViewportSize({ width: 1280, height: 900 });
  await native.getByRole('button', { name: '已核对，结束本轮', exact: true }).click();
  await native.getByRole('heading', { name: '今日任务已完成', exact: true }).waitFor();
  assert.equal(await native.evaluate(() => document.body.dataset.finishes), '1');
  assert.equal(await native.evaluate(() => document.body.dataset.productions), undefined);
  await native.evaluate(() => { document.body.dataset.phase = 'trend_error'; window.dispatchEvent(new Event('focus')); });
  await native.getByRole('button', { name: '继续热点分析', exact: true }).waitFor();
  const failedAt = await native.evaluate(iso => new Date(iso).toLocaleString('zh-CN'), capturedAt);
  assert((await native.locator('.trend-error').innerText()).includes(failedAt));
  await native.screenshot({ path: join(artifact, '1280-trend-recovery.png'), fullPage: true });
  await native.getByRole('button', { name: '继续热点分析', exact: true }).click();
  await native.waitForFunction(() => document.body.dataset.trendRetries === '1');
  await native.getByRole('heading', { name: '今日任务已完成', exact: true }).waitFor();
  assert.equal(await native.evaluate(() => document.body.dataset.trendRetries), '1');
  assert.equal(await native.evaluate(() => document.body.dataset.productions), undefined);
  await native.getByRole('button', { name: '制作视频', exact: true }).click();
  await native.getByText('本期尚无有效的双端核验回执。', { exact: true }).waitFor();
  assert.equal(await native.evaluate(() => document.body.dataset.productions), '1');
  assert.equal(await native.getByRole('heading', { name: /预发布已就绪/ }).count(), 0);
  assert.deepEqual(errors, []);
  writeFileSync(join(artifact, 'report.json'), JSON.stringify({ command: 'node tests/workbench/ui.e2e.ts', cwd: root, status: 'Verified passing', mode: 'isolated HTTP and native IPC fixtures', checks: ['three shared pages', 'empty workspace', 'hotspot decisions and source cache', 'hotspot recovery without production', 'topic library', 'peer evidence', 'review rates and missing values', '390px layout', 'global progress while navigating', 'resume once', 'finish pending production without regeneration', 'reject false delivery'], artifact }, null, 2));
  console.log('Verified passing · UI 验收：' + artifact);
} finally {
  try { await browser?.close(); } finally {
    if (server) { const stopped = new Promise<void>(done => server!.once('close', () => done())); stopTree(server); await stopped; }
    if (existsSync(temporary)) rmSync(temporary, { recursive: true, force: true });
  }
}
