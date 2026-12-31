import { SNAPSHOT_FIELDS, type SnapshotCursor, type WorkspaceSnapshot } from './index.ts';

type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string';
const number: Check = value => typeof value === 'number' && Number.isFinite(value);
const flag: Check = value => typeof value === 'boolean';
const nullable = (check: Check): Check => value => value === null || check(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const oneOf = (...choices: string[]): Check => value => typeof value === 'string' && choices.includes(value);
const object = (shape: Record<string, Check>): Check => value => isRecord(value) && Object.entries(shape).every(([key, check]) => check(value[key]));
export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
const platform = oneOf('douyin', 'xiaohongshu');
const strings = list(text);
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
const settings = object({ rootDir: text, dataDir: text, dailyDouyin: number, weeklyXhs: number, tools: list(object({ name: text, installed: flag, path: text, detail: text })), browserEnabled: flag, schedulerEnabled: flag, asrProfile: oneOf('sensevoice', 'paraformer', 'whisper') });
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
