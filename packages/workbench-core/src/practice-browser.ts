import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { practicePlan } from '../../schema/src/guards.ts';
import { isSitePage } from '../../schema/src/platform.ts';
import { completedSearchPages, type PracticeCheckpoint } from '../../schema/src/index.ts';
import { platformScript } from './platform-browser.ts';
import { EgoReceiptError, SEARCH_MARKER as marker } from './ego-runner.ts';

export interface SearchBatch {
  // 按任务交替读取抖音、小红书。只保留实际读完的连续页，不能把异常页计作空结果。
  checkpoint?: Omit<PracticeCheckpoint, 'candidates'>;
  completedPairs?: number;
  unreadPages?: number[];
  pages: { slot?: number; rows: unknown[]; capturedAt: string }[];
  finish: 'closed' | 'handed_off' | 'interrupted';
}

// 只把核准的检索词作为数据传给固定脚本；没有动态代码、页面点击、读取登录状态或原站接口。
function douyinIndexScript(name: string, query: string, entry: 'createTaskSpace' | 'useTaskSpace' | 'takeOverTaskSpace') {
  const restriction = 'site:www.douyin.com/video/';
  return `const task = await ${entry}(${JSON.stringify(name)});
const page = task.page('p1');
const q = ${JSON.stringify(restriction + ' ' + query)};
${entry === 'takeOverTaskSpace' ? 'await page.snapshot();' : "await page.goto('https://cn.bing.com/search?q=' + encodeURIComponent(q));"}
const result = await page.evaluate(expected => {
  if (/人机验证|安全验证|完成验证|请输入验证码|请先登录|登录后继续|扫码登录|captcha|verify (that )?you are|unusual traffic|one last step/i.test((document.body?.innerText || '').slice(0, 1200))
    || /(^|\\.)live\\.com$/.test(location.hostname)) return 'human';
  if (!['https://cn.bing.com', 'https://www.bing.com'].includes(location.origin) || location.pathname !== '/search'
    || new URL(location.href).searchParams.get('q') !== expected) return 'unrecognized';
  const links = [...document.querySelectorAll('li.b_algo h2 a')];
  if (!links.length) {
    if (document.querySelector('#b_results .b_no')) return [];
    // 必应有时只给出相关搜索，没有常规的无结果提示。它不是作品，也不应中断下一组词。
    const blocks = [...document.querySelectorAll('#b_results > li')];
    if (blocks.length && blocks.every(b => b.classList.contains('b_ans') && b.innerText.trim().startsWith('你可能喜欢的搜索'))) return [];
    return 'unrecognized';
  }
  const rows = links.filter(a => a.innerText && !a.username && !a.password && a.origin === 'https://www.douyin.com')
    .slice(0, 8).map(a => ({ url: a.origin + a.pathname, title: a.innerText.slice(0, 160), excerpt: (a.closest('li')?.querySelector('p')?.innerText || '').slice(0, 240) }));
  if (rows.length) return rows;
  // 必应可能忽略站点限定，正常列出其他网站。中转链接、空标题和异常地址仍不能据此判断为零条。
  const unrelated = links.every(a => a.innerText.trim() && ['https:', 'http:'].includes(a.protocol)
    && a.host === a.hostname && !a.username && !a.password && a.hostname.includes('.')
    && !/(^|\\.)bing\\.com$/i.test(a.hostname));
  return unrelated ? [] : 'unrecognized';
}, q);
if (result === 'human') await task.handOff();
console.log('${marker}' + JSON.stringify(result));`;
}

export type SearchProgress = SearchBatch & { checkpoint: Omit<PracticeCheckpoint, 'candidates'> };

// 中断后仅恢复同一任务。浏览器确已关闭时，按原名恢复未完成的检索，不接管用户页面。
function retryScript(script: string, name: string, closing: boolean) {
  const literal = JSON.stringify(name);
  const open = 'const task = await useTaskSpace(' + literal + ');';
  const check = 'const entry = (await listTaskSpaces()).find(s => s.name === ' + literal + ');';
  if (closing) return [check, "if (!entry) console.log('" + marker + "' + JSON.stringify('closed'));", 'else {', script, '}'].join('\n');
  return script.replace(open, check + '\nconst task = entry ? await useTaskSpace(' + literal + ') : await createTaskSpace(' + literal + ');');
}

export async function searchBoth(queries: string[], run: (input: string) => Promise<unknown>, pause = () => delay(5000),
  options: { checkpoint?: PracticeCheckpoint; onProgress?: (progress: SearchProgress) => void } = {}): Promise<SearchBatch> {
  if (!practicePlan(queries)) throw new Error('检索词不符合单轮限制。');
  const cursor = options.checkpoint;
  const name = cursor?.space ?? '工作台公开检索 ' + randomUUID().slice(0, 8);
  const pages: SearchBatch['pages'] = [];
  const unreadPages: number[] = [];
  const start = cursor?.next ?? 0;
  let siteRead = cursor?.siteRead ?? false;
  let next = start;
  const end = queries.length * 3;
  const progress = () => ({ pages, completedPairs: completedSearchPages(next), ...(unreadPages.length ? { unreadPages } : {}) });
  while (next <= end) {
    const index = next % 3 === 1;
    const checkpoint = { space: name, next, siteRead: index && siteRead };
    const interrupted = (failure: NonNullable<PracticeCheckpoint['failure']>): SearchProgress =>
      ({ ...progress(), finish: 'interrupted', checkpoint: { ...checkpoint, failure } });
    const closing = next === end;
    const query = queries[Math.floor(next / 3)];
    const platform = next % 3 === 2 ? 'xiaohongshu' : 'douyin';
    const retry = next === start && !!cursor?.failure;
    const entry = next !== start ? 'useTaskSpace' : !cursor ? 'createTaskSpace' : retry ? 'useTaskSpace' : 'takeOverTaskSpace';
    const script = closing ? `const task = await useTaskSpace(${JSON.stringify(name)});
await task.finish({ keep: [] });
console.log('${marker}' + JSON.stringify('closed'));`
      : index ? douyinIndexScript(name, query, entry) : platformScript(name, entry, platform, 'search', query, retry);
    // 人工接管时若进程崩溃，保留原交接记录。落盘失败须直接报告，不能被浏览器异常吞掉。
    if (entry !== 'takeOverTaskSpace') options.onProgress?.(interrupted('interrupted'));
    if (!closing && next !== start) await pause();
    let response: unknown;
    try { response = await run(retry ? retryScript(script, name, closing) : script); }
    catch (error) { return interrupted(error instanceof EgoReceiptError ? error.reason : 'interrupted'); }
    if (closing) return response === 'closed' ? { ...progress(), finish: 'closed' } : interrupted('receipt');
    if (response === 'human') return { ...progress(), finish: 'handed_off', checkpoint };
    const page = { slot: completedSearchPages(next), capturedAt: new Date().toISOString() };
    if (index) {
      if (response === 'unrecognized' && siteRead) unreadPages.push(next);
      else {
        if (!Array.isArray(response) || response.length > 8) return interrupted('unrecognized');
        if (!siteRead) unreadPages.push(next - 1);
        pages.push({ ...page, rows: response });
      }
    } else {
      if (isSitePage(response, platform)) {
        const rows = response.map(({ url, title, likes }) => ({ url, title, likes,
          excerpt: likes ? '站内检索可见点赞：' + likes + '，待核原作。' : '站内检索未显示点赞数，待核原作。' }));
        pages.push({ ...page, rows });
        if (platform === 'douyin' && rows.length) next++;
      } else if (response !== 'unrecognized' || platform !== 'douyin') return interrupted('unrecognized');
      siteRead = response !== 'unrecognized';
    }
    next++;
  }
  throw new Error('检索游标无效。');
}
