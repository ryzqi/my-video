/** Input contract for the Chinese 普通人的 AI 实操 workflow.
 * Validation checks structure and editorial invariants, not source authenticity or claim entailment.
 */
import { parseAll, parseGroups } from './records.ts';
import { canvasImages, canvasText, parseLifeCanvas, type LifeCanvas } from './canvas.ts';
import { DOUYIN_HOOK_LENSES, XHS_HOOK_LENSES, type LifeHookPair } from './attention.ts';
import { LIFE_VIDEO_LOOKS, type LifeVideoLook } from './creative-direction.ts';
import { LIFE_LAYOUTS as LIFE_VISUAL_LAYOUTS, LIFE_PROPS as LIFE_VISUAL_PROPS } from './visual-contract.ts';
import { parseLifePanels, type LifePanel } from './visual-contract.ts';
export { LIFE_LAYOUTS as LIFE_VISUAL_LAYOUTS, LIFE_PROPS as LIFE_VISUAL_PROPS } from './visual-contract.ts';

export const LIFE_PILLARS = ['everyday', 'wealth', 'health', 'children', 'society'] as const;
export type LifePillar = typeof LIFE_PILLARS[number];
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
}

export const LIFE_SCENE_BEATS = ['hook', 'stakes', 'mechanism', 'example', 'takeaway'] as const;
export type LifeSceneBeat = typeof LIFE_SCENE_BEATS[number];
export interface LifeVisualBrief {
  layout: typeof LIFE_VISUAL_LAYOUTS[number];
  prop: typeof LIFE_VISUAL_PROPS[number];
  labels?: string[];
  panels?: LifePanel[];
  canvas?: LifeCanvas;
}

export interface LifeScene {
  narration: string;
  headline: string;
  detail?: string;
  claim_ids: string[];
  beat?: LifeSceneBeat;
  /** Internal transition note, never an overlay or a line of narration. */
  bridge?: string;
  visual?: LifeVisualBrief;
  visual_action?: ReturnType<typeof visualAction>;
}

export const LIFE_NOTE_ROLES = ['cover', 'compare', 'explain', 'example', 'action'] as const;
export const LIFE_NOTE_COVER_LAYOUTS = ['headline-first', 'illustration-first', 'split-proof', 'field-guide', 'type-poster', 'contact-sheet'] as const;
export type LifeNoteCoverLayout = typeof LIFE_NOTE_COVER_LAYOUTS[number];
export interface LifeNoteCard {
  role: typeof LIFE_NOTE_ROLES[number];
  cover_layout?: LifeNoteCoverLayout;
  headline: string;
  detail: string;
  items: { label: string; text: string }[];
  claim_ids: string[];
}

export interface LifeEditorial {
  schema_version: '2.0.0';
  id: string;
  pillar: LifePillar;
  topic: string;
  risk: 'low' | 'review_required';
  risk_factors: LifeRiskFactor[];
  sources: LifeSource[];
  claims: LifeClaim[];
  scenes: LifeScene[];
  video_look?: LifeVideoLook;
  hook_lenses?: LifeHookPair;
  xhs_cards?: LifeNoteCard[];
  copy: {
    douyin: { title: string; body: string; topics: string[]; claim_ids?: string[] };
    xhs: { title: string; body: string; topics: string[]; claim_ids?: string[] };
  };
}

type JsonObject = Record<string, unknown>;
const fail = (label: string, reason: string): never => { throw new Error(`编辑契约 ${label}：${reason}`); };
const object = (raw: unknown, label: string, keys: string[], optional: string[] = []): JsonObject => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail(label, '必须是对象');
  const row = raw as JsonObject;
  for (const key of Object.keys(row)) if (!keys.includes(key)) fail(`${label}.${key}`, '未知字段');
  for (const key of keys) if (!optional.includes(key) && !Object.hasOwn(row, key)) fail(`${label}.${key}`, '缺少字段');
  return row;
};
const multi = (raw: unknown, label: string, min: number, max: number): unknown[] => {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) return fail(label, `必须有 ${min}–${max} 项`);
  return raw;
};
const string = (raw: unknown, label: string, min: number, max: number, singleLine = false): string => {
  if (typeof raw !== 'string' || raw !== raw.trim()) return fail(label, '必须是无首尾空白的文本');
  const len = Array.from(raw).length;
  if (len < min || len > max) return fail(label, `文本必须为 ${min}–${max} 个字符，当前 ${len} 个`);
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
export const detectLifeRiskMarkers = (value: string): LifeRiskFactor[] =>
  riskMarkers.filter(([, marker]) => marker.test(value)).map(([factor]) => factor);
const prohibited = /(?:冒充|假扮)(?:医生|专家|老师)|(?:合成画面|AI画面)(?:冒充|假装)(?:真实|实拍)|\b(?:pretend to be|impersonate) (?:a |an )?(?:doctor|teacher|expert)\b|\bpass synthetic footage off as real\b/iu;

// Percentages are especially easy to invent. This structural guard still requires human or verified research checks for meaning and generalizability.
const percentTokens = (value: string): string[] => [...value.normalize('NFKC').matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/giu)].map(match => match[1]!);
const checkPercents = (value: string, supported: Set<string>, label: string): void => {
  for (const token of percentTokens(value)) if (!supported.has(token)) fail(label, `百分比 ${token}% 没有对应有据事实`);
};

const visualBrief = (raw: unknown, label: string): LifeVisualBrief => {
  const value = object(raw, label, ['layout', 'prop', 'labels', 'panels', 'canvas'], ['labels', 'panels', 'canvas']);
  const layout = oneOf(value.layout, LIFE_VISUAL_LAYOUTS, `${label}.layout`);
  const prop = oneOf(value.prop, LIFE_VISUAL_PROPS, `${label}.prop`);
  if (layout === 'canvas') {
    if (value.labels !== undefined || value.panels !== undefined) fail(label,'canvas 图层自行排版，不能另加 labels 或 panels');
    return {layout,prop,canvas:parseLifeCanvas(value.canvas,`${label}.canvas`)};
  }
  if (value.canvas !== undefined) fail(label,'只有 canvas 布局可以指定图层');
  const panels = value.panels === undefined ? {} : {panels: parseLifePanels(value.panels, layout)};
  if (value.labels === undefined) return { layout, prop, ...panels };
  const min = layout === 'compare' || layout === 'steps' ? 2 : 1;
  const max = layout === 'steps' ? 3 : 2;
  const labels = multi(value.labels, `${label}.labels`, min, max).map((entry, index) => {
    const path = `${label}.labels[${index}]`;
    const text = string(entry, path, 1, 13, true);
    const units = Array.from(text).reduce((sum, part) => sum + (part.codePointAt(0)! < 128 ? 62 : 100), 0);
    if (units > 800) fail(path, '请使用简短标签，不超过 8 个显示单位');
    return text;
  });
  distinct(labels.map(text => text.normalize('NFKC').toLowerCase()), `${label}.labels`);
  return { layout, prop, labels, ...panels };
};

function visualAction(raw: unknown, path: string) {
  const row = object(raw, path, ['visual_type','viewer_question','visual_proof','start_state','action','end_state','emotional_beat'], ['emotional_beat']);
  const field = (key: string, min = 3) => string(row[key], `${path}.${key}`, min, 120, true);
  const start_state = field('start_state'), action = field('action'), end_state = field('end_state');
  distinct([start_state, action, end_state].map(skeletonText), path);
  return {
    visual_type: oneOf(row.visual_type, ['screen-demo','before-after','process','focus','scene','kinetic-type'] as const, `${path}.visual_type`),
    viewer_question: field('viewer_question'), visual_proof: field('visual_proof', 1),
    start_state, action, end_state,
    ...(row.emotional_beat === undefined ? {} : {emotional_beat:field('emotional_beat',2)}),
  };
}

const scene = (raw: unknown, label: string): LifeScene => {
  const extra = ['detail', 'beat', 'bridge', 'visual', 'visual_action'];
  const row = object(raw, label, ['narration', 'headline', 'claim_ids', ...extra], extra);
  const local = (value: unknown, key: string, min: number, max: number) => {
    const path = `${label}.${key}`;
    const result = string(value, path, min, max, true);
    return zhText(result, path);
  };
  return {
    narration: local(row.narration, 'narration', 8, 180),
    headline: local(row.headline, 'headline', 2, 32),
    ...(row.detail === undefined ? {} : { detail: local(row.detail, 'detail', 2, 80) }),
    ...(row.beat === undefined ? {} : { beat: oneOf(row.beat, LIFE_SCENE_BEATS, `${label}.beat`) }),
    ...(row.bridge === undefined ? {} : { bridge: local(row.bridge, 'bridge', 5, 90) }),
    ...(row.visual === undefined ? {} : { visual: visualBrief(row.visual, `${label}.visual`) }),
    ...(row.visual_action === undefined ? {} : {visual_action:visualAction(row.visual_action, `${label}.visual_action`)}),
    claim_ids: ids(row.claim_ids, `${label}.claim_ids`, 0, 12),
  };
};

const scenePublicText = (item: LifeScene): string[] =>
  [item.narration, item.headline, item.detail ?? '', ...(item.visual?.labels ?? []),
    ...(item.visual?.canvas ? canvasText(item.visual.canvas) : []),
    ...(item.visual?.panels ?? []).flatMap(panel => [panel.title, ...panel.lines])];

const tagList = (raw: unknown, label: string, max: number): string[] => {
  const values = multi(raw, label, 1, max).map((value, index) => {
    const path = `${label}[${index}]`;
    const result = string(value, path, 2, 35, true);
    if (/[#,，\s]/u.test(result)) fail(path, '话题是单个标签，不能包含 # 或逗号');
    return result;
  });
  distinct(values.map(value => value.normalize('NFKC').toLowerCase()), label);
  return values;
};

export function validateLifeEditorial(raw: unknown): LifeEditorial {
  const row = object(raw, 'episode', ['schema_version', 'id', 'pillar', 'topic', 'risk', 'risk_factors', 'sources', 'claims', 'scenes', 'copy', 'xhs_cards', 'video_look', 'hook_lenses'], ['xhs_cards', 'video_look', 'hook_lenses']);
  const video_look = row.video_look === undefined ? undefined : oneOf(row.video_look, LIFE_VIDEO_LOOKS, 'video_look');
  const lens = row.hook_lenses === undefined ? undefined : object(row.hook_lenses, 'hook_lenses', ['douyin', 'xhs']);
  const hook_lenses = lens && { douyin: oneOf(lens.douyin, DOUYIN_HOOK_LENSES, 'hook_lenses.douyin'), xhs: oneOf(lens.xhs, XHS_HOOK_LENSES, 'hook_lenses.xhs') };
  const schema_version = oneOf(row.schema_version, ['2.0.0'] as const, 'schema_version');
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
    const claim = object(entry, path, ['id', 'source_ids', 'zh']);
    const source_ids = ids(claim.source_ids, `${path}.source_ids`, 1, 12);
    const referenced = source_ids.map(key => bySource.get(key) ?? fail(`${path}.source_ids`, `未知来源 ${key}`));
    const primary = referenced.filter(source => source.kind === 'primary');
    if (!primary.length) fail(path, '每条事实至少需要一个一手来源');
    const zh = zhText(string(claim.zh, `${path}.zh`, 3, 200), `${path}.zh`);
    const supported = new Set(primary.flatMap(source => percentTokens(source.excerpt)));
    checkPercents(zh, supported, `${path}.zh`);
    return { id: id(claim.id, `${path}.id`), source_ids, zh };
  });
  distinct(claims.map(claim => claim.id), 'claims.id');
  const byClaim = new Map(claims.map(claim => [claim.id, claim]));
  const scenes = parseAll(multi(row.scenes, 'scenes', 2, 12), (item, index) => scene(item, `scenes[${index}]`));
  if (new Set(scenes.map(item => item.narration)).size !== scenes.length) fail('scenes', '不能重复使用同一场景旁白');
  const referenced = new Set<string>();
  for (const item of scenes) {
    const allowed = new Set<string>();
    for (const key of item.claim_ids) {
      const claim = byClaim.get(key) ?? fail('scenes', `未知事实 ${key}`);
      referenced.add(key);
      for (const token of percentTokens(claim.zh)) allowed.add(token);
    }
    checkPercents(scenePublicText(item).join('\n'), allowed, 'scenes');
  }
  for (const claim of claims) if (!referenced.has(claim.id)) fail('scenes', `缺少对事实 ${claim.id} 的场景引用`);
  const xhs_cards = row.xhs_cards === undefined ? undefined : parseAll(multi(row.xhs_cards, 'xhs_cards', 5, 5), (raw, index): LifeNoteCard => {
    const path = `xhs_cards[${index}]`;
    const fields = ['role', 'headline', 'detail', 'items', 'claim_ids'];
    const card = index === 0
      ? object(raw, path, [...fields, 'cover_layout'], ['cover_layout'])
      : object(raw, path, fields);
    const role = oneOf(card.role, [LIFE_NOTE_ROLES[index]!], `${path}.role`);
    const cover_layout = card.cover_layout === undefined ? undefined
      : oneOf(card.cover_layout, LIFE_NOTE_COVER_LAYOUTS, `${path}.cover_layout`);
    const text = (raw: unknown, field: string, min: number, max: number) =>
      zhText(string(raw, `${path}.${field}`, min, max, true), `${path}.${field}`);
    const headline = text(card.headline, 'headline', 4, 24);
    const detail = text(card.detail, 'detail', 6, 52);
    const items = multi(card.items, `${path}.items`, role === 'cover' ? 0 : 2, role === 'cover' ? 0 : 2).map((entry, i) => {
      const pair = object(entry, `${path}.items[${i}]`, ['label', 'text']);
      return {label: text(pair.label, `items[${i}].label`, 2, 12), text: text(pair.text, `items[${i}].text`, 4, 48)};
    });
    distinct(items.map(item => item.label), `${path}.items.label`);
    const claim_ids = ids(card.claim_ids, `${path}.claim_ids`, role === 'explain' ? 1 : 0, 12);
    const supported = new Set(claim_ids.flatMap(key => {
      const claim = byClaim.get(key) ?? fail(path, `未知事实 ${key}`);
      return percentTokens(claim.zh);
    }));
    checkPercents([headline, detail, ...items.flatMap(i => [i.label, i.text])].join('\n'), supported, path);
    return {role, headline, detail, items, claim_ids, ...(cover_layout ? {cover_layout} : {})};
  });
  if (xhs_cards) distinct(xhs_cards.map(card => skeletonText(card.headline)), 'xhs_cards.headline');

  const rawCopy = object(row.copy, 'copy', ['douyin', 'xhs']);
  const domesticCopy = (platform: 'douyin' | 'xhs') => {
    const path = `copy.${platform}`;
    const copy = object(rawCopy[platform], path, ['title', 'body', 'topics', 'claim_ids'], ['claim_ids']);
    const title = zhText(string(copy.title, `${path}.title`, 4, platform === 'xhs' ? 20 : 30, true), `${path}.title`);
    const body = zhText(string(copy.body, `${path}.body`, 8, platform === 'xhs' ? 900 : 350), `${path}.body`);
    if (/https?:\/\/|www\.|微信号|评论区领|私信我/iu.test(title + '\n' + body)) fail(path, '发布文案不能包含站外导流');
    const topics = tagList(copy.topics, `${path}.topics`, platform === 'douyin' ? 5 : 8);
    const claim_ids = copy.claim_ids === undefined ? undefined : ids(copy.claim_ids, `${path}.claim_ids`, 1, 12);
    if (claim_ids) checkPercents([title,body,...topics].join('\n'), new Set(claim_ids.flatMap(key =>
      percentTokens((byClaim.get(key) ?? fail(path, `未知事实 ${key}`)).zh))), path);
    return {title,body,topics,...(claim_ids ? {claim_ids} : {})};
  };
  const copy = parseGroups({ douyin: () => domesticCopy('douyin'), xhs: () => domesticCopy('xhs') });
  const normalized = (value: string) => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
  if (normalized(copy.douyin.title) === normalized(copy.xhs.title) || normalized(copy.douyin.body) === normalized(copy.xhs.body)) {
    fail('copy', '抖音和小红书各需独立标题、正文，不能只改标点');
  }
  checkPercents([copy.douyin.title, copy.douyin.body, ...copy.douyin.topics, copy.xhs.title, copy.xhs.body, ...copy.xhs.topics].join('\n'), new Set(claims.flatMap(c => percentTokens(c.zh))), 'copy.zh');

  const publicText = [
    topic,
    ...claims.map(claim => claim.zh),
    ...scenes.flatMap(scenePublicText),
    ...(xhs_cards ?? []).flatMap(card => [card.headline, card.detail, ...card.items.flatMap(item => [item.label, item.text])]),
    copy.douyin.title, copy.douyin.body, ...copy.douyin.topics, copy.xhs.title, copy.xhs.body, ...copy.xhs.topics,
  ].join('\n');
  if (noUnqualifiedPromises.test(publicText)) fail('episode', '不得承诺收益、提分、治愈或其他确定结果');
  if (prohibited.test(publicText)) fail('episode', '不得冒充专家或将合成画面说成真实拍摄');
  for (const factor of detectLifeRiskMarkers(publicText)) if (!risk_factors.includes(factor)) {
    fail('risk_factors', `内容命中风险标记 ${factor}，不能按未标记内容入队`);
  }
  return { schema_version, id: id(row.id, 'id'), pillar, topic, risk, risk_factors, sources, claims, scenes, copy, ...(video_look ? {video_look} : {}), ...(hook_lenses ? {hook_lenses} : {}), ...(xhs_cards ? {xhs_cards} : {}) };
}

const layoutByBeat: Readonly<Record<LifeSceneBeat, readonly LifeVisualBrief['layout'][]>> = {
  hook: ['moment', 'compare'],
  stakes: ['moment', 'compare', 'explain'],
  mechanism: ['explain', 'compare', 'steps'],
  example: ['moment', 'compare', 'explain', 'steps'],
  takeaway: ['resolve', 'steps'],
};
const genericOpening = /^(?:大家好|哈喽大家好|欢迎(?:来到|收看)|今天(?:我们|给大家|要来)聊|你知道吗[！!？?]|(?:hello|hi|hey) everyone\b|welcome (?:back|to)\b|today (?:we(?:'re|’re) going to|we will|we(?:'ll|’ll)) talk about)/iu;
const genericEnding = /^(?:记得点赞|点赞关注|喜欢的话|感谢观看|谢谢观看|别忘了(?:点赞|关注)|(?:please )?(?:like and subscribe|thanks for watching|follow for more)\b)/iu;
const skeletonText = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');

/** Production scene lint. The author still checks that each visual illustrates a real step or distinction. */
export function assertLifeNarrativeReady(raw: unknown): LifeEditorial {
  const draft = validateLifeEditorial(raw);
  const { scenes } = draft;
  const path = 'scenes';
  const custom = scenes.some(scene => scene.visual?.canvas);
  if (custom) {
    if (draft.video_look || scenes.some(scene => !scene.visual?.canvas)) fail(path,'逐镜自编的影片使用 canvas，不设置 video_look 或混用旧布局');
    if (!scenes.some(scene => scene.visual?.canvas?.layers.some(layer => layer.from || layer.cue))) fail(path,'请用 from 或 cue 展示至少一处实际变化');
  } else if (scenes.length < 5 || scenes.length > 10) fail(path, '正式叙事需要 5–10 镜，讲清任务、适用条件、关键做法、用例和下一步');
  const beats = new Set<LifeSceneBeat>();
  const layouts = new Set<LifeVisualBrief['layout']>();
  const bridges = new Set<string>();
  let previous = -1;
  for (const [index, item] of scenes.entries()) {
    const scenePath = `${path}[${index}]`;
    const beat = item.beat ?? fail(scenePath, '缺少 beat');
    const visual = item.visual ?? fail(scenePath, '缺少 visual');
    const rank = LIFE_SCENE_BEATS.indexOf(beat);
    if ((!custom && rank < previous) || (index === 0 && beat !== 'hook') || (index === scenes.length - 1 && beat !== 'takeaway')
      || (beats.has(beat) && (beat === 'hook' || beat === 'takeaway'))) {
      fail(scenePath, custom ? '开头 hook 和结尾 takeaway 各一镜，中段按任务组织' : '顺序应为 hook → stakes → mechanism → example → takeaway；开头和结尾各一镜');
    }
    if (visual.canvas) {
      const lines = canvasText(visual.canvas);
      const initial = canvasText({...visual.canvas,layers:visual.canvas.layers.filter(layer => !layer.cue || layer.from)});
      if (!(index === 0 ? initial : lines).join('').includes(item.headline)) fail(scenePath,'headline 要在画面中排出，首镜从第一帧可见');
      if (item.detail && !lines.join('').includes(item.detail)) fail(scenePath,'detail 要在画面中排出，或省略该字段');
    } else if (!layoutByBeat[beat].includes(visual.layout)) fail(scenePath, `${visual.layout} 不能承载 ${beat} 镜头功能`);
    if ((visual.layout === 'compare' || visual.layout === 'steps') && !visual.labels) fail(scenePath, '对比/步骤镜头需要真实、可读的短标签');
    if (index === 0 && item.bridge !== undefined) fail(scenePath, '第一镜不能引用前一镜');
    if (index > 0) {
      const bridge = item.bridge ?? fail(scenePath, '缺少承接前一镜的 bridge');
      const key = skeletonText(bridge);
      if (key === skeletonText(item.narration) || key === skeletonText(item.headline) || bridges.has(key)) {
        fail(scenePath, 'bridge 要交代承接或变化，不得重复朗读文案或套同一句过场');
      }
      bridges.add(key);
    }
    beats.add(beat);
    layouts.add(visual.layout);
    previous = rank;
  }
  if (custom ? !beats.has('mechanism') || !beats.has('example') : beats.size !== LIFE_SCENE_BEATS.length) fail(path, '缺少必要叙事环节');
  if (!scenes.some(item => item.beat === 'mechanism' && item.claim_ids.length)) fail(path, '机制解释至少绑定一条一手证据事实');
  if (!custom && layouts.size < 3) fail(path, '至少三种具有不同叙事用途的布局，不能做同一张卡片的幻灯片');
  if (new Set(scenes.map(item => skeletonText(item.headline))).size !== scenes.length) fail(path, '各镜要推进信息，不得重复标题');
  const opening = scenes[0]!;
  const closing = scenes.at(-1)!;
  if (Array.from(opening.narration).length > 44 || genericOpening.test(opening.narration)) {
    fail(`${path}[0]`, '用具体处境或冲突开场，不用问候或泛讲题目；开头限 44 字');
  }
  if (genericEnding.test(closing.narration)) fail(path, '最后一镜要给观众可执行的行动，不用求关注收尾');
  const prop = opening.visual!.prop;
  if (!custom && !scenes.some(item => (item.beat === 'example' || item.beat === 'takeaway') && item.visual?.prop === prop)) {
    fail(path, '例子或收尾应回到开场道具，交代原始问题的结果，而不是换题结束');
  }
  return draft;
}

function checkSceneProof(scene: LifeScene, index: number) {
  const path = `scenes[${index}].visual_action`;
  const plan = scene.visual_action ?? fail(path, '逐镜写出问题、动作、前后状态和可读证据');
  const visual = scene.visual ?? fail(path, '缺少画面');
  const panels = visual.panels ?? [];
  if (scene.beat === 'example' && !scene.claim_ids.length) fail(path,'例子要绑定事实');
  if (visual.canvas) {
    const lines = canvasText(visual.canvas);
    if (!lines.some(text => text.includes(plan.visual_proof))) fail(path,'visual_proof 须逐字来自本镜 canvas 文字');
    if (plan.visual_type === 'screen-demo' && !canvasImages(visual.canvas).length) fail(path,'界面引导必须提供可核验的本地裁片');
    if (plan.visual_type === 'before-after' && lines.length < 2 && canvasImages(visual.canvas).length < 2) fail(path,'对照镜需要两种可见状态');
    if (['process','focus'].includes(plan.visual_type) && !visual.canvas.layers.some(layer => layer.from || layer.cue)) fail(path,'流程或焦点镜需要可见变化');
    return;
  }
  const visible = [scene.headline, scene.detail, ...visual.labels ?? [], ...panels.flatMap(p => [p.title, ...p.lines])];
  if (!visible.some(line => line?.includes(plan.visual_proof))) fail(path,'visual_proof 须逐字来自本镜画面，不能只在旁白里');
  if (['hook','mechanism','example'].includes(scene.beat ?? '') && !panels.length) fail(path,'开场、机制与例子需要可见任务面板');
  if (plan.visual_type === 'screen-demo' && !panels.some(p => p.image_sha256)) fail(path,'界面引导必须提供可核验的本地裁片');
  if (plan.visual_type === 'before-after' && !(panels.length === 2 || panels.some(p => p.before_sha256))) fail(path,'前后对照需要双面板或同位前后裁片');
  if (plan.visual_type === 'process' && visual.layout !== 'steps') fail(path,'流程镜使用 steps 标示各节点');
  if (plan.visual_type === 'focus' && !panels.some(p => p.focus !== undefined)) fail(path,'焦点镜需要在面板指定 focus');
}

export function assertCreatorStoryboard(draft: LifeEditorial): void {
  parseGroups({
    scenes: () => parseAll(draft.scenes, checkSceneProof),
    copy: () => parseAll(Object.entries(draft.copy), ([platform, copy]) => {
      if (!copy.claim_ids?.length) fail(`copy.${platform}.claim_ids`, '标明本平台正文依据');
    }),
    example: () => {
      const examples = new Set(draft.scenes.filter(s => s.beat === 'example').flatMap(s => s.claim_ids));
      if (!draft.xhs_cards?.find(c => c.role === 'example')?.claim_ids.some(id => examples.has(id))) {
        fail('xhs_cards','两端例子至少共享一项有据事实');
      }
    },
  });
}

/** Local automated handoff is low-risk only; there is deliberately no approval override in this input. */
export function assertLifePublicationAllowed(raw: unknown): void {
  const draft = validateLifeEditorial(raw);
  if (draft.risk !== 'low') fail('risk', `待人工复核，禁止进入自动发布交付：${draft.risk_factors.join('、')}`);
}
