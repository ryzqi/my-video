import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { currentWorkReviews } from '../../packages/workbench-core/src/agent-metrics.ts';
import { productionBrief, selectPeerLeads } from '../../packages/workbench-core/src/agent-brief.ts';
import { runCreatorAgent, readAgentWorkspace, finishCreatorRun, ProductionReviewRequired, type AgentPorts } from '../../packages/workbench-core/src/creator-agent.ts';
import type { PlatformData } from '../../packages/schema/src/platform.ts';
import { parseAgentWorkspace } from '../../packages/schema/src/agent.ts';
import { DEFAULT_TREND_SOURCES, runTrendMonitor } from '../../packages/workbench-core/src/trends.ts';

const capturedAt = '2026-12-31T02:00:00.000Z';
const url = 'https://www.douyin.com/video/1234567890123456789';
const data: PlatformData = { accounts: { douyin: { name: '测试账号', period: '2026.12.24-2026.12.30', totals: [{ label: '粉丝', value: '10' }],
  metrics: [{ label: '播放量', value: '100' }], capturedAt, source: 'sync', works: [{ title: 'AI 清单', published: '2026年12月28日 12:00', metrics: [
    { label: '播放', value: '1万' }, { label: '点赞', value: '100' }, { label: '评论', value: '20' }, { label: '收藏', value: '30' },
    { label: '分享', value: '10' }, { label: '完播率', value: '25%' }, { label: '2秒跳出率', value: '19%' },
  ] }] } }, synced: ['douyin'], search: null, pending: null, closed: true };
function ports(log: string[]): AgentPorts {
  return { sync: async () => { log.push('sync'); return data; }, discover: async () => { log.push('discover'); return { attemptedAt: capturedAt, queries: ['AI 清单 整理', '录音 转 笔记', 'AI 图片 模糊'], pages: 6, outcome: 'complete', items: [{ platform: 'douyin', url, title: 'AI 清单整理', excerpt: '先导入清单，再分组', query: 'AI 清单', capturedAt }] }; },
    inspect: async () => { log.push('inspect'); return { items: [{ platform: 'douyin', url, title: 'AI 清单整理', text: '先导入清单，再分组', likes: 100, capturedAt, basis: 'page_text' }], needsHuman: false }; },
    ask: async prompt => { log.push('ask'); const input = JSON.parse(prompt);
      if (input.task === 'review') return JSON.stringify({ reviews: input.works.map((w: { id: string }) => ({ id: w.id, diagnosis: '当前完播率为25%，需结合片长判断', nextAction: '下一期先展示清单结果' })) });
      if (input.task === 'deconstruct') return JSON.stringify({ peers: [{ url, hook: '', payoff: '清单分组', structure: ['导入清单', '分组'], interaction: '', evidence: ['先导入清单，再分组'], reusable: '先给结果再讲操作', limitation: '只读取页面文字，未观看视频，无法确认前3秒与镜头' }] });
      return JSON.stringify({ topics: [{ title: '用 AI 把清单整理成分组', payoff: '清单自动分组', audience: '清单多的人', firstStep: '准备待整理清单', sourceUrls: [url], reviewIds: [currentWorkReviews(data)[0].id], reason: '沿用清单需求，开头先给结果', evidenceNeeded: ['核对工具官方条件', '补独立中文需求'], priority: 4 }] });
    }, production: async () => { throw new Error('本次不应制作'); }, quota: async () => ({ needed: false, reason: '今日目标已完成' }),
  };
}
test('逐作品指标保留真实零与缺失；互动率不把缺失字段当零，也不把图文当视频', () => {
  const [row] = currentWorkReviews(data);
  assert.deepEqual(row.metrics, data.accounts.douyin!.works![0].metrics);
  assert.equal(row.views, 10000); assert.equal(row.completionRate, 0.25); assert.equal(row.interactionRate, 0.016);
  const partial = structuredClone(data); partial.accounts.douyin!.works![0].metrics = [{ label: '播放', value: '0' }, { label: '点赞', value: '0' }];
  const [missing] = currentWorkReviews(partial);
  assert.equal(missing.likes, 0); assert.equal(missing.completionRate, null); assert.equal(missing.interactionRate, null);
  partial.synced = []; assert.deepEqual(currentWorkReviews(partial), []);
});
test('启动顺序贯通复盘、拆解、建库；同日重开复用，失败不自动追加模型调用', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log);
  const result = await runCreatorAgent(root, 'startup', p);
  assert.equal(result.run?.status, 'completed'); assert.equal(result.reviews.length, 1); assert.equal(result.peers.length, 1); assert.equal(result.topics.length, 1);
  assert.equal(result.run?.steps.at(-1)?.status, 'skipped');
  assert(productionBrief(result).reviews[0].metrics?.some(m => m.label === '2秒跳出率' && m.value === '19%'));
  assert.throws(() => parseAgentWorkspace({ ...result, reviews: [{ ...result.reviews[0], metrics: [{ label: '账号', value: '12' }] }] }));
  const calls = log.length; await runCreatorAgent(root, 'startup', p); assert.equal(log.length, calls);
  assert.deepEqual(readAgentWorkspace(root), result);
});
test('执行记录区分站内页和公开索引的缺口', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  const state = await runCreatorAgent(root, 'startup', { ...p, discover: async (...args) => ({
    ...await p.discover(...args), unreadPages: [1, 3],
  }) });
  assert.equal(state.run?.status, 'completed');
  assert.match(state.run!.steps.find(s => s.stage === 'discover')!.detail, /第 1 组抖音公开索引、第 2 组抖音站内页未能识别/);
});
test('登录接管后保留步骤；明确继续才恢复，已完成步骤不重跑', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log); let human = true;
  p.inspect = async () => { if (human) return { items: [], needsHuman: true }; return ports(log).inspect([]); };
  const first = await runCreatorAgent(root, 'startup', p); assert.equal(first.run?.status, 'needs_human');
  const before = log.length; await runCreatorAgent(root, 'startup', p); assert.equal(log.length, before);
  human = false; const done = await runCreatorAgent(root, 'resume', p); assert.equal(done.run?.status, 'completed'); assert.equal(log.filter(s => s === 'sync').length, 1);
});
test('平台中断指明步骤，验证指明平台，不使用部分回执继续复盘', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log);
  p.sync = async () => ({ ...data, closed: false, failure: { platform: 'xiaohongshu', stage: 'works', reason: 'timeout' } });
  const failed = await runCreatorAgent(root, 'startup', p);
  assert.match(failed.run!.message, /小红书.*作品.*超时/);
  p.sync = async () => ({ ...data, closed: false, pending: { platform: 'douyin', action: 'sync', space: '工作台读取 abcdefabcdef' } });
  const waiting = await runCreatorAgent(root, 'resume', p);
  assert.match(waiting.run!.message, /抖音.*登录或验证/);
  assert.deepEqual(log, []);
});
test('同步中断期间热点重试成功，继续时按实际采用的热点更新步骤说明，检索后固定本轮依据', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  const source = DEFAULT_TREND_SOURCES.find(s => s.id === 'zhihu')!;
  const now = Date.now();
  const offline = async () => { throw new Error('来源离线'); };
  let monitors = 0;
  const failed = await runCreatorAgent(root, 'startup', { ...p, sync: offline,
    monitor: () => { monitors++; return runTrendMonitor(root, { fetch: offline, ask: offline }, { sources: [source], now }); } });
  assert.match(failed.run!.steps[0].detail, /0 个取证方向/);
  await runTrendMonitor(root, {
    fetch: async () => new Response(JSON.stringify({ id: source.id, status: 'cache', updatedTime: now, items: [{ title: 'AI 录音待办', url: 'https://www.zhihu.com/question/123456789' }] })),
    ask: async input => JSON.stringify({ summary: '先核实工具条件', queries: ['AI 录音 待办'], decisions: [{ itemIds: [JSON.parse(input).items[0].id], action: 'research', angle: '录音整理成待办', reason: '具体任务', evidenceNeeded: ['核对官方条件'] }] }),
  }, { sources: [source], now, retryAnalysis: true });
  const done = await runCreatorAgent(root, 'resume', { ...p, monitor: offline });
  assert.equal(done.run!.status, 'completed');
  assert.equal(monitors, 1);
  assert.match(done.run!.steps[0].detail, /1 个取证方向/);
  await runTrendMonitor(root, { fetch: offline, ask: offline }, { sources: [source], now: now + 3600000 });
  assert.match(readAgentWorkspace(root).run!.steps[0].detail, /1 个取证方向/);
});
test('所有原作都未读到且选题失败，明确继续后恢复原作，不重跑搜索和作品复盘', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = [];
  const p = ports(log);
  const bad = await runCreatorAgent(root, 'startup', { ...p,
    inspect: async () => ({ items: [], needsHuman: false }),
    ask: async input => {
      const result = JSON.parse(await p.ask(input));
      if (result.topics) result.topics[0].sourceUrls = ['https://example.org/unknown'];
      return JSON.stringify(result);
    },
  });
  assert.equal(bad.run?.status, 'failed');
  assert.match(bad.run!.message, /sourceUrls/);
  assert(!bad.run!.message.includes('example.org'));
  const done = await runCreatorAgent(root, 'resume', p);
  assert.equal(done.run?.status, 'completed');
  assert.equal(done.peers.length, 1);
  assert.equal(log.filter(e => e === 'discover').length, 1);
  assert.equal(log.filter(e => e === 'sync').length, 1);
});
test('幻觉引用与损坏记录拒绝写入，保留原始数据', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); const ask = p.ask; p.ask = async prompt => JSON.parse(prompt).task === 'deconstruct' ? JSON.stringify({ peers: [{ url: 'https://example.com/fake' }] }) : ask(prompt);
  const failed = await runCreatorAgent(root, 'startup', p); assert.equal(failed.run?.status, 'failed'); assert.equal(failed.peers.length, 0);
  const file = join(root, '.workbench/agent-workflow.json'); writeFileSync(file, '{bad');
  await assert.rejects(runCreatorAgent(root, 'startup', p)); assert.equal(readFileSync(file, 'utf8'), '{bad');
});
test('复盘收到无效 JSON 时不把模型原文写入执行记录，继续后可正常处理', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  const failed = await runCreatorAgent(root, 'startup', { ...p, ask: async () => 'BAD_SAMPLE' });
  assert.equal(failed.run?.status, 'failed');
  assert.equal(failed.reviews.length, 0);
  assert.doesNotMatch(readFileSync(join(root, '.workbench/agent-workflow.json'), 'utf8'), /BAD_SAMPLE|Unexpected token/);
  assert.match(failed.run!.message, /未返回有效 JSON/);
  const done = await runCreatorAgent(root, 'resume', p);
  assert.equal(done.run?.status, 'completed');
  assert.equal(done.reviews.length, 1);
});
test('复盘分批持久化，第二批失败后只继续未完成作品', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); const many = structuredClone(data);
  many.accounts.douyin!.works = Array.from({ length: 12 }, (_, index) => ({ ...data.accounts.douyin!.works![0], title: '作品' + index }));
  p.sync = async () => many;
  const batches: number[] = []; let fail = true;
  const ask = p.ask;
  p.ask = async prompt => {
    const input = JSON.parse(prompt);
    if (input.task === 'review') {
      batches.push(input.works.length);
      if (batches.length === 2 && fail) throw new Error('第二批中断');
    }
    if (input.task === 'topics') return JSON.stringify({ topics: [] });
    return ask(prompt);
  };
  assert.equal((await runCreatorAgent(root, 'startup', p)).reviews.length, 10);
  fail = false;
  const done = await runCreatorAgent(root, 'resume', p);
  assert.equal(done.run?.status, 'completed'); assert.equal(done.reviews.length, 12); assert.deepEqual(batches, [10, 2, 2]);
});
test('制作失败和状态未知不因继续或重开而重复生成', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); let attempts = 0;
  p.quota = async () => ({ needed: true, reason: '' });
  p.production = async () => { attempts++; throw new Error('制作回执中断'); };
  assert.equal((await runCreatorAgent(root, 'startup', p)).run?.status, 'failed');
  assert.equal((await runCreatorAgent(root, 'resume', p)).run?.status, 'needs_human');
  await runCreatorAgent(root, 'startup', p); assert.equal(attempts, 1);
  assert.equal(finishCreatorRun(root).workspace.run?.status, 'completed');
  await runCreatorAgent(root, 'startup', p); assert.equal(attempts, 1);
});
test('两个启动进程互斥，前一轮未完成时不覆盖进度', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  let unlock: () => void = () => {};
  const hold = new Promise<void>(resolve => { unlock = resolve; });
  const p = ports([]); const sync = p.sync; p.sync = async resume => { await hold; return sync(resume); };
  const first = runCreatorAgent(root, 'startup', p);
  try { await assert.rejects(runCreatorAgent(root, 'startup', ports([])), /任务锁/); }
  finally { unlock(); }
  assert.equal((await first).run?.status, 'completed');
});
test('跨日中断转人工处理，不覆盖上轮任务或触发新模型请求', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); await runCreatorAgent(root, 'startup', p);
  const state = readAgentWorkspace(root); const id = state.run!.id;
  state.run!.date = '2000-01-01'; state.run!.status = 'running'; state.run!.steps[1].status = 'running';
  writeFileSync(join(root, '.workbench/agent-workflow.json'), JSON.stringify(state));
  const log: string[] = [];
  const recovered = await runCreatorAgent(root, 'startup', ports(log));
  assert.equal(recovered.run?.id, id); assert.equal(recovered.run?.status, 'needs_human');
  assert.equal(recovered.run?.steps[1].status, 'blocked'); assert.deepEqual(log, []);
});
test('上轮制作待处理时提供结束入口；核对不会重做，也不改原始制作回执', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); const oldId = 'pi-20261231-abcdef01';
  p.quota = async () => { throw new ProductionReviewRequired(oldId); };
  const paused = await runCreatorAgent(root, 'startup', p);
  assert.equal(paused.run?.productionStarted, false); assert.equal(paused.run?.productionReviewId, oldId);
  const file = join(root, '.workbench/production-progress.json');
  const progress = JSON.stringify({ id: oldId, stage: 'needs_human', startedAt: capturedAt, updatedAt: capturedAt }); writeFileSync(file, progress);
  const finished = finishCreatorRun(root);
  assert.equal(finished.workspace.run?.status, 'completed'); assert.equal(readFileSync(file, 'utf8'), progress);
  assert.equal(JSON.parse(readFileSync(join(root, '.workbench/agent-production-review.json'), 'utf8')).id, oldId);
});

test('同轮热点、复盘和拆解进入实际制作调用，双端预发布回执只处理一次', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log); let checked = 0;
  const now = Date.now(); const source = DEFAULT_TREND_SOURCES.find(s => s.id === 'zhihu')!; const trendUrl = 'https://www.zhihu.com/question/123456789';
  p.monitor = () => runTrendMonitor(root, { fetch: async () => new Response(JSON.stringify({ id: source.id, status: 'cache', updatedTime: now, items: [{ title: 'AI 录音待办', url: trendUrl }] })),
    ask: async input => { log.push('monitor'); const data = JSON.parse(input); return JSON.stringify({ summary: '先核实录音工具条件', queries: ['AI 录音 待办'], decisions: [{ itemIds: [data.items[0].id], action: 'research', angle: '把录音整理成待办', reason: '具体任务', evidenceNeeded: ['核对官方条件'] }] }); },
  }, { sources: [source], now });
  const discover = p.discover; p.discover = async (context, plan) => {
    assert(context.includes(trendUrl)); assert.deepEqual(plan.trendQueries, ['AI 录音 待办']);
    assert(context.includes('下一期先展示清单结果')); checked++; return discover(context, plan);
  };
  const ask = p.ask; p.ask = async input => {
    const payload = JSON.parse(input); const output = await ask(input);
    if (payload.task === 'review') {
      assert(payload.directions.includes('把录音整理成待办'));
      assert(input.includes('2秒跳出率') && !input.includes('测试账号'));
    }
    if (payload.task === 'deconstruct') {
      assert(input.includes(trendUrl) && input.includes('下一期先展示清单结果') && !input.includes('测试账号'));
    }
    if (payload.task !== 'topics') return output;
    assert.equal(payload.trends.candidates[0].sources[0].url, trendUrl); checked++;
    const next = JSON.parse(output); next.topics[0].sourceUrls.push(trendUrl); return JSON.stringify(next);
  };
  p.quota = async () => ({ needed: true, reason: '' });
  p.production = async state => {
    const brief = productionBrief(state);
    assert.equal(brief.runId, state.run?.id);
    assert.equal(brief.reviews[0].id, brief.topics[0].reviewIds[0]);
    assert.equal(brief.peers[0].url, brief.topics[0].sourceUrls[0]);
    assert.equal(brief.trends?.candidates[0].sources[0].url, trendUrl);
    assert(!JSON.stringify(brief).includes('测试账号'));
    log.push('production');
    const id = 'pi-test', folder = 'output/2027-01-01/' + id;
    return { status: 'verified_export_not_published', id, source_url: url,
      public_files: { douyin: ['视频.mp4', '封面.jpg', '文案.md'].map(f => folder + '/抖音/' + f),
        xhs: ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '文案.md'].map(f => folder + '/小红书/' + f) },
      prepublish: { douyin: 'filled', xiaohongshu: 'filled' } };
  };
  const result = await runCreatorAgent(root, 'startup', p);
  assert.equal(result.run?.status, 'completed', result.run?.message ?? '缺少执行回执'); assert.equal(checked, 2); assert.equal(log[0], 'monitor'); assert.equal(log[1], 'sync');
  assert.equal(log.at(-1), 'production');
  assert(result.topics[0].sourceUrls.includes(trendUrl)); assert.deepEqual(readAgentWorkspace(root), result);
  const prior = log.length; await runCreatorAgent(root, 'startup', p); assert.equal(log.length, prior);
});
test('选题关联的原作和复盘优先送入制作，换号后停用旧结论', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = await runCreatorAgent(root, 'startup', ports([]));
  for (let i = 0; i < 40; i++) {
    state.reviews.push({ ...state.reviews[0], id: 'other' + i, nextAction: '其他建议' });
    state.peers.push({ ...state.peers[0], url: url + i, reusable: '其他方法' });
    state.topics.push({ ...state.topics[0], id: 'other' + i, title: '其他题' + i, priority: 5, sourceUrls: [url + i], reviewIds: ['other' + i] });
  }
  const brief = productionBrief(state);
  assert.equal(brief.topics[0].id, state.topics[0].id);
  assert(brief.reviews.some(r => r.nextAction === '下一期先展示清单结果'));
  assert(brief.peers.some(p => p.reusable === '先给结果再讲操作'));
  assert.equal(productionBrief(state, '其他题39').topics[0].title, '其他题39');
  const switched = structuredClone(state);
  switched.inputs.platform!.accounts.douyin!.name = '新账号';
  const updated = productionBrief(switched);
  assert.deepEqual(updated.reviews, []);
  assert(!JSON.stringify(updated).includes('下一期先展示清单结果'));
  assert(!updated.topics.some(t => t.reviewIds.length));
});
test('按检索任务和平台挑同行，同组优先高互动，历史缓存不占用本轮名额', () => {
  const base = { title: '实操', excerpt: '', query: '录音 待办', capturedAt, platform: 'douyin' as const, url };
  const lead = { ...base, url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567', platform: 'xiaohongshu' as const };
  const selected = selectPeerLeads([
    ...Array.from({ length: 9 }, (_, i) => ({ ...base, url: url + i, searchLikes: i })),
    lead, { ...base, url: url + '90', query: '照片 修复' },
  ], []);
  assert.equal(selected.length, 6); assert.equal(selected[0].searchLikes, 8);
  assert(selected.includes(lead) && selected.some(i => i.query === '照片 修复'));
});
test('已有日常任务可读取；新增监控不重做已启动的制作', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const completed = await runCreatorAgent(root, 'startup', ports([]));
  const legacy = structuredClone(completed); legacy.run!.steps = legacy.run!.steps.filter(s => s.stage !== 'trends');
  const parsed = parseAgentWorkspace(legacy); assert.equal(parsed.run?.steps[0].stage, 'trends'); assert.equal(parsed.run?.steps[0].status, 'skipped');
  assert.equal(parsed.run?.status, 'completed');
});
test('全部热点来源失败仍继续复盘与原有检索，不把旧观测当作新证据', async t => {
  const root = mkdtempSync(join(tmpdir(), 'creator-agent-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  p.monitor = () => runTrendMonitor(root, { fetch: async () => { throw new Error('来源离线'); }, ask: async () => { throw new Error('无数据不得请求分析'); } }, { sources: [DEFAULT_TREND_SOURCES[0]] });
  const result = await runCreatorAgent(root, 'startup', p);
  assert.equal(result.run?.status, 'completed'); assert.equal(result.trends?.status, 'failed');
  assert.equal(result.reviews.length, 1); assert.equal(result.topics.length, 1);
  assert.equal(result.run?.steps.find(s => s.stage === 'trends')?.status, 'done');
});
