import { completedSearchPages, DOUYIN_DRAFT_STATES, type DouyinDraftState, type PracticeFeed, type StudioLibrary, type ProductionResult, PI_THINKING_LEVELS, type PiThinkingLevel, SNAPSHOT_FIELDS, type SnapshotCursor, type WorkspaceSnapshot } from './index.ts';

type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string';
const number: Check = value => typeof value === 'number' && Number.isFinite(value);
const count: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const flag: Check = value => typeof value === 'boolean';
const nullable = (check: Check): Check => value => value === null || check(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const oneOf = (...choices: string[]): Check => value => typeof value === 'string' && choices.includes(value);
const object = (shape: Record<string, Check>): Check => value => isRecord(value) && Object.entries(shape).every(([key, check]) => check(value[key]));
export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
export function isPiThinkingLevel(value: unknown): value is PiThinkingLevel { return PI_THINKING_LEVELS.some(level => level === value); }
const platform = oneOf('douyin', 'xiaohongshu');
const strings = list(text);
function publicLink(value: unknown): boolean {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const uri = new URL(value);
  return ['https:', 'http:'].includes(uri.protocol) && !uri.username && !uri.password;
}
const source = object({ url: publicLink, title: text, kind: oneOf('post', 'peer', 'evidence', 'reference', 'related'), author: text, profile: v => v === '' || publicLink(v), checkedOn: optional(text), site: optional(flag) });
const isoTime: Check = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
export function concreteFocus(value: string) {
  const text = value.replace(/\s/gu, '');
  return !!text && !/普通人(?:的)?ai实操/iu.test(text);
}
export function practiceQuery(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[\p{Script=Han}a-zA-Z0-9 ]{4,32}$/u.test(v) || !/\p{Script=Han}/u.test(v) || !concreteFocus(v)) return false;
  const compact = v.replaceAll(' ', '');
  // 去掉人群、主题和推荐话术后，必须还有实际内容；不限定行业或工具白名单。
  const detail = compact.replace(/普通人|零基础|小白|新手|人工智能|AI|入门|自学|学习|学|的|使用|应用|怎么用|如何用|教程|教学|实操|实用|必备|必看|常用|工具|软件|推荐|合集|大全|方法|技巧|分享|攻略|盘点|免费|最新/giu, '');
  return detail.length >= 2 && !/抖音|小红书|\d{7}/u.test(compact);
}
export function practicePlan(words: unknown[]): words is string[] {
  return words.length === 3 && words.every(practiceQuery)
    && new Set(words.map(v => v.replaceAll(' ', '').toLowerCase())).size === 3;
}
export const practiceUrls = {
  douyin: /^https:\/\/www\.douyin\.com\/(?:video|note)\/(\d{12,22})$/u,
  xiaohongshu: /^https:\/\/www\.xiaohongshu\.com\/explore\/([a-f0-9]{24})$/u,
};
const lead = object({ platform, url: text, title: v => typeof v === 'string' && !!v.trim() && v.length <= 160,
  excerpt: v => typeof v === 'string' && v.length <= 240, query: practiceQuery, capturedAt: isoTime,
  searchLikes: optional(nullable(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) });
const practice = object({ attemptedAt: isoTime, queries: list(practiceQuery), pages: number, items: list(lead),
  unreadPages: optional(list(count)),
  pendingReview: optional(list(lead)),
  modelFailure: optional(oneOf('timeout', 'length', 'request', 'format', 'interrupted')),
  runId: optional(v => typeof v === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(v)),
  checkpoint: optional(object({ space: v => typeof v === 'string' && /^工作台公开检索 [a-f0-9]{8}$/u.test(v),
    next: count, siteRead: flag, failure: optional(oneOf('timeout', 'receipt', 'interrupted', 'unrecognized')), candidates: list(lead) })),
  outcome: oneOf('complete', 'planning_failed', 'review_failed', 'browser_failed', 'human', 'interrupted') });
function isPractice(input: unknown): input is PracticeFeed { return practice(input); }
export function parsePracticeFeed(input: unknown): PracticeFeed {
  const error = '采集回执格式错误，未使用异常数据。';
  if (!isPractice(input) || input.items.length > 80 || !Number.isInteger(input.pages)
    || input.pages < 0 || input.pages > 6 || input.items.some(item => !practiceUrls[item.platform].test(item.url))) throw new Error(error);
  if (input.unreadPages && (input.unreadPages.some(i => i % 3 === 2 || completedSearchPages(i) >= input.pages)
    || new Set(input.unreadPages.map(completedSearchPages)).size !== input.unreadPages.length)) throw new Error(error);
  const cursor = input.checkpoint;
  if (cursor && (cursor.next > 9 || completedSearchPages(cursor.next) !== input.pages || cursor.siteRead && cursor.next % 3 !== 1
    || (cursor.failure ? !['browser_failed', 'interrupted'].includes(input.outcome) : input.outcome !== 'human'))) throw new Error(error);
  if (input.pendingReview && (input.outcome !== 'review_failed' || !input.pendingReview.length)) throw new Error(error);
  if (input.modelFailure && !['review_failed', 'planning_failed'].includes(input.outcome)) throw new Error(error);
  const candidates = cursor?.candidates ?? input.pendingReview;
  if (candidates && (candidates.length > 120 || candidates.some(item => !practiceUrls[item.platform].test(item.url)
    || !input.queries.includes(item.query)))) throw new Error(error);
  if (input.outcome === 'planning_failed' || (input.outcome === 'interrupted' && !cursor)) {
    if (input.pages || input.queries.length) throw new Error(error);
  } else if (!practicePlan(input.queries) || (input.outcome === 'human' && input.pages === 6)
    || (['complete', 'review_failed'].includes(input.outcome) && input.pages !== 6)) throw new Error(error);
  return input;
}
const studio = object({
  daily: object({ date: v => typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v),
    verified: list(v => typeof v === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)), invalid: count, dailyDouyin: count, dailyXhs: count }),
  autoDiscovery: flag, douyinDraftEnabled: flag,
  items: list(object({ id: text, title: text, subject: text, observed: text, date: text, links: list(source) })),
  creators: list(object({ author: text, profile: publicLink })), skipped: number, missing: strings,
});
type StudioOverview = StudioLibrary & Pick<WorkspaceSnapshot, 'settings'>;
function isStudio(input: unknown): input is StudioOverview { return studio(input) && isRecord(input) && settings(input.settings); }
export function parseStudio(input: unknown): StudioOverview {
  if (!isStudio(input)) throw new Error('来源库响应无效，请重新载入。');
  return input;
}
export function isDouyinDraftState(value: unknown): value is DouyinDraftState {
  return DOUYIN_DRAFT_STATES.some(state => state === value);
}
function fileList(value: unknown): value is string[] { return strings(value); }
export function parseProductionResult(input: unknown, expectedId?: string): ProductionResult {
  if (!isRecord(input) || input.status !== 'verified_export_not_published' || typeof input.id !== 'string'
    || !/^pi-[a-z0-9-]+$/.test(input.id) || (expectedId && expectedId !== input.id) || typeof input.source_url !== 'string'
    || !publicLink(input.source_url) || !isRecord(input.public_files)) throw new Error('本期尚无有效的双端核验回执。');
  const { douyin, xhs } = input.public_files;
  if (!fileList(douyin) || !fileList(xhs)) throw new Error('缺少交付清单。');
  const paths = [...douyin, ...xhs].map(path => path.replaceAll('\\', '/'));
  const folder = paths[0]?.split('/').slice(0, 3).join('/');
  function valid(files: string[], group: string, photos: number, videos: number) {
    return files.length === 1 + photos + videos && files.every(path => path.startsWith(folder + '/' + group + '/') && path.split('/').length === 5 && !/[:\u0000-\u001f]/.test(path))
      && files.filter(p => p.endsWith('.jpg')).length === photos && files.filter(p => p.endsWith('.mp4')).length === videos && files.some(p => p.endsWith('.md'));
  }
  if (!folder || !/^output\/\d{4}-\d{2}-\d{2}\//.test(folder) || !folder.endsWith('/' + input.id) || new Set(paths).size !== paths.length
    || !valid(paths.slice(0, douyin.length), '抖音', 1, 1) || !valid(paths.slice(douyin.length), '小红书', 5, 0)) throw new Error('核验清单的目录、数量或格式不符。');
  const { douyinDraft, prepublish } = input;
  if (douyinDraft !== undefined && !isDouyinDraftState(douyinDraft)) throw new Error('抖音填稿回执无效，请在浏览器核对，不要重复上传。');
  if (prepublish !== undefined && (!isRecord(prepublish) || !isPrepublishState(prepublish.douyin) || !isPrepublishState(prepublish.xiaohongshu))) throw new Error('预发布回执无效，请先检查浏览器。');
  return { id: input.id, status: input.status, source_url: input.source_url, public_files: { douyin, xhs }, ...(douyinDraft && { douyinDraft }),
    ...(isRecord(prepublish) && isPrepublishState(prepublish.douyin) && isPrepublishState(prepublish.xiaohongshu) && { prepublish: { douyin: prepublish.douyin, xiaohongshu: prepublish.xiaohongshu } }) };
}
export function isPrepublishState(value: unknown): value is import('./index.ts').PrepublishState {
  return isDouyinDraftState(value) || value === 'not_started';
}
const status = oneOf('idea', 'payoff_locked', 'packaging', 'editing', 'production', 'publish_pending', 'review_pending', 'archived');
const issue = object({ code: text, field: text, message: text, severity: oneOf('error', 'warning'), line: optional(number), suggestion: optional(text) });
const report = object({ passed: flag, issues: list(issue), hookChars: number, bodyChars: number, trimRatio: number, estimatedSeconds: number });
const segment = object({ startMs: number, endMs: number, text, timing: oneOf('word', 'segment'), emotion: optional(text), events: optional(strings) });
const seed = object({ id: text, name: text, keywords: strings, excludeKeywords: strings, dyMinLikes: number, xhsMinInteract: number, dyMinRatio: number, xhsMinRatio: number, dyCreatorMinFans: number, xhsCreatorMinFans: number, maxAgeDays: number, topN: number, cronExpr: text, enabled: flag });
const creator = object({ id: text, platform, platformUid: text, nickname: text, profileUrl: text, followers: number, totalLikes: number, medianInteract: number, tier: oneOf('S_top', 'A_rising', 'B_observe', 'blocked'), source: text, autoTrack: flag, lastCheckedAt: nullable(text) });
const viral = object({ id: text, platform, platformItemId: text, url: text, creatorId: nullable(text), title: text, coverLocalPath: nullable(text), first3sFrames: strings, viralScore: number, asrEngine: nullable(text), transcript: list(segment), first3sText: text, first3sChars: number, speechRate: number, hookType: text, singlePayoff: text, structure: strings, hotComments: strings, metrics: object({ likes: number, collects: number, comments: number, shares: number, followers: number }), publishedAt: text, createdAt: text });
const topic = object({ id: text, title: text, singlePayoff: text, evidenceUrl: text, sourceViralId: nullable(text), contentFormat: oneOf('dy_video', 'xhs_note', 'dual'), status, priority: number, scheduledDate: nullable(text), targetPlatforms: list(platform), createdAt: text });
const script = object({ id: text, topicId: text, version: number, hookVariants: strings, chosenHook: text, firstFrameSpec: text, coverSpec: object({ headline: text, subtitle: text, theme: oneOf('blue', 'pink', 'green') }), dyTitle: text, xhsTitle: text, rawBody: text, trimmedBody: text, gateReport: report, qaPassed: flag, updatedAt: text });
const publish = object({ id: text, scriptId: text, platform, mediaPaths: strings, coverPath: text, payload: object({ title: text, body: text, hashtags: strings, declaration: text }), scheduledAt: nullable(text), mode: oneOf('draft_confirm'), status: oneOf('pending', 'running', 'awaiting_confirmation', 'needs_human', 'failed', 'published'), platformPostId: nullable(text), screenshotPath: nullable(text), errorCode: nullable(number), errorLog: nullable(text), publishedAt: nullable(text) });
const metric = object({ id: text, publishJobId: text, checkpoint: oneOf('2h', '24h', '72h', '7d'), views: number, ctr: nullable(number), retention2s: nullable(number), retention5s: nullable(number), completionRate: nullable(number), avgWatchSec: nullable(number), likes: number, comments: number, collects: number, shares: number, newFollowers: number, capturedAt: text });
const playbook = object({ id: text, publishJobId: nullable(text), platform, bottleneckStage: text, rootCause: text, reusableRule: text, sentiment: oneOf('positive', 'negative'), weight: number, active: flag, createdAt: text });
const crawl = object({ selectedCases: optional(list(object({ caseId: text, score: number }))), id: text, seedId: nullable(text), platform: nullable(platform), runType: text, candidatesFound: number, topSelected: number, asrProcessed: number, status: text, errorLog: nullable(text), startedAt: text, finishedAt: nullable(text) });
const settings = object({ rootDir: text, dataDir: text, dailyDouyin: count, dailyXhs: count, tools: list(object({ name: text, installed: flag, path: text, detail: text })), autoDiscovery: flag, douyinDraftEnabled: flag, browserEnabled: flag, schedulerEnabled: flag, asrProfile: oneOf('sensevoice', 'paraformer', 'whisper'), piProvider: text, piModel: text, piThinkingLevel: isPiThinkingLevel });
const workspace = object({ seeds: list(seed), creators: list(creator), cases: list(viral), topics: list(topic), scripts: list(script), publishJobs: list(publish), metrics: list(metric), playbooks: list(playbook), crawlRuns: list(crawl), settings });
function isWorkspaceSnapshot(input: unknown): input is WorkspaceSnapshot { return workspace(input); }
export function parseWorkspaceSnapshot(input: unknown): WorkspaceSnapshot {
  if (!isWorkspaceSnapshot(input)) throw new Error('工作台响应结构不完整，请核对前后端版本；未将异常数据写入界面。');
  return input;
}

function nextCursor(value: unknown, cursor: SnapshotCursor): SnapshotCursor | null {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.table !== 'number' || !Number.isSafeInteger(value.table) || !SNAPSHOT_FIELDS[value.table]
    || typeof value.after !== 'number' || !Number.isSafeInteger(value.after) || value.after < 0
    || (value.offset !== undefined && (typeof value.offset !== 'number' || !Number.isSafeInteger(value.offset) || value.offset <= 0))) {
    throw new Error('工作台分页游标无效，请重新载入。');
  }
  const { table, after, offset } = value;
  if (table < cursor.table || (table === cursor.table && (after < cursor.after ||
    (after === cursor.after && (offset ?? 0) <= (cursor.offset ?? 0))))) throw new Error('工作台分页游标未前进。');
  return { table, after, offset };
}

// 桌面与完整快照使用同一套字段校验；最后一页通过后才把整份新数据交给界面。
export async function readSnapshotPages(fetchPage: (cursor: SnapshotCursor) => Promise<unknown>): Promise<WorkspaceSnapshot> {
  let cursor: SnapshotCursor = { table: 0, after: 0 };
  let result: WorkspaceSnapshot | undefined;
  const pieces: string[] = [];
  for (;;) {
    const page = await fetchPage(cursor);
    if (!isRecord(page)) throw new Error('缺少工作台资料分页。');
    const next = nextCursor(page.next, cursor);
    let part = parseWorkspaceSnapshot(page.part);
    if (page.fragment !== undefined) {
      if (typeof page.fragment !== 'string' || !page.fragment || !next || (cursor.offset && next.table !== cursor.table)
        || (next.offset && next.after !== (next.table === cursor.table ? cursor.after : 0))
        || SNAPSHOT_FIELDS.some(key => part[key].length)) throw new Error('工作台分片格式无效。');
      pieces.push(page.fragment);
      if (!next.offset) {
        const row: unknown = JSON.parse(pieces.join(''));
        pieces.length = 0;
        part = parseWorkspaceSnapshot({ ...part, [SNAPSHOT_FIELDS[next.table]]: [row] });
      }
    } else if (pieces.length || next?.offset) throw new Error('工作台记录分片不完整，请重新载入。');
    if (!result) result = part;
    else {
      const append = <T>(target: T[], rows: T[]) => { for (const row of rows) target.push(row); };
      append(result.seeds, part.seeds);
      append(result.creators, part.creators);
      append(result.cases, part.cases);
      append(result.topics, part.topics);
      append(result.scripts, part.scripts);
      append(result.publishJobs, part.publishJobs);
      append(result.metrics, part.metrics);
      append(result.playbooks, part.playbooks);
      append(result.crawlRuns, part.crawlRuns);
    }
    if (next === null) return result;
    cursor = next;
  }
}
