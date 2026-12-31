import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import type { Browser } from 'playwright-core';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localChromium } from '../../packages/workbench-core/src/covers.ts';
import { localEnvironment, runLocal, stopTree } from '../../packages/workbench-core/src/process.ts';
import { isRecord, parseWorkspaceSnapshot } from '../../packages/schema/src/guards.ts';
import type { WorkRequest } from '../../packages/schema/src/index.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temporary = localDirectory(root, `.scratch/workbench/ui-${randomUUID()}`);
const artifact = localDirectory(root, '.workbench/verification/ui-' + randomUUID());
console.log('UI 验收目录：', artifact);
const database = join(temporary, 'workbench.sqlite');
const base = 'http://127.0.0.1:1420';
let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
let serverLog = '';
const exports: string[] = [];
const started = performance.now();
async function api(request: WorkRequest): Promise<unknown> {
  const response = await fetch(`${base}/api/workbench`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(request), signal: AbortSignal.timeout(10_000) });
  const data: unknown = await response.json();
  if (!isRecord(data) || data.ok !== true) throw new Error(isRecord(data) ? String(data.error) : '无效回执');
  return data.data;
}
async function snapshot() { return parseWorkspaceSnapshot(await api({ action: 'snapshot' })); }
async function startServer(): Promise<void> {
  serverLog = '';
  let inUse = false;
  try { await fetch(base, { signal: AbortSignal.timeout(500) }); inUse = true; } catch { /* 端口尚未提供 HTTP 服务。 */ }
  if (inUse) throw new Error('1420 端口已在使用；拒绝操作非本次启动的工作台。');
  server = spawn(join(root, '.tools/node/node.exe'), [join(root, 'node_modules/vite/bin/vite.js'), '--config', join(root, 'apps/desktop/vite.config.ts')], { cwd: root, env: localEnvironment(root, temporary, { WORKBENCH_DB_PATH: database }), shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe' });
  server.stdout.setEncoding('utf8'); server.stderr.setEncoding('utf8');
  server.stdout.on('data', chunk => { serverLog += chunk; }); server.stderr.on('data', chunk => { serverLog += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Vite 启动失败：${serverLog}`);
    try { const data = await snapshot(); if (data.settings.dataDir.replaceAll(String.fromCharCode(92), "/") === temporary.replaceAll(String.fromCharCode(92), "/")) return; } catch { /* 等待当前测试的本地 API 就绪。 */ }
    await pause(100);
  }
  throw new Error(`本地 API 未就绪：${serverLog}`);
}
async function stopServer(): Promise<void> {
  const child = server; server = undefined; if (!child) return;
  stopTree(child);
  await new Promise<void>(resolve => { if (child.exitCode !== null) resolve(); else child.once('close', () => resolve()); });
}
try {
  // Playwright 在主进程中用 os.tmpdir() 创建浏览器配置和制品目录。
  Object.assign(process.env, localEnvironment(root, temporary));
  assert.equal(tmpdir(), temporary);
  const { chromium } = await import('playwright-core');
  await startServer();
  assert.equal((await snapshot()).topics.length, 0);
  browser = await chromium.launch({ executablePath: localChromium(root), headless: true });
  const errors: string[] = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(15_000);
  try {
    process.stdout.write('E2E: 空库与赛道配置\n');
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.getByRole('heading', { name: '发现雷达', exact: true }).waitFor();
    await page.screenshot({ path: join(artifact, '1440-empty.png'), fullPage: true });
    await page.getByLabel('赛道名称', { exact: true }).fill('验收专用赛道');
    await page.getByLabel('核心关键词').fill('清单，步骤，待办');
    await page.getByRole('button', { name: '保存赛道', exact: true }).click();
    await page.getByText('已保存到本地工作台。', { exact: true }).waitFor();
    const seed = (await snapshot()).seeds[0]; assert(seed);
    const [radarResponse] = await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/workbench') && !!response.request().postData()?.includes('run_radar'), { timeout: 10_000 }), page.getByRole('button', { name: '立即巡检', exact: true }).click()]);
    const radarData: unknown = await radarResponse.json();
    assert(isRecord(radarData) && typeof radarData.error === 'string' && radarData.error.startsWith('Blocked:'), JSON.stringify(radarData));
    await page.getByRole('alert').filter({ hasText: 'Blocked:' }).waitFor();
    assert.equal((await snapshot()).cases.length, 0);
    process.stdout.write('E2E: 选题、排期与包装\n');
    await page.getByRole('link', { name: '选题排期', exact: true }).click();
    await page.getByRole('button', { name: '新建选题', exact: true }).click();
    await page.getByLabel('选题名称', { exact: true }).fill('验收：清单拆解');
    await page.getByLabel('唯一爽点（25 字内）', { exact: true }).fill('把清单拆成可执行步骤');
    await page.getByLabel('来源证据链接', { exact: true }).fill('https://example.com/workbench-test-evidence');
    await page.getByRole('button', { name: '保存选题', exact: true }).click();
    await page.getByText('已保存到本地工作台。', { exact: true }).waitFor();
    let topic = (await snapshot()).topics[0]; assert(topic);
    await page.getByRole('button', { name: '推进至锁单爽点', exact: true }).click();
    await page.getByRole('button', { name: '编辑排期', exact: true }).click();
    await page.getByLabel('计划日期', { exact: true }).fill('2027-01-03');
    await page.getByRole('button', { name: '保存排期与优先级', exact: true }).click();
    await page.getByText('已保存到本地工作台。', { exact: true }).waitFor();
    await page.getByText('2026-12-28 至 2027-01-03', { exact: true }).waitFor();
    const sunday = page.getByRole('button', { name: '2027-01-03 周日，1 个选题', exact: true });
    await sunday.click();
    const filter = page.getByLabel('按计划日期筛选', { exact: true });
    assert.equal(await filter.inputValue(), '2027-01-03');
    await page.getByRole('button', { name: '下周', exact: true }).click();
    assert.equal(await filter.inputValue(), '');
    await page.getByRole('button', { name: '2027-01-04 周一，0 个选题', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: '编辑排期', exact: true }).count(), 0);
    await page.getByRole('button', { name: '新建选题', exact: true }).click();
    assert.equal(await page.getByLabel('计划日期', { exact: true }).inputValue(), '2027-01-04');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '上周', exact: true }).click();
    await sunday.click();
    await page.getByRole('button', { name: '推进至前 3 秒与封面', exact: true }).click();
    await page.getByRole('link', { name: '开场与封面', exact: true }).click();
    await page.getByLabel('当前选题', { exact: true }).selectOption(topic.id);
    await page.getByText(/证据链接、原稿.*项目绝对路径/u).waitFor();
    const hooks = ['清单总是做不完', '把清单拆成三步', '先找下一步动作', '别再堆待办事项', '每次只做一件事'];
    for (let index = 0; index < hooks.length; index++) await page.getByLabel(`第 ${index + 1} 版开场`, { exact: true }).fill(hooks[index]);
    await page.getByRole('radio', { name: '选用第 1 版', exact: true }).check();
    await page.getByLabel('首秒画面与花字', { exact: true }).fill('指向待办清单中的下一步动作');
    await page.getByLabel('抖音标题', { exact: true }).fill('清单怎么拆成下一步');
    await page.getByLabel('小红书标题（最多 20 字）', { exact: true }).fill('把清单拆成可执行步骤');
    const titleInput = page.getByLabel('封面主标', { exact: true });
    const subtitleInput = page.getByLabel('封面副标', { exact: true });
    await titleInput.fill('先把清单分组再选第一步做');
    await subtitleInput.fill('副'.repeat(18) + '😀后半句');
    const variants = new Set<string>();
    for (const theme of ['green', 'pink', 'blue']) {
      await page.getByLabel('封面主题', { exact: true }).selectOption(theme);
      const preview = page.getByAltText('当前抖音封面 SVG 预览');
      const layout = await preview.evaluate(async image => {
        if (!(image instanceof HTMLImageElement)) throw new Error('缺少 SVG 预览。');
        await image.decode();
        const svg = new DOMParser().parseFromString(decodeURIComponent(image.src.split(',')[1]), 'image/svg+xml').documentElement;
        document.body.appendChild(svg);
        try {
          await document.fonts.ready;
          const boxes = [...svg.querySelectorAll('text')].map(node => {
            const box = node.getBBox();
            return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
          });
          return { boxes, shape: svg.innerHTML.replace(/#[a-fA-F0-9]{6}/gu, '') };
        } finally { svg.remove(); }
      });
      assert.ok(layout.boxes.length >= 4);
      for (const b of layout.boxes) {
        assert.ok(b.left >= 0 && b.right <= 1080 && b.top >= 1920 * 0.12 && b.bottom < 1920 * 0.83, theme + ' 文字超出上下安全区：' + JSON.stringify(b));
        if (b.bottom >= 1920 * 0.32 && b.top <= 1920 * 0.73) assert.ok(b.right < 1080 * 0.81, theme + ' 文字落入侧栏');
      }
      variants.add(layout.shape);
      await page.locator('.phone-preview').screenshot({ path: join(artifact, 'safe-' + theme + '.png') });
    }
    assert.equal(variants.size, 3, '三套封面不能只换颜色');
    await titleInput.fill('清单拆成三步走');
    await subtitleInput.fill('只找下一步动作');
    await page.getByRole('button', { name: '保存包装版本', exact: true }).click();
    await page.getByText('已保存到本地工作台。', { exact: true }).waitFor();
    process.stdout.write('E2E: 真实服务精修与二次保存\n');
    await page.getByRole('link', { name: '删废话精修', exact: true }).click();
    await page.getByText(/证据链接、原稿.*项目绝对路径/u).waitFor();
    const rawInput = page.getByLabel('完整原稿', { exact: true });
    const editedInput = page.getByLabel('口语精简稿', { exact: true });
    const raw = '第一步，先找出下一步能做的事。\n\n另外，再谈谈报表的颜色。';
    await rawInput.fill(raw);
    await page.route('**/api/workbench', route => {
      const body: unknown = route.request().postDataJSON();
      if (!isRecord(body) || body.action !== 'ai_assist') return route.continue();
      return route.fulfill({ json: { ok: false, code: 2, error: 'Blocked: 模型未配置' } });
    });
    await page.getByRole('button', { name: '请求 Pi 精简建议', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '模型未配置' }).waitFor();
    await page.unroute('**/api/workbench');
    await page.getByRole('link', { name: '选题排期', exact: true }).click();
    const advance = page.getByRole('button', { name: '推进至删废话精修', exact: true });
    assert.ok(await advance.isDisabled(), '不能在未保存正文时推进选题');
    await page.getByText('正文未保存，请先回精修页保存。', { exact: true }).waitFor();
    await page.getByRole('link', { name: '工作台设置', exact: true }).click();
    await page.getByRole('heading', { name: '工作台设置', exact: true }).waitFor();
    await page.getByRole('link', { name: '删废话精修', exact: true }).click();
    assert.equal(await rawInput.inputValue(), raw, '切页后必须保留未保存的原稿');
    assert.equal(await editedInput.inputValue(), '');
    await editedInput.fill('已手改的句子。');
    // 离线拦截 AI 请求，覆盖采纳交互，不读取本机账号或向模型发出请求。
    let requested: unknown;
    await page.route('**/api/workbench', async route => {
      const body: unknown = route.request().postDataJSON();
      if (!isRecord(body) || body.action !== 'ai_assist') return route.continue();
      requested = body.data;
      await route.fulfill({ json: { ok: true, data: [
        { line: 1, suggestion: '找出能做的第一步。', reason: '去掉重复表达', offTopic: false },
        { line: 3, suggestion: '', reason: '颜色与第一步无关', offTopic: true },
      ] } });
    });
    await page.getByRole('button', { name: '请求 Pi 精简建议', exact: true }).click();
    await page.getByText('疑似偏题', { exact: true }).first().waitFor();
    assert.deepEqual(requested, { task: 'trim_paragraphs', topicId: topic.id, text: raw });
    await page.unroute('**/api/workbench');
    assert.equal(await editedInput.inputValue(), '已手改的句子。');
    const accept = page.getByRole('button', { name: '采纳第 1 行建议', exact: true });
    await accept.click();
    assert.equal(await rawInput.inputValue(), raw);
    assert.equal(await editedInput.inputValue(), '已手改的句子。\n找出能做的第一步。');
    assert.ok(await accept.isDisabled());
    assert.equal(await page.getByRole('button', { name: '采纳第 3 行建议' }).count(), 0);
    assert.equal((await snapshot()).scripts.length, 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(artifact, '1440-edit-review.png'), fullPage: true });
    await page.setViewportSize({ width: 375, height: 1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
    await page.screenshot({ path: join(artifact, '375-edit-review.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: '此段另立选题', exact: true }).last().click();
    assert.equal(await page.getByLabel('新选题名称', { exact: true }).inputValue(), '另外，再谈谈报表的颜色。');
    await page.getByLabel('新选题唯一爽点').fill('整理报表颜色');
    await page.getByRole('button', { name: '创建独立选题', exact: true }).click();
    await page.getByText('已加入灵感池，原稿未改动。', { exact: true }).waitFor();
    const split = (await snapshot()).topics.at(-1); assert(split);
    assert.equal(split.status, 'idea'); assert.equal(split.evidenceUrl, topic.evidenceUrl);
    assert.equal(await rawInput.inputValue(), raw);
    const picker = page.getByLabel('当前选题', { exact: true });
    await picker.selectOption(split.id);
    await page.getByText('先锁定开场与封面，再展开正文', { exact: true }).waitFor();
    await picker.selectOption(topic.id);
    assert.equal(await rawInput.inputValue(), raw, '切换选题后必须保留原稿');
    assert.equal(await editedInput.inputValue(), '已手改的句子。\n找出能做的第一步。', '手改和采纳内容不能丢失');
    assert.equal((await snapshot()).scripts.length, 1, '切换选题不能自动保存');
    let releaseReply: () => void = () => { throw new Error('回执尚未就绪'); };
    const delayed = new Promise<void>(resolve => { releaseReply = resolve; });
    await page.route('**/api/workbench', async route => {
      const body: unknown = route.request().postDataJSON();
      if (!isRecord(body) || body.action !== 'ai_assist') return route.continue();
      await delayed;
      await route.fulfill({ json: { ok: true, data: [
        { line: 1, suggestion: '来自旧稿的改写', reason: '调整语气', offTopic: false },
        { line: 3, suggestion: '', reason: '无关', offTopic: true },
      ] } });
    });
    await page.getByRole('button', { name: '请求 Pi 精简建议', exact: true }).click();
    await rawInput.fill('已改原稿');
    releaseReply();
    await page.getByRole('alert').filter({ hasText: '已丢弃旧建议' }).waitFor();
    await page.unroute('**/api/workbench');
    assert.equal(await editedInput.inputValue(), '已手改的句子。\n找出能做的第一步。');
    assert.equal(await accept.count(), 0);
    assert.equal(await page.getByText('疑似偏题', { exact: true }).count(), 0);
    await editedInput.fill('');
    let finishSaving: () => void = () => { throw new Error('尚未准备保存'); };
    const saving = new Promise<void>(resolve => { finishSaving = resolve; });
    await page.route('**/api/workbench', async route => {
      const body: unknown = route.request().postDataJSON();
      if (!isRecord(body) || body.action !== 'save_script') return route.continue();
      await saving;
      await route.continue();
    });
    await page.getByRole('button', { name: '暂存原稿', exact: true }).click();
    await rawInput.fill(''); // 用户在保存期间手动改回此前已入库的空正文
    finishSaving();
    await page.getByText('原稿已暂存，补全精简稿后再质检。', { exact: true }).waitFor();
    const draft = (await snapshot()).scripts.at(-1);
    assert.equal(draft?.qaPassed, false);
    assert.equal(draft?.rawBody, '已改原稿');
    assert.equal(draft?.trimmedBody, '');
    await page.unroute('**/api/workbench');
    assert.equal(await rawInput.inputValue(), '', '延迟保存回执覆盖了后续撤销操作');
    await page.getByText(/正文尚未保存/u).waitFor();
    await rawInput.fill('已改原稿');
    assert.equal(await page.getByText(/正文尚未保存/u).count(), 0);
    await page.route('**/api/workbench', route => {
      const body: unknown = route.request().postDataJSON();
      if (!isRecord(body) || body.action !== 'save_script') return route.continue();
      return route.fulfill({ json: { ok: false, error: '测试保存中断' } });
    });
    await rawInput.fill('保存失败仍应可编辑');
    await page.getByRole('button', { name: '暂存原稿', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '测试保存中断' }).waitFor();
    assert.equal(await rawInput.inputValue(), '保存失败仍应可编辑');
    assert.ok(await page.getByRole('button', { name: '暂存原稿', exact: true }).isEnabled());
    await page.unroute('**/api/workbench');
    await rawInput.fill('先写清目标，再把任务列出来。核对先后顺序。找出今天能动手的第一步。删掉无关的部分，只保留能核对的动作。');
    assert.equal(await page.getByText(/长句，建议拆短/u).count(), 0);
    await editedInput.fill('先写清目标。列出任务。找出第一步。删掉无关部分。');
    await page.getByRole('button', { name: '保存精修版本', exact: true }).click();
    await page.getByText('脚本已保存，质量结论以服务端检查为准。', { exact: true }).waitFor();
    assert.equal((await snapshot()).scripts.at(-1)?.qaPassed, true);
    await page.getByRole('link', { name: '开场与封面', exact: true }).click();
    await page.getByLabel('封面副标', { exact: true }).fill('副'.repeat(18) + '😀后半句');
    await page.getByRole('button', { name: '保存包装版本', exact: true }).click();
    await page.getByText('已保存到本地工作台。', { exact: true }).waitFor();
    assert.equal((await snapshot()).scripts.length, 4);
    process.stdout.write('E2E: 封面 PNG、发布队列与复盘\n');
    const [coverResponse] = await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/workbench') && !!response.request().postData()?.includes('export_cover'), { timeout: 20_000 }), page.getByRole('button', { name: '导出已保存封面', exact: true }).click()]);
    const coverReceipt: unknown = await coverResponse.json();
    assert(isRecord(coverReceipt) && coverReceipt.ok === true && isRecord(coverReceipt.data) && typeof coverReceipt.data.path === 'string', JSON.stringify(coverReceipt));
    exports.push(coverReceipt.data.path);
    const dyPng = readFileSync(coverReceipt.data.path); assert.equal(dyPng.readUInt32BE(16), 1080); assert.equal(dyPng.readUInt32BE(20), 1920);
    await page.getByText('封面导出请求已返回，实际路径见返回结果。', { exact: true }).waitFor();
    const direct = await api({ action: 'export_cover', data: { scriptId: (await snapshot()).scripts.at(-1)!.id, platform: 'xiaohongshu' } });
    assert(isRecord(direct) && typeof direct.path === 'string'); exports.push(direct.path);
    const png = readFileSync(direct.path); assert.equal(png.readUInt32BE(16), 1080); assert.equal(png.readUInt32BE(20), 1440);
    await page.getByRole('button', { name: '小红书八格', exact: true }).click();
    assert.equal(await page.getByText('尚无真实封面', { exact: true }).count(), 7);
    await page.screenshot({ path: join(artifact, '1440-hooks.png'), fullPage: true });
    for (const status of ['editing', 'production', 'publish_pending'] as const) await api({ action: 'transition_topic', data: { id: topic.id, status } });
    const video = join(temporary, 'silent.mp4');
    const madeVideo = await runLocal(root, join(root, '.tools/ffmpeg/ffmpeg.exe'), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x182c47:s=108x192:r=10:d=1', '-an', '-c:v', 'libx264', '-n', video]);
    assert.equal(madeVideo.code, 0);
    const latest = (await snapshot()).scripts.at(-1)!;
    for (const platform of ['douyin', 'xiaohongshu'] as const) await api({ action: 'save_publish_job', data: { scriptId: latest.id, platform, mediaPaths: [platform === 'douyin' ? video : direct.path], coverPath: direct.path, payload: { title: '验收用任务', body: latest.trimmedBody, hashtags: ['清单'], declaration: '' }, scheduledAt: null, mode: 'draft_confirm' } });
    await page.reload();
    await page.getByRole('link', { name: '选题排期', exact: true }).click();
    await page.getByText('抖音 · 可用 1 条', { exact: true }).waitFor();
    await page.getByText('小红书 · 可用 1 条', { exact: true }).waitFor();
    await page.getByRole('link', { name: '填表与终审', exact: true }).click();
    const jobs = (await snapshot()).publishJobs;
    await page.getByRole('heading', { name: '填表与人工终审', exact: true }).waitFor();
    assert.equal(await page.getByText('登记已在平台真正发布的收据', { exact: true }).count(), 2);
    const versions = page.getByLabel('已保存的脚本', { exact: true }).locator('option');
    assert.equal(await versions.count(), 2, '仅可选择最新定稿和空选项');
    assert.equal(await versions.last().getAttribute('value'), latest.id);
    await page.getByText('自动填表未接通', { exact: true }).waitFor();
    const prepare = page.getByRole('button', { name: '准备填表并停在终审', exact: true });
    assert.equal(await prepare.count(), 2);
    assert.ok(await prepare.first().isDisabled(), '没有平台配方时不能触发准备任务');
    await page.getByLabel('已保存的脚本', { exact: true }).selectOption(latest.id);
    assert.equal(await page.getByLabel('发布标题', { exact: true }).inputValue(), latest.dyTitle);
    await page.getByLabel('发布平台', { exact: true }).selectOption('xiaohongshu');
    assert.equal(await page.getByLabel('发布标题', { exact: true }).inputValue(), latest.xhsTitle);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(artifact, '1440-queue.png'), fullPage: true });
    for (const [index, job] of jobs.entries()) await api({ action: 'record_publication', data: { id: job.id, platformPostId: `test-receipt-${index}`, publishedAt: new Date(Date.now() - 25 * 3_600_000).toISOString() } });
    await api({ action: 'transition_topic', data: { id: topic.id, status: 'review_pending' } });
    const csv = 'publishJobId,checkpoint,views,ctr,retention2s,retention5s,completionRate,avgWatchSec,likes,comments,collects,shares,newFollowers\n' + jobs.map(job => `${job.id},24h,1000,0.05,0.7,0.5,0.4,12,50,10,20,5,2`).join('\n');
    await page.getByRole('link', { name: '数据复盘', exact: true }).click();
    await page.getByRole('heading', { name: '数据复盘室', exact: true }).waitFor();
    await page.getByLabel('CSV 内容', { exact: true }).fill(csv);
    await page.getByRole('button', { name: '校验并导入指标', exact: true }).click();
    await page.getByText('CSV 导入已返回，下方显示实际数据库指标。', { exact: true }).waitFor();
    for (const job of jobs) {
      const row = page.locator('article').filter({ hasText: job.id });
      await row.getByRole('button', { name: '预填复盘规则', exact: true }).click();
      assert.equal(await page.getByLabel('关联真实发布任务（可不关联）').inputValue(), job.id);
      assert.equal(await page.getByLabel('适用平台').inputValue(), job.platform);
      assert.ok(!(await snapshot()).playbooks.some(rule => rule.publishJobId === job.id));
      await page.getByLabel('基于数据的原因判断').fill('验收夹具，不是实盘结论');
      await page.getByLabel('下一期可执行的规则').fill('先点名具体对象 · ' + job.platform);
      await page.getByRole('button', { name: '保存复盘规则', exact: true }).click();
      await row.getByText('已复盘', { exact: true }).waitFor();
    }
    const before = (await snapshot()).playbooks;
    assert.equal(before.length, 2);
    await page.getByRole('button', { name: '编辑规则', exact: true }).first().click();
    await page.getByLabel('启用并用于后续创作').uncheck();
    await page.getByLabel('权重', { exact: true }).fill('2.5');
    await page.getByRole('button', { name: '保存复盘规则', exact: true }).click();
    await page.getByText('抖音 · 已停用', { exact: true }).waitFor();
    assert.deepEqual((await snapshot()).playbooks, [{ ...before[0], active: false, weight: 2.5 }, before[1]]);
    for (const [index, weight] of [0, 0.15].entries()) {
      const { createdAt, ...rule } = before[index];
      await api({ action: 'save_playbook', data: { ...rule, weight } });
      await page.reload();
      await page.getByRole('link', { name: '数据复盘', exact: true }).click();
      const row = page.locator('article').filter({ hasText: rule.reusableRule });
      await row.getByRole('button', { name: '编辑规则', exact: true }).click();
      assert.equal(await page.getByLabel('权重', { exact: true }).inputValue(), String(weight));
      await page.getByLabel('启用并用于后续创作').uncheck();
      await page.getByRole('button', { name: '保存复盘规则', exact: true }).click();
      await row.getByText(/已停用/u).waitFor();
      assert.deepEqual((await snapshot()).playbooks[index], { ...rule, createdAt, weight, active: false });
    }
    await api({ action: 'transition_topic', data: { id: topic.id, status: 'archived' } });
    await page.reload();
    process.stdout.write('E2E: 精选漏斗、在库图片、拆解、评论转选题与黑名单\n');
    await page.getByRole('link', { name: '发现雷达', exact: true }).click();
    const candidate = {
      platform: 'xiaohongshu', platformItemId: 'fixture', title: '验收专用·清单分组', url: 'https://example.org/fixture',
      publishedAt: new Date(Date.now() - 5000).toISOString(), likes: 1000, collects: 50, comments: 10, shares: 5,
      coverLocalPath: direct.path, hotComments: ['验收专用：怎么分组？'],
      creator: { platformUid: 'fixture', nickname: '隔离测试作者', profileUrl: 'https://example.org/author', followers: 6000, totalLikes: 5000, recentInteractions: [70, 90, 110], recentViralCount: 2, activeWithin30Days: true }
    };
    await page.getByLabel('归属已保存赛道').selectOption(seed.id);
    await page.getByLabel('公开证据 JSON（RadarCandidate[]）').fill(JSON.stringify([candidate, { ...candidate, title: '不相关的元数据', platformItemId: 'unranked', url: 'https://example.org/other' }]));
    await page.getByRole('button', { name: '校验并导入公开证据', exact: true }).click();
    await page.getByText(candidate.title, { exact: true }).waitFor();
    assert.equal(await page.getByText('不相关的元数据', { exact: true }).count(), 0);
    const data = await snapshot();
    const item = data.cases.find(c => c.platformItemId === 'fixture'); assert(item);
    assert.equal(data.crawlRuns[0].topSelected, 1);
    await page.getByLabel('查看范围', { exact: true }).selectOption('all');
    await page.getByText('不相关的元数据', { exact: true }).waitFor();
    await page.getByLabel('查找标题、作者、开场、爽点或评论').fill('不相关');
    assert.equal(await page.getByText(candidate.title, { exact: true }).count(), 0);
    const frame = join(temporary, '0s.webp');
    assert.equal((await runLocal(root, join(root, '.tools/ffmpeg/ffmpeg.exe'), ['-nostdin', '-v', 'error', '-i', video, '-frames:v', '1', '-c:v', 'libwebp', '-n', frame])).code, 0);
    await api({ action: 'save_transcript', data: { caseId: item.id, engine: '验收夹具', frames: [frame], segments: [{ startMs: 0, endMs: 2000, text: '先看下一步', timing: 'segment' }] } });
    const imageUrl = base + '/api/workbench/media?caseId=' + item.id;
    for (const suffix of ['&frame=1', '&frame=0&frame=1', '&frame=-1', '&path=abc']) assert.equal((await fetch(imageUrl + suffix)).status, 404);
    await page.reload();
    await page.getByText('查看来源与拆解', { exact: true }).click();
    await page.getByAltText(candidate.title + ' · 首帧 1', { exact: true }).scrollIntoViewIfNeeded();
    await page.locator('.radar-digest img').evaluateAll(async imgs => { await Promise.all(imgs.map(img => img instanceof HTMLImageElement && img.decode())); });
    assert.equal(await page.locator('.radar-digest img').count(), 2);
    await page.getByText(/全文转写.*项目绝对路径/u).waitFor();
    await page.getByLabel('开场手法').fill('问题引入');
    await page.getByLabel('案例唯一爽点（25 字内）').fill('按动作分组');
    await page.getByLabel('参考结构（每行一步）').fill('指出问题\n按动作分组');
    await page.getByRole('button', { name: '保存拆解', exact: true }).click();
    await page.getByText('拆解已保存，转选题将带入爽点和来源。', { exact: true }).waitFor();
    await page.screenshot({ path: join(artifact, '1440-radar-detail.png'), fullPage: true });
    await page.getByRole('button', { name: '评论转选题', exact: true }).click();
    await page.getByRole('button', { name: '前往选题排期', exact: true }).click();
    await page.getByText(candidate.hotComments[0], { exact: true }).waitFor();
    const derived = (await snapshot()).topics.find(t => t.sourceViralId === item.id); assert(derived);
    assert.equal(derived.evidenceUrl, item.url); assert.equal(derived.singlePayoff, '按动作分组');
    await page.locator('article').filter({ hasText: derived.title }).getByRole('button', { name: '编辑排期' }).click();
    await page.getByText('来源案例当前结构 · 问题引入：指出问题 → 按动作分组').waitFor();
    await page.getByRole('link', { name: '发现雷达', exact: true }).click();
    await page.getByRole('button', { name: '加入黑名单', exact: true }).click();
    await page.getByRole('button', { name: '移出黑名单', exact: true }).waitFor();
    assert.equal(await page.getByText(candidate.title, { exact: true }).count(), 0);
    await page.getByRole('button', { name: '移出黑名单', exact: true }).click();
    await page.getByText(candidate.title, { exact: true }).waitFor();
    process.stdout.write('E2E: 三尺寸七页面布局\n');
    for (const width of [1440, 768, 375]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const [id, title] of [['radar', '发现雷达'], ['topics', '选题排期'], ['hooks', '开场与封面'], ['editor', '删废话精修'], ['publisher', '填表与终审'], ['warroom', '数据复盘'], ['settings', '工作台设置']]) {
        await page.getByRole('link', { name: title, exact: true }).click();
        const pageTitle = id === 'hooks' ? '开场与封面实验室' : id === 'publisher' ? '填表与人工终审' : id === 'warroom' ? '数据复盘室' : title;
        await page.getByRole('heading', { level: 1, name: pageTitle, exact: true }).waitFor();
        if (id === 'topics') {
          await page.getByText('抖音 · 可用 0 条', { exact: true }).waitFor();
          await page.getByText('小红书 · 可用 0 条', { exact: true }).waitFor();
          await page.getByLabel('按计划日期筛选', { exact: true }).fill('2027-01-03');
          await page.getByRole('button', { name: '显示全部日期', exact: true }).click();
          assert.equal(await page.getByRole('button', { name: /周[一二三四五六日]，/u }).count(), 7);
        }
        if ((id === 'hooks' || id === 'editor') && await page.getByLabel('当前选题', { exact: true }).count()) await page.getByLabel('当前选题', { exact: true }).selectOption(topic.id);
        await page.evaluate(() => window.scrollTo(0, 0));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), `${width}px / ${id} 整页横向溢出`);
        await page.screenshot({ path: join(artifact, `${width}-${id}.png`), fullPage: true });
      }
    }
    assert.deepEqual(errors, []);
    topic = (await snapshot()).topics[0]; assert.equal(topic.status, 'archived'); assert.equal(topic.scheduledDate, '2027-01-03');
  } catch (error) {
    await page.screenshot({ path: join(artifact, 'failure.png'), fullPage: true, timeout: 10_000 });
    writeFileSync(join(artifact, 'page-failure.txt'), await page.locator('body').innerText());
    throw error;
  } finally { await browser.close(); browser = undefined; }
  await stopServer(); await startServer();
  const persisted = await snapshot(); assert.equal(persisted.topics[0].status, 'archived'); assert.equal(persisted.metrics.length, 2);
  assert.equal(persisted.crawlRuns[0].asrProcessed, 1); assert.equal(persisted.playbooks[0].active, false);
  assert.equal(persisted.cases.find(c => c.platformItemId === 'fixture')?.hookType, '问题引入');
  const report = { status: 'Verified passing', kind: 'local-fixture-ui-e2e-not-real-platform', rootDir: root, command: 'node tests/workbench/ui.e2e.ts', screens: [1440, 768, 375], topics: persisted.topics.length, scriptVersions: persisted.scripts.length, publishedFixtureReceipts: persisted.publishJobs.length, metrics: persisted.metrics.length, selected: persisted.crawlRuns[0].topSelected, playbooks: persisted.playbooks.length, artifact, wallSeconds: (performance.now() - started) / 1000, limitations: ['所有作品与发布数据均为隔离测试夹具，未登录、上传、发布或采集平台内容', '逐段精修使用拦截回执，未调用外部模型', '不代表 Tauri 原生冷启动、内存或 ASR 性能验收'] };
  writeFileSync(join(artifact, 'report.json'), JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) { writeFileSync(join(artifact, 'failure.log'), String(error) + '\n' + serverLog); throw error; }
finally {
  try { await browser?.close(); } finally {
    try { await stopServer(); } finally {
      for (const path of exports) if (existsSync(path)) rmSync(path);
      rmSync(temporary, { recursive: true, force: true });
    }
  }
}
