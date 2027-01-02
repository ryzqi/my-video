import type { Platform } from '../../schema/src/index.ts';
import { workMetricLabels } from '../../schema/src/platform.ts';
import { SEARCH_MARKER } from './ego-runner.ts';

type PageKind = 'overview' | 'works' | 'search';
interface Target { platform: Platform; kind: PageKind; url: string; waiting: boolean; previous?: string; workLabels: string[] }
const creators = {
  douyin: { overview: 'https://creator.douyin.com/creator-micro/home', works: 'https://creator.douyin.com/creator-micro/content/manage' },
  xiaohongshu: { overview: 'https://creator.xiaohongshu.com/new/home', works: 'https://creator.xiaohongshu.com/statistics/data-analysis' },
};

// 整个函数在当前标签页运行。只返回可见的指定字段，页面地址、原始 DOM 和账号简介不出浏览器。
function inspectPage({ platform, kind, url, waiting, previous, workLabels }: Target) {
  const expected = new URL(url);
  const text = document.body?.innerText ?? '';
  const lines = (s: string) => s.split(/\n+/u).map(v => v.trim()).filter(Boolean);
  const clean = (s: string | undefined, limit = 160) => (s ?? '').replace(/\s+/gu, ' ').trim().slice(0, limit);
  const content = (el: Element | null | undefined) => el instanceof HTMLElement ? el.innerText : '';
  const number = (s: string) => /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[万亿%秒s]?$/u.test(s) ? s : '';
  const value = (label: string, s: string) => number(s) ? [{ label, value: s }] : [];
  const dy = platform === 'douyin';
  if (/^\/(?:login|passport|captcha|verify)(?:\/|$)/u.test(location.pathname)
    || /扫码登录|请先登录|登录后(?:继续|搜索|查看)|手机号登录|拖动滑块|完成验证|安全验证|人机验证|请输入验证码|验证后继续/u.test(text.slice(0, 1600))
    || [...document.querySelectorAll('iframe[src*="captcha"], iframe[src*="verifycenter"]')].some(el => {
      const bounds = el.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    })) return 'human';
  if (location.origin !== expected.origin || location.pathname !== expected.pathname) return false;
  if (kind === 'search') {
    if (!dy && new URL(location.href).searchParams.get('keyword') !== expected.searchParams.get('keyword')) return false;
    if (dy && new URL(location.href).searchParams.get('type') !== 'video') return false;
    const rows = [];
    const cards = document.querySelectorAll(dy ? 'a[href*="/video/"]' : 'section.note-item');
    for (const card of cards) {
      if (!(card instanceof HTMLElement) || !card.getClientRects().length) continue;
      const link = dy ? card : card.querySelector('a[href*="/explore/"]') ?? card.querySelector('a[href*="/search_result/"]');
      if (!(link instanceof HTMLAnchorElement) || link.origin !== expected.origin) continue;
      const path = dy ? link.pathname : link.pathname.replace(/^\/search_result\//u, '/explore/');
      if (!(dy ? /^\/video\/\d{12,22}$/u : /^\/explore\/[a-f0-9]{24}$/u).test(path)) continue;
      const parts = lines(card.innerText);
      const at = parts.findLastIndex(s => s.startsWith('@'));
      const duration = parts.findIndex(s => /^(?:\d+:)?\d{1,2}:\d{2}$/u.test(s));
      if (dy && (duration < 0 || at < duration + 2)) continue;
      const likes = number(dy ? parts[duration + 1] : content(card.querySelector('.like-wrapper .count')).trim());
      const title = clean(dy ? parts.slice(duration + 2, at).join(' ') : content(card.querySelector('.title')));
      const author = clean(dy ? parts[at].slice(1) : lines(content(card.querySelector('a.author')))[0], 80);
      if (title) rows.push({ title, author, likes, url: link.origin + path });
      if (rows.length >= 15) break;
    }
    if (rows.length) return rows;
    if (/暂无搜索结果|没有找到相关|未找到相关|没有搜到相关/u.test(text)) return [];
    return false;
  }
  if (kind === 'overview') {
    const totals = [];
    const metrics = [];
    let name: string;
    let period: string | undefined;
    if (dy) {
      const id = document.querySelector('[class*="unique_id-"]');
      if (!content(id).startsWith('抖音号')) return false;
      name = clean(content(id?.parentElement?.firstElementChild), 80);
      period = text.match(/统计周期：\s*(\d{4}\.\d{2}\.\d{2}-\d{4}\.\d{2}\.\d{2})/u)?.[1];
      const header = lines(text.split('智能创作')[0]);
      const stats = lines(text.split('账号总览')[1]?.split('收入变现')[0] ?? '');
      if (!stats.includes('近7日')) return false;
      for (const label of ['关注','粉丝指数','粉丝','获赞']) {
        const i = header.lastIndexOf(label);
        if (i >= 0) totals.push(...value(label, header[i+1]));
      }
      for (const label of ['播放量','主页访问量','作品点赞','作品分享','作品评论','净增粉丝']) {
        const i = stats.lastIndexOf(label);
        if (i >= 0) metrics.push(...value(label, stats[i+1]));
      }
    } else {
      const summary = document.querySelector('.relation-link')?.parentElement;
      name = clean(content(summary?.previousElementSibling), 80);
      period = text.match(/统计周期\s*(\d{2}-\d{2} 至 \d{2}-\d{2})/u)?.[1];
      const header = lines(content(summary));
      for (const label of ['关注数','粉丝数','获赞与收藏']) {
        const i = header.indexOf(label);
        if (i > 0) totals.push(...value(label, header[i-1]));
      }
      for (const el of document.querySelectorAll('.grouped-note-data-grid .creator-block')) {
        const [label, raw] = lines(content(el));
        if (label && raw) metrics.push(...value(label, raw));
      }
    }
    if (!name || !period || !totals.length || !metrics.length || (waiting && metrics.length < 5)) return false;
    return { name, period, totals, metrics };
  }
  const works = [];
  if (dy) {
    const cards = document.querySelectorAll('[class*="creator-work-card-"]');
    for (const card of cards) {
      if (/私密|仅自己可见|未发布|审核中|未通过/u.test(content(card))) continue;
      const title = clean(content(card.querySelector('[class*="creator-work-card__heading-"]')));
      const published = content(card.querySelector('[class*="creator-work-card__publish-"]')).match(/\d{4}年\d{2}月\d{2}日 \d{2}:\d{2}/u)?.[0];
      const metrics = [];
      const fields = lines(content(card.querySelector('[class*="creator-work-card__metrics-"]')));
      for (let i = 0; i < fields.length - 1; i++) {
        if (workLabels.includes(fields[i])) metrics.push(...value(fields[i], fields[i+1]));
      }
      if (title && published && metrics.length) works.push({ title, published, metrics });
      if (works.length === 100) break;
    }
    if (!works.length && (/作品\s*\(0\)/u.test(text) || (cards.length && [...cards].every(c => /私密|仅自己可见/u.test(content(c)))))) return [];
  } else {
    const table = [...document.querySelectorAll('table')].find(t => t.rows[0]?.innerText.includes('笔记基础信息'));
    if (!table) return false;
    const labels = [...table.rows[0].cells].map(c => clean(c.innerText));
    if (labels[0] !== '笔记基础信息' || !labels.some(label => workLabels.includes(label))) return false;
    for (const row of [...table.rows].slice(1,101)) {
      const cells = [...row.cells].map(c => c.innerText.trim());
      if (cells.length !== labels.length || /私密|仅自己可见|未发布|审核中|未通过/u.test(cells[0])) continue;
      const match = /发布于(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/u.exec(cells[0]);
      if (!match) continue;
      const title = clean(cells[0].slice(0,match.index));
      const metrics = labels.flatMap((label, i) => workLabels.includes(label) && labels.indexOf(label) === i ? value(label, cells[i]) : []);
      if (title && metrics.length) works.push({ title, published: match[1], metrics });
    }
    if (!works.length && /暂无数据|共 0 条/u.test(table.parentElement?.innerText ?? '')) return [];
  }
  return works.length && JSON.stringify(works) !== previous ? works : false;
}

export function siteSearchUrl(platform: Platform, query: string) {
  return platform === 'douyin'
    ? 'https://www.douyin.com/search/' + encodeURIComponent(query) + '?type=video'
    : 'https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(query) + '&source=web_search_result_notes';
}
export function platformScript(space: string, entry: 'createTaskSpace' | 'useTaskSpace' | 'takeOverTaskSpace', platform: Platform, kind: PageKind, query: string, inspectFirst = false) {
  const url = kind !== 'search' ? creators[platform][kind] : siteSearchUrl(platform, query);
  return ['const task = await ' + entry + '(' + JSON.stringify(space) + ');',
    "const page = task.page('p1');", entry === 'useTaskSpace' ? '' : 'await page.snapshot();',
    'const inspect = ' + inspectPage.toString() + ';',
    'const target = ' + JSON.stringify({ platform, kind, url, workLabels: workMetricLabels(platform) }) + ';',
    // ego lite 等待子资源超时后，已提交的页面仍可能有完整数据。在原页检查，不重复导航。
    'let loadTimeout;',
    'const navigate = async () => {',
    '  try { await page.goto(target.url); }',
    '  catch (error) {',
    '    if (error?.name !== "PageNavigationTimeoutError" || !error.message.includes("navigation committed at")) throw error;',
    '    loadTimeout = error;',
    '  }',
    '};',
    entry === 'takeOverTaskSpace' || inspectFirst ? 'if (!await page.evaluate(inspect, target)) await navigate();' : 'await navigate();',
    'await page.waitForFunction(inspect, {...target, waiting:true}, {timeout: target.kind === "search" ? 18000 : 12000}).catch(() => false);',
    "let result = await page.evaluate(inspect, target) || 'unrecognized';",
    "if (loadTimeout && result === 'unrecognized') throw loadTimeout;",
    "if (target.kind === 'works' && Array.isArray(result)) {",
    '  const found = new Map(result.map(row => [row.title + row.published, row]));',
    '  for (let index = 1; index < 20 && found.size < 300; index++) {',
    '    const next = await page.evaluate(() => {',
    '      const selector = "button, a, [role=button], li.ant-pagination-next, li.semi-page-item-next, .el-pagination .btn-next";',
    '      const matches = [...document.querySelectorAll(selector)];',
    '      const index = matches.findIndex(el => {',
    '        const name = (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim();',
    '        return (/^(下一页|下页|Next|Next Page)$/i.test(name) || el.matches("li.ant-pagination-next, li.semi-page-item-next, .el-pagination .btn-next"))',
    '          && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.hasAttribute("disabled") && el.getAttribute("aria-disabled") !== "true"',
    '          && !/disabled/.test(el.className) && !el.querySelector("button[disabled], [aria-disabled=true]");',
    '      });',
    '      return index >= 0 ? selector + " >> nth=" + index : null;',
    '    });',
    '    if (!next) break;',
    '    const previous = JSON.stringify(result);',
    '    await page.snapshot(); await page.click(next);',
    '    await page.waitForFunction(inspect, {...target, previous, waiting:true}, {timeout:12000}).catch(() => false);',
    '    const more = await page.evaluate(inspect, {...target, previous});',
    '    if (more === "human") { result = more; break; }',
    '    if (!Array.isArray(more)) break;',
    '    const count = found.size;',
    '    for (const row of more) if (found.size < 300) found.set(row.title + row.published, row);',
    '    if (found.size === count) break;',
    '    result = more;',
    '  }',
    '  if (result !== "human") result = [...found.values()];',
    '}',
    "if (result === 'human') await task.handOff();",
    'console.log(' + JSON.stringify(SEARCH_MARKER) + ' + JSON.stringify(result));',
  ].join('\n');
}
