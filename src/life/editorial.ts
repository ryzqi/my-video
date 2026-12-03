/** Input contract for the bilingual 普通人生活研究所 workflow.
 * Validation checks structure and editorial invariants, not source authenticity or claim entailment.
 */
export const LIFE_PILLARS = ['wealth', 'health', 'children', 'society'] as const;
export type LifePillar = typeof LIFE_PILLARS[number];
export const LIFE_PILLAR_MIX: Record<LifePillar, number> = {
  wealth: 30, health: 25, children: 25, society: 20,
};
export const LIFE_RISK_FACTORS = [
  'medical_advice', 'financial_advice', 'child_psychology', 'legal_advice', 'minor_privacy', 'unverified_sensitive_claim',
] as const;
export type LifeRiskFactor = typeof LIFE_RISK_FACTORS[number];

export interface LifeSource {
  id: string;
  kind: 'primary' | 'secondary';
  url: string;
  title: string;
  accessed_at: string;
  excerpt: string;
}

export interface LifeClaim {
  id: string;
  source_ids: string[];
  zh: string;
  en: string;
}

export interface LifeScene {
  narration: string;
  headline: string;
  detail?: string;
  claim_ids: string[];
}

export interface LifeEditorial {
  schema_version: '1.0.0';
  id: string;
  pillar: LifePillar;
  topic: string;
  risk: 'low' | 'review_required';
  risk_factors: LifeRiskFactor[];
  sources: LifeSource[];
  claims: LifeClaim[];
  versions: { zh: { scenes: LifeScene[] }; en: { scenes: LifeScene[] } };
  copy: {
    douyin: { title: string; body: string; topics: string[] };
    xhs: { title: string; body: string; topics: string[] };
    youtube: { title: string; desc: string; tags: string[] };
  };
}

type JsonObject = Record<string, unknown>;
const fail = (label: string, reason: string): never => { throw new Error(`编辑契约 ${label}：${reason}`); };
const optional = new Set(['detail']);
const object = (raw: unknown, label: string, keys: string[]): JsonObject => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail(label, '必须是对象');
  const row = raw as JsonObject;
  for (const key of Object.keys(row)) if (!keys.includes(key)) fail(`${label}.${key}`, '未知字段');
  for (const key of keys) if (!optional.has(key) && !Object.hasOwn(row, key)) fail(`${label}.${key}`, '缺少字段');
  return row;
};
const multi = (raw: unknown, label: string, min: number, max: number): unknown[] => {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) return fail(label, `必须有 ${min}–${max} 项`);
  return raw;
};
const string = (raw: unknown, label: string, min: number, max: number, singleLine = false): string => {
  if (typeof raw !== 'string' || raw !== raw.trim()) return fail(label, '必须是无首尾空白的文本');
  const len = Array.from(raw).length;
  if (len < min || len > max) return fail(label, `文本必须为 ${min}–${max} 个字符`);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(raw) || (singleLine && /[\r\n\t]/u.test(raw))) return fail(label, '含不支持的控制字符或换行');
  return raw;
};
const oneOf = <T extends string>(raw: unknown, choices: readonly T[], label: string): T => {
  if (typeof raw !== 'string' || !choices.includes(raw as T)) return fail(label, `必须为 ${choices.join('、')} 之一`);
  return raw as T;
};
const id = (raw: unknown, label: string): string => {
  const value = string(raw, label, 1, 48, true);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(value)) return fail(label, '必须是 ASCII 短 ID，且不能是设备保留名');
  return value;
};
const distinct = (values: string[], label: string): string[] => {
  if (new Set(values).size !== values.length) fail(label, '包含重复项');
  return values;
};
const ids = (raw: unknown, label: string, min: number, max: number): string[] =>
  distinct(multi(raw, label, min, max).map((value, index) => id(value, `${label}[${index}]`)), label);
const zhText = (value: string, label: string): string => {
  if (!/\p{Script=Han}/u.test(value)) fail(label, '未检测到中文');
  return value;
};
const enText = (value: string, label: string, minWords: number): string => {
  if (/\p{Script=Han}/u.test(value) || (value.match(/[a-z]+(?:['’][a-z]+)?/giu)?.length ?? 0) < minWords) {
    fail(label, '需提供独立英文表述，不把中文稿直接复用到 YouTube');
  }
  return value;
};

const publicSource = (raw: unknown, label: string): string => {
  const value = string(raw, label, 10, 2000, true);
  let parsed: URL;
  try { parsed = new URL(value); } catch { return fail(label, '不是有效 URL'); }
  const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password
    || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/u.test(host)
    || /\.(?:local|internal|example|invalid|test|localhost)$/u.test(host)
    || /^(?:example\.(?:com|net|org)|localhost)$/u.test(host)) {
    return fail(label, '来源应为可公开核对的 HTTPS URL，不能使用凭证、内网或占位域名');
  }
  return value;
};

const sourceDate = (raw: unknown, label: string): string => {
  const value = string(raw, label, 10, 24, true);
  const date = new Date(value);
  if (!/^(?:\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/u.test(value)
    || !Number.isFinite(+date)
    || (value.length === 10
      ? date.toISOString().slice(0, 10) !== value
      : date.toISOString().replace(/\.000Z$/u, 'Z') !== value.replace(/\.000Z$/u, 'Z'))
    || +date > Date.now() + 300_000) {
    return fail(label, '需真实访问日期 YYYY-MM-DD 或 UTC ISO 时间，不能是未来时间');
  }
  return value;
};

const noUnqualifiedPromises = /稳赚不赔|零风险(?:赚钱|获利)|保本保收益|保证(?:提分|治愈|翻倍|赚钱|增收)|百分百(?:治愈|有效|赚钱)|一夜暴富|\b(?:guaranteed\s+(?:returns?|cure|profits?|income|results?)|risk[- ]free\s+(?:investment|profit|income)|cures?\s+everything)\b/iu;
const riskMarkers: Array<[LifeRiskFactor, RegExp]> = [
  ['medical_advice', /自行(?:停药|换药|加量|减量)|替代(?:治疗|就医|处方)|无需就医|(?:诊断|治愈)(?:抑郁症|糖尿病|癌症)|(?:解读|看懂|怎么读|怎么看)(?:个人)?体检报告|(?:个体化|个性化)(?:治疗|用药)|(?:\b(?:stop taking|double the dose|replace your prescription|diagnose yourself)\b)/iu],
  ['financial_advice', /(?:推荐|买入|卖出)(?:个股|某只股票)|(?:今日|现在|明天)买入(?:股票|基金|加密货币)|定制投资方案|(?:\b(?:buy this stock|sell all your shares|put your savings into|personalized investment advice)\b)/iu],
  ['child_psychology', /给孩子(?:诊断|用药)|孩子(?:肯定|一定)(?:有|患)(?:多动症|自闭症|抑郁症)|孩子的心理诊断|判断孩子是否患有|(?:\b(?:diagnose your child|your child definitely has (?:adhd|autism|depression))\b)/iu],
  ['legal_advice', /(?:代写|提供)(?:起诉状|法律意见)|(?:一定|稳赢)(?:胜诉|打赢官司)|\bguaranteed to win (?:your case|in court)\b/iu],
  ['minor_privacy', /(?:公布|晒出|公开)(?:孩子|儿童|学生)(?:姓名|住址|学号)|\b(?:publish|share) (?:the |your )?child(?:'s|’s) (?:full name|address|school record)\b/iu],
];
const prohibited = /(?:冒充|假扮)(?:医生|专家|老师)|(?:合成画面|AI画面)(?:冒充|假装)(?:真实|实拍)|\b(?:pretend to be|impersonate) (?:a |an )?(?:doctor|teacher|expert)\b|\bpass synthetic footage off as real\b/iu;

// Percentages are especially easy to invent. This structural guard still requires human or verified research checks for meaning and generalizability.
const percentTokens = (value: string): string[] => [...value.normalize('NFKC').matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/giu)].map(match => match[1]!);
const checkPercents = (value: string, supported: Set<string>, label: string): void => {
  for (const token of percentTokens(value)) if (!supported.has(token)) fail(label, `百分比 ${token}% 没有对应有据事实`);
};

const scene = (raw: unknown, label: string, language: 'zh' | 'en'): LifeScene => {
  const row = object(raw, label, ['narration', 'headline', 'detail', 'claim_ids']);
  const local = (value: unknown, key: string, min: number, max: number, words: number) => {
    const path = `${label}.${key}`;
    const result = string(value, path, min, max, true);
    return language === 'zh' ? zhText(result, path) : enText(result, path, words);
  };
  return {
    narration: local(row.narration, 'narration', 8, language === 'zh' ? 180 : 450, 4),
    headline: local(row.headline, 'headline', 2, language === 'zh' ? 32 : 80, 2),
    ...(row.detail === undefined ? {} : { detail: local(row.detail, 'detail', 2, language === 'zh' ? 80 : 200, 2) }),
    claim_ids: ids(row.claim_ids, `${label}.claim_ids`, 0, 12),
  };
};

const tagList = (raw: unknown, label: string, isEnglish: boolean): string[] => {
  const values = multi(raw, label, 1, 8).map((value, index) => {
    const path = `${label}[${index}]`;
    const result = string(value, path, 2, 35, true);
    if (/[#,，]/u.test(result)) fail(path, '话题是单个标签，不能包含 # 或逗号');
    if (isEnglish) enText(result, path, 1);
    return result;
  });
  distinct(values.map(value => value.normalize('NFKC').toLowerCase()), label);
  return values;
};

export function validateLifeEditorial(raw: unknown): LifeEditorial {
  const row = object(raw, 'episode', ['schema_version', 'id', 'pillar', 'topic', 'risk', 'risk_factors', 'sources', 'claims', 'versions', 'copy']);
  const schema_version = oneOf(row.schema_version, ['1.0.0'] as const, 'schema_version');
  const pillar = oneOf(row.pillar, LIFE_PILLARS, 'pillar');
  const topic = zhText(string(row.topic, 'topic', 3, 100, true), 'topic');
  const risk = oneOf(row.risk, ['low', 'review_required'] as const, 'risk');
  const risk_factors = multi(row.risk_factors, 'risk_factors', 0, LIFE_RISK_FACTORS.length)
    .map((entry, index) => oneOf(entry, LIFE_RISK_FACTORS, `risk_factors[${index}]`));
  distinct(risk_factors, 'risk_factors');
  if ((risk === 'low') !== (risk_factors.length === 0)) fail('risk_factors', '低风险必须无风险标记；待人工复核必须列出原因');

  const sources: LifeSource[] = multi(row.sources, 'sources', 1, 24).map((entry, index) => {
    const path = `sources[${index}]`;
    const source = object(entry, path, ['id', 'kind', 'url', 'title', 'accessed_at', 'excerpt']);
    return {
      id: id(source.id, `${path}.id`), kind: oneOf(source.kind, ['primary', 'secondary'] as const, `${path}.kind`),
      url: publicSource(source.url, `${path}.url`), title: string(source.title, `${path}.title`, 3, 180, true),
      accessed_at: sourceDate(source.accessed_at, `${path}.accessed_at`),
      excerpt: string(source.excerpt, `${path}.excerpt`, 8, 1200),
    };
  });
  distinct(sources.map(source => source.id), 'sources.id');
  const bySource = new Map(sources.map(source => [source.id, source]));
  const claims: LifeClaim[] = multi(row.claims, 'claims', 1, 24).map((entry, index) => {
    const path = `claims[${index}]`;
    const claim = object(entry, path, ['id', 'source_ids', 'zh', 'en']);
    const source_ids = ids(claim.source_ids, `${path}.source_ids`, 1, 12);
    const referenced = source_ids.map(key => bySource.get(key) ?? fail(`${path}.source_ids`, `未知来源 ${key}`));
    const primary = referenced.filter(source => source.kind === 'primary');
    if (!primary.length) fail(path, '每条事实至少需要一个一手来源');
    const zh = zhText(string(claim.zh, `${path}.zh`, 3, 200), `${path}.zh`);
    const en = enText(string(claim.en, `${path}.en`, 5, 500), `${path}.en`, 3);
    const supported = new Set(primary.flatMap(source => percentTokens(source.excerpt)));
    checkPercents(zh, supported, `${path}.zh`);
    checkPercents(en, supported, `${path}.en`);
    return { id: id(claim.id, `${path}.id`), source_ids, zh, en };
  });
  distinct(claims.map(claim => claim.id), 'claims.id');
  const byClaim = new Map(claims.map(claim => [claim.id, claim]));
  const rawVersions = object(row.versions, 'versions', ['zh', 'en']);
  const versions = Object.fromEntries((['zh', 'en'] as const).map(language => {
    const path = `versions.${language}`;
    const version = object(rawVersions[language], path, ['scenes']);
    const scenes = multi(version.scenes, `${path}.scenes`, 2, 12).map((item, index) => scene(item, `${path}.scenes[${index}]`, language));
    if (new Set(scenes.map(item => item.narration)).size !== scenes.length) fail(path, '不能重复使用同一场景旁白');
    const referenced = new Set<string>();
    for (const item of scenes) {
      const allowed = new Set<string>();
      for (const key of item.claim_ids) {
        const claim = byClaim.get(key) ?? fail(path, `未知事实 ${key}`);
        referenced.add(key);
        for (const token of percentTokens(claim[language])) allowed.add(token);
      }
      checkPercents([item.narration, item.headline, item.detail ?? ''].join('\n'), allowed, path);
    }
    for (const claim of claims) if (!referenced.has(claim.id)) fail(path, `缺少对事实 ${claim.id} 的场景引用；中英必须覆盖同一组事实`);
    return [language, { scenes }];
  })) as LifeEditorial['versions'];

  const rawCopy = object(row.copy, 'copy', ['douyin', 'xhs', 'youtube']);
  const domesticCopy = (platform: 'douyin' | 'xhs') => {
    const path = `copy.${platform}`;
    const copy = object(rawCopy[platform], path, ['title', 'body', 'topics']);
    return {
      title: zhText(string(copy.title, `${path}.title`, 4, platform === 'xhs' ? 20 : 55, true), `${path}.title`),
      body: zhText(string(copy.body, `${path}.body`, 8, platform === 'xhs' ? 900 : 350), `${path}.body`),
      topics: tagList(copy.topics, `${path}.topics`, false),
    };
  };
  const yt = object(rawCopy.youtube, 'copy.youtube', ['title', 'desc', 'tags']);
  const copy: LifeEditorial['copy'] = {
    douyin: domesticCopy('douyin'),
    xhs: domesticCopy('xhs'),
    youtube: {
      title: enText(string(yt.title, 'copy.youtube.title', 6, 90, true), 'copy.youtube.title', 3),
      desc: enText(string(yt.desc, 'copy.youtube.desc', 20, 4000), 'copy.youtube.desc', 5),
      tags: tagList(yt.tags, 'copy.youtube.tags', true),
    },
  };
  const normalized = (value: string) => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
  if (normalized(copy.douyin.title) === normalized(copy.xhs.title) || normalized(copy.douyin.body) === normalized(copy.xhs.body)) {
    fail('copy', '抖音和小红书各需独立标题、正文，不能只改标点');
  }
  checkPercents([copy.douyin.title, copy.douyin.body, ...copy.douyin.topics, copy.xhs.title, copy.xhs.body, ...copy.xhs.topics].join('\n'), new Set(claims.flatMap(c => percentTokens(c.zh))), 'copy.zh');
  checkPercents([copy.youtube.title, copy.youtube.desc, ...copy.youtube.tags].join('\n'), new Set(claims.flatMap(c => percentTokens(c.en))), 'copy.youtube');

  const publicText = [
    topic,
    ...claims.flatMap(claim => [claim.zh, claim.en]),
    ...Object.values(versions).flatMap(version => version.scenes.flatMap(item => [item.narration, item.headline, item.detail ?? ''])),
    copy.douyin.title, copy.douyin.body, ...copy.douyin.topics, copy.xhs.title, copy.xhs.body, ...copy.xhs.topics,
    copy.youtube.title, copy.youtube.desc, ...copy.youtube.tags,
  ].join('\n');
  if (noUnqualifiedPromises.test(publicText)) fail('episode', '不得承诺收益、提分、治愈或其他确定结果');
  if (prohibited.test(publicText)) fail('episode', '不得冒充专家或将合成画面说成真实拍摄');
  for (const [factor, marker] of riskMarkers) if (marker.test(publicText) && !risk_factors.includes(factor)) {
    fail('risk_factors', `内容命中风险标记 ${factor}，不能按未标记内容入队`);
  }
  return { schema_version, id: id(row.id, 'id'), pillar, topic, risk, risk_factors, sources, claims, versions, copy };
}

/** Local automated handoff is low-risk only; there is deliberately no approval override in this input. */
export function assertLifePublicationAllowed(raw: unknown): void {
  const draft = validateLifeEditorial(raw);
  if (draft.risk !== 'low') fail('risk', `待人工复核，禁止进入自动发布交付：${draft.risk_factors.join('、')}`);
}
