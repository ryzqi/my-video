/** 多来源候选板和站点/App 主体：离线夹具，不发真实网络请求，不证明任何真实工具可用。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { cp, rm } from 'node:fs/promises';
import { at, ensureDir, readJson, writeJson, writeText, pathExists } from '../../src/lib/fsx.ts';
import { manifestHash, sha256Text } from '../../src/lib/hash.ts';
import { buildDeliveredHistory, loadDeliveredHistory } from '../../src/lib/revision.ts';
import { classifySubject, mergeCandidates } from '../../src/lib/candidates.ts';
import { parseAppinnItems, parseAppStoreItems, parseFeedItems, parseToolDirectoryItems, parseSourceItems, officialLinkHints } from '../../src/lib/sources.ts';
import { parseTrending } from '../../src/lib/trending.ts';
import { buildBoardSources, scanSources, verifyReusableScan } from '../../src/stages/scan.ts';
import { validateArtifact } from '../../src/lib/schema.ts';
import { evaluateDiscovery, selectStage, verifySelection, copyDiscovery } from '../../src/stages/discovery.ts';
import { prepareScratch, scratchEnv } from '../../src/lib/scratch.ts';
import { loadSources } from '../../src/lib/config.ts';
import type { CandidateBoard } from '../../src/lib/candidates.ts';
import type { DiscoveryPolicy, Screening, Selection } from '../../src/lib/workflow.ts';

const base = at('.scratch', 'selftest-discovery');
if (await pathExists(base)) await rm(base, { recursive: true, force: true });
await ensureDir(base);
let checks = 0;
const createdPaths: string[] = [];
const passed = (name: string): void => { checks++; console.log(`✓ DISC-TEST ${name}`); };
const throws = async (run: () => Promise<unknown>, pattern: RegExp, name: string): Promise<void> => {
  await assert.rejects(run, pattern);
  passed(name);
};

try {
  // 解析器：条目要能给出名称、地址和描述；空输入必须报错，不能静默返回空板。
  const feed = parseFeedItems(`<?xml version="1.0"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Alpha</title><link rel="alternate" href="https://www.producthunt.com/products/alpha?utm_source=rss"/>
        <content type="html">&lt;p&gt;把零散笔记变成结构化文档&lt;/p&gt;</content><updated>2026-11-30T02:00:00Z</updated></entry>
      <entry><title>Beta</title><link href="https://www.producthunt.com/products/beta"/>
        <summary>团队共享的待办清单</summary></entry>
    </feed>`);
  assert.equal(feed.length, 2);
  assert.equal(feed[0]!.name, 'Alpha');
  assert.equal(feed[0]!.url, 'https://www.producthunt.com/products/alpha');
  assert.match(feed[0]!.description ?? '', /结构化文档/);
  passed('Atom feed 解析：名称、去追踪参数的外链、纯文本描述');

  const rss = parseFeedItems(`<rss version="2.0"><channel><item><title>Gamma</title><link>https://www.producthunt.com/products/gamma</link><description>离线看网页</description></item></channel></rss>`);
  assert.equal(rss[0]!.url, 'https://www.producthunt.com/products/gamma');
  passed('RSS 2.0 也能解析');
  const hintedFeed = parseFeedItems(`<rss><channel><item><title>产品官网线索</title><link>https://www.producthunt.com/products/tool</link><description><![CDATA[<a href="https://tool.example/?utm_source=ph">Visit website</a><a href="https://x.com/tool">Link</a><a href="https://bad.example/?token=fixture-only">Website</a>]]></description></item></channel></rss>`);
  assert.equal(hintedFeed[0]!.url, 'https://www.producthunt.com/products/tool');
  assert.deepEqual(hintedFeed[0]!.signals?.filter(signal => signal.startsWith('官网线索')), ['官网线索（待核验）：https://tool.example/']);
  passed('Product Hunt feed 的明确官网外链作待核验线索，目录主体与原位不变');
  assert.deepEqual(officialLinkHints(`<meta property="product:website" content="https://tool.example/"><script type="application/ld+json">{"@type":"SoftwareApplication","url":"https://second.example/?utm_source=ph"}</script><a href="https://ads.example/">广告</a><a href="https://www.producthunt.com/r/token">Visit</a>`, 'https://www.producthunt.com/products/tool'), ['https://tool.example/', 'https://second.example/']);
  passed('公开页面产品元数据补官网线索，跳过社媒、目录中介与无明确标签的广告');

  const topai = parseToolDirectoryItems(`<html><body>
    <div class="tool-card rounded-3 shadow-sm position-relative h-100 bg-white"><span class="badge">Featured</span>
      <div class="h6"><a href="/t/nextbeing">NextBeing</a></div>
      <div class="card-desc-clamp">用一句话生成可编辑的演示文稿</div><span class="price-badge">$49/mo</span>
      <a href="https://nextbeing.ai/?via=topaitools" rel="nofollow noopener" target="_blank">Visit</a></div>
    <div class="tool-card"><div class="h6"><a href="/t/notely">Notely</a></div>
      <div class="card-desc-clamp">共享笔记</div><a href="https://notely.app/?via=topaitools" rel="nofollow">Visit</a></div>
  </body></html>`);
  assert.equal(topai.length, 2);
  assert.equal(topai[0]!.url, 'https://nextbeing.ai/');
  assert.ok(topai[0]!.signals?.includes('目录置顶推广'));
  assert.ok(topai[0]!.signals?.includes('定价：$49/mo'));
  assert.equal(topai[0]!.promoted, true);
  assert.equal(topai[0]!.pricing_label, '$49/mo');
  passed('工具目录解析：名称、去 via 参数的外链、定价与推荐位标记');

  const apple = parseAppStoreItems(JSON.stringify({ feed: { results: [
    { id: '640199958', name: 'Shortcuts', artistName: 'Apple', url: 'https://apps.apple.com/us/app/shortcuts/id640199958', genres: ['工具'] },
    { id: '123456', name: 'Notes', artistName: 'SomeOne', url: 'https://apps.apple.com/us/app/notes/id123456?uo=2' },
  ] } }));
  assert.equal(apple.length, 2);
  assert.equal(apple[0]!.url, 'https://apps.apple.com/us/app/shortcuts/id640199958');
  passed('Apple 榜单 JSON 解析');

  await throws(async () => parseSourceItems((await loadSources()).sources.find(source => source.parser === 'feed')!, '<html>空页面</html>'), /没有解析到/, '来源解析为空即报错，不产出空候选');

  const appinnXml = `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
    <item><title>产品甲</title><link>https://www.appinn.com/tool-a/</link><content:encoded><![CDATA[
      <p>处理图片 &amp; 文档</p><a href="https://meta.appinn.net/t/1">发现</a>
      <a href="https://tool-a.example/?utm_source=appinn">官网</a>
    ]]></content:encoded></item>
    <item><title>无产品链接的文章</title><link>https://www.appinn.com/news/</link><description><![CDATA[
      <a href="https://news.example/">查看全文</a><a href="https://shop.example/?ap_id=appinn">官网</a>
    ]]></description></item>
    <item><title>仓库乙</title><link>https://www.appinn.com/tool-b/</link><content:encoded><![CDATA[
      <a href="javascript:alert(1)">官网</a><a href="https://github.com/Owner/Tool">GitHub</a>
    ]]></content:encoded></item>
    <item><title>应用丙</title><link>https://www.appinn.com/tool-c/</link><content:encoded><![CDATA[
      <a href="https://apps.apple.com/cn/app/id123456">国区 App Store</a>
      <a href="https://apps.apple.com/us/app/id123456">美区 App Store</a>
    ]]></content:encoded></item>
  </channel></rss>`;
  const appinn = parseAppinnItems(appinnXml);
  assert.deepEqual(appinn.map(item => item.source_rank), [1, 3, 4]);
  assert.deepEqual(appinn.map(item => item.url), ['https://tool-a.example/', 'https://github.com/Owner/Tool', 'https://apps.apple.com/cn/app/id123456']);
  assert.match(appinn[0]!.description ?? '', /图片 & 文档/);
  assert.ok(appinn[0]!.signals?.includes('发现文章：https://www.appinn.com/tool-a/'));
  passed('中文 RSS 提取产品入口与原文出处，跳过新闻链接、站内链接和推广跳转，保留原位');
  await throws(async () => parseAppinnItems('<rss><channel><item><title>新闻</title><link>https://www.appinn.com/news/</link></item></channel></rss>'), /没有解析到明确产品外链/, '没有明确产品入口时来源报错，不把资讯站当产品');
  await throws(async () => parseAppStoreItems('{"feed":{"results":{}}}'), /feed.results 数组/, 'Apple 响应结构异常即拒绝');
  const malformedApple = parseAppStoreItems(JSON.stringify({ feed: { results: [null, { name: '伪商店', url: 'https://evil.example/id1' }, { name: '真应用', url: 'https://apps.apple.com/cn/app/id123456' }] } }));
  assert.equal(malformedApple[0]!.source_rank, 3);
  passed('Apple 异常条目不补排名，不接受伪商店 URL');

  const parsedOrder = parseToolDirectoryItems(`<div class="tool-card sponsored"><div class="h6"><a>推广</a></div><a href="https://promoted.example/" rel="nofollow">Visit</a><span class="price-badge">Free</span></div>
    <div class="tool-card"><div class="h6"><a>缺失</a></div><a href="/relative">Visit</a></div>
    <div class="tool-card"><div class="h6"><a>订阅</a></div><a href="https://paid.example/" rel="nofollow">Visit</a><span class="price-badge">Subscription</span></div>
    <div class="tool-card"><div class="h6"><a>未知</a></div><a href="https://unknown.example/" rel="nofollow">Visit</a></div>
    <div class="tool-card"><div class="h6"><a>免费档</a></div><a href="https://free.example/" rel="nofollow">Visit</a><span class="price-badge">Freemium</span></div>`);
  assert.deepEqual(mergeCandidates([{ source_id: 'topai', priority: 1, limit: 4, items: parsedOrder }]).map(item => item.name), ['免费档', '未知', '订阅', '推广']);
  assert.deepEqual(parsedOrder.map(item => item.source_rank), [1, 3, 4, 5]);
  passed('真实目录解析输出参与排序：推广位后排，免费/未知/订阅顺序生效，原位保留');

  const configuredSources = await loadSources();
  assert.deepEqual(configuredSources.sources.map(source => source.id), ['appinn-latest', 'producthunt-daily', 'github-trending-daily']);
  assert.deepEqual(configuredSources.sources.map(source => source.priority), [1, 2, 3]);
  assert.ok(configuredSources.sources.every(source => source.limit === 10));
  assert.equal(configuredSources.merge, 'all');
  assert.equal('max_candidates' in configuredSources, false);
  for (const patch of [{ parser: 'unknown' }, { kind: 'page' }, { parser: undefined }]) {
    const result = await validateArtifact('sources_config', { ...configuredSources, sources: [{ ...configuredSources.sources[0]!, ...patch }] });
    assert.equal(result.ok, false);
  }
  assert.equal((await validateArtifact('sources_config', { ...configuredSources, max_candidates: 30 })).ok, false);
  assert.equal((await validateArtifact('sources_config', { ...configuredSources, merge: 'round_robin' })).ok, false);
  const githubSource = configuredSources.sources.find(source => source.id === 'github-trending-daily')!;
  for (const patch of [{ url: 'https://github.com/trending?since=weekly' }, { limit: 11 }]) {
    assert.equal((await validateArtifact('sources_config', { ...configuredSources, sources: [{ ...githubSource, ...patch }] })).ok, false);
  }
  passed('三渠道配置契约：只启用小众软件、Product Hunt、GitHub，解析器与原榜十条上限固定');
  assert.equal(parseSourceItems(configuredSources.sources.find(source => source.parser === 'appinn-feed')!, appinnXml).length, 3);
  passed('中文渠道按显式解析器路由，保留其他渠道发现的 Apple App');

  // 生产只启用三来源；另补三个离线来源，保留六十候选与并行故障隔离的回归覆盖。
  const sixSources = [...configuredSources.sources, ...Array.from({ length: 3 }, (_, index) => ({
    ...configuredSources.sources[0]!, id: `fixture-source-${index + 4}`, name: `离线来源${index + 4}`,
    url: `https://source${index + 4}.example/`, priority: index + 4,
  }))];
  const sixGroups = sixSources.map((source, sourceIndex) => ({
    source_id: source.id, priority: source.priority!, limit: source.limit!,
    items: Array.from({ length: 10 }, (_, index) => ({ name: `工具${sourceIndex}-${index}`, url: `https://s${sourceIndex}-t${index}.example/`, description: '日常任务', source_rank: index + 1 })),
  }));
  const configuredScan = await scanSources(configuredSources.sources, async source => ({
    entry: { source_id: source.id, layer: 'discovery', name: source.name, url: source.url, final_url: source.url, status: 'ok', note: '当前渠道离线夹具', title: source.name, http_status: 200 },
    group: sixGroups[configuredSources.sources.indexOf(source)]!,
  }));
  assert.deepEqual(configuredScan.entries.map(entry => entry.source_id), ['appinn-latest', 'producthunt-daily', 'github-trending-daily']);
  assert.equal(configuredScan.failures.length, 0);
  assert.equal(mergeCandidates(configuredScan.groups).length, 30);
  assert.equal(buildBoardSources(configuredSources.sources, configuredScan.groups, []).length, 3);
  passed('当前三渠道扫描只使用已登记来源，每渠道十项完整汇总为三十项');

  const sixBoard = mergeCandidates(sixGroups);
  assert.equal(sixBoard.length, 60);
  for (const source of sixSources) assert.equal(sixBoard.filter(item => item.source_id === source.id).length, 10);
  passed('六来源离线夹具每渠道十项全部汇总，六十项不被全局三十项上限截断');
  assert.equal(mergeCandidates([{ ...sixGroups[0]!, limit: 2 }]).length, 2);
  passed('完整汇总仍遵守每渠道自身额度');

  const started: string[] = [];
  const gates = sixSources.map(() => {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    return { ready, release };
  });
  let finished = false;
  const pendingScan = scanSources(sixSources, async source => {
    const index = sixSources.indexOf(source);
    started.push(source.id);
    await gates[index]!.ready;
    if (index === 2) throw new Error('模拟单源失败');
    return {
      entry: { source_id: source.id, layer: 'discovery', name: source.name, url: source.url, final_url: source.url, status: 'ok', note: '离线并行夹具', title: source.name, http_status: 200 },
      group: sixGroups[index]!,
    };
  }).then(result => { finished = true; return result; });
  assert.deepEqual(started, sixSources.map(source => source.id));
  for (const index of [5, 2, 4, 3, 1]) gates[index]!.release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false, '最后一个渠道未返回时不能开始汇总');
  gates[0]!.release();
  const parallelResult = await pendingScan;
  assert.deepEqual(parallelResult.entries.map(entry => entry.source_id), started.filter((_, index) => index !== 2));
  assert.deepEqual(parallelResult.failures.map(failure => failure.source_id), [started[2]]);
  assert.equal(parallelResult.groups.length, 5);
  passed('六来源同时启动并等全部返回，单源失败不中断其余来源，完成先后不改变登记顺序');
  const allFailed = await scanSources(sixSources, async () => { throw new Error('模拟全部失败'); });
  assert.equal(allFailed.entries.length, 0);
  assert.equal(allFailed.failures.length, 6);
  passed('全部来源失败时完整保留六条失败记录，不伪造成功候选');
  const boardSources = buildBoardSources(sixSources, sixGroups.slice(0, 1), sixSources.slice(1).map(source => ({ source_id: source.id, url: source.url, error: '离线失败' })));
  assert.equal(boardSources.length, 6);
  assert.equal(boardSources.filter(source => source.status === 'failed' && source.items === 0 && source.note === '离线失败').length, 5);
  passed('扫描构建覆盖行时保留五个失败渠道，单源降级范围不丢失');

  const crossSourceDuplicates = mergeCandidates([
    { source_id: 'cn', priority: 1, limit: 10, items: [{ name: '国区应用', url: 'https://apps.apple.com/cn/app/id123456', description: null, source_rank: 1 }, { name: '仓库', url: 'https://github.com/Owner/Tool', description: null, source_rank: 2 }] },
    { source_id: 'us', priority: 2, limit: 10, items: [{ name: '美区同应用', url: 'https://apps.apple.com/us/app/a/id123456', description: null, source_rank: 1 }, { name: '同仓库', url: 'https://github.com/owner/tool', description: null, source_rank: 2 }] },
  ]);
  assert.deepEqual(crossSourceDuplicates.map(item => item.subject_id), ['app:apple:123456', 'Owner/Tool']);
  passed('中美区 App 按 id 去重，仓库大小写不同也只留一个主体');

  // 主体归一化：仓库、苹果 App、商店里带 slug 的目录页各有固定形状。
  assert.deepEqual(classifySubject('https://github.com/owner/tool'), { kind: 'repo', subject_id: 'owner/tool' });
  assert.deepEqual(classifySubject('https://apps.apple.com/cn/app/x/id640199958?l=en'), { kind: 'app', subject_id: 'app:apple:640199958' });
  assert.deepEqual(classifySubject('https://play.google.com/store/apps/details?id=com.example.app'), { kind: 'app', subject_id: 'app:google:com.example.app' });
  assert.deepEqual(classifySubject('https://www.producthunt.com/products/alpha'), { kind: 'site', subject_id: 'site:producthunt.com/products/alpha' });
  assert.deepEqual(classifySubject('https://topai.tools/t/nextbeing'), { kind: 'site', subject_id: 'site:topai.tools/t/nextbeing' });
  assert.deepEqual(classifySubject('https://www.example.org/'), { kind: 'site', subject_id: 'site:example.org' });
  passed('主体归一化：仓库 / 商店 App / 目录页一律带 slug，普通站点去掉 www');

  // 完整汇总：按来源稳定登记，同一主体只留第一条，rank 连续。
  const merged = mergeCandidates([
    { source_id: 'github-trending-daily', priority: 5, limit: 2, items: [{ name: 'o/t', url: 'https://github.com/o/t', description: '仓库', source_rank: 1 }] },
    { source_id: 'producthunt-daily', priority: 1, limit: 2, items: [
      { name: 'A', url: 'https://www.producthunt.com/products/a', description: '甲', source_rank: 1 },
      { name: 'B', url: 'https://www.producthunt.com/products/b', description: '乙', source_rank: 2 }] },
    { source_id: 'topai-just-landed', priority: 4, limit: 2, items: [
      { name: 'A2', url: 'https://www.producthunt.com/products/a', description: '重复主体', source_rank: 1 },
      { name: 'C', url: 'https://topai.tools/t/c', description: '丙', source_rank: 2 }] },
  ]);
  // PH 两项均保留，TopAI 重复项去重后保留 C，GitHub 的项目也完整进入候选板。
  assert.deepEqual(merged.map(c => `${c.subject_id}@${c.source_id}`), [
    'site:producthunt.com/products/a@producthunt-daily',
    'site:producthunt.com/products/b@producthunt-daily',
    'site:topai.tools/t/c@topai-just-landed',
    'o/t@github-trending-daily',
  ]);
  assert.deepEqual(merged.map(c => c.rank), [1, 2, 3, 4]);
  assert.equal(merged[0]!.rank_basis, 'producthunt-daily 第 1 位');
  passed('完整汇总：各渠道候选不轮转、不截断，主体去重且保留来源位次');

  // 候选板选题：按顺位审阅，跳过已交付主体；空转时 chosen_subject 缺失。
  const time = new Date().toISOString();
  const today = time.slice(0, 10);
  const scanId = `scan-${today}t000000z`;
  const phHtml = '<html>offline feed</html>', topaiHtml = '<html>offline directory</html>';
  const sourcesFile = (extra: Record<string, unknown> = {}) => ({
    schema_version: '1.0.0', scan_id: scanId, scanned_at: time,
    producer: { stage: 'scan', executor: 'tests/discovery', executor_version: '1.0.0', mode: 'dev' },
    scope: { layers: ['discovery'], source_ids: ['producthunt-daily', 'topai-just-landed'], per_layer_limit: null },
    sources: [
      { source_id: 'producthunt-daily', layer: 'discovery', name: 'Product Hunt 最新', url: 'https://www.producthunt.com/feed', status: 'ok', html_path: 'capture/producthunt-daily.html', html_hash: sha256Text(phHtml), feed_items: 2 },
      { source_id: 'topai-just-landed', layer: 'discovery', name: 'TopAI 新上线', url: 'https://topai.tools/', status: 'ok', html_path: 'capture/topai-just-landed.html', html_hash: sha256Text(topaiHtml), feed_items: 2 },
    ],
    failures: [], note: '离线候选板夹具，不代表真实榜单', ...extra,
  });
  const board: CandidateBoard = {
    schema_version: '1.1.0', scan_id: scanId, retrieved_at: time, merge: 'round_robin', max_candidates: 30,
    sources: [
      { source_id: 'producthunt-daily', name: 'Product Hunt 最新', url: 'https://www.producthunt.com/feed', priority: 1, status: 'ok', items: 2 },
      { source_id: 'topai-just-landed', name: 'TopAI 新上线', url: 'https://topai.tools/', priority: 4, status: 'ok', items: 2 },
    ],
    candidates: [
      { rank: 1, subject_id: 'site:producthunt.com/products/alpha', kind: 'site', name: 'Alpha', url: 'https://www.producthunt.com/products/alpha', description: '把零散笔记变成结构化文档', source_id: 'producthunt-daily', source_rank: 1, rank_basis: 'producthunt-daily 第 1 位' },
      { rank: 2, subject_id: 'site:topai.tools/t/nextbeing', kind: 'site', name: 'NextBeing', url: 'https://topai.tools/t/nextbeing', description: '用一句话生成演示文稿', source_id: 'topai-just-landed', source_rank: 1, rank_basis: 'topai-just-landed 第 1 位' },
      { rank: 3, subject_id: 'site:producthunt.com/products/beta', kind: 'site', name: 'Beta', url: 'https://www.producthunt.com/products/beta', description: '团队共享的待办清单', source_id: 'producthunt-daily', source_rank: 2, rank_basis: 'producthunt-daily 第 2 位' },
    ],
    note: '离线候选板夹具',
  };
  const rerank = (list: CandidateBoard['candidates']): CandidateBoard['candidates'] =>
    list.map((candidate, index) => ({ ...candidate, rank: index + 1 }));
  const policy: DiscoveryPolicy = {
    schema_version: '1.1.0', selection_mode: 'public_compare', require_mainland_china: true,
    allow_paid_ai_core: false, allow_documented_verification: false, allow_paid_prerequisite: false, allow_developer_tool: false,
    operator_pick: undefined,
  };
  const review = (subject_id: string, kind: Screening['items'][number]['kind'], free: 'yes'|'no'|'unknown', evidencePath: string) => ({
    subject_id, kind, public_use: 'yes' as const, mainland_china: 'yes' as const, free_core: free, verifiable: 'yes' as const,
    reason: '面向大众的免费功能，官方页面可打开核对', conditions: '免费功能可直接用，进阶功能另行付费',
    comparison: { audience:'整理日常资料的读者', everyday_task:'整理资料', audience_breadth:3 as const, ease_of_use:3 as const, rationale:'公开页面可直接操作；免费条件见证据' },
    evidence: [{ path: evidencePath, sha256: sha256Text(`证据：${subject_id}`), url: kind === 'repo' ? 'https://github.com/o/t' : 'https://www.example.org/', retrieved_at: time, excerpt: `证据：${subject_id}` }],
  });
  const evidenceFor = async (id: string): Promise<string> => {
    const path = `evidence/${id.replace(/[^a-z0-9]+/gi, '-')}.txt`;
    await writeText(join(base, path), `证据：${id}`);
    return path;
  };
  const phEvidence = await evidenceFor('site:producthunt.com/products/beta');
  const topaiEvidence = await evidenceFor('site:topai.tools/t/nextbeing');
  const screening = (items: Screening['items']): Screening => ({ schema_version: '1.3.0', scan_id: scanId, note: '离线审阅夹具', items });

  await ensureDir(join(base, 'capture'));
  await writeText(join(base, 'capture/producthunt-daily.html'), phHtml);
  await writeText(join(base, 'capture/topai-just-landed.html'), topaiHtml);
  await writeJson(join(base, 'sources.json'), sourcesFile());
  await writeJson(join(base, 'candidates.json'), board);
  await writeJson(join(base, 'delivered-history.json'), {
    schema_version: '1.0.0', builder: { stage: 'scan', executor: 'tests/discovery', executor_version: '1.0.0' }, scope: 'output', note: '离线交付账本夹具',
    sources: [{ kind: 'delivered', content_id: 'alpha', run_id: '20260101T000000Z-abcdef', subject_id: 'site:producthunt.com/products/alpha', subject_kind: 'site', output: 'output/2026-01-01', delivery: 'output/2026-01-01/alpha-20260101T000000Z-abcdef-tutorial/checks/delivery.json', delivered_at: time }],
  });
  // 审阅只在被审的主体上发生：第 1 位已交付直接跳过，不再要求它的 screening 条目。
  await writeJson(join(base, 'screening.json'), screening([
    review('site:topai.tools/t/nextbeing', 'site', 'yes', topaiEvidence),
    review('site:producthunt.com/products/beta', 'site', 'yes', phEvidence),
  ]));

  const selection = await evaluateDiscovery(base, policy);
  assert.equal(selection.schema_version, '1.3.0');
  assert.equal(selection.chosen_subject?.subject_id, 'site:topai.tools/t/nextbeing');
  assert.equal(selection.chosen_repository, null);
  assert.equal(selection.items[0]!.eligible, false);
  assert.ok(selection.items[0]!.reasons.join('').includes('已交付'), '已交付主体要写明跳过原因');
  assert.ok(selection.items[1]!.notes?.some(n => n.includes('候选来源：topai-just-landed 第 1 位')), '被审主体要记录候选来源与位次');
  passed('候选板按顺位选题：跳过已交付主体，站点主体没有 chosen_repository');

  // 免费条件不满足就不能入选，顺位往后走；下一顺位合格即入选。
  await writeJson(join(base, 'screening.json'), screening([
    review('site:topai.tools/t/nextbeing', 'site', 'no', topaiEvidence),
    review('site:producthunt.com/products/beta', 'site', 'yes', phEvidence),
  ]));
  const nextSelection = await evaluateDiscovery(base, policy);
  assert.equal(nextSelection.chosen_subject?.subject_id, 'site:producthunt.com/products/beta');
  assert.equal(nextSelection.items[1]!.eligible, false);
  assert.ok(nextSelection.items[1]!.reasons.join('').includes('免费'));
  passed('免费可用不达标即跳过，选择顺位后第一个合格主体');

  // 交付历史缺失时必须如实记录未去重，而不是悄悄当成没做过。
  await rm(join(base, 'delivered-history.json'));
  await writeJson(join(base, 'candidates.json'), { ...board, candidates: rerank(board.candidates.slice(1)) });
  await writeJson(join(base, 'screening.json'), screening([
    review('site:topai.tools/t/nextbeing', 'site', 'yes', topaiEvidence),
    review('site:producthunt.com/products/beta', 'site', 'yes', phEvidence),
  ]));
  const noHistory = await evaluateDiscovery(base, policy);
  assert.ok(noHistory.items[0]!.notes?.includes('缺少已交付选题账本，未按交付历史去重'));
  passed('缺交付账本时记录未按历史去重，不假装查过');

  // 新模式完整比较四个渠道；低顺位的上手即用工具应胜过先出现的合格候选。
  const compareRoot = join(base, 'compare');
  const comparePolicy: DiscoveryPolicy = { ...policy, selection_mode: 'public_compare' };
  const compareBoard: CandidateBoard = {
    ...board,
    sources: [
      ...board.sources.map(source => ({ ...source, items: 1 })),
      { source_id: 'appstore-top-free', name: 'App Store', url: 'https://rss.marketingtools.apple.com/', priority: 2, status: 'ok', items: 1 },
      { source_id: 'github-trending-daily', name: 'GitHub', url: 'https://github.com/trending?since=daily', priority: 5, status: 'ok', items: 1 },
    ],
    candidates: rerank([
      board.candidates[1]!,
      { ...board.candidates[2]!, subject_id: 'app:apple:123456', kind: 'app', name: 'Everyday', url: 'https://apps.apple.com/us/app/everyday/id123456', source_id: 'appstore-top-free', source_rank: 1, rank_basis: 'appstore-top-free 第 1 位' },
      board.candidates[2]!,
      { ...board.candidates[2]!, subject_id: 'o/t', kind: 'repo', name: 'Developer SDK', url: 'https://github.com/o/t', source_id: 'github-trending-daily', source_rank: 1, rank_basis: 'github-trending-daily 第 1 位' },
    ]),
  };
  const compareLedger = sourcesFile({ sources: compareBoard.sources.map(source => ({
    source_id: source.source_id, layer: 'discovery', name: source.name, url: source.url, status: 'ok',
    html_path: `capture/${source.source_id}.html`, html_hash: sha256Text(`离线快照：${source.source_id}`),
  })) });
  await writeJson(join(compareRoot, 'sources.json'), compareLedger);
  await writeJson(join(compareRoot, 'candidates.json'), compareBoard);
  const compareReviews: Screening['items'] = [];
  for (const candidate of compareBoard.candidates) {
    await writeText(join(compareRoot, `capture/${candidate.source_id}.html`), `离线快照：${candidate.source_id}`);
    const evidencePath = `evidence/${candidate.rank}.txt`;
    await writeText(join(compareRoot, evidencePath), `证据：${candidate.subject_id}`);
    compareReviews.push({
      ...review(candidate.subject_id, candidate.kind, 'yes', evidencePath),
      public_use: candidate.kind === 'repo' ? 'no' : 'yes',
      comparison: {
        audience: '需要整理日常笔记和待办的普通用户', everyday_task: '整理笔记并生成可分享的待办清单',
        audience_breadth: 3, ease_of_use: candidate.kind === 'app' ? 3 : 2,
        rationale: '免费核心功能覆盖日常任务；官方步骤明确，App 安装后即可操作，其他项需配置本地运行环境。',
      },
    });
  }
  const compareScreening = (items = compareReviews): Screening => ({ ...screening(items), schema_version: '1.3.0' });
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.slice(0, 1)));
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /缺少按候选顺位/, '早期候选合格仍必须审阅其他渠道');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening());
  const compared = await evaluateDiscovery(compareRoot, comparePolicy);
  assert.equal(compared.chosen_subject?.subject_id, 'app:apple:123456');
  assert.equal(compared.items[1]!.comparison_rank, 1);
  assert.equal(compared.items[3]!.eligible, false, '开发工具高分也不能越过大众用途');
  assert.deepEqual(compared.source_coverage?.map(source => source.reviewed), [1, 1, 1, 1]);
  passed('四渠道完整比较：低顺位易用工具胜出，默认排除开发工具并记录来源覆盖');

  const allRoot = join(base, 'all-sources');
  const allBoard: CandidateBoard = {
    schema_version: '1.2.0', scan_id: scanId, retrieved_at: time, merge: 'all',
    sources: buildBoardSources(sixSources, sixGroups, []), candidates: sixBoard, note: '六来源完整汇总离线夹具',
  };
  assert.equal((await validateArtifact('candidates', allBoard)).ok, true);
  assert.equal((await validateArtifact('candidates', { ...allBoard, max_candidates: 30 })).ok, false);
  await writeJson(join(allRoot, 'candidates.json'), allBoard);
  await writeJson(join(allRoot, 'sources.json'), sourcesFile({
    scope: { layers: ['discovery'], source_ids: allBoard.sources.map(source => source.source_id), per_layer_limit: null },
    sources: allBoard.sources.map(source => ({ source_id: source.source_id, layer: 'discovery', name: source.name, url: source.url, status: 'ok', html_path: `capture/${source.source_id}.html`, html_hash: sha256Text(`离线快照：${source.source_id}`), feed_items: 10 })),
  }));
  for (const source of allBoard.sources) await writeText(join(allRoot, `capture/${source.source_id}.html`), `离线快照：${source.source_id}`);
  const allReviews: Screening['items'] = [];
  for (const candidate of allBoard.candidates) {
    const evidencePath = `evidence/${candidate.rank}.txt`;
    await writeText(join(allRoot, evidencePath), `证据：${candidate.subject_id}`);
    const item = review(candidate.subject_id, candidate.kind, 'yes', evidencePath);
    allReviews.push({ ...item, comparison: { ...item.comparison, ease_of_use: candidate.rank === 60 ? 3 : 2 } });
  }
  await writeJson(join(allRoot, 'screening.json'), screening(allReviews.slice(0, 30)));
  await throws(() => evaluateDiscovery(allRoot, comparePolicy), /缺少按候选顺位/, '仅审前三十项不能完成六来源比较');
  await writeJson(join(allRoot, 'screening.json'), screening(allReviews));
  const allCompared = await evaluateDiscovery(allRoot, comparePolicy);
  assert.equal((await validateArtifact('selection', allCompared)).ok, true);
  await writeJson(join(allRoot, 'selection.json'), allCompared);
  await verifySelection(allRoot);
  assert.equal(allCompared.chosen_subject?.subject_id, sixBoard[59]!.subject_id);
  assert.equal(allCompared.items.filter(item => item.comparison_rank === 1).length, 1);
  assert.deepEqual(allCompared.source_coverage?.map(source => source.reviewed), [10, 10, 10, 10, 10, 10]);
  passed('六十候选全部审阅后只选一个，第六渠道最后一项可凭实际条件胜出');

  await writeText(join(allRoot, 'evidence/unreferenced.html'), '未引用的研究网页与签名下载地址');
  await writeJson(join(allRoot, 'evidence/helper-manifest.json'), { note: '一次性研究辅助信息' });
  const auditBundle = join(base, 'audit-bundle');
  await copyDiscovery(allRoot, auditBundle);
  assert.deepEqual(await verifySelection(auditBundle), await readJson<Selection>(join(allRoot, 'selection.json')));
  for (const candidate of allBoard.candidates) assert.equal(await pathExists(join(auditBundle, `evidence/${candidate.rank}.txt`)), true);
  for (const source of allBoard.sources) assert.equal(await pathExists(join(auditBundle, `capture/${source.source_id}.html`)), true);
  assert.equal(await pathExists(join(auditBundle, 'evidence/unreferenced.html')), false);
  assert.equal(await pathExists(join(auditBundle, 'evidence/helper-manifest.json')), false);
  passed('审计交接保留六十项及全部来源证据，不复制未引用的研究网页和辅助账本');
  await writeText(join(auditBundle, 'evidence/1.txt'), '落选项证据被改动');
  await throws(() => verifySelection(auditBundle), /哈希/, '复制后落选项证据仍受同一选题复核约束');
  await throws(() => copyDiscovery(allRoot, auditBundle), /已存在/, '审计交接拒绝合并或覆盖既有目录');

  const reuseRoot = join(base, 'reusable');
  const reusableBodies = [appinnXml, `<rss><channel><item><title>网页工具</title><link>https://note.example/</link><description>整理日常笔记</description></item></channel></rss>`, '<article class="Box-row"><h2><a href="/owner/tool">owner / tool</a></h2><p>日常应用</p><span>12 stars today</span></article>'];
  const reusableGroups = configuredSources.sources.map((source, index) => ({ source_id: source.id, priority: source.priority!, limit: source.limit!, items: source.id === 'github-trending-daily' ? parseTrending(reusableBodies[index]!).map(repo => ({ name: repo.repository, url: repo.url, description: repo.description, source_rank: repo.rank, signals: [`今日新增星标 ${repo.stars_today}`] })) : parseSourceItems(source, reusableBodies[index]!) }));
  const reuseBoard: CandidateBoard = { ...allBoard, candidates: mergeCandidates(reusableGroups), sources: buildBoardSources(configuredSources.sources, reusableGroups, []) };
  const reuseLedger = sourcesFile({ sources_config_hash: manifestHash(configuredSources), scope: { layers: ['discovery'], source_ids: configuredSources.sources.map(source => source.id), per_layer_limit: null }, sources: configuredSources.sources.map((source, index) => ({ source_id: source.id, layer: 'discovery', name: source.name, url: source.url, status: 'ok', html_path: `capture/${source.id}.html`, html_hash: sha256Text(reusableBodies[index]!), text_path: `capture/${source.id}.txt`, content_hash: sha256Text('正文'), markdown_path: `capture/${source.id}.md`, feed_items: reusableGroups[index]!.items.length })) });
  await writeJson(join(reuseRoot, 'candidates.json'), reuseBoard);
  await writeJson(join(reuseRoot, 'sources.json'), reuseLedger);
  const currentHistory = await buildDeliveredHistory();
  await writeJson(join(reuseRoot, 'delivered-history.json'), currentHistory);
  for (const [index, source] of configuredSources.sources.entries()) {
    await writeText(join(reuseRoot, `capture/${source.id}.html`), reusableBodies[index]!);
    await writeText(join(reuseRoot, `capture/${source.id}.txt`), '正文');
    await writeText(join(reuseRoot, `capture/${source.id}.md`), '# 正文');
  }
  assert.deepEqual(await verifyReusableScan(reuseRoot, configuredSources, currentHistory), reuseBoard);
  passed('当天扫描只读复核配置、三来源原文、全量候选与交付账本后可复用，不依赖旧选题政策');
  await writeJson(join(reuseRoot, 'selection.json'), allCompared);
  await throws(() => verifyReusableScan(reuseRoot, configuredSources, currentHistory), /已有 selection/, '已有选题不能借复用改写政策或结果');
  await rm(join(reuseRoot, 'selection.json'));
  await writeJson(join(reuseRoot, 'candidates.json'), { ...reuseBoard, retrieved_at: '2000-01-01T00:00:00Z' });
  await throws(() => verifyReusableScan(reuseRoot, configuredSources, currentHistory), /不是当天/, '跨 UTC 日拒绝复用');
  await writeJson(join(reuseRoot, 'candidates.json'), reuseBoard);
  await throws(() => verifyReusableScan(reuseRoot, { ...configuredSources, comment: '来源配置修订' }, currentHistory), /配置已变/, '来源配置或解析方式变化须重新扫描');
  await writeText(join(reuseRoot, `capture/${configuredSources.sources[0]!.id}.txt`), '被改正文');
  await throws(() => verifyReusableScan(reuseRoot, configuredSources, currentHistory), /哈希/, '原始正文变动阻断扫描复用');
  await writeText(join(reuseRoot, `capture/${configuredSources.sources[0]!.id}.txt`), '正文');
  await writeJson(join(reuseRoot, 'candidates.json'), { ...reuseBoard, candidates: reuseBoard.candidates.slice(0, -1) });
  await throws(() => verifyReusableScan(reuseRoot, configuredSources, currentHistory), /候选板与来源快照不一致/, '删掉末尾候选也不能复用不完整扫描');
  await writeJson(join(reuseRoot, 'candidates.json'), reuseBoard);
  const changedHistory = { ...currentHistory, sources: [...currentHistory.sources, { kind: 'delivered' as const, content_id: 'selftest-history-fixture', run_id: '20000101T000000Z-000000', subject_id: 'site:new-delivered.example', subject_kind: 'site' as const, output: 'output/2000-01-01', delivery: 'output/2000-01-01/fixture-titles/标题-抖音.txt', delivered_at: '2000-01-01T00:00:00Z' }] };
  await throws(() => verifyReusableScan(reuseRoot, configuredSources, changedHistory), /账本已变化/, '交付历史变化后拒绝复用，防止重复选题');

  await throws(() => evaluateDiscovery(compareRoot, { ...comparePolicy, require_mainland_china: undefined } as unknown as DiscoveryPolicy), /契约|require_mainland_china/, '地区门槛开关不能省略');
  for (const mainland_china of ['no', 'unknown'] as const) {
    await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map(item => ({ ...item, mainland_china }))));
    const relaxed = await evaluateDiscovery(compareRoot, { ...comparePolicy, require_mainland_china: false });
    assert.equal(relaxed.chosen_subject?.subject_id, 'app:apple:123456');
    assert.equal(relaxed.items[1]!.eligible, true);
    passed(`关闭地区门槛后 ${mainland_china} 不淘汰或阻断比较`);
  }
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 1 ? { ...item, free_core: 'unknown', mainland_china: 'unknown' } : item)));
  await throws(() => evaluateDiscovery(compareRoot, { ...comparePolicy, require_mainland_china: false }), /未确认/, '关闭地区门槛仍阻断免费条件未知');
  const missingMainland: Record<string, unknown> = { ...compareReviews[1] };
  delete missingMainland.mainland_china;
  await writeJson(join(compareRoot, 'screening.json'), { ...compareScreening(), items: compareReviews.map((item, index) => index === 1 ? missingMainland : item) });
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /mainland_china/, '缺少境内可用审阅字段在契约边界阻断');
  await writeJson(join(compareRoot, 'screening.json'), { ...compareScreening(), schema_version: '1.2.0' });
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /契约|schema_version/, '旧版审阅必须重新核验，不能默认境内可用');

  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 1 ? { ...item, mainland_china: 'no', reason: '必要账号不支持中国大陆用户' } : item)));
  const mainlandOnly = await evaluateDiscovery(compareRoot, { ...comparePolicy, allow_paid_ai_core: true, allow_paid_prerequisite: true, allow_documented_verification: true });
  assert.equal(mainlandOnly.chosen_subject?.subject_id, compareBoard.candidates[0]!.subject_id);
  assert.equal(mainlandOnly.items[1]!.eligible, false);
  assert.ok(mainlandOnly.items[1]!.notes?.some(note => note.includes('用途/境内可用/免费可用/可验证：yes/no/yes/yes')));
  passed('境内不可用的高分工具淘汰，付费与缺设备例外不能绕过');

  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 1 ? { ...item, mainland_china: 'unknown' } : item)));
  await throws(() => evaluateDiscovery(compareRoot, { ...comparePolicy, allow_paid_ai_core: true, allow_paid_prerequisite: true, allow_documented_verification: true }), /未确认/, '仍可能入选的境内可用性未知即阻断比较');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 3 ? { ...item, mainland_china: 'unknown' } : item)));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject?.subject_id, 'app:apple:123456');
  passed('已有独立大众用途淘汰项的候选可保留境内可用性未知');

  const selfhostedReviews = compareReviews.map<Screening['items'][number]>((item, index) => index === 3 ? {
    ...item, public_use: 'yes',
    reason: '面向普通用户的本地笔记应用，核心功能可在境内部署使用',
    conditions: '需自部署及本地运行环境；核心功能不依赖境外账号、API 或模型服务',
    comparison: { audience: '整理日常笔记的普通用户', everyday_task: '整理笔记和待办', audience_breadth: 3, ease_of_use: 1, rationale: '最终用途面向大众，需说明自部署步骤和运行环境' },
  } : { ...item, mainland_china: 'no' });
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(selfhostedReviews));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_repository, 'o/t');
  passed('需要自己部署的大众应用可正常入选，不因部署门槛当成开发基础设施');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 3 ? selfhostedReviews[3]! : item)));
  const withSelfhosted = await evaluateDiscovery(compareRoot, comparePolicy);
  assert.equal(withSelfhosted.items[3]!.eligible, true);
  assert.equal(withSelfhosted.chosen_subject?.subject_id, 'app:apple:123456');
  passed('自部署大众应用保留资格，同条件按真实上手难度比较');

  for (const mainland_china of ['no', 'unknown'] as const) {
    await writeJson(join(compareRoot, 'screening.json'), compareScreening([{ ...compareReviews[1]!, mainland_china }]));
    const pickedPolicy = { ...comparePolicy, operator_pick: 'app:apple:123456', operator_pick_note: '离线测试运营指定，境内可用门槛仍生效' };
    if (mainland_china === 'unknown') {
      await throws(() => evaluateDiscovery(compareRoot, pickedPolicy), /未确认/, '运营指定不能绕过境内可用性未知');
    } else {
      assert.equal((await evaluateDiscovery(compareRoot, pickedPolicy)).chosen_subject, undefined);
      passed('运营指定境内不可用项目返回无选题，不回退');
    }
  }
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map(item => ({ ...item, mainland_china: 'no', free_core: 'unknown' }))));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject, undefined);
  passed('全部境内不可用时返回无选题，独立淘汰项不被其他未知条件阻塞');

  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map<Screening['items'][number]>(item => ({
    ...item, comparison: item.comparison ? { ...item.comparison, ease_of_use: 2 } : undefined,
  }))));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject?.subject_id, compareBoard.candidates[0]!.subject_id);
  passed('比较条件完全相同时回到候选板原顺位，结果稳定');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => ({
    ...item, comparison: item.comparison ? { ...item.comparison, audience_breadth: index === 0 ? 2 : 3 } : undefined,
  }))));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject?.subject_id, 'app:apple:123456');
  passed('受众覆盖较广的日常工具优先于较早出现的特定人群工具');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 0 ? { ...item, comparison: undefined } : item)));
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /比较依据/, '合格项没有受众与上手比较依据即阻断');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map((item, index) => index === 0 ? { ...item, free_core: 'unknown' } : item)));
  await throws(() => evaluateDiscovery(compareRoot, { ...comparePolicy, allow_paid_ai_core: true }), /未确认/, '付费例外不能把未知免费条件当作已确认');

  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map<Screening['items'][number]>(item => ({
    ...item, comparison: item.comparison ? { ...item.comparison, ease_of_use: 2 } : undefined,
  })).map((item, index) => index === 0 ? { ...item, free_core: 'no' } : item)));
  assert.equal((await evaluateDiscovery(compareRoot, { ...comparePolicy, allow_paid_ai_core: true })).chosen_subject?.subject_id, 'app:apple:123456');
  passed('保留已授权付费例外，同条件优先免费核心功能');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map<Screening['items'][number]>(item => ({
    ...item, comparison: item.comparison ? { ...item.comparison, ease_of_use: 2 } : undefined,
  })).map((item, index) => index === 0 ? { ...item, verifiable: 'no' } : item)));
  assert.equal((await evaluateDiscovery(compareRoot, { ...comparePolicy, allow_documented_verification: true })).chosen_subject?.subject_id, 'app:apple:123456');
  passed('保留缺设备授权，同条件优先当前可验证项');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map<Screening['items'][number]>(item => ({
    ...item, comparison: item.comparison ? { ...item.comparison, ease_of_use: 2 } : undefined,
  })).map((item, index) => index === 1 ? { ...item, open_source: 'yes' } : item)));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject?.subject_id, 'app:apple:123456');
  passed('其他条件相同时开源加分，闭源工具仍可合格');
  await writeJson(join(compareRoot, 'screening.json'), compareScreening());
  await writeJson(join(compareRoot, 'selection.json'), compared);
  await verifySelection(compareRoot);
  await writeText(join(compareRoot, 'evidence/3.txt'), '被改动的落选候选证据');
  await throws(() => verifySelection(compareRoot), /哈希/, '落选候选的比较证据被改动也阻断复核');
  await writeText(join(compareRoot, 'evidence/3.txt'), `证据：${compareBoard.candidates[2]!.subject_id}`);
  await writeJson(join(compareRoot, 'selection.json'), { ...compared, chosen_subject: { ...compared.chosen_subject!, subject_id: compareBoard.candidates[0]!.subject_id } });
  await throws(() => verifySelection(compareRoot), /过期|改动/, '手改跨渠道胜出主体即阻断');

  await writeJson(join(compareRoot, 'screening.json'), compareScreening([compareReviews[2]!]));
  const specified = await evaluateDiscovery(compareRoot, { ...comparePolicy, operator_pick: compareBoard.candidates[2]!.subject_id, operator_pick_note: '测试操作者明确指定本期选题' });
  assert.equal(specified.chosen_subject?.subject_id, compareBoard.candidates[2]!.subject_id);
  assert.equal(specified.source_coverage?.reduce((sum, source) => sum + source.reviewed, 0), 1);
  passed('运营指定仍只审指定项，来源覆盖记录实际审阅数');

  const failedBoard = { ...compareBoard, sources: compareBoard.sources.map(source => source.source_id === 'topai-just-landed' ? { ...source, status: 'failed' as const, items: 0 } : source), candidates: rerank(compareBoard.candidates.slice(1)) };
  await writeJson(join(compareRoot, 'candidates.json'), failedBoard);
  await writeJson(join(compareRoot, 'sources.json'), { ...compareLedger, sources: compareLedger.sources.map(source => source.source_id === 'topai-just-landed' ? { ...source, status: 'failed' } : source), failures: [{ source_id: 'topai-just-landed', url: 'https://topai.tools/', error: '离线失败夹具' }] });
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.slice(1)));
  const degraded = await evaluateDiscovery(compareRoot, comparePolicy);
  assert.deepEqual(degraded.source_coverage?.find(source => source.source_id === 'topai-just-landed'), { source_id: 'topai-just-landed', status: 'failed', candidates: 0, reviewed: 0, qualified: 0 });
  passed('来源失败保留降级记录，其余渠道照常比较');
  await writeJson(join(compareRoot, 'candidates.json'), { ...failedBoard, sources: failedBoard.sources.filter(source => source.status !== 'failed') });
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /来源覆盖/, '删掉失败渠道的覆盖行即阻断');
  await writeJson(join(compareRoot, 'candidates.json'), { ...failedBoard, sources: failedBoard.sources.map(source => ({ ...source, status: 'ok' })) });
  await throws(() => evaluateDiscovery(compareRoot, comparePolicy), /来源状态/, '失败渠道不能伪装成成功');
  await writeJson(join(compareRoot, 'candidates.json'), compareBoard);
  await writeJson(join(compareRoot, 'sources.json'), compareLedger);
  await writeJson(join(compareRoot, 'screening.json'), compareScreening(compareReviews.map(item => ({ ...item, public_use: 'no' }))));
  assert.equal((await evaluateDiscovery(compareRoot, comparePolicy)).chosen_subject, undefined);
  passed('所有候选不适合大众时返回无合格项，不靠评分强选');

  await writeJson(join(compareRoot, 'delivered-history.json'), {
    schema_version: '1.0.0', builder: { stage: 'scan', executor: 'tests/discovery', executor_version: '1.0.0' }, scope: 'output', note: '全部已交付的离线夹具',
    sources: compareBoard.candidates.map((candidate, index) => ({ kind: 'delivered', content_id: `past-${index}`, run_id: '20260101T000000Z-abcdef', subject_id: candidate.subject_id, subject_kind: candidate.kind, ...(candidate.kind === 'repo' ? { repository: candidate.subject_id, repository_url: candidate.url } : {}), output: 'output/2026-01-01', delivery: `output/2026-01-01/past-${index}-20260101T000000Z-abcdef-tutorial/checks/delivery.json`, delivered_at: time })),
  });
  await writeJson(join(compareRoot, 'screening.json'), compareScreening([]));
  const repeated = await evaluateDiscovery(compareRoot, comparePolicy);
  assert.equal(repeated.chosen_subject, undefined);
  assert.ok(repeated.source_coverage?.every(source => source.reviewed === 0 && source.qualified === 0));
  await rm(join(compareRoot, 'delivered-history.json'));
  passed('全部主体已交付时接受零审阅，返回零入选且不伪造来源覆盖');

  // 真 CLI 贯通 select → 持久化 → new；仅使用上述离线资料，不执行安装、浏览器或生产。
  let cliStamp = Date.now();
  let cliScanId = `scan-${today}t${new Date(cliStamp).toISOString().slice(11, 19).replaceAll(':', '')}z`;
  while (await pathExists(at('scan', cliScanId))) {
    cliStamp += 1000;
    cliScanId = `scan-${today}t${new Date(cliStamp).toISOString().slice(11, 19).replaceAll(':', '')}z`;
  }
  const cliDir = at('scan', cliScanId);
  await cp(compareRoot, cliDir, { recursive: true, errorOnExist: true, force: false });
  createdPaths.push(cliDir);
  await rm(join(cliDir, 'selection.json'));
  await writeJson(join(cliDir, 'candidates.json'), { ...compareBoard, scan_id: cliScanId });
  await writeJson(join(cliDir, 'sources.json'), { ...compareLedger, scan_id: cliScanId });
  await writeJson(join(cliDir, 'screening.json'), { ...compareScreening(), scan_id: cliScanId });
  await prepareScratch(join(base, 'cli'));
  const runCli = (args: string[]) => spawnSync(process.execPath, [at('src/cli.ts'), ...args], { cwd: at(), env: { ...process.env, ...scratchEnv(join(base, 'cli')) }, encoding: 'utf8', timeout: 30000 });
  const selectedCli = runCli(['select', '--scan-id', cliScanId]);
  assert.equal(selectedCli.status, 0, selectedCli.stderr);
  const persisted = await readJson<Selection>(join(cliDir, 'selection.json'));
  assert.equal(persisted.policy.selection_mode, 'public_compare');
  assert.equal(persisted.policy.require_mainland_china, false);
  assert.equal(persisted.policy.selection_mode === 'public_compare' && persisted.policy.allow_developer_tool, false);
  assert.equal(persisted.chosen_subject?.subject_id, 'app:apple:123456');
  await verifySelection(cliDir);
  const contentId = `selftest-compare-${process.pid}-${Date.now()}`;
  assert.equal(await pathExists(at('input', contentId)), false);
  createdPaths.push(at('input', contentId));
  const createdCli = runCli(['new', '--content', contentId, '--from-scan', cliScanId, '--by', '离线回归']);
  assert.equal(createdCli.status, 0, createdCli.stderr);
  assert.equal((await readJson<{ subject: { subject_id: string } }>(at('input', contentId, 'input.json'))).subject.subject_id, 'app:apple:123456');
  passed('真实 CLI select → selection.json → new 交接跨渠道胜出主体');

  // 旧账本（2026-11 及更早）只登记仓库行，没有 subject_id/subject_kind：读取时按仓库主体补齐，文件本身不改写。
  const legacyHistoryDir = join(base, 'legacy-history');
  await ensureDir(legacyHistoryDir);
  await writeJson(join(legacyHistoryDir, 'delivered-history.json'), {
    schema_version: '1.0.0', builder: { stage: 'scan', executor: 'tests/discovery', executor_version: '1.0.0' }, scope: 'output', note: '旧账本夹具',
    sources: [{ kind: 'delivered', content_id: 'nginx-20261130-b', run_id: '20261130T074051Z-a96ae8', repository: 'nginx/nginx', repository_url: 'https://github.com/nginx/nginx', output: 'output/2026-11-30', delivery: 'output/2026-11-30/nginx-20261130-b-20261130T074051Z-a96ae8-tutorial/checks/delivery.json', delivered_at: time }],
  });
  await assert.rejects(loadDeliveredHistory(legacyHistoryDir), /subject_id|契约/);
  passed('旧账本缺主体字段时拒绝读取，不推断主体');

  // 契约与一致性错误必须拦住：rank 断档、主体与 URL 不符、审阅顺序错位、operator_pick 不在板上。
  await throws(async () => {
    await writeJson(join(base, 'candidates.json'), { ...board, candidates: [{ ...board.candidates[1]!, rank: 2 }, board.candidates[2]!] });
    return evaluateDiscovery(base, policy);
  }, /候选顺序不连续/, '候选 rank 断档即阻断');
  await throws(async () => {
    await writeJson(join(base, 'candidates.json'), { ...board, candidates: rerank([{ ...board.candidates[1]!, subject_id: 'site:example.org' }, board.candidates[2]!]) });
    return evaluateDiscovery(base, policy);
  }, /主体 id 与 URL 不一致/, '主体 id 与 URL 不一致即阻断');
  await throws(async () => {
    await writeJson(join(base, 'candidates.json'), { ...board, candidates: rerank(board.candidates.slice(1)) });
    await writeJson(join(base, 'screening.json'), screening([
      review('site:producthunt.com/products/beta', 'site', 'yes', phEvidence),
      review('site:topai.tools/t/nextbeing', 'site', 'yes', topaiEvidence),
    ]));
    return evaluateDiscovery(base, policy);
  }, /同序/, '审阅顺序与候选板不一致即阻断');
  await throws(async () => {
    await writeJson(join(base, 'candidates.json'), board);
    await writeJson(join(base, 'screening.json'), screening([
      review('site:topai.tools/t/nextbeing', 'site', 'yes', topaiEvidence),
      review('site:producthunt.com/products/beta', 'site', 'yes', phEvidence),
    ]));
    return evaluateDiscovery(base, { ...policy, selection_mode: 'public_compare', operator_pick: 'site:not-on-board.example', operator_pick_note: '夹具：指定一个不在板上的主体' } as DiscoveryPolicy);
  }, /不在本次候选板上/, 'operator_pick 指定榜外主体即阻断');
  await throws(async () => {
    await writeText(join(base, 'capture/topai-just-landed.html'), '<html>被替换的快照</html>');
    return evaluateDiscovery(base, policy);
  }, /快照哈希不符/, '来源快照被改动即阻断');

  // 真实配置必须能载入，且 GitHub 不是唯一来源。
  const sources = await loadSources();
  assert.ok(sources.sources.length >= 3 && sources.sources.some(s => s.id === 'github-trending-daily') && sources.sources.some(s => s.id !== 'github-trending-daily'));
  passed(`来源配置可载入：${sources.sources.map(s => s.id).join('、')}`);

  // 旧扫描目录没有 candidates.json 时仍走原 GitHub 路径，不能因为改造而读空。
  const legacyDir = at('.scratch', 'selftest-discovery-legacy');
  if (await pathExists(legacyDir)) await rm(legacyDir, { recursive: true, force: true });
  await ensureDir(join(legacyDir, 'capture'));
  const legacyHtml = '<article class="Box-row"><h2><a href="/test/tool">test/tool</a></h2><span>10 stars today</span></article>';
  await writeText(join(legacyDir, 'capture/github.html'), legacyHtml);
  await writeJson(join(legacyDir, 'trending.json'), {
    schema_version: '1.0.0', scan_id: 'scan-2026-01-01t000000z', retrieved_at: '2026-01-01T00:00:00Z',
    source_url: 'https://github.com/trending?since=daily', period: 'daily', note: '旧扫描夹具',
    repositories: [{ rank: 1, repository: 'test/tool', url: 'https://github.com/test/tool', description: '测试', stars_today: 10 }],
  });
  await writeJson(join(legacyDir, 'sources.json'), {
    ...(sourcesFile() as Record<string, unknown>),
    sources: [{ source_id: 'github-trending-daily', layer: 'discovery', name: 'GitHub Trending', url: 'https://github.com/trending?since=daily', status: 'ok', html_path: 'capture/github.html', html_hash: sha256Text(legacyHtml) }],
  });
  await throws(async () => evaluateDiscovery(legacyDir, policy), /candidates|缺少|ENOENT/, '缺少当前候选板时拒绝旧单源扫描');

  // 过期候选板不能选题：selectStage 只读当天 UTC 的板，且不允许覆盖已有 selection.json。
  const staleScan = 'scan-2026-01-01t000000z';
  const staleDir = at('scan', staleScan);
  if (await pathExists(staleDir)) await rm(staleDir, { recursive: true, force: true });
  await ensureDir(join(staleDir, 'capture'));
  await writeText(join(staleDir, 'capture/producthunt-daily.html'), phHtml);
  await writeJson(join(staleDir, 'sources.json'), { ...sourcesFile(), scan_id: staleScan, sources: [{ source_id: 'producthunt-daily', layer: 'discovery', name: 'Product Hunt 最新', url: 'https://www.producthunt.com/feed', status: 'ok', html_path: 'capture/producthunt-daily.html', html_hash: sha256Text(phHtml) }] });
  await writeJson(join(staleDir, 'candidates.json'), { ...board, scan_id: staleScan, retrieved_at: '2020-01-01T00:00:00Z' });
  await throws(async () => selectStage(staleScan), /当天 UTC/, '过期候选板不能选题');
  await rm(staleDir, { recursive: true, force: true });

  console.log(`\n多来源发现与候选板 ${checks} 项通过（离线夹具；未发真实网络请求，不代表任何真实工具可用）`);
} finally {
  for (const path of createdPaths) await rm(path, { recursive: true, force: true });
  await rm(base, { recursive: true, force: true });
  await rm(at('.scratch', 'selftest-discovery-legacy'), { recursive: true, force: true });
}
