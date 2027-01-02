import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { communityPostIdentity, type CommunityPlatform } from '../../../src/life/community.ts';
import { lifeDeliveryDate, verifyLifeDelivery } from '../../../src/life/delivery.ts';
import type { Creator, Seed, SourceLink, StudioItem, StudioLibrary, Topic } from '../../schema/src/index.ts';
import { isRecord } from '../../schema/src/guards.ts';
import { inside } from './config.ts';
import { productionBlockers } from './production.ts';

const profiles: Record<CommunityPlatform, string> = {
  github: 'https://github.com/', v2ex: 'https://www.v2ex.com/member/', reddit: 'https://www.reddit.com/user/',
  'linux-do': 'https://linux.do/u/', 'hacker-news': 'https://news.ycombinator.com/user?id=', x: 'https://x.com/',
};
const ranks = { post: 0, peer: 1, evidence: 2, reference: 3, related: 4 };
const label = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 240) : '';
function publicUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')
    || /^(?:localhost|127\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(url.hostname)
    || /(?:^|&|\?)(?:token|api[_-]?key|signature|access_token|auth)=/i.test(url.search)) return;
  if (/^\/(?:search|html|s)(?:\/|$)/i.test(url.pathname) && ['q', 'wd', 'query', 'keyword'].some(key => url.searchParams.has(key))) return;
  return url;
}
function directories(root: string, path: string): string[] {
  if (!lstatSync(join(root, path), { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(inside(root, path), { withFileTypes: true }).filter(d => d.isDirectory() && !d.isSymbolicLink()).map(d => d.name);
}

function authorProfile(url: string, author: string): string {
  const thread = communityPostIdentity(url);
  const handle = author.replace(/^@/, '');
  return thread && /^[\w-][\w.-]{0,79}$/.test(handle) ? profiles[thread.platform] + encodeURIComponent(handle) : '';
}
const identity = (url: string) => communityPostIdentity(url)?.key ?? url;

// 补录仅限对公开署名的核对和新找到的同行参考，不修改原证据、选题排序或互动数据。
export function sourceDirectory(root: string) {
  const data = { attributions: new Map<string, SourceLink>(), peers: new Map<string, SourceLink[]>(), skipped: 0 };
  const path = '.workbench/studio-sources.json';
  const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
  if (!stat) return data;
  if (!stat.isFile() || stat.size > 2_000_000) return { ...data, skipped: 1 };
  let ledger: unknown;
  try { ledger = JSON.parse(readFileSync(inside(root, path), 'utf8')); }
  catch { return { ...data, skipped: 1 }; }
  if (!isRecord(ledger) || !Array.isArray(ledger.attributions) || !Array.isArray(ledger.peers)
    || typeof ledger.checkedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ledger.checkedOn)) return { ...data, skipped: 1 };
  const checkedOn = ledger.checkedOn;
  for (const [kind, rows] of [['post', ledger.attributions], ['related', ledger.peers]] as const) {
    for (const row of rows) {
      if (!isRecord(row)) { data.skipped++; continue; }
      const url = publicUrl(row.url);
      const author = label(row.author);
      const title = label(row.title);
      const topic = label(row.topicId);
      const profile = publicUrl(row.profile ?? (url && authorProfile(url.href, author)));
      if (!url || !profile || !author || !title || profile.hostname !== url.hostname || (kind === 'related' && !topic)) { data.skipped++; continue; }
      const link = { kind, url: url.href, profile: profile.href, author, title, checkedOn, site: row.site === true };
      if (kind === 'post') data.attributions.set(identity(url.href), link);
      else {
        const peers = data.peers.get(topic) ?? [];
        if (!peers.some(other => other.url === link.url)) peers.push(link);
        data.peers.set(topic, peers);
      }
    }
  }
  return data;
}

// 只提取已启用的检索词与公开作品地址，不把作者资料、发布数据或整库快照交给模型。
export function productionHints(root: string, seeds: Pick<Seed, 'enabled' | 'keywords' | 'excludeKeywords'>[]) {
  const words = (values: string[]) => [...new Set(values.map(label).filter(Boolean))].slice(0, 8);
  const channels = seeds.filter(seed => seed.enabled).slice(0, 10).map(seed => ({
    keywords: words(seed.keywords), excludeKeywords: words(seed.excludeKeywords),
  }));
  const peers = new Set<string>();
  for (const entries of sourceDirectory(root).peers.values()) for (const { url } of entries) {
    if (/^https:\/\/www\.(?:douyin\.com\/(?:note|video)\/\d+|xiaohongshu\.com\/explore\/[0-9a-f]+)$/.test(url)) peers.add(url);
  }
  return { channels, peers: [...peers].slice(0, 16) };
}

// 只核对本机今天的正式交付。历史来源、平台状态和待发布队列均不增加产出。
export async function dailyDeliveries(root: string, now = new Date()) {
  const date = lifeDeliveryDate(now);
  const daily = { date, verified: new Array<string>(), invalid: 0 };
  const ids = directories(root, join('output', date, '.life')).filter(id => !id.startsWith('.'));
  if (!ids.length) return daily;
  const output = inside(root, 'output');
  for (const id of ids) {
    try {
      const delivery = await verifyLifeDelivery(output, id, 'exported_not_published');
      if (delivery.directory === join(output, date) && delivery.paths['video/cover.jpg']) daily.verified.push(id);
      else daily.invalid++;
    } catch { daily.invalid++; }
  }
  return daily;
}

// 按原帖身份合并片段与评论锚点。仓库名不是发帖人。
export function readStudio(root: string, topics: Topic[], creators: Creator[],
  { autoDiscovery = false, douyinDraftEnabled = false }: Partial<Pick<StudioLibrary, 'autoDiscovery' | 'douyinDraftEnabled'>> = {}): Omit<StudioLibrary, 'daily'> {
  const items = new Map<string, StudioItem>();
  const indexes = new Map<StudioItem, Map<string, SourceLink>>();
  const directory = sourceDirectory(root);
  let skipped = directory.skipped;
  function add(row: unknown, date = '') {
    if (!isRecord(row)) return;
    const id = label(row.id);
    if (!id) return;
    const practice = isRecord(row.practice) ? row.practice : {};
    const item = items.get(id) ?? { id, title: '', subject: '', observed: '', date: '', links: [] };
    if (date || !item.title) item.title = label(row.topic) || item.title || label(row.task);
    item.subject ||= label(practice.subject);
    item.date ||= date;
    const links = indexes.get(item) ?? new Map<string, SourceLink>();
    indexes.set(item, links);
    items.set(id, item);
    function link(source: unknown, kind: SourceLink['kind']) {
      if (!isRecord(source) || source.platform === 'search') return;
      const url = publicUrl(source.url);
      if (!url) return;
      const observed = label(source.observed_at || source.accessed_at || source.first_observed_at).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(observed) && observed > item.observed) item.observed = observed;
      const key = identity(url.href);
      const previous = links.get(key);
      if (previous && ranks[previous.kind] < ranks[kind]) return;
      const attribution = directory.attributions.get(key);
      const author = label(source.author) || previous?.author || attribution?.author || '';
      const confirmed = attribution?.author === author ? attribution : undefined;
      const profile = confirmed?.profile || authorProfile(url.href, author);
      const title = label(source.source_title || source.title) || previous?.title || confirmed?.title || url.hostname.replace(/^www\./, '');
      links.set(key, { url: url.href, author, profile, title, kind, checkedOn: confirmed?.checkedOn, site: confirmed?.site });
    }
    link(practice.community ?? row.community ?? row.source, 'post');
    link(practice.peer, 'peer');
    for (const observation of Array.isArray(row.observations) ? row.observations : []) link(observation, 'evidence');
    for (const source of Array.isArray(row.sources) ? row.sources : []) link(source, 'reference');
    if (isRecord(row.verification)) link({ url: row.verification.result_url }, 'reference');
  }
  function scan(path: string, date = '') {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile() || stat.size > 2_000_000) { skipped++; return; }
    let data: unknown;
    try { data = JSON.parse(readFileSync(inside(root, path), 'utf8').replace(/^\uFEFF/, '')); }
    catch { skipped++; return; }
    if (!isRecord(data)) { skipped++; return; }
    if (Array.isArray(data.topics) || Array.isArray(data.leads)) {
      for (const records of [data.topics, data.leads]) if (Array.isArray(records)) for (const row of records) add(row);
    } else add(data, date);
  }
  for (const name of directories(root, 'input/life')) {
    for (const file of ['topics', 'leads', 'research', 'episode']) scan(join('input/life', name, file + '.json'));
  }
  for (const date of directories(root, 'output').filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort().reverse()) {
    const base = join('output', date, '.life');
    for (const name of directories(root, base)) {
      scan(join(base, name, 'selection.json'), date);
      scan(join(base, name, 'editorial.json'));
    }
  }
  for (const topic of topics) add({ id: 'db:' + topic.id, topic: topic.title, observations: [{ url: topic.evidenceUrl, observed_at: topic.createdAt }] });
  const sorted = [...items.values()].filter(item => item.title);
  for (const item of sorted) {
    const links = indexes.get(item)!;
    for (const peer of directory.peers.get(item.id) ?? []) if (!links.has(identity(peer.url))) links.set(identity(peer.url), peer);
    item.links = [...links.values()].sort((a, b) => ranks[a.kind] - ranks[b.kind]);
  }
  sorted.sort((a, b) => (b.date || b.observed).localeCompare(a.date || a.observed) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return {
    items: sorted, skipped, missing: productionBlockers(root), autoDiscovery, douyinDraftEnabled,
    creators: creators.filter(c => c.tier !== 'blocked' && publicUrl(c.profileUrl)).map(c => ({ author: c.nickname, profile: c.profileUrl })),
  };
}
