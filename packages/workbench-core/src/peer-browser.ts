import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPeerEvidence, type PeerEvidence } from '../../schema/src/agent.ts';
import { isRecord, practiceQuery, practiceUrls } from '../../schema/src/guards.ts';
import type { PracticeLead } from '../../schema/src/index.ts';
import { inside, localDirectory } from './config.ts';
import { siteSearchUrl } from './platform-browser.ts';
import { SEARCH_MARKER } from './ego-runner.ts';
import { acquireJobLock } from './job-lock.ts';

// 只接收同一作品详情区内的可见文字。小红书从原关键词的笔记卡片进入，不复制地址参数。
function inspectPeer({ expected, search, selector, waitForLikes }: { expected: string; search?: string; selector?: string; waitForLikes?: boolean }) {
  const text = document.body?.innerText ?? '';
  if (/扫码登录|请先登录|登录后(?:继续|查看|搜索)|手机号登录|拖动滑块|完成验证|安全验证|人机验证|请输入验证码/u.test(text.slice(0, 1800))
    || /^\/(?:login|passport|captcha|verify)(?:\/|$)/u.test(location.pathname)
    || [...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="verifycenter"]')].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')) return 'human';
  const url = new URL(expected);
  if (location.origin !== url.origin) return false;
  const cardPath = url.pathname.replace('/explore/', '/search_result/');
  if (search && selector && location.pathname === '/search_result') {
    if (new URL(location.href).searchParams.get('keyword') !== new URL(search).searchParams.get('keyword')) return false;
    const matches = document.querySelectorAll(selector);
    const link = matches[0];
    return matches.length === 1 && link instanceof HTMLAnchorElement && link.origin === url.origin && link.pathname === cardPath
      && link.target !== '_blank' && link.getClientRects().length && link.innerText.trim() ? 'card' : false;
  }
  if (location.pathname !== url.pathname && location.pathname !== cardPath) return false;
  const dy = url.hostname === 'www.douyin.com';
  const scope = document.querySelector(dy ? '[data-e2e="video-detail"]' : '.note-detail-mask .note-container, .note-detail-mask .note-scroller, .note-container');
  if (!(scope instanceof HTMLElement) || !scope.getClientRects().length) return false;
  const visibleText = (el: Element | null | undefined) => el instanceof HTMLElement && el.getClientRects().length
    && getComputedStyle(el).visibility === 'visible' ? el.innerText.replace(/\s+/gu, ' ').trim() : '';
  const visible = (selector: string) => visibleText(scope.querySelector(selector));
  const caption = dy ? visible('[data-e2e="video-desc"]') || visible('[data-e2e="detail-video-info"] h1') : '';
  const title = (dy ? caption : visible('#detail-title')).slice(0, 160);
  const body = (dy ? caption : visible('#detail-desc')).slice(0, 6000);
  let likesText = visible(dy ? '[data-e2e="video-player-digg"]' : '.engage-bar .like-wrapper .count, .interact-container .like-wrapper .count');
  if (dy && !likesText) {
    // 新版把带语义标记的播放器按钮隐藏了。只在可见四项互动栏的首项与点赞标记一致时取数。
    const share = scope.querySelector('[data-e2e="detail-video-info"] [data-e2e="video-share-icon-container"]');
    const bar = share?.parentElement;
    if (bar?.children.length === 4 && bar.lastElementChild === share) {
      const count = visibleText(bar.firstElementChild);
      if (count && count === scope.querySelector('[data-e2e="video-player-digg"]')?.textContent?.trim()) likesText = count;
    }
  }
  if (waitForLikes && !/\d/u.test(likesText)) return false;
  return title && body ? { title, text: body, likesText } : false;
}
export function peerScript(space: string, entry: 'createTaskSpace' | 'useTaskSpace' | 'takeOverTaskSpace', lead: PracticeLead) {
  const { url, platform, query } = lead;
  if (!practiceUrls[platform].test(url) || !practiceQuery(query)) throw new Error('同行来源必须为已采集的两端原作地址和检索词。');
  const target = platform === 'douyin' ? { expected: url } : { expected: url, search: siteSearchUrl(platform, query),
    selector: 'section.note-item a.title[href*="/search_result/' + url.split('/').at(-1) + '"]' };
  return ['const task = await ' + entry + '(' + JSON.stringify(space) + ');', "const page = task.page('p1');",
    entry === 'useTaskSpace' ? '' : 'await page.snapshot();',
    'const target = ' + JSON.stringify(target) + ';',
    'const inspect = ' + inspectPeer.toString() + ';',
    entry === 'takeOverTaskSpace' ? 'let result = await page.evaluate(inspect, target);' : 'let result = false;',
    'if (!result) {',
    '  await page.goto(target.search || target.expected);',
    '  await page.waitForFunction(inspect, target, {timeout:12000}).catch(() => false);',
    '  result = await page.evaluate(inspect, target);',
    '}',
    "if (result === 'card') {",
    "  await page.snapshot({scope:'full_page'});",
    '  await page.click(target.selector);',
    '  const detail = {expected:target.expected};',
    '  await page.waitForFunction(inspect, detail, {timeout:12000}).catch(() => false);',
    '  result = await page.evaluate(inspect, detail);',
    '}',
    // 文案可能先于互动计数显示。缺失时仍只保留文字，不把“点赞”读成零。
    'if (result && typeof result === "object" && !/\\d/u.test(result.likesText)) {',
    '  await page.waitForFunction(inspect, {expected:target.expected, waitForLikes:true}, {timeout:3000}).catch(() => false);',
    '  result = await page.evaluate(inspect, {expected:target.expected});',
    '}',
    "if (result === 'human') await task.handOff();", 'console.log(' + JSON.stringify(SEARCH_MARKER) + ' + JSON.stringify(result));'].join('\n');
}
interface PeerTask { space: string; index: number; urls: string[]; items: PeerEvidence[]; human: boolean }
export async function readPeerPages(root: string, leads: PracticeLead[], run: (script: string) => Promise<unknown>) {
  const release = acquireJobLock(root);
  const file = join(localDirectory(root, '.workbench'), 'peer-reading.json');
  let task: PeerTask = { space: '同行拆解 ' + randomUUID().slice(0, 8), index: 0, urls: leads.map(l => l.url), items: [], human: false };
  const save = () => { const temp = file + '.tmp'; writeFileSync(temp, JSON.stringify(task), 'utf8'); renameSync(temp, file); };
  try {
    if (existsSync(file)) {
      const v: unknown = JSON.parse(readFileSync(inside(root, file), 'utf8'));
      if (!isRecord(v) || typeof v.space !== 'string' || !/^同行拆解 [a-f0-9]{8}$/u.test(v.space) || typeof v.index !== 'number' || !Number.isInteger(v.index)
        || v.index < 0 || v.index > leads.length || !Array.isArray(v.urls) || JSON.stringify(v.urls) !== JSON.stringify(task.urls)
        || !Array.isArray(v.items) || !v.items.every(isPeerEvidence) || typeof v.human !== 'boolean') throw new Error('上轮同行读取尚未核对，保留原任务。');
      task = { space: v.space, index: v.index, urls: task.urls, items: v.items, human: v.human };
    }
    while (task.index < leads.length) {
      const lead = leads[task.index];
      const entry = task.human ? 'takeOverTaskSpace' : task.index === 0 && !existsSync(file) ? 'createTaskSpace' : 'useTaskSpace';
      save();
      const result = await run(peerScript(task.space, entry, lead));
      if (result === 'human') { task.human = true; save(); return { items: task.items, needsHuman: true }; }
      task.human = false;
      if (isRecord(result) && typeof result.title === 'string' && typeof result.text === 'string' && typeof result.likesText === 'string') {
        const { metricNumber } = await import('./agent-metrics.ts');
        const evidence: PeerEvidence = { url: lead.url, platform: lead.platform, title: result.title, text: result.text, likes: metricNumber(result.likesText), capturedAt: new Date().toISOString(), basis: 'page_text' };
        if (!isPeerEvidence(evidence)) throw new Error('同行页面字段无效，未进行结构分析。');
        task.items = [...task.items.filter(p => p.url !== lead.url), evidence];
      }
      task.index++; save();
    }
    const closed = await run('const task = await useTaskSpace(' + JSON.stringify(task.space) + ');\nawait task.finish({keep:[]});\nconsole.log(' + JSON.stringify(SEARCH_MARKER) + ' + JSON.stringify("closed"));');
    if (closed !== 'closed') throw new Error('同行读取任务未正常结束，请检查浏览器后继续。');
    unlinkSync(inside(root, file));
    return { items: task.items, needsHuman: false };
  } finally { release(); }
}
