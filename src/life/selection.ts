/** Versioned demand evidence and deterministic editorial shortlist. No network or side effects. */
import { isIP } from 'node:net';

export const PILLARS = ['wealth', 'health', 'children', 'society'] as const;
export type Pillar = typeof PILLARS[number];
const SHARE: Record<Pillar, number> = { wealth: .30, health: .25, children: .25, society: .20 };
const CHANNELS = ['douyin', 'xhs', 'youtube', 'weibo', 'bilibili', 'search', 'owned', 'reddit', 'community', 'v2ex', 'douban', 'zhihu', 'baidu'] as const;
const KINDS = ['board', 'search', 'comments', 'post', 'analytics'] as const;
const PURPOSES = ['audience_case', 'audience_intent', 'discovery'] as const;
const EDITORIAL_LANES = ['life-decision', 'basic-troubleshooting', 'generic-checklist', 'product-intro'] as const;
const AXES = ['money', 'time', 'effort', 'relationship', 'control'] as const;
const FORMATS = ['calculation', 'scenario', 'diagram', 'checklist'] as const;
const TRACKS = ['event', 'seasonal', 'evergreen'] as const;
const TTL = { event: 48, seasonal: 168, evergreen: 2160 };
const HOUR_MS = 3_600_000;
const ANGLE_FIELDS = ['moment', 'tension', 'stakes', 'mechanism', 'counterpoint', 'actionable_step', 'first_frame', 'reveal'] as const;
type Dict = Record<string, unknown>;
const fail = (where: string): never => { throw new Error(`选题材料不符合约定：${where}`); };
const record = (value: unknown, name: string): Dict =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Dict : fail(name);
const list = (value: unknown, min: number, max: number, name: string): unknown[] =>
  Array.isArray(value) && value.length >= min && value.length <= max ? value : fail(name);
const str = (value: unknown, max: number, name: string): string =>
  typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1F]/.test(value) ? value.trim() : fail(name);
const pick = <T extends string>(value: unknown, choices: readonly T[], name: string): T =>
  typeof value === 'string' && (choices as readonly string[]).includes(value) ? value as T : fail(name);
const slug = (value: unknown, name: string): string => {
  const out = str(value, 64, name);
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(out) ? out : fail(name);
};
const instant = (value: unknown, name: string): number => {
  const time = str(value, 40, name);
  const date = /^\d{4}-\d\d-\d\d/.exec(time)?.[0];
  if (!date || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(time)) return fail(name);
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(Date.parse(time)) && Number.isFinite(day.valueOf()) && day.toISOString().startsWith(date)
    ? Date.parse(time) : fail(name);
};
const evidenceUrl = (value: unknown, name: string): string => {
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
  if (host === 'youtube.com' || host === 'youtu.be') {
    const pathId = /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1];
    const id = host === 'youtu.be' ? url.pathname.split('/')[1] : pathId ?? url.searchParams.get('v');
    if (id) return `youtube.com/video/${id}`;
  }
  if (host === 'v2ex.com' || host.endsWith('.v2ex.com') || host === 'v2ex.co' || host.endsWith('.v2ex.co')) {
    const id = /^\/t\/(\d+)/.exec(url.pathname)?.[1];
    if (id) return `v2ex.com/thread/${id}`;
  }
  if (host === 'reddit.com') {
    const threadId = /\/comments\/([a-z0-9]+)/i.exec(url.pathname)?.[1];
    if (threadId) return `reddit.com/thread/${threadId}`;
  }
  if (host === 'xiaohongshu.com') {
    const id = /^\/(?:explore|discovery\/item)\/([^/]+)/.exec(url.pathname)?.[1];
    if (id) return `xiaohongshu.com/note/${id}`;
  }
  const distinguishing = [...url.searchParams]
    .filter(([key]) => /^(?:q|query|keyword|search|id|oid|item_id|video_id|post_id)$/i.test(key))
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `${host}${url.pathname.replace(/\/+$/, '')}${distinguishing ? '?' + distinguishing : ''}`;
};
const normalize = (value: string) => value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
const point = (value: unknown, name: string): number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 3 ? Number(value) : fail(name);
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
    market: pick(e.market, ['zh', 'en', 'global'] as const, 'observation.market'),
    platform: pick(e.platform, CHANNELS, 'observation.platform'),
    kind: pick(e.kind, KINDS, 'observation.kind'),
    role: pick(e.role, PURPOSES, 'observation.role'),
    consequence: e.consequence === undefined ? undefined : substantive(e.consequence, 200, 'observation.consequence'),
    provenance: pick(e.provenance, ['official', 'first_party', 'archive'] as const, 'observation.provenance'),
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
  return /^(?:trends\.google\.|support\.google\.com$|support\.apple\.com$)/u.test(host)
    || (/(?:^|\.)dell\.com$/u.test(host) && /\/support\/kbdoc(?:\/|$)/u.test(path))
    || (/(?:^|\.)usb\.org$/u.test(host) && /\/(?:document-library|sites\/default\/files)(?:\/|$)/u.test(path));
};
const originalCase = (v: Signal): boolean => !isReferencePage(v.url) && v.role === 'audience_case'
  && v.provenance === 'first_party' && (v.kind === 'post' || v.kind === 'comments')
  && v.intent !== 'curiosity' && Boolean(v.consequence);
const directDemand = (v: Signal): boolean => originalCase(v) || (!isReferencePage(v.url) && v.role === 'audience_intent'
  && v.provenance !== 'archive' && v.intent !== 'curiosity' && (v.kind === 'search' || v.kind === 'analytics'));
const demandWeight = (s: Signal): number => originalCase(s) ? 7 : directDemand(s) ? (s.intent === 'decision' ? 4 : 3) : 0;

// With at most sixteen inputs, try all one-to-three-signal combinations instead of trusting a greedy count.
function independentSignals(signals: Signal[], requiredCase: string): Signal[] {
  const ordered = signals.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    .map(s => ({ s, page: lifeEvidenceKey(s.url), excerpt: normalize(s.excerpt) }));
  let best: Signal[] = [];
  let bestRank = -1;
  function tryGroup(index: number, selected: typeof ordered, weight: number): void {
    const rank = 200 * Number(selected.some(({ s }) => s.id === requiredCase && originalCase(s)))
      + 50 * Number(selected.some(({ s }) => directDemand(s) && s.market === 'zh'))
      + 20 * selected.length + weight;
    if (rank > bestRank) { bestRank = rank; best = selected.map(({ s }) => s); }
    if (selected.length === 3) return;
    for (let i = index; i < ordered.length; i++) {
      const candidate = ordered[i]!;
      if (selected.some(v => v.s.platform === candidate.s.platform || v.s.origin === candidate.s.origin
        || v.page === candidate.page || v.excerpt === candidate.excerpt)) continue;
      tryGroup(i + 1, [...selected, candidate], weight + demandWeight(candidate.s));
    }
  }
  tryGroup(0, [], 0);
  return best;
}

export function selectLifeTopics(input: unknown, asOf: string) {
  const ref = instant(asOf, 'as_of');
  const board = record(input, '选题板');
  if (board.schema_version !== '3.0.0') fail('请用 3.0.0 重新采集需求板；需要原发生活个案、代价证据和反转选择');
  if (board.fixture !== undefined && typeof board.fixture !== 'boolean') fail('fixture');
  const history = list(board.history ?? [], 0, 64, 'history').map((raw) => {
    const row = record(raw, 'history item');
    return { id: slug(row.id, 'history.id'), pillar: pick(row.pillar, PILLARS, 'history.pillar'),
      premise: row.premise_key === undefined ? undefined : slug(row.premise_key, 'history.premise_key'),
      date: instant(row.published_at, 'history.published_at') };
  }).filter(row => row.date <= ref).sort((a, b) => b.date - a.date);
  const seenHistory = new Set(history.map(row => row.id));
  const seenPremises = new Set(history.filter(row => row.premise !== undefined).map(row => row.premise));
  const countedIds = new Set<string>();
  const countedPremises = new Set<string>();
  const recent = history.filter(row => {
    const alreadyCounted = countedIds.has(row.id) || (row.premise !== undefined && countedPremises.has(row.premise));
    countedIds.add(row.id);
    if (row.premise !== undefined) countedPremises.add(row.premise);
    return !alreadyCounted && row.date >= ref - 30 * 86_400_000;
  }).slice(0, 20);
  const seen = new Set<string>();
  const fixture = board.fixture === true;
  const rows = list(board.topics, 0, 60, 'topics').map(raw => {
    const row = record(raw, 'topic');
    const id = slug(row.id, 'topic.id');
    if (seen.has(id)) fail(`重复话题 ID ${id}`);
    seen.add(id);
    const premise_key = slug(row.premise_key, 'topic.premise_key');
    const pillar = pick(row.pillar, PILLARS, 'topic.pillar');
    const topic = str(row.topic, 120, 'topic.topic');
    const audience = substantive(row.audience, 120, 'topic.audience');
    const payoff = substantive(row.payoff, 160, 'topic.payoff');
    const format = pick(row.format, FORMATS, 'topic.format');
    const track = pick(row.track, TRACKS, 'topic.track');
    const lane = pick(row.lane, EDITORIAL_LANES, 'topic.lane');
    const proof = record(row.decision, 'topic.decision');
    const decision = {
      cost_axis: pick(proof.cost_axis, AXES, 'decision.cost_axis'),
      case_id: slug(proof.case_id, 'decision.case_id'),
      hidden_cost: substantive(proof.hidden_cost, 200, 'decision.hidden_cost'),
      hinge: substantive(proof.hinge, 200, 'decision.hinge'),
      model: substantive(proof.model, 240, 'decision.model'),
      options: list(proof.options, 2, 2, 'decision.options').map(raw => {
        const o = record(raw, 'decision option');
        return { when: substantive(o.when, 180, 'decision.when'), action: substantive(o.action, 180, 'decision.action'),
          outcome: substantive(o.outcome, 200, 'decision.outcome') };
      }),
      fact_basis: list(proof.fact_basis, 1, 4, 'decision.fact_basis').map(raw => {
        const f = record(raw, 'decision fact basis');
        return { url: evidenceUrl(f.url, 'decision.fact_basis.url'), finding: substantive(f.finding, 240, 'decision.fact_basis.finding') };
      }),
    };
    const clarity = point(row.clarity, 'topic.clarity');
    const visual = point(row.visual, 'topic.visual');
    const card = record(row.angle, 'topic.angle');
    const angle = Object.fromEntries(ANGLE_FIELDS.map(
      key => [key, substantive(card[key], 240, 'topic.angle.' + key)],
    )) as Record<typeof ANGLE_FIELDS[number], string>;
    const rawGap = record(row.gap, 'topic.gap');
    const gap = {
      common_answer: substantive(rawGap.common_answer, 240, 'topic.gap.common_answer'),
      new_angle: substantive(rawGap.new_angle, 240, 'topic.gap.new_angle'),
      references: list(rawGap.references, 0, 8, 'topic.gap.references').map(raw => {
        const r = record(raw, 'topic.gap reference');
        return { url: evidenceUrl(r.url, 'topic.gap.url'), observation: substantive(r.observation, 240, 'topic.gap.observation') };
      }),
    };
    const observations = list(row.observations, 0, 16, 'topic.observations').map(signal);
    if (new Set(observations.map(e => e.id)).size !== observations.length) fail(`重复的需求证据 ID：${id}`);
    const isFixtureUrl = (value: string) => /(?:^|\.)(?:example\.(?:com|net|org))\.?$/i.test(new URL(value).hostname);
    if (!fixture && [...observations, ...gap.references, ...decision.fact_basis].some(({ url }) => isFixtureUrl(url))) fail(`正式板不能使用示例域名：${id}`);
    const usable = observations.filter(e => {
      const age = ref - Date.parse(e.signal_at);
      return Date.parse(e.observed_at) <= ref && age >= 0 && age <= TTL[track] * HOUR_MS;
    });
    const direct = independentSignals(usable.filter(directDemand), decision.case_id);
    const caseEvidence = usable.find(s => s.id === decision.case_id && originalCase(s));
    const directPages = new Set(observations.map(x => lifeEvidenceKey(x.url)));
    const hasFactBasis = decision.fact_basis.every(x => !directPages.has(lifeEvidenceKey(x.url)));
    const [a, b] = decision.options;
    const repeats = (['when', 'action', 'outcome'] as const).some(key => normalize(a![key]) === normalize(b![key]));
    const checkTitle = /(?:先查|排查|故障|怎么(?:修|连接)|\b(?:fix|troubleshoot)\b)/iu.test(topic)
      && /(?:[一二三四五六七八九十0-9]+处|[一二三四五六七八九十0-9]+步|故障|无信号|没画面|黑屏|没声音|无法连接|check|steps?|not working)/iu.test(topic);
    const comparable = new Set(gap.references.map(x => lifeEvidenceKey(x.url))).size;
    const mix = recent.length ? SHARE[pillar] - recent.filter(item => item.pillar === pillar).length / recent.length : 0;
    const score_parts = {
      demand: direct.reduce((sum, s) => sum + demandWeight(s), 0),
      opportunity: 2 * Math.min(comparable, 3),
      clarity,
      visual,
    };
    const score = Object.values(score_parts).reduce((sum, v) => sum + v, 0);
    const reasons: string[] = [];
    if (seenHistory.has(id) || seenPremises.has(premise_key)) reasons.push('已有发布记录或相同决策主题');
    if (clarity < 2 || visual < 2) reasons.push('范围不够具体或无法展示');
    if (lane !== 'life-decision' || checkTitle) reasons.push('基础排查、设备常识、通用清单和产品介绍不进入生活研究所主线');
    if (direct.length < 2) reasons.push('缺少两条跨渠道、独立且新鲜的一方需求证据；榜单、转载、手册和搜索结果数量不计');
    if (!direct.some(s => s.market === 'zh')) reasons.push('缺少中文受众的直接需求；海外热度不能替代抖音和小红书受众');
    if (!caseEvidence || !direct.some(s => s.id === decision.case_id)) reasons.push('必须绑定有具体现实代价的一方原帖或评论，且该证据与其他直接需求独立');
    if (!hasFactBasis) reasons.push('一方经历不能同时充当机制与限制的事实依据');
    if (repeats || normalize(decision.hinge) === normalize(decision.model)) reasons.push('两种条件必须改变选择和结果，仅换措辞或罗列步骤不算信息增量');
    if (new Set(Object.values(angle).map(normalize)).size !== ANGLE_FIELDS.length) reasons.push('故事切口字段重复，缺少冲突、机制、条件、行动或可展示的回报');
    if (comparable < 2 || normalize(gap.common_answer) === normalize(gap.new_angle)) reasons.push('没有核对至少两条同题内容并给出不同的解法');
    return { id, premise_key, pillar, topic, audience, payoff, format, track, lane, decision, angle, gap, score, score_parts,
      mix: Number(mix.toFixed(4)), independent: direct.length, corroborated_by: direct.map(s => s.id), direct_demand: direct.map(s => s.id),
      markets: [...new Set(direct.map(s => s.market))], observations, usable, reasons, eligible: !reasons.length };
  });
  rows.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || b.mix - a.mix || (a.id < b.id ? -1 : 1));
  const topics = new Set<string>();
  const premises = new Set<string>();
  for (const row of rows) {
    if (!row.eligible) continue;
    const key = normalize(row.topic);
    if (topics.has(key) || premises.has(row.premise_key)) { row.eligible = false; row.reasons.push('本轮相同题目已占位'); }
    else { topics.add(key); premises.add(row.premise_key); }
  }
  return { schema_version: '3.0.0', as_of: new Date(ref).toISOString(), fixture, target_mix: SHARE,
    shortlist: rows.filter(x => x.eligible).slice(0, 3), rows };
}
