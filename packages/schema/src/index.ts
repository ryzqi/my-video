export type Platform = 'douyin' | 'xiaohongshu';
export type TopicStatus = 'idea' | 'payoff_locked' | 'packaging' | 'editing' | 'production' | 'publish_pending' | 'review_pending' | 'archived';
export const TOPIC_STATUSES: readonly TopicStatus[] = ['idea', 'payoff_locked', 'packaging', 'editing', 'production', 'publish_pending', 'review_pending', 'archived'];
export const STATUS_LABELS: Record<TopicStatus, string> = {
  idea: '灵感池', payoff_locked: '锁单爽点', packaging: '前 3 秒与封面', editing: '删废话精修',
  production: '封装成片', publish_pending: '待填表终审', review_pending: '待 24h 复盘', archived: '已归档',
};
export interface Seed {
  id: string; name: string; keywords: string[]; excludeKeywords: string[];
  dyMinLikes: number; xhsMinInteract: number; dyMinRatio: number; xhsMinRatio: number;
  dyCreatorMinFans: number; xhsCreatorMinFans: number; maxAgeDays: number; topN: number;
  cronExpr: string; enabled: boolean;
}
export interface Creator {
  id: string; platform: Platform; platformUid: string; nickname: string; profileUrl: string;
  followers: number; totalLikes: number; medianInteract: number;
  tier: 'S_top' | 'A_rising' | 'B_observe' | 'blocked'; source: string; autoTrack: boolean;
  lastCheckedAt: string | null;
}
export interface TranscriptSegment {
  startMs: number; endMs: number; text: string; emotion?: string; events?: string[];
  timing: 'word' | 'segment';
}
export interface ViralCase {
  id: string; platform: Platform; platformItemId: string; url: string; creatorId: string | null;
  title: string; coverLocalPath: string | null; first3sFrames: string[]; viralScore: number;
  asrEngine: string | null; transcript: TranscriptSegment[]; first3sText: string;
  first3sChars: number; speechRate: number; hookType: string; singlePayoff: string;
  structure: string[]; hotComments: string[]; metrics: { likes: number; collects: number; comments: number; shares: number; followers: number };
  publishedAt: string; createdAt: string;
}
export type Deconstruction = Pick<ViralCase, 'hookType' | 'singlePayoff' | 'structure'>;
export interface RadarCandidate {
  platform: Platform; platformItemId: string; url: string; title: string; publishedAt: string;
  likes: number; collects: number; comments: number; shares: number;
  creator: { platformUid: string; nickname: string; profileUrl: string; followers: number; totalLikes: number; recentInteractions: number[]; recentViralCount: number; activeWithin30Days: boolean };
  coverLocalPath?: string; hotComments?: string[];
}
export interface Topic {
  id: string; title: string; singlePayoff: string; evidenceUrl: string; sourceViralId: string | null;
  contentFormat: 'dy_video' | 'xhs_note' | 'dual'; status: TopicStatus; priority: number;
  scheduledDate: string | null; targetPlatforms: Platform[]; createdAt: string;
}
export interface ParagraphReview { line: number; suggestion: string; reason: string; offTopic: boolean }
export interface GateIssue { code: string; field: string; message: string; severity: 'error' | 'warning'; line?: number; suggestion?: string }
export interface GateReport { passed: boolean; issues: GateIssue[]; hookChars: number; bodyChars: number; trimRatio: number; estimatedSeconds: number }
export interface Script {
  id: string; topicId: string; version: number; hookVariants: string[]; chosenHook: string;
  firstFrameSpec: string; coverSpec: { headline: string; subtitle: string; theme: 'blue' | 'pink' | 'green' };
  dyTitle: string; xhsTitle: string; rawBody: string; trimmedBody: string;
  gateReport: GateReport; qaPassed: boolean; updatedAt: string;
}
export interface PublishJob {
  id: string; scriptId: string; platform: Platform; mediaPaths: string[]; coverPath: string;
  payload: { title: string; body: string; hashtags: string[]; declaration: string };
  scheduledAt: string | null; mode: 'draft_confirm';
  status: 'pending' | 'running' | 'awaiting_confirmation' | 'needs_human' | 'failed' | 'published';
  platformPostId: string | null; screenshotPath: string | null; errorCode: number | null;
  errorLog: string | null; publishedAt: string | null;
}
export interface MetricsSnapshot {
  id: string; publishJobId: string; checkpoint: '2h' | '24h' | '72h' | '7d';
  views: number; ctr: number | null; retention2s: number | null; retention5s: number | null;
  completionRate: number | null; avgWatchSec: number | null; likes: number; comments: number;
  collects: number; shares: number; newFollowers: number; capturedAt: string;
}
export interface Playbook {
  id: string; publishJobId: string | null; platform: Platform; bottleneckStage: string;
  rootCause: string; reusableRule: string; sentiment: 'positive' | 'negative'; weight: number;
  active: boolean; createdAt: string;
}
export interface CrawlRun {
  id: string; seedId: string | null; platform: Platform | null; runType: string;
  candidatesFound: number; topSelected: number; asrProcessed: number;
  // 旧轮次只有计数，不按今天的分数倒推历史入选名单。
  selectedCases?: { caseId: string; score: number }[];
  status: string; errorLog: string | null; startedAt: string; finishedAt: string | null;
}
export interface ToolStatus { name: string; installed: boolean; path: string; detail: string }
export const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type PiThinkingLevel = typeof PI_THINKING_LEVELS[number];
export interface PiModelSettings { piProvider: string; piModel: string; piThinkingLevel: PiThinkingLevel }
export const DEFAULT_PI_SETTINGS: Readonly<PiModelSettings> = {
  piProvider: 'magpie', piModel: 'auto/deepseek-v4.1-flash', piThinkingLevel: 'max',
};
export interface WorkbenchSettings extends PiModelSettings {
  rootDir: string; dataDir: string; dailyDouyin: number; dailyXhs: number;
  tools: ToolStatus[]; autoDiscovery: boolean; douyinDraftEnabled: boolean; browserEnabled: boolean; schedulerEnabled: boolean;
  asrProfile: 'sensevoice' | 'paraformer' | 'whisper';
}
export interface WorkspaceSnapshot {
  seeds: Seed[]; creators: Creator[]; cases: ViralCase[]; topics: Topic[]; scripts: Script[];
  publishJobs: PublishJob[]; metrics: MetricsSnapshot[]; playbooks: Playbook[]; crawlRuns: CrawlRun[];
  settings: WorkbenchSettings;
}
export type SeedInput = Omit<Seed, 'id'> & { id?: string };
export type TopicInput = Omit<Topic, 'id' | 'createdAt'> & { id?: string };
export type ScriptInput = Omit<Script, 'id' | 'version' | 'gateReport' | 'qaPassed' | 'updatedAt'> & { id?: string };
export type PublishJobInput = Pick<PublishJob, 'scriptId' | 'platform' | 'mediaPaths' | 'coverPath' | 'payload' | 'scheduledAt' | 'mode'>;
export type MetricsInput = Omit<MetricsSnapshot, 'id' | 'capturedAt'>;
export type PlaybookInput = Omit<Playbook, 'id' | 'createdAt'> & { id?: string };
export const SNAPSHOT_FIELDS = ['seeds', 'creators', 'cases', 'topics', 'scripts', 'publishJobs', 'metrics', 'playbooks', 'crawlRuns'] as const satisfies readonly (Exclude<keyof WorkspaceSnapshot, 'settings'>)[];
// after 只统计完整行；offset 是下一行 JSON 已传输的 Unicode 码点数。
export interface SnapshotCursor { table: number; after: number; offset?: number }
export interface SnapshotPage { part: WorkspaceSnapshot; next: SnapshotCursor | null; fragment?: string }
export interface SourceLink {
  url: string; title: string; kind: 'post' | 'peer' | 'evidence' | 'reference' | 'related';
  author: string; profile: string; checkedOn?: string; site?: boolean;
}
export interface StudioItem {
  id: string; title: string; subject: string; observed: string; date: string; links: SourceLink[];
}
// 公开搜索线索与已核对的原帖、案例及排期互不转换。
export interface PracticeLead {
  platform: Platform; url: string; title: string; excerpt: string; query: string; capturedAt: string;
  searchLikes?: number | null;
}
export interface PracticeCheckpoint {
  space: string; next: number; siteRead: boolean; candidates: PracticeLead[];
  failure?: 'timeout' | 'receipt' | 'interrupted' | 'unrecognized';
}
// 每组依次为抖音站内、抖音备用索引、小红书站内。9 表示只差结束浏览器任务。
export function completedSearchPages(next: number) {
  return Math.floor(next / 3) * 2 + Number(next % 3 === 2);
}
export interface PracticeFeed {
  attemptedAt: string; queries: string[]; pages: number; items: PracticeLead[];
  unreadPages?: number[];
  runId?: string; checkpoint?: PracticeCheckpoint;
  pendingReview?: PracticeLead[];
  modelFailure?: 'timeout' | 'length' | 'request' | 'format' | 'interrupted';
  outcome: 'complete' | 'planning_failed' | 'review_failed' | 'browser_failed' | 'human' | 'interrupted';
}
export interface StudioLibrary {
  daily: { date: string; verified: string[]; invalid: number; dailyDouyin: number; dailyXhs: number };
  autoDiscovery: boolean; douyinDraftEnabled: boolean;
  items: StudioItem[]; creators: { author: string; profile: string }[]; skipped: number; missing: string[];
}
export const DOUYIN_DRAFT_STATES = ['filled', 'human', 'page_changed', 'occupied', 'upload_failed', 'unconfirmed', 'mismatch', 'unavailable', 'interrupted', 'invalid_delivery'] as const;
export type DouyinDraftState = typeof DOUYIN_DRAFT_STATES[number];
export type PrepublishState = DouyinDraftState | 'not_started';
export interface PrepublishResult { douyin: PrepublishState; xiaohongshu: PrepublishState }
export const PRODUCTION_STAGES = ['research', 'writing', 'preview', 'render', 'verify', 'prepublish', 'ready', 'needs_human', 'failed'] as const;
export interface ProductionProgress {
  id: string; stage: typeof PRODUCTION_STAGES[number]; startedAt: string; updatedAt: string;
}
export interface ProductionResult {
  douyinDraft?: DouyinDraftState;
  prepublish?: PrepublishResult;
  id: string; status: 'verified_export_not_published'; source_url: string;
  public_files: { douyin: string[]; xhs: string[] };
}
export type WorkRequest =
  | { action: 'agent_read' }
  | { action: 'studio' }
  | { action: 'studio_cover'; data: { date: string; id: string } }
  | { action: 'snapshot'; data?: { search?: string } }
  | { action: 'snapshot_page'; data: SnapshotCursor }
  | { action: 'save_seed'; data: SeedInput }
  | { action: 'save_topic'; data: TopicInput }
  | { action: 'topic_from_case'; data: { caseId: string; comment?: string } }
  | { action: 'transition_topic'; data: { id: string; status: TopicStatus } }
  | { action: 'save_script'; data: ScriptInput }
  | { action: 'save_publish_job'; data: PublishJobInput }
  | { action: 'record_publication'; data: { id: string; platformPostId: string; publishedAt: string } }
  | { action: 'save_metrics'; data: MetricsInput }
  | { action: 'import_metrics_csv'; data: { csv: string } }
  | { action: 'save_playbook'; data: PlaybookInput }
  | { action: 'update_creator'; data: { id: string; tier: Creator['tier']; autoTrack: boolean } }
  | { action: 'ingest_radar'; data: { seedId: string; candidates: RadarCandidate[] } }
  | { action: 'save_deconstruction'; data: { caseId: string } & Deconstruction }
  | { action: 'suggest_deconstruction'; data: { caseId: string } }
  | { action: 'save_transcript'; data: { caseId: string; engine: string; segments: TranscriptSegment[]; frames: string[] } }
  | { action: 'export_cover'; data: { scriptId: string; platform: Platform } }
  | { action: 'run_radar'; data: { seedId: string } }
  | { action: 'prepare_publish'; data: { jobId: string } }
  | { action: 'collect_metrics'; data: { jobId: string; checkpoint: MetricsSnapshot['checkpoint'] } }
  | { action: 'transcribe'; data: { path: string; caseId?: string } }
  | { action: 'ai_assist'; data: { task: 'hooks' | 'trim' | 'trim_paragraphs' | 'deconstruct'; topicId: string; text: string } }
  | { action: 'initialize_asr'; data: { profile: WorkbenchSettings['asrProfile'] } };
export interface WorkResponse<T = unknown> { ok: boolean; data?: T; error?: string; code?: number }
