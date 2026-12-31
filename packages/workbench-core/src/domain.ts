import { TOPIC_STATUSES } from '../../schema/src/index.ts';
import type { Creator, GateIssue, GateReport, MetricsInput, MetricsSnapshot, Platform, PublishJob, RadarCandidate, Script, ScriptInput, Seed, Topic, TopicStatus, TranscriptSegment } from '../../schema/src/index.ts';

export function charCount(text: string): number {
  return Array.from(text.replace(/[^\p{L}\p{N}]/gu, '')).length;
}
const BANNED_OPENINGS = ['大家好', '今天聊聊', '哈喽', '众所周知'];
const WRITTEN_CONNECTORS = /此外|然而|不可否认|总而言之/gu;
const COMPLIANCE_RULES: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/全网第一|全网最强|永久免费|百分百有效|百分之百有效|包治|根治|稳赚|保本保收益/gu, 'absolute_claim', '改为有来源、有期限和条件的事实说明'],
  [/加(?:我)?(?:微信|微|V信)|私信(?:领|加)|扫码进群|VX[:：]?|V信/giu, 'off_platform', '删除站外导流，保留平台内可读的方法'],
  [/医疗建议|治疗抑郁|儿童心理|股票推荐|投资建议/gu, 'sensitive_review', '敏感领域需人工专业复核，不能靠关键词扫描签发'],
];
export function scanCompliance(text: string): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [pattern, code, suggestion] of COMPLIANCE_RULES) {
    for (const match of text.matchAll(pattern)) issues.push({ code, field: 'publicText', severity: 'error', message: `需要人工复核：${match[0]}`, suggestion });
  }
  return issues;
}
export function hasLongSentence(paragraph: string): boolean {
  return paragraph.split(/[。！？!?；;]/u).some(sentence => charCount(sentence) > 18);
}
export function qualityGate(input: ScriptInput, topic: Topic): GateReport {
  const issues: GateIssue[] = [];
  const add = (code: string, field: string, message: string, severity: GateIssue['severity'] = 'error', line?: number) => issues.push({ code, field, message, severity, ...(line ? { line } : {}) });
  const payoffChars = charCount(topic.singlePayoff);
  if (!payoffChars || payoffChars > 25) add('single_payoff', 'singlePayoff', '唯一爽点必须为 1–25 字，先删掉第二个目标。');
  if (!/^https?:\/\//u.test(topic.evidenceUrl)) add('evidence_required', 'evidenceUrl', '缺少可回链的来源证据。');
  const hookChars = charCount(input.chosenHook);
  if (!hookChars || hookChars > 15) add('hook_length', 'chosenHook', `开场 ${hookChars} 字；工作台门禁要求 1–15 字。`);
  const opening = input.chosenHook.normalize('NFKC').replace(/[\p{P}\p{Z}\p{Cf}\s]/gu, '');
  if (BANNED_OPENINGS.some(word => opening.startsWith(word))) add('filler_opening', 'chosenHook', '删除问候和废话开场，直接点名对象或症状。');
  if (!input.firstFrameSpec.trim()) add('first_frame_required', 'firstFrameSpec', '填写第一秒可见的对象、动作和大字。');
  const coverChars = charCount(input.coverSpec.headline);
  if (coverChars < 6 || coverChars > 12 || Array.from(input.coverSpec.headline.trim()).length > MAX_HEADLINE) add('cover_length', 'coverSpec.headline', '封面主标要求 6–12 字，含标点最多 15 个字位。');
  if (Array.from(input.coverSpec.subtitle).length > MAX_SUBTITLE) add('cover_subtitle', 'coverSpec.subtitle', '封面副标仅显示前 19 个字符，请核对截断位置。', 'warning');
  if (!input.dyTitle.trim()) add('dy_title_required', 'dyTitle', '填写抖音标题。');
  if (!input.xhsTitle.trim() || Array.from(input.xhsTitle.trim()).length > 20) add('xhs_title_length', 'xhsTitle', '小红书标题要求 1–20 字。');
  const versions = new Set(input.hookVariants.map(item => item.trim()).filter(Boolean));
  if (versions.size < 5) add('hook_variants', 'hookVariants', '建议比较 5 个不同的开场后再锁定。', 'warning');
  if (!input.rawBody.trim()) add('raw_body_required', 'rawBody', '保留初稿，才能核对删改比例。');
  if (!input.trimmedBody.trim()) add('body_required', 'trimmedBody', '精修正文不能为空。');
  for (const [index, paragraph] of input.trimmedBody.split('\n').entries()) {
    if (hasLongSentence(paragraph)) add('long_sentence', 'trimmedBody', `第 ${index + 1} 行有超过 18 字的长句，拆成口语短句。`, 'error', index + 1);
  }
  const connectors = [...input.trimmedBody.matchAll(WRITTEN_CONNECTORS)];
  if (connectors.length > 1) add('written_connectors', 'trimmedBody', `书面语连接词共 ${connectors.length} 处，最多保留 1 处。`);
  else if (connectors.length) add('written_connector', 'trimmedBody', '删掉书面语连接词，试试直接说结论。', 'warning');
  const rawChars = charCount(input.rawBody);
  const bodyChars = charCount(input.trimmedBody);
  const trimRatio = rawChars ? 1 - bodyChars / rawChars : 0;
  if (rawChars && (trimRatio < 0.3 || trimRatio > 0.5)) add('trim_ratio', 'trimmedBody', `当前精简 ${Math.round(trimRatio * 100)}%；建议删减初稿 30%–50%，但不要为比例损失事实。`, 'warning');
  issues.push(...scanCompliance([topic.singlePayoff, input.chosenHook, input.firstFrameSpec, input.dyTitle, input.xhsTitle, input.coverSpec.headline, input.coverSpec.subtitle, input.trimmedBody].join('\n')));
  return { passed: !issues.some(issue => issue.severity === 'error'), issues, hookChars, bodyChars, trimRatio, estimatedSeconds: Math.round((hookChars + bodyChars) / 4.5 * 10) / 10 };
}
export function scoreCandidate(candidate: RadarCandidate, seed: Seed, now: number): number | null {
  const published = Date.parse(candidate.publishedAt);
  const ageDays = (now - published) / 86_400_000;
  if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays > seed.maxAgeDays) return null;
  const searchable = `${candidate.title} ${candidate.creator.nickname}`.toLocaleLowerCase();
  if (seed.excludeKeywords.some(word => word && searchable.includes(word.toLocaleLowerCase()))) return null;
  if (!seed.keywords.some(word => word && searchable.includes(word.toLocaleLowerCase()))) return null;
  const ratio = candidate.likes / Math.max(candidate.creator.followers, 500);
  const qualifies = candidate.platform === 'douyin'
    ? candidate.likes >= seed.dyMinLikes || ratio >= seed.dyMinRatio
    : candidate.likes + candidate.collects >= seed.xhsMinInteract || ratio >= seed.xhsMinRatio;
  if (!qualifies) return null;
  const interactions = candidate.likes + candidate.collects + candidate.comments + candidate.shares;
  const freshness = Math.exp(-ageDays / seed.maxAgeDays);
  return 0.4 * Math.log10(interactions + 1) + 0.35 * Math.min(ratio, 3) + 0.25 * freshness;
}
export function creatorTier(candidate: RadarCandidate, seed: Seed): Creator['tier'] {
  if (!candidate.creator.activeWithin30Days) return 'B_observe';
  const threshold = candidate.platform === 'douyin' ? seed.dyCreatorMinFans : seed.xhsCreatorMinFans;
  if (candidate.creator.followers >= threshold) return 'S_top';
  return candidate.creator.recentViralCount >= 2 ? 'A_rising' : 'B_observe';
}
export function analyzeTranscript(segments: TranscriptSegment[]): { first3sText: string; first3sChars: number; speechRate: number } {
  let previousEnd = 0;
  for (const segment of segments) {
    if (!Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs) || segment.startMs < previousEnd || segment.endMs <= segment.startMs || !segment.text.trim()) throw new Error('ASR 时间段必须有文本、正时长且有序无重叠。');
    previousEnd = segment.endMs;
  }
  // 仅纳入完整落在 0–3000ms 内的段；不把跨界长段伪装成逐字对齐。
  const first3sText = segments.filter(segment => segment.startMs < 3000 && segment.endMs <= 3000).map(segment => segment.text).join('');
  const duration = segments.reduce((sum, segment) => sum + segment.endMs - segment.startMs, 0) / 1000;
  return { first3sText, first3sChars: charCount(first3sText), speechRate: duration ? charCount(segments.map(segment => segment.text).join('')) / duration : 0 };
}
// 包装页和状态机共用这一判断，存档仍然保留完整的全稿质检结果。
export function blockingIssues(report: GateReport, next: TopicStatus): GateIssue[] {
  return report.issues.filter(issue => issue.severity === 'error'
    && !(next === 'editing' && ['raw_body_required', 'body_required'].includes(issue.code)));
}
export function validateTransition(topic: Topic, next: TopicStatus, script?: Script, job?: PublishJob, hasReview = false): void {
  const currentIndex = TOPIC_STATUSES.indexOf(topic.status);
  const nextIndex = TOPIC_STATUSES.indexOf(next);
  if (currentIndex < 0 || nextIndex < 0 || nextIndex !== currentIndex + 1) throw new Error('状态必须按流程前进一格，不能跳过质量或终审门禁。');
  if (next === 'payoff_locked' && (!charCount(topic.singlePayoff) || charCount(topic.singlePayoff) > 25 || !/^https?:\/\//u.test(topic.evidenceUrl))) throw new Error('先锁定 1–25 字唯一爽点及来源证据。');
  if (['editing', 'production', 'publish_pending'].includes(next)) {
    if (!script || script.topicId !== topic.id) throw new Error('先保存当前选题的脚本与包装。');
    const errors = blockingIssues(qualityGate(script, topic), next);
    if (errors.length) throw new Error(`质量门禁未通过：${errors.map(issue => issue.message).join('；')}`);
  }
  if (next === 'review_pending' && (!job || job.status !== 'published' || !job.platformPostId || !job.publishedAt || !script || job.scriptId !== script.id)) throw new Error('只有登记真实发布收据后，才能进入复盘。');
  if (next === 'archived' && !hasReview) throw new Error('先完成指标核对并保存一条可复用复盘规则。');
}
export function diagnoseMetrics(platform: Platform, metrics: MetricsSnapshot): { stage: string; rootCause: string; suggestedRule: string } {
  if (metrics.views <= 0) return { stage: 'data', rootCause: '播放或阅读量为零，暂时不能据此判断内容质量。', suggestedRule: '先核对统计口径、发布时间和播放或阅读量，再做内容归因。' };
  if (platform === 'douyin') {
    if ((metrics.retention2s !== null && metrics.retention2s < 0.6) || (metrics.retention5s !== null && metrics.retention5s < 0.4)) return { stage: 'hook', rootCause: '短时留存偏低，优先排查开场对象与首帧是否清楚；不是因果定论。', suggestedRule: '下条只测试一个更具体的前 3 秒对象，正文结构保持不变。' };
    if (metrics.completionRate !== null && metrics.completionRate < 0.3) return { stage: 'body', rootCause: '整体完播偏低，排查中段废话或爽点出现太晚。', suggestedRule: '把唯一结果前置，并删去与结果无关的解释。' };
  } else {
    if (metrics.ctr !== null && metrics.ctr < 0.05) return { stage: 'cover', rootCause: '封面点击率低于当前启发式参考线，先排查标题对象；不是平台标准。', suggestedRule: '固定正文，只对比两版互补标题与封面。' };
    if (metrics.collects / metrics.views < 0.01) return { stage: 'density', rootCause: '收藏占比偏低，排查步骤是否具体可复用。', suggestedRule: '给出可核对的输入、第一步和限制条件。' };
  }
  if ((metrics.likes + metrics.comments + metrics.collects + metrics.shares) / metrics.views < 0.02) return { stage: 'interaction', rootCause: '互动占比偏低，可排查是否缺少自然提问或可保存的核对点。', suggestedRule: '结尾只保留一个与任务相关、读者能够回答的问题。' };
  return { stage: 'observe', rootCause: '当前启发式未检出明显瓶颈，仍需和本账号同口径内容比较。', suggestedRule: '记录本条有效的具体做法，下条只改变一个变量。' };
}
function xml(text: string): string { return text.replace(/[&<>"']/gu, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[value] ?? value); }
// 每行最多 5 个可见字位，最多 3 行。标点虽然不计入文案字数，仍占画面宽度。
const MAX_HEADLINE = 15;
const MAX_SUBTITLE = 19;
function coverRows(headline: string): string[] {
  const chars = Array.from(headline.trim()).slice(0, MAX_HEADLINE);
  const count = Math.min(3, Math.ceil(chars.length / 4));
  return Array.from({ length: count }, (_, i) => chars.splice(0, Math.ceil(chars.length / (count - i))).join(''));
}
export function coverSvg({ coverSpec }: Pick<ScriptInput, 'coverSpec'>, platform: Platform): string {
  const { theme, headline, subtitle } = coverSpec;
  const portrait = platform === 'douyin';
  const height = portrait ? 1920 : 1440;
  // 抖音主体避开右侧 19% 控件和底部 17% 文案；副标放在两者之间。
  const center = portrait ? 922 : 700;
  const foot = portrait ? 1510 : 1300;
  const rows = coverRows(headline);
  const width = Math.max(4, ...rows.map(row => Array.from(row).length));
  const startX = theme === 'green' ? 198 : 88;
  const size = Math.min(190, Math.floor(((portrait ? 834 : 970) - startX) / width));
  const accent = { blue: '#007392', pink: '#9D3457', green: '#11624D' }[theme];
  const background = { blue: '#E6F6FC', pink: '#FFE6EA', green: '#E3F2EB' }[theme];
  const ornament = theme === 'blue'
    ? '<path d="M0 0h280m-62 -55 62 55-62 55" fill="none" stroke-width="26"/>'
    : theme === 'pink' ? '<circle cx="48" r="48"/><circle cx="158" r="44" fill="none" stroke-width="10"/>'
    : '<path d="M0 -32h136M0 0h208M0 32h136" stroke-width="14"/>';
  const body = rows.map((line, index) => {
    const y = center + (index - (rows.length - 1) / 2) * 270;
    const last = index === rows.length - 1;
    let ink = '#142C42';
    let detail = '';
    if (theme === 'green') {
      detail = `<rect x="66" y="${y - 44}" width="88" height="88" rx="18" fill="white" stroke="${accent}" stroke-width="8"/><path d="M85 ${y}l17 17 42 -49" fill="none" stroke="${accent}" stroke-width="12"/>`;
    } else if (theme === 'pink' && last) {
      detail = `<rect x="48" y="${y - 129}" width="${portrait ? 816 : 980}" height="258" fill="${accent}"/>`;
      ink = '#FFFFFF';
    } else if (theme === 'blue' && last) {
      detail = `<rect x="80" y="${y + size * 0.25}" width="${size * Array.from(line).length + 16}" height="${size * 0.34}" fill="#FFCF53"/>`;
      ink = accent;
    }
    return `${detail}<text x="${startX}" y="${Math.round(y + size * 0.36)}" fill="${ink}">${xml(line)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${height}" viewBox="0 0 1080 ${height}" role="img" aria-label="${xml(headline)}" data-theme="${theme}" font-family="Microsoft YaHei,Segoe UI,sans-serif"><rect width="1080" height="${height}" fill="${background}"/><g transform="translate(88 ${portrait ? 370 : 158})" fill="${accent}" stroke="${accent}">${ornament}</g><g font-size="${size}" font-weight="900">${body}</g><path d="M88 ${foot - 80}h900" stroke="${accent}" stroke-width="5"/><text x="88" y="${foot}" font-size="45" font-weight="600" fill="${accent}">${xml(Array.from(subtitle).slice(0, MAX_SUBTITLE).join(''))}</text></svg>`;
}
function csvRows(csv: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false; let afterQuote = false;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else cell += char;
    } else if (char === '"') {
      if (cell || afterQuote) throw new Error('CSV 引号必须从字段起始位置开始。');
      quoted = true;
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(cell); cell = ''; afterQuote = false;
      if (char !== ',') { if (row.some(value => value.trim())) rows.push(row); row = []; if (char === '\r' && csv[index + 1] === '\n') index++; }
    } else { if (afterQuote) throw new Error('CSV 关闭引号后只能接逗号或换行。'); cell += char; }
  }
  if (quoted) throw new Error('CSV 存在未闭合的引号。');
  row.push(cell); if (row.some(value => value.trim())) rows.push(row);
  return rows;
}
export function parseMetricsCsv(csv: string): MetricsInput[] {
  if (csv.length > 2_000_000) throw new Error('CSV 超过 2 MB，请分批导入。');
  const rows = csvRows(csv.replace(/^\uFEFF/u, ''));
  const headers = rows.shift()?.map(value => value.trim()) ?? [];
  const aliases: Record<string, string> = { publish_job_id: 'publishJobId', '发布任务ID': 'publishJobId', '检查点': 'checkpoint', '播放量': 'views', retention_2s: 'retention2s', retention_5s: 'retention5s', completion_rate: 'completionRate', avg_watch_sec: 'avgWatchSec', new_followers: 'newFollowers' };
  const normalized = headers.map(header => aliases[header] ?? header);
  if (new Set(normalized).size !== normalized.length) throw new Error('CSV 表头存在重复字段。');
  for (const key of ['publishJobId', 'checkpoint', 'views', 'likes', 'comments', 'collects', 'shares', 'newFollowers']) if (!normalized.includes(key)) throw new Error(`CSV 缺少 ${key} 列。`);
  if (!rows.length) throw new Error('CSV 没有数据行。');
  if (rows.length > 5000) throw new Error('CSV 单次最多 5000 行。');
  return rows.map((row, index) => {
    if (row.length !== headers.length) throw new Error(`CSV 第 ${index + 2} 行列数不一致。`);
    const values = Object.fromEntries(normalized.map((key, column) => [key, row[column].trim()]));
    const numeric = (key: string, optional = false, ratio = false): number | null => {
      const text = values[key];
      if (optional && (text === undefined || text === '')) return null;
      if (!text || !/^\d+(?:\.\d+)?%?$/u.test(text)) throw new Error(`CSV 第 ${index + 2} 行 ${key} 必须为非负数。`);
      if (!ratio && text.endsWith('%')) throw new Error(`CSV ${key} 不能用百分比。`);
      const value = Number(text.replace(/%$/u, '')) / (text.endsWith('%') ? 100 : 1);
      if (!Number.isFinite(value) || (ratio && value > 1) || (!ratio && key !== 'avgWatchSec' && !Number.isSafeInteger(value))) throw new Error(`CSV 第 ${index + 2} 行 ${key} 超出允许范围。`);
      return value;
    };
    const count = (key: string): number => { const value = numeric(key); if (value === null) throw new Error(`缺少 ${key}`); return value; };
    const checkpoint = values.checkpoint;
    if (!values.publishJobId || !['2h', '24h', '72h', '7d'].includes(checkpoint)) throw new Error(`CSV 第 ${index + 2} 行任务 ID 或检查点无效。`);
    if (checkpoint !== '2h' && checkpoint !== '24h' && checkpoint !== '72h' && checkpoint !== '7d') throw new Error('无效检查点。');
    return { publishJobId: values.publishJobId, checkpoint, views: count('views'), ctr: numeric('ctr', true, true), retention2s: numeric('retention2s', true, true), retention5s: numeric('retention5s', true, true), completionRate: numeric('completionRate', true, true), avgWatchSec: numeric('avgWatchSec', true), likes: count('likes'), comments: count('comments'), collects: count('collects'), shares: count('shares'), newFollowers: count('newFollowers') };
  });
}
