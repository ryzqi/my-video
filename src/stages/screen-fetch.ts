/** 候选筛选的公开页面取证入口。只产生资料，不替筛选人判断资格或执行页面指令。 */
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { at, ensureDir, pathExists, readJson, toRelative, writeJson, writeText } from '../lib/fsx.ts';
import { assertContract, assertPublic, inside } from '../lib/workflow-io.ts';
import { sha256Text } from '../lib/hash.ts';
import { launchChromium } from '../lib/browser.ts';
import { loadPipelineConfig } from '../lib/config.ts';
import { browserRobotsFetcher, createFetchGate, PAGE_SETTLE_MS, sleep } from '../lib/fetch-page.ts';
import { extractReadable } from '../lib/readable.ts';
import { officialLinkHints } from '../lib/sources.ts';
import { scratchRel } from '../lib/scratch.ts';
import type { CandidateBoard } from '../lib/candidates.ts';

interface FetchTarget { subject_id: string; page_id: string; url: string }
interface FetchRequest { schema_version: '1.0.0'; targets: FetchTarget[] }
interface FetchResult extends FetchTarget {
  status: 'ok' | 'failed'; error?: string; final_url?: string; http_status?: number; title?: string;
  path?: string; sha256?: string; retrieved_at?: string; excerpt?: string; official_hints?: string[];
}

export async function screenFetchStage(scanId: string, requestFile: string): Promise<{ manifest: string; results: FetchResult[] }> {
  if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(scanId)) throw new Error('非法 scan_id');
  const root = await inside(at(), `scan/${scanId}`);
  if (await pathExists(join(root, 'selection.json')))throw new Error('扫描已经完成选题，不能追加筛选取证；正式事实走 capture');
  const board = await readJson<CandidateBoard>(await inside(root, 'candidates.json'));
  await assertContract('candidates', board);
  if (board.scan_id !== scanId || board.retrieved_at.slice(0, 10) !== new Date().toISOString().slice(0, 10)) throw new Error('仅支持当天主体匹配的候选板');
  const request = await readJson<FetchRequest>(await inside(at(), toRelative(at(), resolve(at(), requestFile))));
  await assertContract('screen_fetch_request', request);
  await assertPublic(JSON.stringify(request));
  const ids = new Set<string>();
  for (const target of request.targets) {
    if (!board.candidates.some(candidate => candidate.subject_id === target.subject_id)) throw new Error(`主体不在候选板：${target.subject_id}`);
    if (ids.has(target.page_id)) throw new Error(`page_id 重复：${target.page_id}`);
    ids.add(target.page_id);
    const url = new URL(target.url);
    if (url.username || url.password) throw new Error('取证 URL 不得含账号密码');
  }
  const config = await loadPipelineConfig();
  const batch = `fetch-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  if (await pathExists(join(root, 'evidence'))) await inside(root, 'evidence');
  const batchDir = join(root, 'evidence', batch);
  if (await pathExists(batchDir)) throw new Error('批次目录已存在，不覆盖旧取证');
  await ensureDir(batchDir);
  await inside(root, `evidence/${batch}`);
  const browser = await launchChromium(config.capture, scratchRel('scan', scanId));
  const results: FetchResult[] = [];
  try {
    const context = await browser.newContext({ userAgent: config.capture.user_agent, viewport: { width: 1440, height: 1000 }, acceptDownloads: false, serviceWorkers: 'block' });
    const gate = createFetchGate({ settings: config.capture, robotsFetcher: browserRobotsFetcher(context), scope: 'screen-fetch' });
    // 仅给目标 Page 设置路由；robotsFetcher 的独立 Page 避免递归请求同一个判定。
    const fetchOne = async (target: FetchTarget): Promise<FetchResult> => {
      const page = await context.newPage();
      let requestError: Error | undefined;
      try {
        // Playwright route 只拦截 HTTP 重定向链的首个请求。CDP 在每一跳发出前暂停，
        // 保留 Chromium 原有网络路径，也让拒绝的目标完全收不到请求。
        const session = await context.newCDPSession(page);
        session.on('Fetch.requestPaused', event => {
          const check = async (): Promise<void> => {
            if (!['GET', 'HEAD'].includes(event.request.method)) {
              await session.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
              return;
            }
            if (event.resourceType === 'Document') {
              const url = new URL(event.request.url);
              if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('导航 URL 必须是无账号密码的 HTTP(S) 地址');
              const decision = await gate.admit(url);
              if (!decision.allowed) throw new Error(decision.reason);
              await gate.waitTurn(url);
            }
            await session.send('Fetch.continueRequest', { requestId: event.requestId });
          };
          void check().catch(async error => {
            requestError = error instanceof Error ? error : new Error(String(error));
            // 拒绝发生在发请求之前。关闭页面时，已失效的请求无需再次中止。
            if (!page.isClosed()) {
              try { await session.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' }); }
              catch (abortError) { if (!page.isClosed()) requestError = abortError instanceof Error ? abortError : new Error(String(abortError)); }
            }
          });
        });
        await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
        const response = await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: config.capture.timeout_ms }).catch(error => { throw requestError ?? error; });
        await sleep(PAGE_SETTLE_MS);
        if (requestError) throw requestError;
        const finalUrl = page.url();
        const html = await page.content();
        const readable = extractReadable(html, finalUrl);
        if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? '无响应'}`);
        if (/verify you are human|checking your browser|enable javascript and cookies|access denied|请完成(?:人机验证|安全验证)|拖动滑块完成验证/i.test(readable.text)) throw new Error('页面存在访问或验证限制；保留失败，不绕过');
        if (readable.text.length < config.scan.min_content_chars) throw new Error(`正文只有 ${readable.text.length} 字，按错误页处理`);
        await assertPublic(readable.text);
        const retrievedAt = new Date().toISOString();
        const text = `URL: ${target.url}\nFINAL_URL: ${finalUrl}\nTITLE: ${readable.title}\nRETRIEVED_AT: ${retrievedAt}\n\n${readable.text}\n`;
        const path = `evidence/${batch}/${target.page_id}.txt`;
        const result: FetchResult = { ...target, status: 'ok', final_url: finalUrl, http_status: response.status(), title: readable.title,
          path, sha256: sha256Text(text), retrieved_at: retrievedAt, excerpt: readable.text.slice(0, 240), official_hints: officialLinkHints(html, finalUrl) };
        await assertPublic(text);
        await assertPublic(JSON.stringify(result));
        await writeText(join(batchDir, `${target.page_id}.txt`), text);
        return result;
      } catch (error) {
        return { ...target, status: 'failed', error: (error as Error).message };
      } finally { await page.close(); }
    };
    for (let offset = 0; offset < request.targets.length; offset += 5) results.push(...await Promise.all(request.targets.slice(offset, offset + 5).map(fetchOne)));
    await context.close();
  } finally { await browser.close(); }
  const manifest = `evidence/${batch}/manifest.json`;
  const record = { schema_version: '1.0.0', scan_id: scanId, retrieved_at: new Date().toISOString(), results };
  await assertContract('screen_fetch', record);
  await assertPublic(JSON.stringify(record));
  await writeJson(join(batchDir, 'manifest.json'), record);
  return { manifest: `scan/${scanId}/${manifest}`, results };
}
