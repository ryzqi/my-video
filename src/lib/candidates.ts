/**
 * 候选板：把多个发现来源的条目归一成「主体」（仓库 / 网站 / App），汇总各来源全部额度内候选并去重。
 * 候选只说明「今天有什么值得看」，不构成事实；事实仍按入选主体单独采集。
 */

export type SubjectKind = 'repo' | 'site' | 'app';

/** 单个来源解析出来的一条线索；source_rank 是该来源内部的名次（1 起）。 */
export interface RawCandidate {
  name: string;
  url: string;
  description: string | null;
  source_rank: number;
  signals?: string[];
  /** 来源页标出的推广位（Featured / Sponsored）：照实保留，排到该来源末尾。 */
  promoted?: boolean;
  /** 来源页标出的收费方式原文（如 Free / Freemium / Free trial / Subscription）：只决定渠道内先看谁，不是免费证据。 */
  pricing_label?: string;
}

const PRICING_FREE = /^(?:free|freemium|open source)$/i;
const PRICING_PAID = /^(?:free trial|trial|subscription|paid|premium|contact for pricing|usage[- ]based|one[- ]time(?: payment)?)$/i;

/** 收费方式原文归档：free=免费或有免费档；paid=试用、订阅或付费（试用不等于免费）；认不出的返回 null。 */
export function classifyPricingLabel(label: string): 'free' | 'paid' | null {
  if (PRICING_FREE.test(label.trim())) return 'free';
  if (PRICING_PAID.test(label.trim())) return 'paid';
  return null;
}

export interface Candidate {
  rank: number;
  subject_id: string;
  kind: SubjectKind;
  name: string;
  url: string;
  description: string | null;
  source_id: string;
  source_rank: number;
  rank_basis: string;
  signals?: string[];
}

export interface BoardSource {
  source_id: string;
  name: string;
  url: string;
  priority: number;
  status: 'ok' | 'failed' | 'skipped';
  items: number;
  note?: string;
}

interface CandidateBoardBase {
  scan_id: string;
  retrieved_at: string;
  sources: BoardSource[];
  candidates: Candidate[];
  note: string;
}

/** 新扫描完整汇总；旧版结构仅用于复核已经保存的扫描。 */
export type CandidateBoard = CandidateBoardBase & (
  | { schema_version: '1.2.0'; merge: 'all' }
  | { schema_version: '1.1.0'; merge: 'round_robin'; max_candidates: number }
);

const APPLE_APP = /^https?:\/\/(?:www\.)?apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[^/?#]+\/)?id(\d+)/i;
const GOOGLE_APP = /^https?:\/\/(?:www\.)?play\.google\.com\/store\/apps\/details\?(?:[^#]*&)?id=([A-Za-z0-9_.]+)/i;
const GITHUB_REPO = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/;
/** 目录站的产品页没有独立域名可归并，用「目录 + 条目 slug」当主体，避免整个目录塌成同一个 site。 */
const DIRECTORY_PAGE = /^https?:\/\/(?:www\.)?(producthunt\.com|topai\.tools)\/(products|t)\/([A-Za-z0-9_-]+)/i;

/** 同一主体在上榜、交付账本、选题里用同一个 id：repo=owner/repo，app=app:apple:<id>，site=site:<域名>。 */
export function classifySubject(url: string): { kind: SubjectKind; subject_id: string } {
  const repo = GITHUB_REPO.exec(url);
  if (repo) return { kind: 'repo', subject_id: `${repo[1]}/${repo[2]}` };
  const apple = APPLE_APP.exec(url);
  if (apple) return { kind: 'app', subject_id: `app:apple:${apple[1]}` };
  const google = GOOGLE_APP.exec(url);
  if (google) return { kind: 'app', subject_id: `app:google:${google[1]}` };
  const directory = DIRECTORY_PAGE.exec(url);
  if (directory) {
    // 目录页保留完整路径（host/分类/slug），否则不同分类下的同名 slug 会撞成一个主体。
    const path = `${directory[2]!.toLowerCase()}/${directory[3]!.toLowerCase()}`;
    return { kind: 'site', subject_id: `site:${directory[1]!.toLowerCase()}/${path}` };
  }
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error(`候选 URL 无效：${url}`);
  }
  if (!host) throw new Error(`候选 URL 缺少域名：${url}`);
  return { kind: 'site', subject_id: `site:${host.replace(/^www\./, '')}` };
}

export interface CandidateGroup {
  source_id: string;
  priority: number;
  limit: number;
  items: RawCandidate[];
}

const pricingOrder = (label: string | undefined): number => {
  const kind = label ? classifyPricingLabel(label) : null;
  if (kind === 'free') return 0;
  if (kind === 'paid') return 2;
  return 1;
};

/**
 * 渠道内顺序：先按来源原位取前 limit 条，再把推广位放到末尾，标为试用/订阅/付费的排在免费与未标注之后；
 * 同档保持来源原顺序。source_rank 仍是来源原位。
 */
const channelOrder = (group: CandidateGroup): RawCandidate[] =>
  group.items
    .slice(0, group.limit)
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      Number(a.item.promoted === true) - Number(b.item.promoted === true)
      || pricingOrder(a.item.pricing_label) - pricingOrder(b.item.pricing_label)
      || a.index - b.index)
    .map(({ item }) => item);

/** 完整汇总各来源额度内候选，只按主体去重；priority 仅稳定登记顺序和完全同条件排序。 */
export function mergeCandidates(groups: CandidateGroup[]): Candidate[] {
  const ordered = [...groups]
    .sort((a, b) => a.priority - b.priority || a.source_id.localeCompare(b.source_id))
    .map((group) => ({ group, items: channelOrder(group) }));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const { group, items } of ordered) {
    for (const item of items) {
      const { kind, subject_id } = classifySubject(item.url);
      const key = subject_id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        rank: out.length + 1,
        subject_id,
        kind,
        name: item.name,
        url: item.url,
        description: item.description,
        source_id: group.source_id,
        source_rank: item.source_rank,
        rank_basis: `${group.source_id} 第 ${item.source_rank} 位`,
        ...(item.signals && item.signals.length ? { signals: item.signals } : {}),
      });
    }
  }
  return out;
}
