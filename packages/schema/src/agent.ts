import { isRecord, parsePracticeFeed, parseProductionResult, practiceUrls } from './guards.ts';
import type { Platform, PracticeFeed, ProductionResult } from './index.ts';
import { isWorkMetrics, parsePlatformData, type Indicator, type PlatformData } from './platform.ts';
import { parseTrendMonitor, publicTrendUrl, type TrendMonitor } from './trends.ts';

export const AGENT_STAGES = ['trends', 'sync', 'review', 'discover', 'deconstruct', 'topics', 'production'] as const;
export type AgentStage = typeof AGENT_STAGES[number];
export const AGENT_STAGE_LABELS: Record<AgentStage, string> = {
  trends: '监控与筛选热点', sync: '同步作品数据', review: '逐条数据复盘', discover: '寻找同赛道线索',
  deconstruct: '拆解作品结构', topics: '整理选题库', production: '制作与预发布',
};
export interface AgentStep { stage: AgentStage; status: 'pending' | 'running' | 'done' | 'skipped' | 'blocked'; detail: string }
export interface AgentRun {
  id: string; date: string; status: 'running' | 'completed' | 'needs_human' | 'failed';
  startedAt: string; updatedAt: string; steps: AgentStep[]; message: string;
  productionStarted: boolean; productionReviewId: string | null; delivery: ProductionResult | null;
}
export interface WorkReview {
  id: string; platform: Platform; account: string; title: string; published: string; capturedAt: string;
  views: number | null; completionRate: number | null; interactionRate: number | null;
  interactions: number | null; likes: number | null; comments: number | null; collects: number | null; shares: number | null;
  metrics?: Indicator[];
  diagnosis: string; nextAction: string; missing: string[];
}
export interface PeerEvidence {
  url: string; platform: Platform; title: string; text: string; capturedAt: string; likes: number | null;
  basis: 'page_text' | 'transcript';
}
export interface PeerAnalysis extends PeerEvidence {
  hook: string; payoff: string; structure: string[]; interaction: string;
  evidence: string[]; reusable: string; limitation: string;
}
export interface AgentTopic {
  id: string; title: string; payoff: string; audience: string; firstStep: string;
  sourceUrls: string[]; reviewIds: string[]; reason: string; evidenceNeeded: string[]; priority: number; createdAt: string;
}
export interface AgentWorkspace {
  version: 1; run: AgentRun | null; reviews: WorkReview[]; peers: PeerAnalysis[]; topics: AgentTopic[];
  trends?: TrendMonitor | null;
  inputs: { platform: PlatformData | null; feed: PracticeFeed | null; evidence: PeerEvidence[]; inspectComplete: boolean; topicIds?: string[] };
}
export type AgentCommand = 'startup' | 'resume';
const text = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(v);
const required = (v: unknown, max = 500): v is string => text(v, max) && !!v.trim();
const strings = (v: unknown, max = 12): v is string[] => Array.isArray(v) && v.length <= max && v.every(s => required(s));
const timestamp = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const platform = (v: unknown): v is Platform => v === 'douyin' || v === 'xiaohongshu';
const count = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0;
const rate = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
function review(v: unknown): v is WorkReview {
  return isRecord(v) && required(v.id, 300) && platform(v.platform) && required(v.account, 80) && required(v.title, 160)
    && required(v.published, 32) && timestamp(v.capturedAt) && ['views', 'interactions', 'likes', 'comments', 'collects', 'shares'].every(k => count(v[k]))
    && (v.metrics === undefined || isWorkMetrics(v.metrics, v.platform))
    && rate(v.completionRate) && count(v.interactionRate) && text(v.diagnosis) && text(v.nextAction) && strings(v.missing);
}
export function isPeerEvidence(v: unknown): v is PeerEvidence {
  return isRecord(v) && platform(v.platform) && typeof v.url === 'string' && practiceUrls[v.platform].test(v.url)
    && required(v.title, 160) && text(v.text, 6000) && timestamp(v.capturedAt) && count(v.likes) && (v.basis === 'page_text' || v.basis === 'transcript');
}
function peer(v: unknown): v is PeerAnalysis {
  return isPeerEvidence(v) && isRecord(v) && text(v.hook) && text(v.payoff) && strings(v.structure)
    && text(v.interaction) && strings(v.evidence) && required(v.reusable) && required(v.limitation);
}
function topic(v: unknown): v is AgentTopic {
  return isRecord(v) && required(v.id, 80) && required(v.title, 160) && required(v.payoff, 80)
    && required(v.audience, 160) && required(v.firstStep) && strings(v.sourceUrls) && v.sourceUrls.length > 0
    && v.sourceUrls.every(url => Object.values(practiceUrls).some(pattern => pattern.test(url)) || publicTrendUrl(url))
    && strings(v.reviewIds) && required(v.reason) && strings(v.evidenceNeeded) && timestamp(v.createdAt)
    && typeof v.priority === 'number' && Number.isInteger(v.priority) && v.priority >= 1 && v.priority <= 5;
}
function valid(v: unknown): v is AgentWorkspace {
  if (!isRecord(v) || v.version !== 1 || !Array.isArray(v.reviews) || !v.reviews.every(review)
    || !Array.isArray(v.peers) || !v.peers.every(peer) || !Array.isArray(v.topics) || !v.topics.every(topic)
    || !isRecord(v.inputs) || !Array.isArray(v.inputs.evidence) || !v.inputs.evidence.every(isPeerEvidence) || typeof v.inputs.inspectComplete !== 'boolean') return false;
  if (v.inputs.topicIds !== undefined && !strings(v.inputs.topicIds, 8)) return false;
  try {
    if (v.trends !== undefined && v.trends !== null) parseTrendMonitor(v.trends);
    if (v.inputs.platform !== null) parsePlatformData(v.inputs.platform);
    if (v.inputs.feed !== null) parsePracticeFeed(v.inputs.feed);
  } catch { return false; }
  if (v.run !== null) {
    const r = v.run;
    if (!isRecord(r) || typeof r.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(r.id) || typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)
      || !['running', 'completed', 'needs_human', 'failed'].includes(String(r.status)) || !timestamp(r.startedAt) || !timestamp(r.updatedAt)
      || !text(r.message, 1000) || typeof r.productionStarted !== 'boolean'
      || !(r.productionReviewId === null || typeof r.productionReviewId === 'string' && /^pi-\d{8}-[a-f0-9]{8}$/.test(r.productionReviewId))
      || !Array.isArray(r.steps) || r.steps.length !== AGENT_STAGES.length
      || !r.steps.every((s, i) => isRecord(s) && s.stage === AGENT_STAGES[i] && ['pending', 'running', 'done', 'skipped', 'blocked'].includes(String(s.status)) && text(s.detail, 1000))
      ) return false;
    try { if (r.delivery !== null) parseProductionResult(r.delivery); } catch { return false; }
  }
  return true;
}
export function parseAgentWorkspace(v: unknown): AgentWorkspace {
  if (isRecord(v) && isRecord(v.run) && Array.isArray(v.run.steps)) {
    const previous = AGENT_STAGES.filter(stage => stage !== 'trends');
    if (v.run.steps.length === previous.length && v.run.steps.every((s, i) => isRecord(s) && s.stage === previous[i])) {
      const finished = v.run.status === 'completed' || v.run.productionStarted === true;
      v = { ...v, run: { ...v.run, steps: [{ stage: 'trends', status: finished ? 'skipped' : 'pending', detail: finished ? '本轮已有执行结果，热点在后续监控时更新。' : '' }, ...v.run.steps] } };
    }
  }
  if (!valid(v)) throw new Error('Agent 资料格式异常，已保留原文件。');
  return v;
}
