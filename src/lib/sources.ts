/**
 * 发现来源的解析器：每个来源只负责把页面/源/JSON 变成候选线索。
 * 解析失败一律报错（由 scan 记进 failures），不猜字段、不补空位。
 */
import { JSDOM } from 'jsdom';
import type { SourceEntry } from './config.ts';
import type { RawCandidate } from './candidates.ts';

const clean = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length ? text : null;
};

const stripTags = (html: string): string =>
  html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');

const clip = (text: string | null, max = 240): string | null => {
  if (!text) return null;
  const value = clean(text);
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

/** 从公开 feed/页面的明确官网标签与产品元数据提取线索，不跳转目录中介、不改变候选主体。 */
export function officialLinkHints(html: string, base: string): string[] {
  const doc = new JSDOM(html, { url: base }).window.document;
  const hints = new Set<string>();
  const add = (value: string): void => {
    let url: URL;
    try { url = new URL(value, base); } catch { return; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (/^(?:producthunt\.com|topai\.tools|twitter\.com|x\.com|facebook\.com|linkedin\.com|youtube\.com)$/.test(host)) return;
    if ([...url.searchParams.keys()].some(key => /^(?:token|access_token|aff(?:iliate)?(?:_id)?)$/i.test(key))) return;
    hints.add(stripTracking(url.toString()));
  };
  for (const anchor of doc.querySelectorAll('a[href]')) {
    const label = clean(anchor.getAttribute('aria-label') ?? anchor.textContent)?.replace(/[→↗]/g, '').trim();
    if (label && /^(?:visit(?: website| site)?|website|homepage|official(?: website| site)?|官网|官方网站|link)$/i.test(label)) add(anchor.getAttribute('href')!);
  }
  for (const meta of doc.querySelectorAll('meta[property="product:website"],meta[name="website"]')) {
    if (meta.getAttribute('content')) add(meta.getAttribute('content')!);
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try { data = JSON.parse(script.textContent ?? ''); } catch { continue; }
    const nodes = Array.isArray(data) ? data : [data];
    for (const node of nodes) {
      if (node && typeof node === 'object' && '@type' in node && ['SoftwareApplication', 'WebApplication', 'Product'].includes(String(node['@type'])) && 'url' in node && typeof node.url === 'string') add(node.url);
    }
  }
  return [...hints];
}

/** Atom/RSS：只取标题、链接、摘要；顺序就是源给出的顺序，不重新按热度排。 */
export function parseFeedItems(xml: string): RawCandidate[] {
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  const doc = dom.window.document;
  const nodes = [...doc.querySelectorAll('entry'), ...doc.querySelectorAll('item')];
  const items: RawCandidate[] = [];
  for (const [index, node] of nodes.entries()) {
    const title = clean(node.querySelector('title')?.textContent ?? null);
    const linkNode = node.querySelector('link[rel="alternate"]') ?? node.querySelector('link');
    const href = clean(linkNode?.getAttribute('href') ?? linkNode?.textContent ?? null);
    if (!title || !href || !/^https?:\/\//.test(href)) continue;
    const summary = node.querySelector('content')?.textContent ?? node.querySelector('summary')?.textContent ?? node.querySelector('description')?.textContent ?? '';
    items.push({
      name: title,
      url: stripTracking(href),
      description: clip(stripTags(summary)),
      source_rank: index + 1,
      // 源的顺序不等于热度名次：Product Hunt Atom 按更新时间倒序，照实写进候选信号。
      signals: ['按来源给出顺序（最新在前），不是投票排名', ...officialLinkHints(summary, href).map(url => `官网线索（待核验）：${url}`)],
    });
  }
  if (items.length === 0) throw new Error('feed 中没有解析到任何条目');
  return items;
}

/** 去掉目录站的推广与统计参数，主体链接要干净。 */
const stripTracking = (url: string): string => {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(via|utm_\w+|ref|app_id)$/i.test(key)) parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url;
  }
};

/** 小众软件全文 RSS：每篇只取明确标识的产品入口，文章链接留作发现出处。 */
export function parseAppinnItems(xml: string): RawCandidate[] {
  const doc = new JSDOM(xml, { contentType: 'text/xml' }).window.document;
  const items: RawCandidate[] = [];
  for (const [index, node] of [...doc.querySelectorAll('item')].entries()) {
    const title = clean(node.querySelector('title')?.textContent);
    const article = clean(node.querySelector('link')?.textContent);
    const content = node.getElementsByTagNameNS('*', 'encoded')[0]?.textContent
      ?? node.querySelector('description')?.textContent ?? '';
    if (!title || !article || !/^https?:\/\//i.test(article)) continue;
    const body = new JSDOM(content).window.document;
    const links: { url: string; score: number }[] = [];
    for (const anchor of body.querySelectorAll('a[href]')) {
      let url: URL;
      try { url = new URL(anchor.getAttribute('href') ?? ''); } catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'appinn.com' || host.endsWith('.appinn.com') || host === 'appinn.net' || host.endsWith('.appinn.net')) continue;
      if ([...url.searchParams.keys()].some(key => /^(?:ap_id|aff(?:iliate)?(?:_id)?|cid|token)$/i.test(key))) continue;
      const label = clean(anchor.textContent) ?? '';
      let score = 0;
      if (/^(?:官网|官方网站|官方地址|网站|homepage|website|official(?: website)?)[：:]?$/i.test(label)) score = 4;
      else if (host === 'github.com' && /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname)
        && /^(?:github|开源(?:地址|仓库)|项目(?:地址|主页))$/i.test(label)) score = 3;
      else if ((host === 'apps.apple.com' && /\/id\d+/.test(url.pathname))
        || (host === 'play.google.com' && url.pathname === '/store/apps/details' && url.searchParams.has('id'))) score = 2;
      else if (label.replace(/^https?:\/\//i, '').replace(/\/$/, '') === `${url.host}${url.pathname}`.replace(/\/$/, '') && !url.search) score = 1;
      if (score) links.push({ url: stripTracking(url.toString()), score });
    }
    links.sort((a, b) => b.score - a.score);
    const product = links[0];
    if (!product) continue;
    body.querySelectorAll('script,style').forEach(element => element.remove());
    items.push({
      name: title,
      url: product.url,
      description: clip(body.body.textContent),
      source_rank: index + 1,
      signals: ['按 RSS 文章顺序；产品外链待官方核验', `发现文章：${stripTracking(article)}`],
    });
  }
  if (items.length === 0) throw new Error('小众软件 feed 中没有解析到明确产品外链');
  return items;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** App Store 官方 RSS JSON：feed.results[] 的顺序就是榜单名次，坏条目不能改变后续原位。 */
export function parseAppStoreItems(body: string): RawCandidate[] {
  const payload: unknown = JSON.parse(body);
  if (!isRecord(payload) || !isRecord(payload.feed) || !Array.isArray(payload.feed.results)) {
    throw new Error('App Store 榜单 JSON 缺少 feed.results 数组');
  }
  const items: RawCandidate[] = [];
  for (const [index, entry] of payload.feed.results.entries()) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || typeof entry.url !== 'string') continue;
    const name = clean(entry.name);
    const url = clean(entry.url);
    if (!name || !url || !/^https?:\/\/apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[^/?#]+\/)?id\d+(?:[/?#]|$)/i.test(url)) continue;
    const genres = Array.isArray(entry.genres)
      ? entry.genres.filter(isRecord).flatMap(genre => typeof genre.name === 'string' ? [genre.name] : []) : [];
    const parts = [typeof entry.artistName === 'string' ? clean(entry.artistName) : null, genres.length ? genres.join(' / ') : null].filter(Boolean);
    items.push({
      name,
      url: stripTracking(url),
      description: clip(parts.join('｜')),
      source_rank: index + 1,
      ...(genres.length ? { signals: genres } : {}),
    });
  }
  if (items.length === 0) throw new Error('App Store 榜单 JSON 中没有解析到应用');
  return items;
}

/** 工具目录卡片：名称、官网外链、描述、定价徽标。置顶推广不剔除，只把定价与推广标记照实带出。 */
export function parseToolDirectoryItems(html: string): RawCandidate[] {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const items: RawCandidate[] = [];
  const seen = new Set<string>();
  for (const [index, card] of [...doc.querySelectorAll('.tool-card')].entries()) {
    const name = clean(card.querySelector('.h6 a')?.textContent ?? null);
    const external = card.querySelector('a[href^="http"][rel~="nofollow"]')?.getAttribute('href') ?? null;
    if (!name || !external) continue;
    const url = stripTracking(external);
    if (seen.has(url)) continue;
    seen.add(url);
    const price = clean(card.querySelector('.price-badge')?.textContent ?? null);
    // 推广位有三种真实写法：卡片 class、独立 featured/sponsored 容器、以及 badge 文本（Featured / Sponsored）。
    const promoted = /featured|sponsored/i.test(card.className)
      || card.querySelector('[class*="featured"],[class*="sponsored"]') !== null
      || /featured|sponsored/i.test(card.querySelector('.badge')?.textContent ?? '');
    const signals = [price ? `定价：${price}` : null, promoted ? '目录置顶推广' : null].filter((s): s is string => Boolean(s));
    items.push({
      name,
      url,
      description: clip(card.querySelector('.card-desc-clamp')?.textContent ?? null),
      source_rank: index + 1,
      promoted,
      ...(price ? { pricing_label: price } : {}),
      ...(signals.length ? { signals } : {}),
    });
  }
  if (items.length === 0) throw new Error('工具目录页面中没有解析到工具卡片');
  return items;
}

/** 显式选择来源解析器；GitHub Trending 的额外原榜存证由 scan 完成。 */
export function parseSourceItems(source: SourceEntry, body: string): RawCandidate[] {
  switch (source.parser) {
    case 'feed': return parseFeedItems(body);
    case 'appinn-feed': return parseAppinnItems(body);
    case 'appstore': return parseAppStoreItems(body);
    case 'topai': return parseToolDirectoryItems(body);
    case 'github-trending': throw new Error('GitHub Trending 必须由 scan 解析并保存原榜');
    default: throw new Error(`来源 ${source.id} 未登记有效解析器`);
  }
}
