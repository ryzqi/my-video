import type { LifePillar } from './editorial.ts';
import { checkFields, choice, line as text, plainMarkdown } from './records.ts';
import { CONTENT_PILLARS } from './selection.ts';

export const LIFE_METRIC_PLATFORMS = ['douyin', 'xhs'] as const;
const basic = ['views', 'likes', 'comments', 'shares', 'saves', 'follows'] as const;
const proportions = ['cover_ctr','open_rate','2s_exit_rate','5s_retention','completion_rate'] as const;
export const LIFE_METRIC_FIELDS = [...basic, 'impressions', ...proportions, 'avg_watch_seconds',
  'profile_visits','search_traffic','clicks','leads','conversions','revenue'] as const;
type Measurement = {
  context?: {source:string; definition:string; denominators:Record<string,string>; currency?:string};
  search_queries?: string[];
};
type Column = typeof CONTENT_PILLARS[number];
export const LIFE_METRIC_MIN_COMPARABLE_SAMPLES = 5;
export const LIFE_LIKES_GOAL = 1_000;
const GOAL_OBSERVATION_HOURS = 168;
const GOAL_TOLERANCE_HOURS = 24;
export const LIFE_METRIC_WINDOWS = ['0-24h', '1-3d', '3-7d', '7d+'] as const;

export type LifeMetricPlatform = typeof LIFE_METRIC_PLATFORMS[number];
export type LifeMetricField = typeof LIFE_METRIC_FIELDS[number];
export type LifeMetricValues = Partial<Record<LifeMetricField, number>>;
export type LifeMetricWindow = typeof LIFE_METRIC_WINDOWS[number];

export interface LifeMetricRecord extends Measurement {
  schema_version: '1.0.0';
  content_id: string;
  platform: LifeMetricPlatform;
  post_url: string;
  published_at: string;
  observed_at: string;
  metrics: LifeMetricValues;
}

export interface LifeMetricSnapshot extends Measurement {
  observed_at: string;
  recorded_at: string;
  metrics: LifeMetricValues;
}

export interface LifeMetricHistory {
  content_pillar?: Column;
  schema_version: '1.0.0';
  content_id: string;
  platform: LifeMetricPlatform;
  post_url: string;
  published_at: string;
  pillar: LifePillar;
  topic: string;
  snapshots: LifeMetricSnapshot[];
}

export interface LifeMetricPostReport extends Measurement {
  content_pillar?: Column;
  content_id: string;
  platform: LifeMetricPlatform;
  post_url: string;
  pillar: LifePillar;
  topic: string;
  published_at: string;
  observed_at: string;
  age_hours: number;
  window: LifeMetricWindow;
  metrics: LifeMetricValues;
}

export interface LifeMetricReportGroup {
  context?: Measurement['context'];
  content_pillar?: Column;
  platform: LifeMetricPlatform;
  pillar: LifePillar;
  window: LifeMetricWindow;
  sample_count: number;
  small_sample: boolean;
  medians: Partial<Record<LifeMetricField, { median: number; samples: number }>>;
  rates: {
    like?: { median: number; samples: number };
    engagement?: { median: number; samples: number };
    save?: { median: number; samples: number };
    follow?: { median: number; samples: number };
  };
}

export interface LifeLikesGoalGroup {
  platform: LifeMetricPlatform;
  pillar: LifePillar;
  recorded_posts: number;
  observed_posts: number;
  hits: number;
}

export interface LifeMetricReport {
  generated_at: string;
  post_count: number;
  groups: LifeMetricReportGroup[];
  likes_goal_groups: LifeLikesGoalGroup[];
  posts: LifeMetricPostReport[];
  diagnostics: {content_id:string;platform:LifeMetricPlatform;review:string[]}[];
}

type JsonObject = Record<string, unknown>;
const fail = (path: string, message: string): never => {
  throw new Error(`发布数据 ${path}：${message}`);
};
export const contentId = (raw: unknown, path: string): string => {
  const value = text(raw, path, 48);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(value)) return fail(path, '选题 ID 格式无效');
  return value;
};
export const timestamp = (raw: unknown, path: string): string => {
  const value = text(raw, path, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
    || !Number.isFinite(Date.parse(value))) return fail(path, '必须是带时区的 ISO 8601 日期时间');
  return value;
};
export const platform = (raw: unknown, path: string): LifeMetricPlatform => {
  if (typeof raw !== 'string' || !LIFE_METRIC_PLATFORMS.includes(raw as LifeMetricPlatform)) {
    return fail(path, `平台必须是 ${LIFE_METRIC_PLATFORMS.join('、')} 之一`);
  }
  return raw as LifeMetricPlatform;
};
const pillar = (raw: unknown, path: string): LifePillar => {
  if (typeof raw !== 'string' || !(['everyday', 'wealth', 'health', 'children', 'society'] as const).includes(raw as LifePillar)) {
    return fail(path, '内容支柱无效');
  }
  return raw as LifePillar;
};
export const postUrl = (raw: unknown, path: string): string => {
  const value = text(raw, path, 2000);
  let url: URL;
  try { url = new URL(value); } catch { return fail(path, '必须是有效的公开帖子 URL'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    return fail(path, '帖子 URL 必须为公开 HTTPS 链接，不能包含账号凭证');
  }
  return value;
};
const metricValues = (raw: unknown, path: string): LifeMetricValues => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(path, '必须是指标对象');
  const row = raw as JsonObject;
  const result: LifeMetricValues = {};
  for (const [key, value] of Object.entries(row)) {
    if (!LIFE_METRIC_FIELDS.includes(key as LifeMetricField)) return fail(`${path}.${key}`, '未知指标');
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fail(`${path}.${key}`, '必须是非负安全整数或相应的比例、秒数、金额');
    if (proportions.some(k => k === key)) {
      if (value > 1) fail(key,'比例必须在 0 到 1 之间');
    } else if (key === 'revenue') {
      if (!Number.isSafeInteger(Math.round(value * 100)) || Math.round(value * 100) / 100 !== value) fail(key,'金额最多两位小数');
    } else if (key !== 'avg_watch_seconds' && !Number.isSafeInteger(value)) {
      return fail(`${path}.${key}`, '必须是非负安全整数；缺失指标请省略，不要填 0');
    }
    result[key as LifeMetricField] = value;
  }
  if (!Object.keys(result).length) return fail(path, '至少填写一个实际可见的指标');
  return result;
};
function measurement(row: JsonObject, path: string): Measurement & {metrics:LifeMetricValues} {
  const metrics = metricValues(row.metrics, path + '.metrics');
  if (row.context === undefined) {
    if (row.search_queries !== undefined || Object.keys(metrics).some(key=>!basic.some(k=>k===key))) {
      fail(path + '.context','扩展指标须记录数据来源、口径和分母');
    }
    return {metrics};
  }
  const data = checkFields(row.context,'context',['source','definition','denominators'],['currency']);
  const inputs = checkFields(data.denominators,'context.denominators',[],proportions);
  const denominators: Record<string,string> = {};
  for (const key of proportions) {
    if (metrics[key] !== undefined && inputs[key] === undefined) fail(key,'须记录比例分母');
    if (inputs[key] !== undefined) denominators[key] = text(inputs[key],key,100);
  }
  const currency = data.currency === undefined ? undefined : text(data.currency,'currency',3);
  if ((metrics.revenue !== undefined && !currency) || (currency && !/^[A-Z]{3}$/.test(currency))) fail('currency','收入需要三位大写币种代码');
  const context = {source:text(data.source,'context.source',120),definition:text(data.definition,'context.definition',200),
    denominators,...(currency ? {currency} : {})};
  if (row.search_queries === undefined) return {metrics,context};
  if (!Array.isArray(row.search_queries) || !row.search_queries.length || row.search_queries.length > 50) return fail('search_queries','填写 1–50 项脱敏任务词');
  return {metrics,context,search_queries:row.search_queries.map(q=>text(q,'search_queries',80))};
}

const validateSnapshot = (raw: unknown, path: string): LifeMetricSnapshot => {
  const row = checkFields(raw, path, ['observed_at', 'recorded_at', 'metrics'],['context','search_queries']);
  const observed_at = timestamp(row.observed_at, `${path}.observed_at`);
  const recorded_at = timestamp(row.recorded_at, `${path}.recorded_at`);
  if (Date.parse(recorded_at) < Date.parse(observed_at)) fail(`${path}.recorded_at`, '录入时间不能早于数据观察时间');
  return { observed_at, recorded_at, ...measurement(row,path) };
};

export function validateLifeMetricRecord(raw: unknown): LifeMetricRecord {
  const row = checkFields(raw, 'record', [
    'schema_version', 'content_id', 'platform', 'post_url', 'published_at', 'observed_at', 'metrics',
  ], ['context','search_queries']);
  if (row.schema_version !== '1.0.0') fail('schema_version', '仅支持 1.0.0');
  const published_at = timestamp(row.published_at, 'published_at');
  const observed_at = timestamp(row.observed_at, 'observed_at');
  if (Date.parse(observed_at) < Date.parse(published_at)) fail('observed_at', '数据观察时间不能早于发布时间');
  return {
    schema_version: '1.0.0',
    content_id: contentId(row.content_id, 'content_id'),
    platform: platform(row.platform, 'platform'),
    post_url: postUrl(row.post_url, 'post_url'),
    published_at,
    observed_at,
    ...measurement(row,'record'),
  };
}

export function validateLifeMetricHistory(raw: unknown): LifeMetricHistory {
  const row = checkFields(raw, 'history', [
    'schema_version', 'content_id', 'platform', 'post_url', 'published_at', 'pillar', 'topic', 'snapshots',
  ],['content_pillar']);
  if (row.schema_version !== '1.0.0') fail('history.schema_version', '仅支持 1.0.0');
  const published_at = timestamp(row.published_at, 'history.published_at');
  if (!Array.isArray(row.snapshots) || row.snapshots.length < 1 || row.snapshots.length > 1000) {
    return fail('history.snapshots', '必须有 1–1000 条快照');
  }
  const snapshots = (row.snapshots as unknown[]).map((item, index) => validateSnapshot(item, `history.snapshots[${index}]`));
  const times = snapshots.map(item => Date.parse(item.observed_at));
  if (times.some((time, index) => time < Date.parse(published_at) || (index > 0 && time <= times[index - 1]!))) {
    fail('history.snapshots', '快照必须按观察时间升序排列、时间唯一且不早于发布时间');
  }
  return {
    schema_version: '1.0.0',
    content_id: contentId(row.content_id, 'history.content_id'),
    platform: platform(row.platform, 'history.platform'),
    post_url: postUrl(row.post_url, 'history.post_url'),
    published_at,
    pillar: pillar(row.pillar, 'history.pillar'),
    ...(row.content_pillar === undefined ? {} : {content_pillar:choice(row.content_pillar,CONTENT_PILLARS,'content_pillar')}),
    topic: text(row.topic, 'history.topic', 100),
    snapshots,
  };
}

export function appendLifeMetricRecord(
  previous: LifeMetricHistory | undefined,
  record: LifeMetricRecord,
  content: { pillar: LifePillar; topic: string; content_pillar?: Column },
  recordedAt = new Date().toISOString(),
): LifeMetricHistory {
  const recorded_at = timestamp(recordedAt, 'recorded_at');
  if (Date.parse(recorded_at) < Date.parse(record.observed_at)) {
    fail('recorded_at', '录入时间不能早于数据观察时间');
  }
  if (previous && (
    previous.content_id !== record.content_id || previous.platform !== record.platform
    || previous.post_url !== record.post_url || previous.published_at !== record.published_at
    || previous.pillar !== content.pillar || previous.topic !== content.topic || previous.content_pillar !== content.content_pillar
  )) {
    fail('history', '选题、平台、帖子链接或发布时间与已有记录不一致；不同帖子必须使用不同选题 ID');
  }
  const snapshots = previous ? [...previous.snapshots] : [];
  if (snapshots.some(item => item.observed_at === record.observed_at)) {
    fail('observed_at', '该观察时间已有快照；请勿重复计数');
  }
  snapshots.push({ observed_at: record.observed_at, recorded_at, metrics: record.metrics,
    context:record.context,search_queries:record.search_queries });
  snapshots.sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  return validateLifeMetricHistory({
    schema_version: '1.0.0',
    content_id: record.content_id,
    platform: record.platform,
    post_url: record.post_url,
    published_at: record.published_at,
    pillar: content.pillar,
    content_pillar:content.content_pillar,
    topic: content.topic,
    snapshots,
  });
}

const ageWindow = (hours: number): LifeMetricWindow => hours <= 24 ? '0-24h'
  : hours <= 72 ? '1-3d' : hours <= 168 ? '3-7d' : '7d+';
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const rate = (posts: LifeMetricPostReport[], fields: LifeMetricField[]): { median: number; samples: number } | undefined => {
  const values = posts.flatMap(post => {
    const views = post.metrics.views;
    if (views === undefined || views <= 0 || fields.some(field => post.metrics[field] === undefined)) return [];
    const numerator = fields.reduce((sum, field) => sum + post.metrics[field]!, 0);
    return [numerator / views];
  });
  return values.length ? { median: median(values), samples: values.length } : undefined;
};

function diagnose(post: LifeMetricPostReport, medians: LifeMetricReportGroup['medians'],
  save: LifeMetricReportGroup['rates']['save'], follow: LifeMetricReportGroup['rates']['follow']) {
  const compare = (v: number|undefined, baseline?: {samples:number;median:number}) =>
    v === undefined || !baseline || baseline.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? undefined : Math.sign(v-baseline.median);
  const delta = (key:LifeMetricField) => compare(post.metrics[key],medians[key]);
  const saving = compare(rate([post],['saves'])?.median,save);
  const following = compare(rate([post],['follows'])?.median,follow);
  const review:string[] = [];
  if (delta('impressions') === -1) review.push('曝光偏低，检查任务词与目标读者');
  if ((delta('impressions') ?? -1) >= 0 && (delta('cover_ctr') === -1 || delta('open_rate') === -1)) review.push('检查封面结果和标题是否一致');
  if (delta('2s_exit_rate') === 1 || delta('5s_retention') === -1) review.push('回看开场是否及时兑现，核对首屏对象');
  if (((delta('completion_rate') ?? -1) >= 0 || (delta('avg_watch_seconds') ?? -1) >= 0) && saving === -1) review.push('检查步骤、用例与可保存的清单');
  if (saving === 1 && following === -1) review.push('检查同系列的关注理由');
  if (following === 1 && post.metrics.revenue === 0 && delta('revenue') !== undefined) review.push('复核产品匹配和收入归因窗口');
  return review;
}

export function buildLifeMetricsReport(
  histories: LifeMetricHistory[],
  generatedAt = new Date().toISOString(),
): LifeMetricReport {
  const generated_at = timestamp(generatedAt, 'generated_at');
  const validated = histories.map(history => validateLifeMetricHistory(history));
  const identities = new Set<string>();
  for (const history of validated) {
    const identity = `${history.content_id}:${history.platform}`;
    if (identities.has(identity)) fail('histories', '同一选题与平台只能有一条帖子记录');
    identities.add(identity);
  }
  const posts: LifeMetricPostReport[] = validated.map(history => {
    const latest = history.snapshots.findLast(s=>Date.parse(s.observed_at)<=Date.parse(generated_at));
    if (!latest) return undefined;
    const exactAgeHours = (Date.parse(latest.observed_at) - Date.parse(history.published_at)) / 3_600_000;
    const age_hours = Math.round(exactAgeHours * 100) / 100;
    return {
      content_id: history.content_id,
      platform: history.platform,
      post_url: history.post_url,
      pillar: history.pillar,
      content_pillar:history.content_pillar,
      context:latest.context, search_queries:latest.search_queries,
      topic: history.topic,
      published_at: history.published_at,
      observed_at: latest.observed_at,
      age_hours,
      window: ageWindow(exactAgeHours),
      metrics: latest.metrics,
    };
  }).filter(post=>post!==undefined).sort((a, b) => a.platform.localeCompare(b.platform) || a.window.localeCompare(b.window)
    || a.content_id.localeCompare(b.content_id));

  const buckets = new Map<string, LifeMetricPostReport[]>();
  for (const post of posts) {
    const key = JSON.stringify([post.platform,post.pillar,post.content_pillar,post.window,post.context]);
    const group = buckets.get(key) ?? [];
    group.push(post);
    buckets.set(key, group);
  }
  const diagnostics: LifeMetricReport['diagnostics'] = [];
  const groups: LifeMetricReportGroup[] = [...buckets.values()].map(groupPosts => {
    const first = groupPosts[0]!;
    const medians: LifeMetricReportGroup['medians'] = {};
    for (const field of LIFE_METRIC_FIELDS) {
      const values = groupPosts.flatMap(post => post.metrics[field] === undefined ? [] : [post.metrics[field]!]);
      if (values.length) medians[field] = { median: median(values), samples: values.length };
    }
    const like = rate(groupPosts, ['likes']);
    const engagement = rate(groupPosts, ['likes', 'comments', 'shares']);
    const save = rate(groupPosts, ['saves']);
    const follow = rate(groupPosts, ['follows']);
    for (const post of groupPosts) {
      const review = diagnose(post,medians,save,follow);
      if (review.length) diagnostics.push({content_id:post.content_id,platform:post.platform,review});
    }
    return {
      platform:first.platform, pillar:first.pillar, window:first.window, context:first.context, content_pillar:first.content_pillar,
      sample_count: groupPosts.length,
      small_sample: groupPosts.length < LIFE_METRIC_MIN_COMPARABLE_SAMPLES,
      medians,
      rates: {
        ...(like ? { like } : {}),
        ...(engagement ? { engagement } : {}),
        ...(save ? { save } : {}),
        ...(follow ? { follow } : {}),
      },
    };
  }).sort((a, b) => LIFE_METRIC_PLATFORMS.indexOf(a.platform) - LIFE_METRIC_PLATFORMS.indexOf(b.platform)
    || a.pillar.localeCompare(b.pillar)
    || LIFE_METRIC_WINDOWS.indexOf(a.window) - LIFE_METRIC_WINDOWS.indexOf(b.window));

  // Keep a comparable day-7 checkpoint even when newer snapshots are added.
  // Missing likes are unobserved, not misses; among usable snapshots take the closest.
  const goals = new Map<string, LifeLikesGoalGroup>();
  for (const history of validated) {
    const key = `${history.platform}:${history.pillar}`;
    const group = goals.get(key) ?? {
      platform: history.platform, pillar: history.pillar, recorded_posts: 0, observed_posts: 0, hits: 0,
    };
    goals.set(key, group);
    group.recorded_posts += 1;
    const published = Date.parse(history.published_at);
    let closest = Number.POSITIVE_INFINITY;
    let likes: number | undefined;
    for (const snapshot of history.snapshots) {
      if (snapshot.metrics.likes === undefined || Date.parse(snapshot.observed_at) > Date.parse(generated_at)) continue;
      const ageHours = (Date.parse(snapshot.observed_at) - published) / 3_600_000;
      const distance = Math.abs(ageHours - GOAL_OBSERVATION_HOURS);
      if (distance <= GOAL_TOLERANCE_HOURS && distance < closest) {
        closest = distance;
        likes = snapshot.metrics.likes;
      }
    }
    if (likes === undefined) continue;
    group.observed_posts += 1;
    if (likes >= LIFE_LIKES_GOAL) group.hits += 1;
  }
  const likes_goal_groups = [...goals.values()].sort((a, b) =>
    LIFE_METRIC_PLATFORMS.indexOf(a.platform) - LIFE_METRIC_PLATFORMS.indexOf(b.platform)
    || a.pillar.localeCompare(b.pillar));
  return { generated_at, post_count: posts.length, groups, likes_goal_groups, posts, diagnostics };
}

const platformLabel = (platform: LifeMetricPlatform) => platform === 'douyin' ? '抖音' : '小红书';
const windowLabel = (window: LifeMetricWindow) => ({
  '0-24h': '发布后 0–24 小时', '1-3d': '发布后 1–3 天', '3-7d': '发布后 3–7 天', '7d+': '发布后 7 天以上',
})[window];
const count = (value: number) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value);
const percent = (value: number) => new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(value);

export function renderLifeMetricsMarkdown(report: LifeMetricReport): string {
  const lines = [
    '# 发布数据复盘',
    '',
    `生成时间：${report.generated_at}`,
    '',
    '> 仅统计操作者提供的原始平台数据；每条内容只取最新快照，历史快照保留但不重复计样本。按平台、内容支柱与发布后观察时长分组，不跨平台比较。缺失字段不补零。',
    '',
  ];
  if (!report.post_count) {
    lines.push('暂无发布数据。发布后可按 docs/life-metrics.md 录入真实数据。', '');
    return lines.join('\n');
  }
  lines.push(`## ${count(LIFE_LIKES_GOAL)} 赞目标 · 第 7 天观测`, '');
  lines.push('只取发布后第 7 天前后 24 小时内、最接近第 7 天的一次含点赞数据的快照；不是流量预测或交付条件。', '');
  for (const group of report.likes_goal_groups) {
    const observed = group.observed_posts;
    const result = !observed ? '暂无可用观测' : `${group.hits}/${observed} 条达标${observed < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '（样本不足）' : ''}`;
    lines.push(`- ${platformLabel(group.platform)} · ${group.pillar}：${result}；共录入 ${group.recorded_posts} 条作品。`);
  }
  lines.push('');
  const fieldLabels: Record<LifeMetricField, string> = {
    views: '播放/阅读', likes: '点赞', comments: '评论', shares: '分享', saves: '收藏', follows: '涨粉',
    impressions:'曝光',cover_ctr:'封面点击率',open_rate:'打开率','2s_exit_rate':'2 秒退出率','5s_retention':'5 秒留存率',
    avg_watch_seconds:'平均观看秒数',completion_rate:'完播率',profile_visits:'主页访问',search_traffic:'搜索流量',
    clicks:'点击',leads:'线索',conversions:'转化',revenue:'收入',
  };
  for (const group of report.groups) {
    lines.push(`## ${platformLabel(group.platform)} · ${group.pillar} · ${windowLabel(group.window)}`, '');
    if (group.content_pillar) lines.push(`- 栏目为 ${group.content_pillar}`);
    if (group.context) {
      lines.push(`- 来自 ${plainMarkdown(group.context.source)}，按「${plainMarkdown(group.context.definition)}」统计`);
      for (const [key,denominator] of Object.entries(group.context.denominators)) lines.push(`- ${key} 的分母为 ${plainMarkdown(denominator)}`);
    }
    lines.push(`- 样本数：${group.sample_count}${group.small_sample ? '（样本不足，仅供参考；不据此推导规律）' : ''}`);
    for (const field of LIFE_METRIC_FIELDS) {
      const value = group.medians[field];
      if (!value) continue;
      const shown = field === 'revenue' ? `${value.median.toFixed(2)} ${group.context?.currency}`
        : proportions.some(k=>k===field) ? percent(value.median) : count(value.median);
      lines.push(`- ${fieldLabels[field]}中位数为 ${shown}（${value.samples} 条有该指标${value.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '，样本不足' : ''}）`);
    }
    if (group.rates.like) lines.push(`- 点赞率中位数：${percent(group.rates.like.median)}（${group.rates.like.samples} 条具备播放与点赞数据${group.rates.like.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '；样本不足' : ''}）`);
    if (group.rates.engagement) lines.push(`- 互动率中位数：${percent(group.rates.engagement.median)}（${group.rates.engagement.samples} 条具备播放、点赞、评论、分享完整数据${group.rates.engagement.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '；样本不足' : ''}）`);
    if (group.rates.save) lines.push(`- 收藏率中位数：${percent(group.rates.save.median)}（${group.rates.save.samples} 条具备播放与收藏数据${group.rates.save.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '；样本不足' : ''}）`);
    if (group.rates.follow) lines.push(`- 涨粉率中位数：${percent(group.rates.follow.median)}（${group.rates.follow.samples} 条具备播放与涨粉数据${group.rates.follow.samples < LIFE_METRIC_MIN_COMPARABLE_SAMPLES ? '；样本不足' : ''}）`);
    lines.push('');
  }
  lines.push('## 单条内容（最新快照）', '');
  lines.push('| 选题 ID | 平台 | 内容支柱 | 选题 | 观察时长 | 播放/阅读 | 点赞 | 评论 | 分享 | 收藏 | 涨粉 |');
  lines.push('| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const post of report.posts) {
    const v = (field: LifeMetricField) => post.metrics[field] === undefined ? '—' : count(post.metrics[field]!);
    lines.push(`| ${post.content_id} | ${platformLabel(post.platform)} | ${post.pillar} | ${post.topic.replace(/\|/gu, '\\|')} | ${count(post.age_hours)}h | ${v('views')} | ${v('likes')} | ${v('comments')} | ${v('shares')} | ${v('saves')} | ${v('follows')} |`);
  }
  lines.push('', '## 复盘线索', '', '只在至少五条同口径观测内与中位数比较。仍需核对任务和流量来源，不能推断因果。');
  for (const post of report.posts) if (post.search_queries) {
    lines.push(`- ${platformLabel(post.platform)} / ${post.content_id} 的搜索词包括 ${post.search_queries.map(plainMarkdown).join('、')}`);
  }
  for (const item of report.diagnostics) lines.push(`- ${platformLabel(item.platform)} / ${item.content_id} 建议${item.review.join('。')}`);
  if (!report.diagnostics.length) lines.push('当前无可比的异常提示。');
  return lines.join('\n') + '\n';
}
