/** 扫描多个发现来源，保存每个来源的快照与哈希，并归一成候选板（scan/<id>/candidates.json）。 */

import type { BrowserContext } from 'playwright-core';
import { join } from 'node:path';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { loadPipelineConfig, loadSources, type SourceEntry, type SourcesFile } from '../lib/config.ts';
import { at, ensureDir, pathExists, readJson, writeJson, writeText } from '../lib/fsx.ts';
import { launchChromium } from '../lib/browser.ts';
import { manifestHash, sha256File, sha256Text } from '../lib/hash.ts';
import { findPatterns, configPatterns } from '../lib/text.ts';
import { extractReadable } from '../lib/readable.ts';
import { log } from '../lib/log.ts';
import { browserRobotsFetcher, createFetchGate, PAGE_SETTLE_MS, sleep } from '../lib/fetch-page.ts';
import { parseTrending } from '../lib/trending.ts';
import { mergeCandidates, type BoardSource, type Candidate, type CandidateBoard, type CandidateGroup, type RawCandidate } from '../lib/candidates.ts';
import { parseSourceItems } from '../lib/sources.ts';
import { validateArtifact } from '../lib/schema.ts';
import { assertContract, assertPublic, evidenceText, inside } from '../lib/workflow-io.ts';
import { scratchRel } from '../lib/scratch.ts';
import { buildDeliveredHistory, type DeliveredHistory } from '../lib/revision.ts';
import type { Screening } from '../lib/workflow.ts';

const EXECUTOR = 'src/stages/scan.ts';
const EXECUTOR_VERSION = '0.4.0';
const GITHUB_SOURCE = 'github-trending-daily';
const GITHUB_TRENDING_URL = 'https://github.com/trending?since=daily';

/** 把前一日的榜单整份固定进本次扫描：按顺位选题的去重依据要随扫描一起可复核。 */
async function persistPreviousDay(dir: string, retrievedAt: string): Promise<void> {
  const yesterday = new Date(Date.parse(`${retrievedAt.slice(0, 10)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const scansDir = at('scan');
  if (!(await pathExists(scansDir))) return;
  const candidates = (await readdir(scansDir))
    .filter(d => /^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(d) && d.slice(5, 15) === yesterday)
    .sort((a, b) => b.localeCompare(a));
  for (const candidate of candidates) {
    const source = join(scansDir, candidate, 'trending.json');
    if (!(await pathExists(source))) continue;
    const previous = await readJson(source);
    await writeJson(join(dir, 'previous-day-trending.json'), previous);
    log.info('scan', `已固定前一日榜单依据：scan/${candidate}/trending.json`);
    return;
  }
}

export type ScanLayer = 'discovery';

export interface ScanOptions {
  /** 指定 scan_id（默认按当前 UTC 时间生成）；已存在则拒绝，旧扫描不覆盖。 */
  scanId?: string;
  /** 执行模式：智能体触发为 dev，定时任务为 prod。缺省 dev。 */
  mode?: 'dev' | 'prod';
}

export interface ScanSourceEntry {
  source_id: string;
  layer: ScanLayer;
  name: string;
  url: string;
  final_url: string | null;
  status: 'ok' | 'failed' | 'skipped';
  note: string;
  title: string | null;
  retrieved_at?: string;
  http_status: number | null;
  text_path?: string;
  content_hash?: string;
  html_path?: string;
  html_hash?: string;
  markdown_path?: string;
  text_chars?: number;
  feed_items?: number;
  injection_markers?: string[];
  secret_hits?: string[];
}

export interface ScanLedger {
  schema_version: string;
  scan_id: string;
  scanned_at: string;
  sources_config_hash?: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  scope: { layers: ScanLayer[]; source_ids: string[]; per_layer_limit: number | null };
  sources: ScanSourceEntry[];
  failures: { source_id: string; url: string; error: string }[];
  note: string;
}

export interface ScanOutcome {
  scanId: string;
  dir: string;
  ledgerPath: string;
  digestPath: string;
  candidatesPath: string | null;
  ok: ScanSourceEntry[];
  failures: { source_id: string; url: string; error: string }[];
}

const makeScanId = (): string => {
  const iso = new Date().toISOString();
  const datePart = iso.slice(0, 10);
  const timePart = iso.slice(11, 19).replace(/:/g, '');
  return `scan-${datePart}t${timePart}z`;
};

/** 来源配置校验：固定文件不是外部输入，缺字段就是配置错，直接拒绝扫描。 */
function orderedSources(entries: SourceEntry[]): SourceEntry[] {
  if (entries.length === 0) throw new Error('config/sources.json 没有发现来源');
  const ids = new Set<string>();
  for (const entry of entries) {
    if (!entry.id || ids.has(entry.id)) throw new Error(`发现来源 id 缺失或重复：${entry.id || '(空)'}`);
    ids.add(entry.id);
    if (!['feed', 'json', 'page'].includes(entry.kind)) throw new Error(`${entry.id} 的 kind 非法：${entry.kind}`);
    if (!/^https?:\/\//.test(entry.url)) throw new Error(`${entry.id} 的 url 非法：${entry.url}`);
    if (entry.priority !== undefined && (!Number.isInteger(entry.priority) || entry.priority < 1)) throw new Error(`${entry.id} 的 priority 非法`);
    if (entry.limit !== undefined && (!Number.isInteger(entry.limit) || entry.limit < 1)) throw new Error(`${entry.id} 的 limit 非法`);
  }
  return [...entries].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

/** 每个配置来源均保留覆盖行，包括没有候选的失败来源。 */
export function buildBoardSources(sources: SourceEntry[], groups: CandidateGroup[], failures: ScanLedger['failures']): BoardSource[] {
  return sources.map(source => {
    const group = groups.find(item => item.source_id === source.id);
    const failure = failures.find(item => item.source_id === source.id);
    if (!group && !failure) throw new Error(`来源缺少扫描结果：${source.id}`);
    return {
      source_id: source.id, name: source.name, url: source.url, priority: source.priority ?? 100,
      status: group ? 'ok' : 'failed', items: group?.items.length ?? 0,
      ...(failure ? { note: failure.error } : {}),
    };
  });
}

/** 并行启动全部来源，等待全部结果后按配置顺序登记；单源失败不取消其他来源。 */
export async function scanSources(
  sources: SourceEntry[],
  collect: (source: SourceEntry) => Promise<{ entry: ScanSourceEntry; group: CandidateGroup }>,
): Promise<{ entries: ScanSourceEntry[]; groups: CandidateGroup[]; failures: ScanLedger['failures'] }> {
  const outcomes = await Promise.allSettled(sources.map(collect));
  const entries: ScanSourceEntry[] = [];
  const groups: CandidateGroup[] = [];
  const failures: ScanLedger['failures'] = [];
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === 'fulfilled') {
      entries.push(outcome.value.entry);
      groups.push(outcome.value.group);
    } else {
      const source = sources[index]!;
      const error = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      failures.push({ source_id: source.id, url: source.url, error });
      log.warn('scan', `${source.id} 抓取失败：${error}`);
    }
  }
  return { entries, groups, failures };
}

const rawFromTrending = (repositories: { rank: number; repository: string; url: string; description: string | null; stars_today: number }[]): RawCandidate[] =>
  repositories.map(repo => ({
    name: repo.repository,
    url: repo.url,
    description: repo.description,
    source_rank: repo.rank,
    signals: [`今日新增星标 ${repo.stars_today}`],
  }));

/** feed/json 源取原文：走浏览器同一网络栈，5xx 与网络错误重试一次（Apple RSS 偶发 504）。 */
async function fetchSourceDocument(
  context: BrowserContext,
  url: string,
  timeoutMs: number,
): Promise<{ body: string; url: string; status: number }> {
  let lastError = '';
  for (const attempt of [1, 2]) {
    try {
      const response = await context.request.get(url, { timeout: timeoutMs, failOnStatusCode: false });
      const status = response.status();
      const body = await response.text();
      if (status >= 200 && status < 300) return { body, url: response.url(), status };
      lastError = `HTTP ${status}`;
      if (status < 500) break;
    } catch (err) {
      lastError = (err as Error).message;
    }
    if (attempt === 1) await sleep(1500);
  }
  throw new Error(`请求失败：${lastError} ${url}`);
}

export async function scanStage(options: ScanOptions = {}): Promise<ScanOutcome> {
  const config = await loadPipelineConfig();
  const sourcesFile = await loadSources();
  const selected = orderedSources(sourcesFile.sources);
  const layers: ScanLayer[] = ['discovery'];
  const perLayerLimit = null;

  const scanId = options.scanId ?? makeScanId();
  if (!/^scan-[0-9]{4}-[0-9]{2}-[0-9]{2}t[0-9]{6}z$/.test(scanId)) {
    throw new Error(`scan_id 必须形如 scan-2026-10-30t215500z；收到 ${scanId}`);
  }
  const dir = at('scan', scanId);
  if (await pathExists(dir)) {
    throw new Error(`scan/${scanId} 已存在扫描账本，旧扫描不覆盖；换一个 --scan-id 重新扫`);
  }
  await ensureDir(join(dir, 'capture'));

  let collected: Awaited<ReturnType<typeof scanSources>>;
  const retrievedAt = new Date().toISOString();

  const browser = await launchChromium(config.capture, at(scratchRel('scan', scanId)));
  const context = await browser.newContext({
    userAgent: config.capture.user_agent,
    viewport: { width: 1440, height: 1000 },
  });
  const gate = createFetchGate({
    settings: config.capture,
    robotsFetcher: browserRobotsFetcher(context),
    scope: 'scan',
  });
  try {
    collected = await scanSources(selected, async source => {
      const isGitHub = source.id === GITHUB_SOURCE;
      const target = new URL(source.url);
      // robots.txt 约束的是抓取遍历；官方 JSON 接口按接口约定取用，不做 robots 探测（Apple 榜单接口的 robots 常年返回 5xx）。
      const robotsApplies = source.kind !== 'json';
      const decision = robotsApplies
        ? await gate.admit(target)
        : { allowed: true, reason: '官方 JSON 接口，按接口约定取用，不做 robots 抓取检查' };
      if (robotsApplies && !decision.allowed) throw new Error(decision.reason);
      await gate.waitTurn(target);

      const tab = await context.newPage();
      try {
        // 页面源交给浏览器渲染；feed/json 源走同一网络栈取原文，避免 XML/JSON 被渲染成 HTML 或触发下载。
        const isPage = source.kind === 'page';
        let html: string;
        let finalUrl: string;
        let status: number | null;
        if (isPage) {
          const response = await tab.goto(source.url, {
            waitUntil: 'domcontentloaded',
            timeout: config.capture.timeout_ms,
          });
          await sleep(PAGE_SETTLE_MS);
          html = await tab.content();
          finalUrl = tab.url();
          status = response?.status() ?? null;
        } else {
          const document = await fetchSourceDocument(context, source.url, config.capture.timeout_ms);
          html = document.body;
          finalUrl = document.url;
          status = document.status;
        }
        if (status === null || status < 200 || status >= 300) {
          throw new Error(`请求失败：HTTP ${status ?? '未知'} ${finalUrl}`);
        }
        if (isGitHub && finalUrl !== GITHUB_TRENDING_URL) {
          throw new Error(`Trending 请求跳转到非 GitHub 地址：${finalUrl}`);
        }

        let items: RawCandidate[];
        if (isGitHub) {
          const repositories = parseTrending(html);
          const trending = {
            schema_version: '1.0.0', scan_id: scanId, retrieved_at: retrievedAt,
            source_url: finalUrl, period: 'daily', repositories,
            note: '今日新增星标是榜单给出的计数，不等于相对于历史基线的异常增长。',
          };
          const trendingValidation = await validateArtifact('trending', trending);
          if (!trendingValidation.ok) throw new Error(`Trending 契约校验失败：${trendingValidation.errors.join('；')}`);
          await writeJson(join(dir, 'trending.json'), trending);
          await persistPreviousDay(dir, trending.retrieved_at);
          items = rawFromTrending(repositories);
        } else {
          items = parseSourceItems(source, html);
        }

        const readable = isPage
          ? extractReadable(html, finalUrl)
          : {
              title: source.name,
              text: items.map((item, index) => `${index + 1}. ${item.name}${item.description ? ` — ${item.description}` : ''}（${item.url}）`).join('\n'),
              markdown: items.map((item, index) => `${index + 1}. [${item.name}](${item.url})${item.description ? ` — ${item.description}` : ''}`).join('\n'),
              headings: [],
            };
        const minChars = config.scan.min_content_chars;
        const charCount = readable.text.trim().length;
        if (charCount < minChars) {
          throw new Error(`正文只有 ${charCount} 字（< ${minChars}），按错误页/空页处理：${html.replace(/\s+/g, ' ').slice(0, 80)}`);
        }

        await assertPublic(html);
        await assertPublic(readable.text);
        await assertPublic(JSON.stringify(items));
        const htmlPath = `capture/${source.id}.html`;
        const textPath = `capture/${source.id}.txt`;
        const markdownPath = `capture/${source.id}.md`;
        await writeFile(join(dir, htmlPath), html, 'utf8');
        await writeFile(join(dir, textPath), readable.text, 'utf8');
        await writeFile(join(dir, markdownPath), readable.markdown, 'utf8');

        const injection = findPatterns(readable.text, configPatterns(config.checks.injection_markers));
        const secrets = findPatterns(readable.text, configPatterns(config.checks.secret_patterns));
        if (injection.length > 0) {
          log.warn('scan', `${source.id} 命中注入特征 ${injection.length} 处：只记录，不执行`);
        }

        const entry: ScanSourceEntry = {
          source_id: source.id,
          layer: 'discovery',
          name: source.name,
          url: source.url,
          final_url: finalUrl,
          status: 'ok',
          note: robotsApplies ? source.focus.join('；') : `${source.focus.join('；')}；官方 JSON 接口，未做 robots 抓取检查`,
          title: readable.title,
          retrieved_at: new Date().toISOString(),
          http_status: status,
          text_path: textPath,
          content_hash: sha256Text(readable.text),
          html_path: htmlPath,
          html_hash: sha256Text(html),
          markdown_path: markdownPath,
          text_chars: readable.text.length,
          feed_items: items.length,
          injection_markers: injection.map((hit) => hit.term),
          secret_hits: secrets.map((hit) => hit.term),
        };
        log.ok('scan', `${source.id} ${items.length} 条候选，正文 ${readable.text.length} 字 → ${textPath}`);
        return { entry, group: { source_id: source.id, priority: source.priority ?? 100, limit: source.limit ?? 10, items } };
      } finally {
        await tab.close();
      }
    });
  } finally {
    await context.close();
    await browser.close();
  }
  const { entries, groups, failures } = collected;

  const ledger: ScanLedger = {
    schema_version: '1.0.0',
    scan_id: scanId,
    scanned_at: retrievedAt,
    sources_config_hash: manifestHash(sourcesFile),
    producer: {
      stage: 'scan',
      executor: EXECUTOR,
      executor_version: EXECUTOR_VERSION,
      mode: options.mode ?? 'dev',
    },
    scope: { layers, source_ids: selected.map((source) => source.id), per_layer_limit: perLayerLimit },
    sources: entries,
    failures,
    note: '每次并行获取全部登记来源，等待全部结果后完整汇总各渠道额度内候选并去重；单源失败保留原因，候选仍需正式核验。',
  };
  const validation = await validateArtifact('scan', ledger);
  if (!validation.ok) {
    throw new Error(`scan/${scanId}/sources.json 不符合契约:\n  - ${validation.errors.join('\n  - ')}`);
  }
  const ledgerPath = join(dir, 'sources.json');
  await writeJson(ledgerPath, ledger);

  // 已交付选题账本随扫描固定下来：选题据此跳过已经做过的主体，history_hash 随 selection 复核。
  const history = await buildDeliveredHistory();
  await writeJson(join(dir, 'delivered-history.json'), history);
  log.ok('scan', `已交付选题账本 ${history.sources.length} 条 → delivered-history.json`);

  let candidatesPath: string | null = null;
  const candidates = mergeCandidates(groups);
  if (candidates.length === 0) {
    throw new Error(
      `scan/${scanId} 没有任何来源产出候选，扫描无效：\n  - ${failures.map((f) => `${f.source_id}: ${f.error}`).join('\n  - ') || '未知错误'}`,
    );
  }
  const board: CandidateBoard = {
    schema_version: '1.2.0',
    scan_id: scanId,
    retrieved_at: retrievedAt,
    merge: 'all',
    sources: buildBoardSources(selected, groups, failures),
    candidates,
    note: '汇总全部来源额度内候选并按主体去重，不按全局数量截断；priority 只稳定登记与完全同条件排序，source_rank 保留原位。完整审阅后按 public_compare 比较选出一个；没有合格项时停止。',
  };
  const boardValidation = await validateArtifact('candidates', board);
  if (!boardValidation.ok) throw new Error(`scan/${scanId}/candidates.json 不符合契约：${boardValidation.errors.join('；')}`);
  candidatesPath = join(dir, 'candidates.json');
  await writeJson(candidatesPath, board);
  log.ok('scan', `候选板 ${candidates.length} 条（${new Set(candidates.map(c => c.kind)).size} 类主体） → candidates.json`);

  const digestPath = join(dir, 'sources.md');
  await writeText(digestPath, buildDigest(ledger, history.sources.length, candidates));

  const ok = entries.filter((entry) => entry.status === 'ok');
  return { scanId, dir, ledgerPath, digestPath, candidatesPath, ok, failures };
}

/** 只读复核当天未选题扫描；政策变化不修改候选或旧审阅，由 select 使用当前政策重新比较。 */
export async function verifyReusableScan(root: string, sources: SourcesFile, currentHistory: DeliveredHistory): Promise<CandidateBoard> {
  if (await pathExists(join(root, 'selection.json'))) throw new Error('扫描已有 selection.json，不覆盖旧选题；请新建扫描');
  const board = await readJson<CandidateBoard>(await inside(root, 'candidates.json'));
  const ledger = await readJson<ScanLedger>(await inside(root, 'sources.json'));
  await assertContract('candidates', board);
  await assertContract('scan', ledger);
  if (board.schema_version !== '1.2.0' || board.retrieved_at.slice(0, 10) !== new Date().toISOString().slice(0, 10)
    || ledger.scanned_at.slice(0, 10) !== board.retrieved_at.slice(0, 10) || ledger.scan_id !== board.scan_id) throw new Error('扫描不是当天完整候选板，请重新扫描');
  if (ledger.sources_config_hash !== manifestHash(sources)) throw new Error('发现来源配置已变或缺少绑定哈希，请重新扫描');
  const selected = orderedSources(sources.sources);
  const expectedIds = selected.map(source => source.id);
  if (manifestHash(ledger.scope.source_ids) !== manifestHash(expectedIds) || manifestHash(board.sources.map(source => source.source_id)) !== manifestHash(expectedIds)) throw new Error('扫描来源覆盖不完整');
  const groups: CandidateGroup[] = [];
  for (const source of selected) {
    const row = board.sources.find(item => item.source_id === source.id)!;
    const entry = ledger.sources.find(item => item.source_id === source.id);
    const failure = ledger.failures.find(item => item.source_id === source.id);
    if (row.url !== source.url || row.priority !== (source.priority ?? 100)) throw new Error(`来源配置不一致：${source.id}`);
    if (failure) {
      if (row.status !== 'failed' || row.items !== 0 || failure.url !== source.url) throw new Error(`来源失败记录不一致：${source.id}`);
      continue;
    }
    if (row.status !== 'ok' || entry?.status !== 'ok' || entry.url !== source.url || !entry.html_path || !entry.html_hash || !entry.text_path || !entry.content_hash || !entry.markdown_path) throw new Error(`来源缺少完整快照：${source.id}`);
    const htmlPath = await inside(root, entry.html_path);
    const textPath = await inside(root, entry.text_path);
    await inside(root, entry.markdown_path);
    if (await sha256File(htmlPath) !== entry.html_hash || await sha256File(textPath) !== entry.content_hash) throw new Error(`来源快照哈希不符：${source.id}`);
    const html = await readFile(htmlPath, 'utf8');
    const items = source.id === GITHUB_SOURCE ? rawFromTrending(parseTrending(html)) : parseSourceItems(source, html);
    if (entry.feed_items !== items.length || row.items !== items.length) throw new Error(`来源候选额度不完整：${source.id}`);
    groups.push({ source_id: source.id, priority: source.priority ?? 100, limit: source.limit ?? 10, items });
  }
  if (board.candidates.length === 0 || manifestHash(mergeCandidates(groups)) !== manifestHash(board.candidates)) throw new Error('候选板与来源快照不一致');
  const history = await readJson<DeliveredHistory>(await inside(root, 'delivered-history.json'));
  await assertContract('delivered_history', history);
  if (manifestHash(history.sources) !== manifestHash(currentHistory.sources)) throw new Error('已交付选题账本已变化，请重新扫描');
  if (await pathExists(join(root, 'screening.json'))) {
    const screening = await readJson<Screening>(await inside(root, 'screening.json'));
    await assertContract('screening', screening);
    if (screening.scan_id !== board.scan_id) throw new Error('审阅与候选板不属于同一扫描');
    for (const item of screening.items) for (const evidence of item.evidence) await evidenceText(root, evidence);
  }
  return board;
}

export async function reuseScan(scanId: string): Promise<CandidateBoard> {
  if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(scanId)) throw new Error('非法 scan_id');
  const root = await inside(at(), `scan/${scanId}`);
  const board = await verifyReusableScan(root, await loadSources(), await buildDeliveredHistory());
  if (board.scan_id !== scanId) throw new Error('候选板与扫描目录标识不符');
  return board;
}

/** 扫描摘要与快照索引。 */
const buildDigest = (ledger: ScanLedger, deliveredCount: number, candidates: Candidate[]): string => {
  const lines: string[] = [
    `# 扫描 ${ledger.scan_id}`,
    '',
    `- 抓取时间：${ledger.scanned_at}`,
    `- 层：${ledger.scope.layers.join(' / ')}`,
    `- 成功 ${ledger.sources.filter((s) => s.status === 'ok').length} / 跳过 ${ledger.sources.filter((s) => s.status === 'skipped').length} / 失败 ${ledger.failures.length}`,
    `- 候选：${candidates.length} 条（仓库 ${candidates.filter(c => c.kind === 'repo').length} / 网站 ${candidates.filter(c => c.kind === 'site').length} / App ${candidates.filter(c => c.kind === 'app').length}）`,
    '',
    `- 已交付选题账本：${deliveredCount} 条（delivered-history.json）`,
    '',
    '> 下一步运行 select；入选后采集主体官方资料。候选只是线索，不能直接当事实。',
  ];
  for (const entry of ledger.sources) {
    lines.push('', `## ${entry.name}（${entry.layer}）`, '', `- ${entry.url}`);
    if (entry.status === 'ok') {
      lines.push(
        `- 标题：${entry.title ?? '（无）'}`,
        `- 候选：${entry.feed_items ?? 0} 条`,
        `- 正文：${entry.text_chars ?? 0} 字 → \`${entry.text_path}\``,
      );
    } else {
      lines.push(`- 状态：${entry.status}（${entry.note}）`);
    }
  }
  lines.push('', '## 候选板（全量汇总去重，按来源登记）', '');
  for (const candidate of candidates) {
    lines.push(`${candidate.rank}. [${candidate.kind}] ${candidate.name} — ${candidate.url}（${candidate.subject_id}，${candidate.rank_basis}）`);
  }
  if (ledger.failures.length > 0) {
    lines.push('', '## 失败', '');
    for (const failure of ledger.failures) lines.push(`- ${failure.source_id}：${failure.error}`);
  }
  return `${lines.join('\n')}\n`;
};
