/** Versioned demand evidence and deterministic editorial shortlist. No network or side effects. */
export const PILLARS = ['wealth', 'health', 'children', 'society'] as const;
export type Pillar = typeof PILLARS[number];
const SHARE: Record<Pillar, number> = { wealth: .30, health: .25, children: .25, society: .20 };
const CHANNELS = ['douyin', 'xhs', 'youtube', 'weibo', 'bilibili', 'search', 'owned'] as const;
const KINDS = ['board', 'search', 'comments', 'analytics'] as const;
const FORMATS = ['calculation', 'scenario', 'diagram', 'checklist'] as const;
const TRACKS = ['event', 'seasonal', 'evergreen'] as const;
const TTL = { event: 48, seasonal: 168, evergreen: 720 };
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
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(time)
    && Number.isFinite(Date.parse(time)) ? Date.parse(time) : fail(name);
};
const evidenceUrl = (value: unknown, name: string): string => {
  const url = new URL(str(value, 2000, name));
  return url.protocol === 'https:' && !url.username && !url.password && !/^(localhost|127\.|\[)/i.test(url.hostname)
    ? url.toString() : fail(name);
};
const normalize = (value: string): string => value.toLowerCase().normalize('NFKC').replace(/[\p{P}\p{Z}]/gu, '');
const point = (value: unknown, name: string): number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 3 ? Number(value) : fail(name);

export function selectLifeTopics(input: unknown, asOf: string) {
  const ref = instant(asOf, 'as_of');
  const board = record(input, '选题板');
  if (board.schema_version !== '1.0.0' || (board.fixture !== undefined && typeof board.fixture !== 'boolean')) fail('schema_version / fixture');
  const history = list(board.history ?? [], 0, 64, 'history').map((raw) => {
    const row = record(raw, 'history item');
    return { id: slug(row.id, 'history.id'), pillar: pick(row.pillar, PILLARS, 'history.pillar'), date: instant(row.published_at, 'history.published_at') };
  }).filter(row => row.date <= ref).sort((a, b) => b.date - a.date);
  const seenHistory = new Set<string>();
  const recent = history.filter(row => {
    if (seenHistory.has(row.id)) return false;
    seenHistory.add(row.id);
    return row.date >= ref - 30 * 86_400_000;
  }).slice(0, 20);
  const seen = new Set<string>();
  const rows = list(board.topics, 0, 60, 'topics').map(raw => {
    const row = record(raw, 'topic');
    const id = slug(row.id, 'topic.id');
    if (seen.has(id)) fail(`重复话题 ID ${id}`);
    seen.add(id);
    const pillar = pick(row.pillar, PILLARS, 'topic.pillar');
    const topic = str(row.topic, 120, 'topic.topic');
    const audience = str(row.audience, 120, 'topic.audience');
    const payoff = str(row.payoff, 160, 'topic.payoff');
    const format = pick(row.format, FORMATS, 'topic.format');
    const track = pick(row.track, TRACKS, 'topic.track');
    const clarity = point(row.clarity, 'topic.clarity');
    const visual = point(row.visual, 'topic.visual');
    const observations = list(row.observations, 0, 16, 'topic.observations').map(s => {
      const e = record(s, 'observation');
      const platform = pick(e.platform, CHANNELS, 'observation.platform');
      const kind = pick(e.kind, KINDS, 'observation.kind');
      const provenance = pick(e.provenance, ['official', 'first_party', 'archive'] as const, 'observation.provenance');
      return { platform, kind, provenance, url: evidenceUrl(e.url, 'observation.url'),
        observed_at: new Date(instant(e.observed_at, 'observation.observed_at')).toISOString(),
        note: str(e.note, 200, 'observation.note') };
    });
    // Providers mirroring one platform are not independent, no cross-platform raw popularity arithmetic.
    const usable = observations.filter(e => {
      const age = ref - Date.parse(e.observed_at);
      return age >= 0 && age <= TTL[track] * 3_600_000;
    });
    const independent = new Set(usable.map(e => e.platform)).size;
    const strong = usable.some(e => e.provenance !== 'archive');
    const mix = recent.length ? SHARE[pillar] - recent.filter(item => item.pillar === pillar).length / recent.length : 0;
    const score = 3 * clarity + 3 * visual + 2 * Math.min(3, independent) + Number(strong);
    const reasons: string[] = [];
    if (seenHistory.has(id)) reasons.push('已有发布记录');
    if (clarity < 2 || visual < 2) reasons.push('范围不够具体或无法展示');
    if (!strong && independent < 2) reasons.push('缺可用的一方证据或至少两个不同平台的旁证');
    if (track === 'event' && (!usable.length || !strong)) reasons.push('热点已过期或未获一方佐证');
    return { id, pillar, topic, audience, payoff, format, track, score, mix: Number(mix.toFixed(4)), independent,
      observations, usable, reasons, eligible: !reasons.length };
  });
  rows.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || b.mix - a.mix || (a.id < b.id ? -1 : 1));
  const topics = new Set<string>();
  for (const row of rows) {
    if (!row.eligible) continue;
    const key = normalize(row.topic);
    if (topics.has(key)) { row.eligible = false; row.reasons.push('本轮相同题目已占位'); }
    else topics.add(key);
  }
  return { schema_version: '1.0.0', as_of: new Date(ref).toISOString(), fixture: board.fixture === true, target_mix: SHARE,
    shortlist: rows.filter(x => x.eligible).slice(0, 3), rows };
}
