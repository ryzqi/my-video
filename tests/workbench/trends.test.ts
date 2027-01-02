import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULT_TREND_SOURCES, parseNewsNow, parseRss, readTrendMonitor, runTrendMonitor, trendContext, type TrendPorts } from '../../packages/workbench-core/src/trends.ts';

const now = Date.parse('2027-01-01T08:00:00.000Z');
const source = DEFAULT_TREND_SOURCES.find(s => s.id === 'zhihu')!;
const url = 'https://www.zhihu.com/question/123456789';
const news = (rank = 1, updatedTime = now) => ({ status: 'success', id: source.id, updatedTime, items: [...Array.from({ length: rank - 1 }, (_, i) => ({ title: '无关热点' + i, url: 'https://www.zhihu.com/question/' + (100000000 + i) })), { title: 'AI 录音整理待办', url }] });
function ports(log: string[]): TrendPorts {
  return { fetch: async () => { log.push('fetch'); return new Response(JSON.stringify(news()), { headers: { 'content-type': 'application/json' } }); },
    ask: async prompt => {
      log.push('ask'); const data = JSON.parse(prompt);
      return JSON.stringify({ summary: '录音整理有具体任务，先核实使用条件。', queries: ['AI 录音 待办'], decisions: [{ itemIds: [data.items[0].id], action: 'research', reason: '与录音整理任务相关', angle: '录音转待办', evidenceNeeded: ['核对原帖与官方费用'] }] });
    },
  };
}
test('热榜入口校验状态、时间和双端链接；不接受伪造域名或空结果冒充成功', () => {
  assert.equal(parseNewsNow(news(), source, now).items[0].rank, 1);
  for (const body of [{ ...news(), status: 'error' }, { ...news(), items: [] }, { ...news(), updatedTime: now - 2 * 86400000 }, { ...news(), items: [{ title: '标题', url, mobileUrl: 'https://www.zhihu.com.evil.test/a' }] }]) assert.throws(() => parseNewsNow(body, source, now));
});
test('RSS 和 Atom 保留日期与正文摘要，拒绝外部实体与失效结构', () => {
  const xml = '<rss version="2.0"><channel><item><title>AI 录音整理</title><link>https://example.org/story</link><pubDate>Fri, 01 Jan 2027 07:00:00 GMT</pubDate><description><![CDATA[<p>导入录音，再核对清单</p>]]></description></item></channel></rss>';
  const rows = parseRss(xml, now); assert.equal(rows.length, 1); assert.equal(rows[0].summary, '导入录音，再核对清单');
  assert.equal(parseRss('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>AI 清单</title><link href="https://example.org/a"/><updated>2027-01-01T07:00:00Z</updated></entry></feed>', now).length, 1);
  assert.throws(() => parseRss('<!DOCTYPE rss SYSTEM "file:///private"><rss/>', now));
  assert.throws(() => parseRss('<html>出错了</html>', now));
});
test('增量缓存、排名上升、断源与恢复；模型不重复分析同一批数据', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log); let body = news(3);
  p.fetch = async () => { log.push('fetch'); return new Response(JSON.stringify(body)); };
  const options = { sources: [source], now, intervalMinutes: 30, analysisMinutes: 180 };
  const first = await runTrendMonitor(root, p, options); assert.equal(first.status, 'ready');
  const item = first.items.find(i => i.url === url)!; assert.equal(item.observations, 1);
  await runTrendMonitor(root, p, { ...options, now: now + 1000 }); assert.deepEqual(log, ['fetch', 'ask']);
  const same = await runTrendMonitor(root, p, { ...options, now: now + 1800000 }); assert.equal(same.items.find(i => i.id === item.id)!.observations, 1); assert.equal(log.filter(v => v === 'ask').length, 1);
  body = news(1, now + 3600000);
  const rising = await runTrendMonitor(root, p, { ...options, now: now + 3600000 });
  assert.equal(rising.items.find(i => i.id === item.id)!.previousRank, 3);
  assert.equal(rising.items.find(i => i.id === item.id)!.observations, 2);
  p.fetch = async () => { throw new Error('离线'); };
  const failed = await runTrendMonitor(root, p, { ...options, now: now + 5400000 });
  assert.equal(failed.status, 'failed'); assert(failed.items.every(i => !i.current)); assert(failed.items.some(i => i.id === item.id));
  assert.equal(trendContext(failed)?.summary, '');
  assert.deepEqual(readTrendMonitor(root), failed);
});
test('无效检索词单独剔除，人工复核和失效事件的检索词不进入自动制作', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); const ask = p.ask;
  p.fetch = async () => new Response(JSON.stringify(news(2)));
  p.ask = async input => {
    const data = JSON.parse(await ask(input));
    data.queries = ['敏感检索 线索', '无效!', 'AI 录音 待办'];
    data.decisions[0].queries = ['无效!', 'AI 录音 待办'];
    data.decisions.push({ itemIds: [JSON.parse(input).items[1].id], action: 'human', reason: '需复核', angle: '', evidenceNeeded: [] });
    return JSON.stringify(data);
  };
  const state = await runTrendMonitor(root, p, { sources: [source], now });
  assert.equal(state.analysis?.decisions.length, 2);
  assert.deepEqual(trendContext(readTrendMonitor(root))?.queries, ['AI 录音 待办']);
  assert.equal(trendContext(state)?.summary, '');
  state.items[0].current = false;
  assert.deepEqual(trendContext(state)?.queries, []);
});
test('分析失败保留采集和请求指纹；自动轮询不重试同一请求，明确恢复才允许重试', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const log: string[] = []; const p = ports(log); const ask = p.ask;
  p.ask = async () => { log.push('ask'); throw new Error('模型中断'); };
  const options = { sources: [source], now };
  const failed = await runTrendMonitor(root, p, options); assert.equal(failed.status, 'partial'); assert.equal(failed.items.length, 1);
  p.ask = ask;
  await runTrendMonitor(root, p, { ...options, now: now + 4 * 3600000 }); assert.equal(log.filter(v => v === 'ask').length, 1);
  const recovered = await runTrendMonitor(root, p, { ...options, now: now + 4 * 3600000 + 1, retryAnalysis: true });
  assert.equal(recovered.analysis?.error, ''); assert.equal(log.filter(v => v === 'ask').length, 2);
});
test('热点分析失败标明判断位置和字段，不暴露响应片段，不采纳错误编号', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  const ask = p.ask;
  const run = () => runTrendMonitor(root, p, { sources: [source], now, retryAnalysis: true });
  p.ask = async () => '非公开响应片段';
  const malformed = await run();
  assert.match(malformed.analysis!.error, /JSON/);
  assert.doesNotMatch(malformed.analysis!.error, /非公开响应片段/);
  p.ask = async input => {
    const v = JSON.parse(await ask(input));
    v.decisions[0].evidenceNeeded = '非公开响应片段';
    return JSON.stringify(v);
  };
  assert.match((await run()).analysis!.error, /第 1 条.*待核事实/);
  p.ask = async input => {
    const v = JSON.parse(await ask(input));
    v.decisions.push(v.decisions[0]);
    return JSON.stringify(v);
  };
  const duplicate = await run();
  assert.match(duplicate.analysis!.error, /第 2 条.*重复/);
  assert.deepEqual(duplicate.analysis!.decisions, []);
});

test('模型只能引用实际采集编号，损坏缓存保留原文', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]); p.ask = async () => JSON.stringify({ summary: '测试', queries: [], decisions: [{ itemIds: ['fabricated'], action: 'research', reason: '测试', angle: '测试', evidenceNeeded: [] }] });
  const state = await runTrendMonitor(root, p, { sources: [source], now }); assert.equal(state.status, 'partial'); assert.equal(state.analysis?.decisions.length, 0);
  const file = join(root, '.workbench/trend-monitor.json'); writeFileSync(file, '{broken');
  await assert.rejects(runTrendMonitor(root, p, { sources: [source], now: now + 3600000 })); assert.equal(readFileSync(file, 'utf8'), '{broken');
});
test('使用公共来源兼容请求头，单源断连时保留其他来源的真实数据', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-trends-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = ports([]);
  p.fetch = async (url, init) => {
    assert.match(new Headers(init.headers).get('User-Agent') ?? '', /^Mozilla\/5\.0/);
    assert.equal(init.redirect, 'error');
    return url.includes('zhihu') ? new Response(JSON.stringify(news())) : new Response('unavailable', { status: 503 });
  };
  const state = await runTrendMonitor(root, p, { sources: [source, DEFAULT_TREND_SOURCES[0]], now });
  assert.equal(state.status, 'partial'); assert.equal(state.sources[0].status, 'success');
  assert.equal(state.sources[1].status, 'failed'); assert.equal(state.items.filter(i => i.current).length, 1);
});
