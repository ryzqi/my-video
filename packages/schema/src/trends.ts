import { isRecord, practiceQuery } from './guards.ts';

export interface TrendItem {
  id: string; sourceId: string; sourceName: string; title: string; url: string; summary: string;
  rank: number; previousRank: number | null; observations: number; revision: string;
  firstSeenAt: string; lastSeenAt: string; publishedAt: string | null; current: boolean;
}
export interface TrendSourceReport {
  id: string; name: string; kind: 'newsnow' | 'rss'; status: 'success' | 'cache' | 'failed';
  checkedAt: string; updatedAt: string | null; count: number; error: string;
}
export interface TrendDecision {
  itemIds: string[]; action: 'research' | 'watch' | 'ignore' | 'human';
  reason: string; angle: string; evidenceNeeded: string[]; queries?: string[];
}
export interface TrendAnalysis {
  fingerprint: string; attemptedAt: string; completedAt: string | null;
  summary: string; queries: string[]; decisions: TrendDecision[]; error: string;
}
export interface TrendMonitor {
  version: 1; attemptedAt: string; nextCheckAt: number;
  status: 'collecting' | 'analyzing' | 'ready' | 'partial' | 'failed';
  sources: TrendSourceReport[]; items: TrendItem[]; analysis: TrendAnalysis | null;
}
const text = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(v);
const required = (v: unknown, max = 500): v is string => text(v, max) && !!v.trim();
const time = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const identity = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{20}$/u.test(v);
export function publicTrendUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 2048 || !URL.canParse(v)) return false;
  const url = new URL(v);
  return url.protocol === 'https:' && !url.username && !url.password && !!url.hostname
    && !/^(?:localhost|.*\.localhost|[\d.]+|\[.*\])$/iu.test(url.hostname);
}
export function trendDecisionIssue(v: unknown): string | null {
  if (!isRecord(v)) return '缺少事件对象';
  if (!Array.isArray(v.itemIds) || !v.itemIds.length || v.itemIds.length > 12 || !v.itemIds.every(identity)) return '来源编号列表无效';
  if (new Set(v.itemIds).size !== v.itemIds.length) return '重复引用来源编号';
  if (typeof v.action !== 'string' || !['research', 'watch', 'ignore', 'human'].includes(v.action)) return '判断类别无效';
  if (v.queries !== undefined && (!Array.isArray(v.queries) || v.queries.length > 3 || !v.queries.every(practiceQuery))) return '检索词格式无效';
  if (!required(v.reason)) return '缺少有效理由';
  if (!text(v.angle, 160) || (v.action === 'research' && !v.angle.trim())) return '取证方向格式无效';
  if (!Array.isArray(v.evidenceNeeded) || v.evidenceNeeded.length > 12 || !v.evidenceNeeded.every(s => required(s))) return '待核事实列表无效';
  return null;
}
export function isTrendDecision(v: unknown): v is TrendDecision {
  return trendDecisionIssue(v) === null;
}
function item(v: unknown): v is TrendItem {
  return isRecord(v) && identity(v.id) && required(v.sourceId, 80) && required(v.sourceName, 80)
    && required(v.title, 240) && publicTrendUrl(v.url) && text(v.summary) && positive(v.rank)
    && (v.previousRank === null || positive(v.previousRank)) && positive(v.observations) && required(v.revision, 100)
    && time(v.firstSeenAt) && time(v.lastSeenAt) && (v.publishedAt === null || time(v.publishedAt)) && typeof v.current === 'boolean';
}
function report(v: unknown): v is TrendSourceReport {
  return isRecord(v) && required(v.id, 80) && required(v.name, 80) && ['newsnow', 'rss'].includes(String(v.kind))
    && ['success', 'cache', 'failed'].includes(String(v.status)) && time(v.checkedAt) && (v.updatedAt === null || time(v.updatedAt))
    && typeof v.count === 'number' && Number.isSafeInteger(v.count) && v.count >= 0 && v.count <= 30 && text(v.error);
}
function analysis(v: unknown): v is TrendAnalysis {
  return isRecord(v) && identity(v.fingerprint) && time(v.attemptedAt) && (v.completedAt === null || time(v.completedAt))
    && text(v.summary, 1000) && Array.isArray(v.queries) && v.queries.length <= 3 && v.queries.every(practiceQuery)
    && new Set(v.queries).size === v.queries.length && Array.isArray(v.decisions) && v.decisions.length <= 80
    && v.decisions.every(isTrendDecision) && text(v.error);
}
function valid(v: unknown): v is TrendMonitor {
  if (!isRecord(v) || v.version !== 1 || !time(v.attemptedAt) || !positive(v.nextCheckAt)
    || !['collecting', 'analyzing', 'ready', 'partial', 'failed'].includes(String(v.status))
    || !Array.isArray(v.sources) || v.sources.length > 12 || !v.sources.every(report)
    || !Array.isArray(v.items) || v.items.length > 600 || !v.items.every(item)
    || new Set(v.items.map(i => i.id)).size !== v.items.length || new Set(v.sources.map(s => s.id)).size !== v.sources.length
    || !(v.analysis === null || analysis(v.analysis))) return false;
  const sources = v.sources;
  return v.items.every(i => sources.some(s => s.id === i.sourceId));
}
export function parseTrendMonitor(v: unknown): TrendMonitor {
  if (!valid(v)) throw new Error('热点监控资料格式异常，已保留原文件。');
  return v;
}
