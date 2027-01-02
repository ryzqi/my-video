/** Versioned demand evidence and deterministic editorial shortlist. No network or side effects. */
import { COMMUNITY_PLATFORMS, communityPostIdentity } from './community.ts';
import { isIP } from 'node:net';
import { parseAll, parseGroups } from './records.ts';
import { SOLUTION_KINDS, solutionPlanProblems, type LifeSolution } from './solution.ts';
import { entryPlanProblems, type LifeEntryPlan } from './attention.ts';
import { PRACTICE_ROUTES, PRACTICE_CATEGORIES, communityProblems, practiceProblems, type Practice } from './practice.ts';
import { LIFE_PILLARS, LIFE_RISK_FACTORS, detectLifeRiskMarkers } from './editorial.ts';

export const LIFE_TOPIC_BOARD_VERSION = '7.0.0';
export const CONTENT_PILLARS = ['task', 'workflow', 'pitfall', 'discovery'] as const;
const CREATOR_RANKING = {
  order: ['eligible', 'community-original', 'evidence-level', 'score', 'clarity-and-visual', 'starter-access', 'distinct-contexts', 'demand', 'original-published-at', 'id'],
  weights: {demand:25, audience:20, utility:15, visual:15, differentiation:10, freshness:10, series:5},
  shortlist: '只在同等级同分且可展示性、上手门槛和情境分相同的组内优先不同任务和渠道。',
  score_role: '编辑排序参考，不能预测传播概率。付费、赞助和佣金不参与排序。',
} as const;
// Reproduce archived board rankings for migration only.
/** This is an editorial ordering policy, not a forecast of audience size or likes. */
export const LIFE_TOPIC_RANKING_POLICY = {
  order: ['eligible', 'community-original', 'clarity-and-visual', 'starter-access', 'distinct-contexts', 'optional-demand', 'original-published-at', 'id'],
  shortlist: '首选按完整顺序；后两席只在清晰度与展示性合计、上手门槛分、情境分相同时优先新任务，再看新渠道。没有配额。',
  score_role: 'score 只汇总可解释的输入，不是爆款概率，也不单独决定排序；补充需求不能压过更清楚、可展示的任务。',
} as const;
export const PILLARS = LIFE_PILLARS;
export type Pillar = typeof PILLARS[number];
export const OUTCOMES = {
  everyday: ['document-work', 'photo-media', 'study-work', 'daily-organization', 'digital-access'],
  wealth: ['net-income', 'income-stability', 'household-cashflow'],
  health: ['physical-function', 'recovery-and-rest', 'care-access'],
  children: ['learning-autonomy', 'learning-opportunity', 'child-routine'],
  society: ['care-distribution', 'access-and-fairness'],
} as const;
const PROOF_KINDS = ['documented-rule', 'recorded-contrast', 'observed-association'] as const;
const SCOPES = ['human-outcome', 'product-efficiency', 'single-purchase', 'generic-advice'] as const;
const PRESSURE = ['time-conflict', 'cash-risk', 'access-barrier', 'responsibility-shift', 'capacity-limit', 'incentive-mismatch'] as const;

const CHANNELS = ['douyin', 'xhs', 'weibo', 'bilibili', 'search', 'community', 'v2ex', 'douban', 'zhihu', 'baidu', 'kuaishou', 'wechat-channels', 'reporting', 'github', 'x', 'reddit', 'hacker-news', 'linux-do'] as const;
const STARTER_ACCESS = { ready: 2, guided: 1, specialist: 0 } as const;
type Start = keyof typeof STARTER_ACCESS;
const KINDS = ['board', 'search', 'comments', 'post', 'analytics', 'interview'] as const;
const PURPOSES = ['audience_case', 'reported_case', 'audience_intent', 'discovery'] as const;
const EDITORIAL_LANES = ['ai-practice', 'life-decision', 'basic-troubleshooting', 'generic-checklist', 'product-intro'] as const;
const AXES = ['money', 'time', 'effort', 'relationship', 'control', 'health', 'opportunity'] as const;
const FORMATS = ['calculation', 'scenario', 'diagram', 'checklist', 'demo'] as const;
const TRACKS = ['event', 'seasonal', 'evergreen'] as const;
const MAX_FACTS = 4;
export const BOARD_GUIDE = {
  content_pillar: CONTENT_PILLARS, format: FORMATS, track: TRACKS, lane: 'ai-practice',
  depth: { scope: 'human-outcome', outcome: OUTCOMES, pressure: PRESSURE, proof_kind: PROOF_KINDS },
  decision: { cost_axis: AXES, options: 2, fact_basis: [1, MAX_FACTS] },
  observations: { platform: CHANNELS, kind: KINDS, role: PURPOSES },
  evidence: '原帖、独立中文需求、竞品原作、官方依据分开记录。fact_basis 包含 explanation.fact_url。演示的输入和结果须摘自同一 finding。没有证据就留在候选池。',
} as const;
const TTL = { event: 48, seasonal: 168, evergreen: 2160 };
const HOUR_MS = 3_600_000;
const ANGLE_FIELDS = ['moment', 'tension', 'stakes', 'mechanism', 'counterpoint', 'actionable_step', 'first_frame', 'reveal'] as const;
type Dict = Record<string, unknown>;
const fail = (where: string): never => { throw new Error(`选题材料不符合约定：${where}`); };
const record = (value: unknown, name: string): Dict =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Dict : fail(`${name} 需要对象`);
const list = (value: unknown, min: number, max: number, name: string): unknown[] =>
  Array.isArray(value) && value.length >= min && value.length <= max ? value : fail(`${name} 需要 ${min}–${max} 项${Array.isArray(value) ? '，当前 ' + value.length + ' 项' : '的数组'}`);
const hasControlCharacter = (value: string): boolean => [...value].some(character => character.charCodeAt(0) < 0x20);
const str = (value: unknown, max: number, name: string): string =>
  typeof value === 'string' && value.trim() && value.length <= max && !hasControlCharacter(value) ? value.trim() : fail(`${name} 需要 1–${max} 字的单行文本`);
const pick = <T extends string>(value: unknown, choices: readonly T[], name: string): T =>
  choices.find(choice => choice === value) ?? fail(`${name} 仅支持 ${choices.join('、')}`);
const slug = (value: unknown, name: string): string => {
  const out = str(value, 64, name);
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(out) ? out : fail(`${name} 需要小写英文字母或数字，可用单个短横线分隔`);
};
const instant = (value: unknown, name: string): number => {
  const time = str(value, 40, name);
  const date = /^\d{4}-\d\d-\d\d/.exec(time)?.[0];
  if (!date || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(time)) return fail(name + " 需要有效 ISO 日期时间，须含秒及 Z 或时区偏移");
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(Date.parse(time)) && Number.isFinite(day.valueOf()) && day.toISOString().startsWith(date)
    ? Date.parse(time) : fail(name + " 需要有效 ISO 日期时间，须含秒及 Z 或时区偏移");
};
export const evidenceUrl = (value: unknown, name: string): string => {
  let url: URL;
  try { url = new URL(str(value, 2000, name)); } catch { return fail(name); }
  const host = url.hostname.replace(/\.$/, '');
  return url.protocol === 'https:' && !url.username && !url.password
    && host.includes('.') && !isIP(host) && !/[\[\]]/.test(host)
    && !/\.(?:local|localhost|internal|test|invalid|example)$/i.test(host)
    ? url.toString() : fail(name);
};
// Drop tracking parameters and normalize known aliases. The origin field handles syndication and unrecognized redirects.
export const lifeEvidenceKey = (value: string): string => {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/^(?:www\.|m\.|old\.)/, '').replace(/\.$/, '');
  const community = communityPostIdentity(value);
  if (community) return community.key;
  if (host === 'xiaohongshu.com') {
    const id = /^\/(?:explore|discovery\/item)\/([^/]+)/.exec(url.pathname)?.[1];
    if (id) return `xiaohongshu.com/note/${id}`;
  }
  if (host === 'bilibili.com') {
    const video = /^\/video\/(BV[a-zA-Z0-9]{10})(?:\/|$)/.exec(url.pathname)?.[1];
    const fromList = /^\/list\/\d+\/?$/.test(url.pathname) && url.searchParams.get('bvid');
    const id = video || fromList;
    if (id && /^BV[a-zA-Z0-9]{10}$/.test(id)) return `bilibili.com/video/${id}`;
  }
  const distinguishing = [...url.searchParams]
    .filter(([key]) => /^(?:q|query|keyword|search|id|oid|item_id|video_id|post_id)$/i.test(key))
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const suffix = distinguishing ? `?${distinguishing}` : '';
  return `${host}${url.pathname.replace(/\/+$/, '')}${suffix}`;
};
const normalize = (value: string) => value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
const point = (value: unknown, name: string): number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 3 ? Number(value) : fail(`${name} 需要 0–3 的整数`);
const substantive = (value: unknown, limit: number, name: string): string => {
  const out = str(value, limit, name);
  return normalize(out).length >= 8 ? out : fail(`${name}：写出具体内容，不能只填标签`);
};

type Signal = ReturnType<typeof signal>;
function signal(raw: unknown) {
  const e = record(raw, 'observation');
  const observed = instant(e.observed_at, 'observation.observed_at');
  const actual = instant(e.signal_at, 'observation.signal_at');
  if (actual > observed) fail('observation.signal_at 晚于实际观察时间');
  return {
    id: slug(e.id, 'observation.id'),
    origin: slug(e.origin, 'observation.origin'),
    market: pick(e.market, ['zh', 'global'] as const, 'observation.market'),
    platform: pick(e.platform, CHANNELS, 'observation.platform'),
    kind: pick(e.kind, KINDS, 'observation.kind'),
    role: pick(e.role, PURPOSES, 'observation.role'),
    locator: e.locator === undefined ? undefined : substantive(e.locator, 240, 'observation.locator'),
    consequence: e.consequence === undefined ? undefined : substantive(e.consequence, 200, 'observation.consequence'),
    provenance: pick(e.provenance, ['official', 'first_party', 'archive', 'original_reporting'] as const, 'observation.provenance'),
    intent: pick(e.intent, ['problem', 'decision', 'curiosity'] as const, 'observation.intent'),
    url: evidenceUrl(e.url, 'observation.url'),
    observed_at: new Date(observed).toISOString(),
    signal_at: new Date(actual).toISOString(),
    note: str(e.note, 300, 'observation.note'),
    window: substantive(e.window, 180, 'observation.window'),
    excerpt: substantive(e.excerpt, 280, 'observation.excerpt'),
  };
}
// Known trend dashboards and documentation pages cannot be promoted to individual cases.
const isReferencePage = (value: string): boolean => {
  const {hostname: host, pathname: path} = new URL(value);
  return (/^\/(?:trend|trending|hot|hotboard|rank)(?:\/|$)/iu.test(path) && !communityPostIdentity(value))
    || /^(?:trends\.google\.|support\.google\.com$|support\.apple\.com$)/u.test(host)
    || (/(?:^|\.)dell\.com$/u.test(host) && /\/support\/kbdoc(?:\/|$)/u.test(path))
    || (/(?:^|\.)usb\.org$/u.test(host) && /\/(?:document-library|sites\/default\/files)(?:\/|$)/u.test(path));
};
const caseSignal = (v: Signal): boolean => !isReferencePage(v.url) && v.intent !== 'curiosity' && Boolean(v.consequence)
  && ((v.role === 'audience_case' && v.platform !== 'reporting' && v.provenance === 'first_party'
    && (v.kind === 'post' || v.kind === 'comments'))
    || (v.role === 'reported_case' && v.platform === 'reporting' && v.provenance === 'original_reporting'
      && v.kind === 'interview' && Boolean(v.locator)));
const directDemand = (v: Signal): boolean => caseSignal(v) || (!isReferencePage(v.url) && v.role === 'audience_intent'
  && v.platform !== 'reporting' && (v.provenance === 'official' || v.provenance === 'first_party')
  && v.intent !== 'curiosity' && (v.kind === 'search' || v.kind === 'analytics'));
const demandWeight = (s: Signal): number => {
  if (caseSignal(s)) return 7;
  if (directDemand(s)) return s.intent === 'decision' ? 4 : 3;
  return 0;
};
// Different editorial organizations can corroborate; mirrors must retain the original origin in the research ledger.
const channelKey = (s: Signal): string => {
  if (s.platform === 'reporting') {
    const host = new URL(s.url).hostname.toLowerCase().replace(/^(?:www\.|m\.|mobile\.)/, '').replace(/\.$/, '');
    return `reporting:${host}`;
  }
  return communityPostIdentity(s.url)?.platform ?? s.platform;
};

// With at most sixteen inputs, try all one-to-three-signal combinations instead of trusting a greedy count.
function independentSignals(signals: Signal[], requiredCase?: string): Signal[] {
  const ordered = signals.toSorted((a, b) => {
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  }).map(s => ({ s, page: lifeEvidenceKey(s.url), excerpt: normalize(s.excerpt), channel: channelKey(s),
    required: s.id === requiredCase && caseSignal(s), weight: demandWeight(s) }));
  let best: Signal[] = [];
  let bestRank = -1;
  function tryGroup(index: number, selected: typeof ordered, weight: number): void {
    const rank = 200 * Number(selected.some(row => row.required)) + 20 * selected.length + weight;
    if (rank > bestRank) { bestRank = rank; best = selected.map(({ s }) => s); }
    if (selected.length === 3) return;
    for (let i = index; i < ordered.length; i++) {
      const candidate = ordered[i]!;
      if (selected.some(v => v.channel === candidate.channel || v.s.origin === candidate.s.origin
        || v.page === candidate.page || v.excerpt === candidate.excerpt)) continue;
      tryGroup(i + 1, [...selected, candidate], weight + candidate.weight);
    }
  }
  tryGroup(0, [], 0);
  return best;
}

type RankedTopic = {
  practice: Practice;
  score: number;
  selection_brief: {evidence_level?: string};
  score_parts: { clarity: number; visual: number; starter: number; breadth: number };
};
const visibility = (row: RankedTopic) => row.score_parts.clarity + row.score_parts.visual;

// Never sacrifice the strongest pick or force a source quota. Within the next
// comparable group, expose a different task before another take on the same one.
function variedShortlist<T extends RankedTopic>(ranked: T[]): T[] {
  const remaining = ranked.slice();
  const picks: T[] = [];
  const tasks = new Set<string>(), channels = new Set<string>();
  const task = (row: T) => normalize(row.practice.reach.search);
  const channel = ({ practice }: T) => {
    if (practice.community) return practice.community.platform;
    if (!practice.peer) return 'unknown';
    return communityPostIdentity(practice.peer.url)?.platform
      ?? new URL(practice.peer.url).hostname.replace(/^(?:www\.|m\.)/, '');
  };
  while (remaining.length && picks.length < 3) {
    const first = remaining[0]!;
    let best = first, variety = -1;
    for (const row of remaining) {
      if (first.selection_brief.evidence_level && (row.score !== first.score
        || row.selection_brief.evidence_level !== first.selection_brief.evidence_level)) break;
      if (visibility(row) !== visibility(first) || row.score_parts.starter !== first.score_parts.starter
        || row.score_parts.breadth !== first.score_parts.breadth) break;
      const value = (tasks.has(task(row)) ? 0 : 2) + (channels.has(channel(row)) ? 0 : 1);
      if (value > variety) { best = row; variety = value; }
      if (value === 3) break;
    }
    picks.push(best);
    tasks.add(task(best));
    channels.add(channel(best));
    remaining.splice(remaining.indexOf(best), 1);
  }
  return picks;
}

function communityRecord(rawCommunity:Dict) {
  return {
    platform: pick(rawCommunity.platform, COMMUNITY_PLATFORMS, 'practice.community.platform'),
    kind: pick(rawCommunity.kind, ['discovery', 'pitfall'] as const, 'practice.community.kind'),
    url: evidenceUrl(rawCommunity.url, 'practice.community.url'),
    author: str(rawCommunity.author, 100, 'practice.community.author'),
    origin: slug(rawCommunity.origin, 'practice.community.origin'),
    source_title: substantive(rawCommunity.source_title, 160, 'practice.community.source_title'),
    published_at: new Date(instant(rawCommunity.published_at, 'practice.community.published_at')).toISOString(),
    observed_at: new Date(instant(rawCommunity.observed_at, 'practice.community.observed_at')).toISOString(),
    condition: substantive(rawCommunity.condition, 240, 'practice.community.condition'),
    observation: substantive(rawCommunity.observation, 240, 'practice.community.observation'),
  };
}

function readDepth(row: Dict, pillar: Pillar) {
  const brief = record(row.depth, 'topic.depth');
  const argument = record(brief.explanation, 'depth.explanation');
  const explanation = {
    why: substantive(argument.why, 240, 'depth.explanation.why'),
    discriminator: substantive(argument.discriminator, 240, 'depth.explanation.discriminator'),
    lever: substantive(argument.lever, 240, 'depth.explanation.lever'),
    limit: substantive(argument.limit, 240, 'depth.explanation.limit'),
    proof_kind: pick(argument.proof_kind, PROOF_KINDS, 'depth.explanation.proof_kind'),
    fact_url: evidenceUrl(argument.fact_url, 'depth.explanation.fact_url'),
  };
  const depth = {
    scope: pick(brief.scope, SCOPES, 'depth.scope'),
    outcome: pick(brief.outcome, OUTCOMES[pillar], 'depth.outcome（须与栏目对应）'),
    pressure: pick(brief.pressure, PRESSURE, 'depth.pressure'),
    without_product: substantive(brief.without_product, 240, 'depth.without_product'),
    bearer: substantive(brief.bearer, 200, 'depth.bearer'),
    repeated_loss: substantive(brief.repeated_loss, 240, 'depth.repeated_loss'),
    boundary: substantive(brief.boundary, 240, 'depth.boundary'),
    explanation,
  };
  return depth;
}

function readEntry(row: Dict) {
  const packaging = record(row.entry, 'topic.entry');
  const douyin = record(packaging.douyin, 'entry.douyin');
  const xhs = record(packaging.xhs, 'entry.xhs');
  const entry: LifeEntryPlan = {
    douyin: {
      opening: substantive(douyin.opening, 40, 'entry.douyin.opening'),
      first_image: substantive(douyin.first_image, 180, 'entry.douyin.first_image'),
      early_payoff: substantive(douyin.early_payoff, 72, 'entry.douyin.early_payoff'),
    },
    xhs: {
      search_term: str(xhs.search_term, 20, 'entry.xhs.search_term'),
      cover: substantive(xhs.cover, 26, 'entry.xhs.cover'),
      page2_payoff: substantive(xhs.page2_payoff, 90, 'entry.xhs.page2_payoff'),
    },
  };
  return entry;
}

function readSolution(row: Dict) {
  const remedy = record(row.solution, 'topic.solution');
  const resourceRow = remedy.resource === undefined ? undefined : record(remedy.resource, 'solution.resource');
  const solution: LifeSolution = {
    kind: pick(remedy.kind, SOLUTION_KINDS, 'solution.kind'),
    name: str(remedy.name, 100, 'solution.name'),
    first_step: str(remedy.first_step, 56, 'solution.first_step'),
    fit: substantive(remedy.fit, 240, 'solution.fit'),
    limit: str(remedy.limit, 56, 'solution.limit'),
    fallback: substantive(remedy.fallback, 240, 'solution.fallback'),
    ...(resourceRow ? { resource: {
      official_url: evidenceUrl(resourceRow.official_url, 'solution.resource.official_url'),
      checked_at: new Date(instant(resourceRow.checked_at, 'solution.resource.checked_at')).toISOString(),
      access: substantive(resourceRow.access, 240, 'solution.resource.access'),
      ...(resourceRow.cost === undefined ? {} : {cost: substantive(resourceRow.cost, 140, 'solution.resource.cost')}),
      ...(resourceRow.account === undefined ? {} : {account: substantive(resourceRow.account, 140, 'solution.resource.account')}),
      ...(resourceRow.privacy === undefined ? {} : {privacy: substantive(resourceRow.privacy, 180, 'solution.resource.privacy')}),
      ...(resourceRow.license === undefined ? {} : { license: str(resourceRow.license, 100, 'solution.resource.license') }),
    } } : {}),
  };
  return solution;
}

function readPractice(row: Dict) {
  const rawPractice = record(row.practice, 'topic.practice');
  if (Object.hasOwn(rawPractice, 'origin_note')) fail('不再接收个人经历记录，请用公开原帖重新采集');
  const rawReach = record(rawPractice.reach, 'practice.reach');
  const rawTest = rawPractice.test === undefined ? undefined : record(rawPractice.test, 'practice.test');
  const rawCommunity = rawPractice.community === undefined ? undefined : record(rawPractice.community, 'practice.community');
  const rawPeer = rawPractice.peer === undefined ? undefined : record(rawPractice.peer, 'practice.peer');
  let test: Practice['test'];
  if (rawTest) {
    const receipt = str(rawTest.receipt, 240, 'practice.test.receipt');
    const sha256 = str(rawTest.sha256, 64, 'practice.test.sha256');
    if (!/^input\/life\/practice\/[a-z0-9-]+\.json$/.test(receipt) || !/^[a-f0-9]{64}$/.test(sha256)) fail('实测回执路径或 SHA-256 无效');
    test = {
      tested_at: new Date(instant(rawTest.tested_at, 'practice.test.tested_at')).toISOString(),
      by: pick(rawTest.by, ['agent'] as const, 'practice.test.by'),
      environment: substantive(rawTest.environment, 180, 'practice.test.environment'),
      input: substantive(rawTest.input, 240, 'practice.test.input'),
      before: substantive(rawTest.before, 240, 'practice.test.before'),
      after: substantive(rawTest.after, 240, 'practice.test.after'),
      boundary: substantive(rawTest.boundary, 240, 'practice.test.boundary'),
      visible_result: substantive(rawTest.visible_result, 28, 'practice.test.visible_result'),
      receipt, sha256,
    };
  }
  // This is an optional editorial classification of the main solution's setup
  // cost, not an inference from product names or free-form negations in Chinese.
  const start = rawReach.start === undefined ? undefined
    : pick(rawReach.start, Object.keys(STARTER_ACCESS) as Start[], 'practice.reach.start');
  const practice: Practice & { reach: { start?: Start } } = {
    route: pick(rawPractice.route, PRACTICE_ROUTES, 'practice.route'),
    category: pick(rawPractice.category, PRACTICE_CATEGORIES, 'practice.category'),
    subject: str(rawPractice.subject, 100, 'practice.subject'),
    task: substantive(rawPractice.task, 180, 'practice.task'),
    reach: {
      ...(start ? { start } : {}),
      contexts: list(rawReach.contexts, 0, 4, 'practice.reach.contexts').map(x => substantive(x, 100, 'practice.reach.contexts')),
      search: str(rawReach.search, 24, 'practice.reach.search'),
      barrier: substantive(rawReach.barrier, 180, 'practice.reach.barrier'),
    },
    ...(test ? { test } : {}),
    ...(rawCommunity ? {community:communityRecord(rawCommunity)} : {}),
    ...(rawPeer ? {peer: {
      url: evidenceUrl(rawPeer.url, 'practice.peer.url'),
      source_title: substantive(rawPeer.source_title, 160, 'practice.peer.source_title'),
      hook: substantive(rawPeer.hook, 200, 'practice.peer.hook'),
      rhythm: substantive(rawPeer.rhythm, 200, 'practice.peer.rhythm'),
      ...(rawPeer.observed_metric === undefined ? {} : { observed_metric: substantive(rawPeer.observed_metric, 180, 'practice.peer.observed_metric') }),
      original_delta: substantive(rawPeer.original_delta, 240, 'practice.peer.original_delta'),
      ...(rawPeer.trend_url === undefined ? {} : { trend_url: evidenceUrl(rawPeer.trend_url, 'practice.peer.trend_url') }),
      ...(rawPeer.trend_term === undefined ? {} : { trend_term: substantive(rawPeer.trend_term, 120, 'practice.peer.trend_term') }),
      observed_at: new Date(instant(rawPeer.observed_at, 'practice.peer.observed_at')).toISOString(),
    }} : {}),
  };
  return practice;
}

function readReviewFlags(row: Dict) {
  const review_flags = [...new Set(list(row.review_flags, 0, LIFE_RISK_FACTORS.length, 'review_flags')
    .map(flag => pick(flag, LIFE_RISK_FACTORS, 'review_flags')))];
  return review_flags;
}

function readDecision(row: Dict) {
  const proof = record(row.decision, 'topic.decision');
  const decision = {
    cost_axis: pick(proof.cost_axis, AXES, 'decision.cost_axis'),
    ...(proof.case_id === undefined ? {} : { case_id: slug(proof.case_id, 'decision.case_id') }),
    hidden_cost: substantive(proof.hidden_cost, 200, 'decision.hidden_cost'),
    hinge: substantive(proof.hinge, 200, 'decision.hinge'),
    model: substantive(proof.model, 240, 'decision.model'),
    options: list(proof.options, 2, 2, 'decision.options').map(raw => {
      const o = record(raw, 'decision option');
      return { when: substantive(o.when, 180, 'decision.when'), action: substantive(o.action, 180, 'decision.action'),
        outcome: substantive(o.outcome, 200, 'decision.outcome') };
    }),
    fact_basis: list(proof.fact_basis, 1, MAX_FACTS, 'decision.fact_basis').map(raw => {
      const f = record(raw, 'decision fact basis');
      return { url: evidenceUrl(f.url, 'decision.fact_basis.url'), finding: substantive(f.finding, 240, 'decision.fact_basis.finding') };
    }),
  };
  return decision;
}

function readScores(row: Dict) {
  const clarity = point(row.clarity, 'topic.clarity');
  const visual = point(row.visual, 'topic.visual');
  return {clarity, visual};
}

function readAngle(row: Dict) {
  const card = record(row.angle, 'topic.angle');
  const angle = Object.fromEntries(ANGLE_FIELDS.map(
    key => [key, substantive(card[key], 240, `topic.angle.${key}`)],
  )) as Record<typeof ANGLE_FIELDS[number], string>;
  return angle;
}

function readGap(row: Dict, current: boolean) {
  const rawGap = record(row.gap, 'topic.gap');
  const gapNote = (key: string) => !current || rawGap[key] === undefined ? undefined
    : substantive(rawGap[key], 240, `topic.gap.${key}`);
  const gap = {
    attention: gapNote('attention'), unanswered: gapNote('unanswered'),
    save_reason: gapNote('save_reason'), series: gapNote('series'),
    common_answer: substantive(rawGap.common_answer, 240, 'topic.gap.common_answer'),
    new_angle: substantive(rawGap.new_angle, 240, 'topic.gap.new_angle'),
    references: list(rawGap.references, 0, 8, 'topic.gap.references').map(raw => {
      const r = record(raw, 'topic.gap reference');
      return { url: evidenceUrl(r.url, 'topic.gap.url'), observation: substantive(r.observation, 240, 'topic.gap.observation') };
    }),
  };
  return gap;
}

function readVerification(row: Dict, current: boolean) {
  const checks = current && row.verification !== undefined ? record(row.verification, 'verification') : undefined;
  const verification = checks && {
    facts: pick(checks.facts, ['checked','pending'] as const, 'verification.facts'),
    cost: pick(checks.cost, ['known','unknown'] as const, 'verification.cost'),
    demonstration: pick(checks.demonstration, ['honest','fabricated'] as const, 'verification.demonstration'),
    result_url: checks.result_url === undefined ? undefined : evidenceUrl(checks.result_url, 'verification.result_url'),
    input_excerpt: checks.input_excerpt === undefined ? undefined : substantive(checks.input_excerpt,240,'verification.input_excerpt'),
    result_excerpt: checks.result_excerpt === undefined ? undefined : substantive(checks.result_excerpt,240,'verification.result_excerpt'),
  };
  return verification;
}

function readObservations(row: Dict) {
  const observations = parseAll(list(row.observations, 0, 16, 'topic.observations'), signal);
  return observations;
}

export function selectLifeTopics(input: unknown, asOf: string) {
  const ref = instant(asOf, 'as_of');
  const board = record(input, '选题板');
  const current = board.schema_version === LIFE_TOPIC_BOARD_VERSION;
  if (!current && board.schema_version !== '6.3.0') fail('请用 7.0.0 重新采集需求板，记录公开原帖、独立中文需求与事实边界');
  if (board.fixture !== undefined && typeof board.fixture !== 'boolean') fail('fixture');
  const history = list(board.history ?? [], 0, 64, 'history').map((raw) => {
    const row = record(raw, 'history item');
    return { id: slug(row.id, 'history.id'), pillar: pick(row.pillar, PILLARS, 'history.pillar'),
      premise: row.premise_key === undefined ? undefined : slug(row.premise_key, 'history.premise_key'),
      date: instant(row.published_at, 'history.published_at') };
  }).filter(row => row.date <= ref).sort((a, b) => b.date - a.date);
  const seenHistory = new Set(history.map(row => row.id));
  const seenPremises = new Set(history.filter(row => row.premise !== undefined).map(row => row.premise));
  const seen = new Set<string>();
  const fixture = board.fixture === true;
  const leads = current ? list(board.leads ?? [],0,60,'leads').map(raw=>{
    const lead = record(raw,'lead');
    const id = slug(lead.id,'lead.id');
    if (seen.has(id) || seenHistory.has(id)) fail(`重复话题 ID ${id}`);
    seen.add(id);
    const task = substantive(lead.task,180,'lead.task');
    const community = communityRecord(record(lead.community,'lead.community'));
    const problems = communityProblems(community,ref);
    if (problems.length) fail(problems.join('。'));
    return {id,community,selection_brief:{task,evidence_level:'L0',decision:'candidate'},
      disposition:'candidate',eligible:false,reasons:['先核独立中文需求、竞品与事实，再转入 topics']};
  }) : [];
  const rows = list(board.topics, 0, 60, 'topics').map(raw => {
    const row = record(raw, 'topic');
    const id = slug(row.id, 'topic.id');
    if (seen.has(id)) fail(`重复话题 ID ${id}`);
    seen.add(id);
    const premise_key = slug(row.premise_key, 'topic.premise_key');
    const pillar = pick(row.pillar, PILLARS, 'topic.pillar');
    const content_pillar = current ? pick(row.content_pillar, CONTENT_PILLARS, 'topic.content_pillar') : undefined;
    const topic = str(row.topic, 120, 'topic.topic');
    const audience = substantive(row.audience, 120, 'topic.audience');
    const payoff = substantive(row.payoff, 160, 'topic.payoff');
    const format = pick(row.format, FORMATS, 'topic.format');
    const track = pick(row.track, TRACKS, 'topic.track');
    const lane = pick(row.lane, EDITORIAL_LANES, 'topic.lane');
    const { depth, entry, solution, practice, review_flags, decision, scores, angle, gap, verification, observations } = parseGroups({
      depth: () => readDepth(row, pillar),
      entry: () => readEntry(row),
      solution: () => readSolution(row),
      practice: () => readPractice(row),
      review_flags: () => readReviewFlags(row),
      decision: () => readDecision(row),
      scores: () => readScores(row),
      angle: () => readAngle(row),
      gap: () => readGap(row, current),
      verification: () => readVerification(row, current),
      observations: () => readObservations(row),
    });
    const { explanation } = depth;
    const { clarity, visual } = scores;
    const { start } = practice.reach;
    if (new Set(observations.map(e => e.id)).size !== observations.length) fail(`重复的需求证据 ID：${id}`);
    const isFixtureUrl = (value: string) => /(?:^|\.)(?:example\.(?:com|net|org))\.?$/i.test(new URL(value).hostname);
    if (!fixture && [...observations, ...gap.references, ...decision.fact_basis, {url: explanation.fact_url}, ...(solution.resource ? [{url: solution.resource.official_url}] : []), ...(practice.community ? [practice.community] : []), ...(practice.peer ? [{url: practice.peer.url}, ...(practice.peer.trend_url ? [{url: practice.peer.trend_url}] : [])] : [])].some(({ url }) => isFixtureUrl(url))) fail(`正式板不能使用示例域名：${id}`);
    const usable = observations.filter(e => {
      const age = ref - Date.parse(e.signal_at);
      return Date.parse(e.observed_at) <= ref && age >= 0 && age <= TTL[track] * HOUR_MS;
    });
    const sourcePages = new Set([practice.community?.url, practice.peer?.url, practice.peer?.trend_url]
      .filter((url): url is string => Boolean(url)).map(lifeEvidenceKey));
    const factPages = new Set(decision.fact_basis.map(r => lifeEvidenceKey(r.url)));
    if (solution.resource) factPages.add(lifeEvidenceKey(solution.resource.official_url));
    const nonDemand = new Set([...factPages,...gap.references.map(r => lifeEvidenceKey(r.url))]);
    const direct = independentSignals(usable.filter(s => s.market === 'zh' && s.origin !== 'creator-self'
      && s.origin !== practice.community?.origin && !sourcePages.has(lifeEvidenceKey(s.url))
      && (!current || (!nonDemand.has(lifeEvidenceKey(s.url))
        && normalize(s.excerpt) !== normalize(practice.community?.observation ?? practice.peer?.hook ?? '')))
      && directDemand(s)), decision.case_id);
    const directPages = new Set(observations.map(x => lifeEvidenceKey(x.url)));
    const depthInputs = [depth.without_product, depth.bearer, depth.repeated_loss, depth.boundary].map(normalize);
    // Known product-first family. Do not blacklist the device when it is only an example in a human-stakes premise.
    const productMetric = /^(?:(?:家用)?扫地机器人|洗地机|洗碗机).{0,42}(?:省不省事|省多少时间|省不省时间|人还要忙多久)/u.test(normalize(topic));
    const hasFactBasis = decision.fact_basis.every(x => !directPages.has(lifeEvidenceKey(x.url)) && !sourcePages.has(lifeEvidenceKey(x.url)));
    const [a, b] = decision.options;
    const repeats = (['when', 'action', 'outcome'] as const).some(key => normalize(a![key]) === normalize(b![key]));
    const checkTitle = /(?:先查|排查|故障|怎么(?:修|连接)|\b(?:fix|troubleshoot)\b)/iu.test(topic)
      && /(?:[一二三四五六七八九十0-9]+处|[一二三四五六七八九十0-9]+步|故障|无信号|没画面|黑屏|没声音|无法连接|check|steps?|not working)/iu.test(topic);
    if (practice.peer && !gap.references.some(x => lifeEvidenceKey(x.url) === lifeEvidenceKey(practice.peer!.url))) {
      fail('备用路线的同行原作须在 gap.references 留下拆解记录');
    }
    const contexts = [...new Map(practice.reach.contexts.map(value => [normalize(value), value])).values()];
    const score_parts = {
      starter: start ? STARTER_ACCESS[start] : 0,
      demand: direct.reduce((sum, s) => sum + demandWeight(s), 0),
      breadth: 2 * Math.min(contexts.length, 3),
      clarity,
      visual,
    };
    const sourceTime = practice.community?.published_at;
    const competition = gap.references.some(r => {
      const key = lifeEvidenceKey(r.url);
      if (factPages.has(key) || isReferencePage(r.url)) return false;
      return !sourcePages.has(key) || (practice.route === 'peer-trend' && practice.peer && key === lifeEvidenceKey(practice.peer.url));
    });
    const questions = [gap.attention, gap.unanswered, gap.save_reason].filter((v): v is string => !!v);
    const compared = competition && questions.length === 3
      && new Set([gap.common_answer, gap.new_angle, ...questions].map(normalize)).size === 5;
    const weights = CREATOR_RANKING.weights;
    const editorial_score = current ? {
      demand: Math.min(weights.demand, 10 * direct.length + 5 * Number(direct.some(caseSignal))),
      audience: Math.min(weights.audience, 4 * Math.min(contexts.length, 3) + 4 * score_parts.starter),
      utility: clarity * weights.utility / 3,
      visual: visual * weights.visual / 3,
      differentiation: compared ? weights.differentiation : 0,
      freshness: sourceTime ? Math.round(weights.freshness * Math.max(0, Math.min(1, 1 - (ref - Date.parse(sourceTime)) / (336 * HOUR_MS)))) : 0,
      series: gap.series && normalize(gap.series) !== normalize(practice.task) ? weights.series : 0,
    } : undefined;
    const score = Object.values(editorial_score ?? score_parts).reduce((sum, v) => sum + v, 0);
    const holds: string[] = [];
    const reasons = [...entryPlanProblems(entry), ...solutionPlanProblems(solution, ref, current ? 'defer' : 'reject'), ...practiceProblems(practice, solution, ref)];
    if (practice.route === 'peer-trend' && practice.peer && (isReferencePage(practice.peer.url) ||
      (practice.peer.trend_url && lifeEvidenceKey(practice.peer.url) === lifeEvidenceKey(practice.peer.trend_url)))) {
      reasons.push('热点看板不能当作同行原作，须打开并记录不同的原作页面');
    }
    if (normalize(entry.xhs.search_term).length < 3) reasons.push('小红书检索词需包含具体任务或处境');
    if (seenHistory.has(id) || seenPremises.has(premise_key)) reasons.push('已有发布记录或相同决策主题');
    if (clarity < 2 || visual < 2) reasons.push('范围不够具体或无法展示');
    if (lane !== 'ai-practice' || (/USB.?C/iu.test(topic) && checkTitle)) reasons.push('纯设备基础排查、泛观点和产品功能介绍不进入 AI 实操主线');
    if (depth.scope !== 'human-outcome' || productMetric) reasons.push('只优化设备效率、单次省钱或泛建议，不是可独立于产品成立的人本选题');
    if (new Set(depthInputs).size !== depthInputs.length) reasons.push('立意要分别交代去掉产品后的冲突、代价承担者、持续后果与边界');
    const argumentFields = [explanation.why, explanation.discriminator, explanation.lever, explanation.limit];
    const argumentKeys = argumentFields.map(normalize);
    if (new Set(argumentKeys).size !== argumentKeys.length || argumentKeys.some(key => depthInputs.includes(key))
      || [gap.common_answer, decision.hidden_cost].map(normalize).includes(argumentKeys[0]!)) {
      reasons.push('机制论证不能重述常见解释或已知代价；分别交代重复成因、区分条件、改变条件的人与证据边界');
    }
    if (!decision.fact_basis.some(f => lifeEvidenceKey(f.url) === lifeEvidenceKey(explanation.fact_url))) {
      reasons.push('机制论证必须绑定 decision.fact_basis 中的一手机制出处');
    }
    if (!hasFactBasis) reasons.push('社区、同行、热点和需求信号不能同时充当机制与限制的事实依据');
    if (repeats || normalize(decision.hinge) === normalize(decision.model)) reasons.push('两种条件必须改变选择和结果，仅换措辞或罗列步骤不算信息增量');
    if (new Set(Object.values(angle).map(normalize)).size !== ANGLE_FIELDS.length) reasons.push('故事切口字段重复，缺少冲突、机制、条件、行动或可展示的回报');
    if (normalize(gap.common_answer) === normalize(gap.new_angle)) reasons.push('需要把原帖要点整理成面向观众的独立角度');
    for (const flag of detectLifeRiskMarkers([topic, audience, payoff, depth.without_product, depth.bearer, depth.repeated_loss, depth.boundary, ...argumentFields, decision.hidden_cost, decision.hinge, decision.model,
      ...decision.options.flatMap(o => [o.when, o.action, o.outcome]), ...Object.values(angle), practice.task, practice.test?.visible_result ?? '', practice.community?.observation ?? '', gap.new_angle, ...Object.values(entry.douyin), ...Object.values(entry.xhs), solution.name, solution.first_step, solution.fit, solution.limit, solution.fallback, solution.resource?.access ?? ''].join('\n'))) {
      if (!review_flags.includes(flag)) review_flags.push(flag);
    }
    if (current) {
      if (!direct.length) holds.push('L0 线索待补独立中文需求，原帖、竞品、官方资料不能代替真实需求');
      if (!compared) holds.push('补同题原页和竞品五问，互动不可见时记录未知');
      if (verification?.facts !== 'checked') holds.push('关键事实待核');
      if (verification?.cost !== 'known' || (solution.resource && !solution.resource.cost)) holds.push('成本或付费条件待核');
      if (verification?.demonstration === 'fabricated') reasons.push('不能靠虚构经历或伪造画面说明结果');
      const result = verification?.result_url;
      const excerpts = [verification?.input_excerpt,verification?.result_excerpt].filter((t):t is string=>!!t);
      if (excerpts.length === 2 && normalize(excerpts[0]!) === normalize(excerpts[1]!)) {
        reasons.push('分别记录演示的输入条件和实际结果');
      }
      if ((result || excerpts.length) && !decision.fact_basis.some(f => result && lifeEvidenceKey(f.url) === lifeEvidenceKey(result)
        && excerpts.every(text=>f.finding.includes(text)))) {
        reasons.push('演示输入与操作结果必须来自 decision.fact_basis 的同一条 finding');
      }
      if (solution.resource && sourcePages.has(lifeEvidenceKey(solution.resource.official_url))) {
        reasons.push('发现页不能同时充当官方条件核验页');
      }
    }
    const evidence_level = !current ? undefined : !direct.length ? 'L0'
      : !reasons.length && verification?.facts === 'checked' && verification.cost === 'known'
        && solution.resource?.cost && ((verification.input_excerpt && verification.result_excerpt) || practice.test) ? 'L2' : 'L1';
    let disposition: 'rejected' | 'review' | 'candidate' | 'ready';
    if (reasons.length > 0) disposition = 'rejected';
    else if (review_flags.length > 0) disposition = 'review';
    else if (holds.length) disposition = 'candidate';
    else disposition = 'ready';
    if (disposition === 'review') reasons.push('须人工复核，不进入自动出片');
    reasons.push(...holds);
    // Carry the actual task and its limit into writing. No new facts or 'tested' claims are synthesized here.
    const selection_brief = {
      content_pillar, evidence_level,
      decision: !current ? 'migration_only' : disposition === 'ready' ? 'greenlight' : disposition,
      ...(current ? {pain: angle.tension, visual_proof: angle.first_frame, competition_gap: gap.new_angle,
        platform_fit: {douyin:entry.douyin.early_payoff, xhs:entry.xhs.page2_payoff},
        official_sources: solution.resource ? [solution.resource.official_url] : [],
        limitations: [solution.limit, explanation.limit], verification} : {}),
      audience, task: practice.task, payoff,
      distinct_contexts: contexts,
      audience_fit: {
        moment: angle.moment, repeated_loss: depth.repeated_loss, search: practice.reach.search,
        start: start ?? 'unknown', barrier: practice.reach.barrier,
        demand: direct.map(s => ({ id: s.id, channel: channelKey(s), role: s.role })),
      },
      entry_mode: practice.community?.kind === 'pitfall' ? 'problem-then-fix' : 'tool-then-task',
      reveal: angle.reveal,
      decision_hinge: decision.hinge,
      first_step: solution.first_step, fits: solution.fit, limit: solution.limit, fallback: solution.fallback,
      source: practice.community ? { url: practice.community.url, basis: 'community-report',
        published_at: practice.community.published_at, condition: practice.community.condition,
        observation: practice.community.observation } : practice.peer ? { url: practice.peer.url,
        basis: 'peer-content', observed_at: practice.peer.observed_at } : undefined,
      fact_urls: decision.fact_basis.map(f => f.url),
      local_test_recorded: Boolean(practice.test),
    };
    return { id, premise_key, pillar, topic, audience, payoff, format, track, lane, depth, entry, solution, practice, review_flags, disposition, decision, angle, gap, score, score_parts, editorial_score, selection_brief,
      independent: direct.length, corroborated_by: direct.map(s => s.id), direct_demand: direct.map(s => s.id),
      markets: [...new Set(direct.map(s => s.market))], observations, usable, reasons, eligible: !reasons.length };
  });
  rows.sort((a, b) => Number(b.eligible) - Number(a.eligible)
    || Number(a.practice.route === 'peer-trend') - Number(b.practice.route === 'peer-trend')
    || (current ? Number(b.selection_brief.evidence_level === 'L2') - Number(a.selection_brief.evidence_level === 'L2')
      || b.score - a.score : 0)
    || visibility(b) - visibility(a)
    || b.score_parts.starter - a.score_parts.starter
    || b.score_parts.breadth - a.score_parts.breadth
    || b.score_parts.demand - a.score_parts.demand
    // An optional local test or a page re-open must not turn an older discovery into the fresher story.
    || (b.practice.community?.published_at ?? '').localeCompare(a.practice.community?.published_at ?? '')
    || (a.id < b.id ? -1 : 1));
  const topics = new Set<string>();
  const premises = new Set<string>();
  const sourceTasks = new Set<string>();
  for (const row of rows) {
    if (!row.eligible) continue;
    const key = normalize(row.topic);
    const source = row.practice.community ?? row.practice.peer;
    // Exact normalized identities only. The same tool may legitimately address another task or condition.
    const sourceTask = source && JSON.stringify([lifeEvidenceKey(source.url), normalize(row.practice.subject),
      normalize(row.practice.reach.search), normalize(row.decision.hinge)]);
    if (topics.has(key) || premises.has(row.premise_key)) { row.eligible = false; row.disposition = 'rejected'; row.reasons.push('本轮相同题目已占位'); }
    else if (sourceTask && sourceTasks.has(sourceTask)) {
      row.eligible = false; row.disposition = 'rejected';
      row.reasons.push('本轮同一原帖、工具、任务与判断条件已占位；换标题或 ID 不构成新选题');
    }
    else { topics.add(key); premises.add(row.premise_key); if (sourceTask) sourceTasks.add(sourceTask); }
    if (current && !row.eligible) row.selection_brief.decision = 'rejected';
  }
  const candidates = rows.filter(x => x.eligible);
  const originals = candidates.filter(x => x.practice.route === 'community-original');
  const shortlist = variedShortlist(originals.length ? originals : candidates);
  if (current) for (const row of candidates) {
    if (!shortlist.includes(row)) row.selection_brief.decision = 'reserve';
  }
  // Zero rows means no recorded candidates, not that a platform was searched or had no results.
  const coverage = (group: typeof rows) => ({
    recorded_topics: group.length,
    distinct_pages: new Set(group.flatMap(row => {
      const source = row.practice.route === 'community-original' ? row.practice.community : row.practice.peer;
      return source ? [lifeEvidenceKey(source.url)] : [];
    })).size,
    ready_topics: group.filter(x => x.eligible).length,
    shortlisted_topics: group.filter(x => shortlist.includes(x)).length,
  });
  const source_coverage = {
    scope: 'board-only' as const, discovery_leads:leads.length,
    note: '只统计板上的候选，0 不等于搜过或没有结果。独立需求按题查看 audience_fit.demand，不累加为全网热度。',
    community: COMMUNITY_PLATFORMS.map(platform => ({ platform, ...coverage(rows.filter(row =>
      row.practice.route === 'community-original' && row.practice.community?.platform === platform)) })),
    peer: coverage(rows.filter(row => row.practice.route === 'peer-trend')),
  };
  return { schema_version: current ? LIFE_TOPIC_BOARD_VERSION : '6.3.0', ranking_policy: current ? CREATOR_RANKING : LIFE_TOPIC_RANKING_POLICY, as_of: new Date(ref).toISOString(), fixture,
    candidate_pool: [...leads,...rows.filter(x => x.disposition === 'candidate')],
    shortlist, source_coverage,
    review_queue: rows.filter(x => x.disposition === 'review'), rows };
}
