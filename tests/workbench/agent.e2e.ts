import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { DEFAULT_PI_SETTINGS } from '../../packages/schema/src/index.ts';
import { parseAgentWorkspace } from '../../packages/schema/src/agent.ts';
import { localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { platformTask } from '../../packages/workbench-core/src/platform.ts';
import { readPeerPages } from '../../packages/workbench-core/src/peer-browser.ts';
import { practiceModel, runPracticeAgent } from '../../packages/workbench-core/src/practice.ts';
import { creatorModel } from '../../packages/workbench-core/src/agent-runtime.ts';
import { runCreatorAgent } from '../../packages/workbench-core/src/creator-agent.ts';
import { SEARCH_MARKER } from '../../packages/workbench-core/src/ego-runner.ts';
import { DEFAULT_TREND_SOURCES, runTrendMonitor } from '../../packages/workbench-core/src/trends.ts';

const root = resolve(import.meta.dirname, '../..');
const scratch = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'agent-e2e-'));
const artifact = mkdtempSync(join(localDirectory(root, '.workbench/verification'), 'agent-'));
const workspace = localDirectory(scratch, 'workspace');
const profile = localDirectory(scratch, 'profile');
const peerUrl = 'https://www.douyin.com/video/1234567890123456789';
const requests: { model: string; reasoning_effort?: string; messages: { content: unknown }[] }[] = [];
const analysisRequests: string[] = [];
const caption = '先展示清单，再导入录音，最后核对结果。';
let reviewId = '';
const trendUrl = 'https://www.zhihu.com/question/123456789';
const server = createServer(async (req, res) => {
  if (req.url === '/trends') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'zhihu', status: 'success', updatedTime: Date.now(), items: [{ title: 'AI 录音转待办的条件', url: trendUrl }] })); return;
  }
  let body = ''; req.setEncoding('utf8'); for await (const chunk of req) body += chunk;
  const input = JSON.parse(body); requests.push(input);
  const last = input.messages.at(-1).content;
  const text = typeof last === 'string' ? last : last.map((p: { text?: string }) => p.text ?? '').join('');
  let reply: unknown;
  if (text.startsWith('{')) {
    analysisRequests.push(text);
    const payload = JSON.parse(text);
    if (payload.task === 'trends') {
      reply = { summary: '录音整理有实际任务，先核验工具条件。', queries: ['AI 录音 待办'], decisions: [{ itemIds: [payload.items[0].id], action: 'research', angle: '录音整理成待办', reason: '与日常 AI 实操相关', evidenceNeeded: ['核对原帖及官方费用'] }] };
    } else if (payload.task === 'review') {
      reviewId = payload.works[0].id;
      reply = { reviews: payload.works.map((w: { id: string }) => ({ id: w.id, diagnosis: '依据本次可见指标比较；缺失字段不推断。', nextAction: '下一期先给清单结果，再说输入。' })) };
    } else if (payload.task === 'deconstruct') {
      reply = { peers: payload.samples.map((p: { url: string; text: string }) => ({ url: p.url, hook: '先展示清单', payoff: '把录音变成待办', structure: ['展示清单', '导入录音', '核对结果'], interaction: '', evidence: [p.text], reusable: '结果开场后接输入与核对步骤。', limitation: '没有视频画面和字幕，镜头与全片叙事待核。' })) };
    } else reply = { topics: [{ title: '用 AI 把录音整理成待办', payoff: '把录音变成可执行清单', audience: '常做会议记录的人', firstStep: '准备一段有使用许可的录音', sourceUrls: [peerUrl, trendUrl], reviewIds: [reviewId], reason: '热点提供任务方向，复盘和同行可见文字提示先展示结果。', evidenceNeeded: ['核对独立中文需求', '核对官方费用与上传限制'], priority: 4 }] };
  } else if (text.includes('调用公开搜索')) reply = { action: 'search', queries: ['录音 AI 待办', '图片 转 清单', 'AI 字幕 校对'] };
  else reply = { action: 'keep', ids: [0] };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta: object, finish_reason: string | null) => res.write('data: ' + JSON.stringify({ id: 'local-agent', object: 'chat.completion.chunk', created: 1, model: 'local', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
  emit({ role: 'assistant', content: JSON.stringify(reply) }, null); emit({}, 'stop'); res.end('data: [DONE]\n\n');
});
try {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); assert(address && typeof address === 'object');
  writeFileSync(join(profile, 'models.json'), JSON.stringify({ providers: { magpie: { baseUrl: 'http://127.0.0.1:' + address.port + '/v1', api: 'openai-completions', apiKey: 'local-fixture-key', models: [{ id: DEFAULT_PI_SETTINGS.piModel, reasoning: true, thinkingLevelMap: { max: 'max' }, contextWindow: 256000, input: ['text'] }] } } }));
  writeFileSync(join(profile, 'AGENTS.md'), 'PRIVATE_PROFILE_NOT_FOR_MODEL');
  Object.assign(process.env, localEnvironment(root, scratch));
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: localChromium(root), headless: true });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    const dyCard = (n: number) => '<div class="creator-work-card-a"><div class="creator-work-card__heading-a">录音清单' + n + '</div><div class="creator-work-card__publish-a">2026年12月' + (20 + n) + '日 12:00</div><div class="creator-work-card__metrics-a">播放<br>1000<br>点赞<br>40<br>评论<br>10<br>收藏<br>20<br>分享<br>10<br>完播率<br>32%</div></div>';
    const bodies: Record<string, string> = {
      '/creator-micro/home': '<div><span>私有账号昵称</span><div class="unique_id-a">抖音号：PRIVATE_ACCOUNT_ID</div></div>粉丝<br>100<br>智能创作<br>统计周期：2026.12.24-2026.12.30<br>账号总览<br>近7日<br>播放量<br>1000<br>主页访问量<br>30<br>作品点赞<br>40<br>作品分享<br>10<br>作品评论<br>10<br>净增粉丝<br>2<br>收入变现',
      '/creator-micro/content/manage': '<div id="rows">' + dyCard(1) + '</div><button id="next" aria-label="下一页">下一页</button><script>document.querySelector("#next").onclick=()=>{document.querySelector("#rows").innerHTML=' + JSON.stringify(dyCard(2)) + ';document.querySelector("#next").disabled=true;}</script>',
      '/new/home': '<div>私有笔记昵称</div><div><div class="relation-link">2<br>关注数</div>10<br>粉丝数<br>50<br>获赞与收藏</div>统计周期 12-24 至 12-30<div class="grouped-note-data-grid">' + ['曝光数<br>1000','观看数<br>100','封面点击率<br>10%','点赞数<br>4','收藏数<br>2'].map(v => '<div class="creator-block">' + v + '</div>').join('') + '</div>',
      '/statistics/data-analysis': '<table><tr><th>笔记基础信息</th><th>观看</th><th>点赞</th><th>评论</th><th>收藏</th><th>分享</th></tr><tr><td>录音笔记<br>发布于2026-12-30 12:00</td><td>100</td><td>4</td><td>1</td><td>2</td><td>1</td></tr></table>',
      '/video/1234567890123456789': '<div data-e2e="video-detail"><div data-e2e="video-desc">' + caption + '</div><span data-e2e="video-player-digg">1.2万</span></div>',
    };
    let pages = 0;
    await page.route('**/*', route => {
      const body = bodies[new URL(route.request().url()).pathname];
      if (!body) return route.abort();
      pages++; return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    });
    const tab = { snapshot: () => page.content(), goto: page.goto.bind(page), evaluate: page.evaluate.bind(page), click: page.click.bind(page), waitForFunction: (fn: () => boolean, arg: unknown) => page.waitForFunction(fn, arg, { timeout: 900 }) };
    const task = () => ({ page: () => tab, handOff: () => {}, finish: () => {} });
    const run = async (code: string) => {
      let output = '';
      await runInNewContext('(async()=>{' + code + '})()', { createTaskSpace: task, useTaskSpace: task, takeOverTaskSpace: task, console: { log: (line: string) => { output = line; } } });
      assert(output.startsWith(SEARCH_MARKER)); return JSON.parse(output.slice(SEARCH_MARKER.length));
    };
    const model = await creatorModel(profile, DEFAULT_PI_SETTINGS);
    const result = await runCreatorAgent(workspace, 'startup', {
      monitor: () => runTrendMonitor(workspace, { fetch, ask: model.ask }, { sources: [{ ...DEFAULT_TREND_SOURCES.find(s => s.id === 'zhihu')!, url: 'http://127.0.0.1:' + address.port + '/trends' }] }),
      sync: () => platformTask(workspace, { action: 'sync' }, run, async () => {}),
      discover: async (context, plan) => (await runPracticeAgent(workspace, async () => ({
        ...await practiceModel(profile),
        search: async words => {
          assert.equal(words[0], 'AI 录音 待办');
          return { finish: 'closed', pages: [{ rows: [{ url: peerUrl, title: '录音变清单', excerpt: caption }], capturedAt: new Date().toISOString() },
            ...Array.from({ length: 5 }, () => ({ rows: [], capturedAt: new Date().toISOString() }))] };
        },
      }), Date.now(), { context, ...plan })).feed,
      inspect: leads => readPeerPages(workspace, leads, run), ask: model.ask,
      quota: async () => ({ needed: false, reason: '离线联调不制作新一期。' }), production: async () => { throw new Error('不得生成视频'); }, dispose: model.dispose,
    });
    assert.equal(result.run?.status, 'completed', result.run?.message ?? '缺少任务回执');
    assert.equal(result.reviews.length, 3); assert.equal(result.peers.length, 1); assert.equal(result.topics.length, 1);
    assert.equal(result.reviews[0].completionRate, 0.32); assert.equal(result.reviews[0].interactionRate, 0.08);
    assert.equal(result.reviews[2].completionRate, null); assert.equal(result.peers[0].likes, 12000);
    assert.equal(result.peers[0].text, caption); assert.equal(result.topics[0].reviewIds[0], result.reviews[0].id);
    assert.deepEqual(parseAgentWorkspace(JSON.parse(readFileSync(join(workspace, '.workbench/agent-workflow.json'), 'utf8'))), result);
    assert.equal(requests.length, 6); assert(requests.every(r => r.model === DEFAULT_PI_SETTINGS.piModel && r.reasoning_effort === 'max'));
    assert.equal(result.trends?.items.length, 1); assert(result.topics[0].sourceUrls.includes(trendUrl));
    assert(analysisRequests.some(r => JSON.parse(r).task === 'topics' && JSON.parse(r).trends.candidates[0].sources[0].url === trendUrl));
    assert(!JSON.stringify(requests).includes('PRIVATE_PROFILE_NOT_FOR_MODEL'));
    assert(!analysisRequests.join('').includes('私有账号昵称')); assert(!analysisRequests.join('').includes('私有笔记昵称')); assert(!analysisRequests.join('').includes('PRIVATE_ACCOUNT_ID'));
    const getBrief = () => JSON.parse(execFileSync(process.execPath, ['scripts/workbench/cli.ts', '--editorial-brief'], {
      cwd: root, env: { ...process.env, WORKBENCH_ROOT: workspace }, encoding: 'utf8',
    })).data;
    const brief = getBrief();
    assert.equal(brief.runId, result.run?.id); assert.equal(brief.queries[0], 'AI 录音 待办');
    assert.equal(brief.peers[0].url, brief.topics[0].sourceUrls[0]); assert.equal(brief.reviews[0].id, reviewId);
    assert(!JSON.stringify(brief).includes('私有')); assert(!JSON.stringify(brief).includes('PRIVATE_ACCOUNT_ID'));
    const updated = structuredClone(result.inputs.platform!);
    updated.accounts.douyin!.name = '新账号';
    writeFileSync(join(workspace, '.workbench/platform-data.json'), JSON.stringify(updated));
    assert.equal(getBrief().topics.length, 0);
    writeFileSync(join(artifact, 'report.json'), JSON.stringify({ command: 'node tests/workbench/agent.e2e.ts', cwd: root, status: 'Verified passing', mode: 'actual Pi SDK with loopback model and offline browser pages', modelRequests: requests.length, pages, reviews: result.reviews.length, peers: result.peers.length, topics: result.topics.length, checks: ['two platform reports', 'pagination', 'per-work rates', 'source quote validation', 'topic review references', 'model settings', 'account privacy', 'durable workflow'], artifact }, null, 2));
    console.log('Verified passing · Agent 联调：' + artifact);
  } finally { await browser.close(); }
} finally { await new Promise<void>(done => server.close(() => done())); rmSync(scratch, { recursive: true, force: true }); }
