import { isRecord, practiceUrls } from './guards.ts';
import type { Platform } from './index.ts';

export const platforms: readonly Platform[] = ['douyin', 'xiaohongshu'];
export type PlatformRequest = { action: 'read' | 'sync' | 'resume' } | { action: 'search'; query: string };
export interface Indicator { label: string; value: string }
export interface CreatorWork { title: string; published: string; metrics: Indicator[] }
export interface Overview { name: string; period: string; totals: Indicator[]; metrics: Indicator[] }
export interface AccountReport extends Overview { capturedAt: string; source: 'observed' | 'sync'; works: CreatorWork[] | null }
export interface SiteResult { platform: Platform; title: string; url: string; author: string; likes: string; capturedAt: string }
const stages = { overview: '账号概览', works: '作品列表', search: '站内搜索', finish: '浏览器任务收尾' };
const reasons = { timeout: '超时', receipt: '未返回有效回执', interrupted: '中断' };
export interface PlatformFailure {
  platform: Platform | null;
  stage: keyof typeof stages;
  reason: keyof typeof reasons;
}
export function platformFailureMessage(failure?: PlatformFailure): string {
  if (!failure) return '平台读取未正常结束。';
  const site = failure.platform === null ? '' : failure.platform === 'douyin' ? '抖音' : '小红书';
  return site + stages[failure.stage] + reasons[failure.reason] + '。';
}
export function verificationMessage(platform: Platform): string {
  return '请在 ego lite 中完成' + (platform === 'douyin' ? '抖音' : '小红书') + '登录或验证，再点「继续任务」。';
}
export interface PlatformData {
  accounts: Partial<Record<Platform, AccountReport>>;
  synced: Platform[] | null;
  search: { query: string; items: SiteResult[]; completed: Platform[]; source: 'observed' | 'search' } | null;
  pending: { space: string; action: 'search' | 'sync'; platform: Platform } | null;
  closed: boolean;
  failure?: PlatformFailure;
}
const labels = {
  douyin: {
    totals: ['关注', '粉丝指数', '粉丝', '获赞'],
    metrics: ['播放量', '主页访问量', '作品点赞', '作品分享', '作品评论', '净增粉丝'],
    works: ['播放', '点赞', '评论', '分享', '收藏', '完播率', '2秒跳出率', '吸粉量', '划走率', '文案展开率', '平均浏览图片数'],
  },
  xiaohongshu: {
    totals: ['关注数', '粉丝数', '获赞与收藏'],
    metrics: ['曝光数', '观看数', '封面点击率', '视频完播率', '点赞数', '评论数', '收藏数', '分享数', '净涨粉', '新增关注', '取消关注', '主页访客'],
    works: ['曝光', '观看', '封面点击率', '点赞', '评论', '收藏', '涨粉', '分享', '人均观看时长', '弹幕', '完播率', '视频完播率'],
  },
};
export function isKeyword(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{N} #+._，、（）()\-]{1,60}$/u.test(value) && /[\p{L}\p{N}]/u.test(value);
}
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
const text = (v: unknown, limit: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= limit && !/[\x00-\x1f]/u.test(v);
const timestamp = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const numeric = (v: unknown) => typeof v === 'string' && v.length <= 22 && /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[万亿%秒s]?$/u.test(v);
function indicators(v: unknown, allowed: string[]): v is Indicator[] {
  return Array.isArray(v) && v.length > 0 && v.length <= allowed.length
    && v.every(row => exact(row, ['label','value']) && typeof row.label === 'string' && allowed.includes(row.label) && numeric(row.value))
    && new Set(v.map(row => row.label)).size === v.length;
}
const overviewKeys = ['name','period','totals','metrics'];
function overview(v: Record<string, unknown>, p: Platform) {
  const period = p === 'douyin' ? /^\d{4}\.\d{2}\.\d{2}-\d{4}\.\d{2}\.\d{2}$/u : /^\d{2}-\d{2} 至 \d{2}-\d{2}$/u;
  return text(v.name, 80) && typeof v.period === 'string' && period.test(v.period)
    && indicators(v.totals, labels[p].totals) && indicators(v.metrics, labels[p].metrics);
}
export function isOverview(v: unknown, p: Platform): v is Overview {
  return exact(v, overviewKeys) && overview(v, p);
}
export function isWorkMetrics(v: unknown, p: Platform): v is Indicator[] {
  return indicators(v, labels[p].works);
}
export function workMetricLabels(p: Platform): readonly string[] {
  return labels[p].works;
}
export function isWorkList(v: unknown, p: Platform): v is CreatorWork[] {
  return Array.isArray(v) && v.length <= 300 && v.every(row => exact(row, ['title','published','metrics']) && text(row.title,160)
    && typeof row.published === 'string' && /^(?:\d{4}年\d{2}月\d{2}日|\d{4}-\d{2}-\d{2}) \d{2}:\d{2}$/u.test(row.published)
    && isWorkMetrics(row.metrics, p));
}
function isPlatform(p: unknown): p is Platform { return p === 'douyin' || p === 'xiaohongshu'; }
function platformList(v: unknown): v is Platform[] { return Array.isArray(v) && v.every(isPlatform) && new Set(v).size === v.length; }
const resultKeys = ['url','title','author','likes'];
function siteRow(v: Record<string, unknown>, p: Platform) {
  return typeof v.url === 'string' && practiceUrls[p].test(v.url) && text(v.title, 160)
    && (v.author === '' || text(v.author, 80)) && (v.likes === '' || numeric(v.likes));
}
export function isSitePage(v: unknown, p: Platform): v is Omit<SiteResult, 'capturedAt' | 'platform'>[] {
  return Array.isArray(v) && v.length <= 15 && v.every(row => exact(row, resultKeys) && siteRow(row,p));
}
function isSearch(s: unknown): boolean {
  if (!exact(s, ['query','completed','items','source']) || (s.source !== 'observed' && s.source !== 'search') || !isKeyword(s.query) || !platformList(s.completed)) return false;
  const completed = s.completed;
  return Array.isArray(s.items) && s.items.length <= 30 && s.items.every(row => exact(row, [...resultKeys,'platform','capturedAt'])
    && isPlatform(row.platform) && completed.includes(row.platform) && timestamp(row.capturedAt) && siteRow(row,row.platform));
}
function valid(v: unknown): v is PlatformData {
  if (!isRecord(v)) return false;
  const keys = ['accounts','synced','search','pending','closed'];
  if (Object.hasOwn(v, 'failure')) {
    const f = v.failure;
    if (v.closed !== false || v.pending !== null || !exact(f, ['platform','stage','reason'])
      || typeof f.stage !== 'string' || !Object.hasOwn(stages, f.stage)
      || typeof f.reason !== 'string' || !Object.hasOwn(reasons, f.reason)
      || (f.stage === 'finish' ? f.platform !== null : !isPlatform(f.platform))) return false;
    keys.push('failure');
  }
  if (!exact(v, keys) || typeof v.closed !== 'boolean' || !isRecord(v.accounts)) return false;
  const pending = v.pending;
  return (v.search === null || isSearch(v.search)) && (v.synced === null || platformList(v.synced))
    && (pending === null || (exact(pending, ['space','action','platform']) && isPlatform(pending.platform)
      && typeof pending.space === 'string' && /^工作台读取 [0-9a-f]{12}$/u.test(pending.space)
      && ((pending.action === 'search' && v.search !== null) || (pending.action === 'sync' && v.synced !== null))))
    && Object.entries(v.accounts).every(([p, row]) => isPlatform(p) && exact(row, [...overviewKeys, 'capturedAt','works','source'])
      && (row.source === 'observed' || row.source === 'sync')
      && timestamp(row.capturedAt) && overview(row,p) && (row.works === null || isWorkList(row.works,p)));
}
export function parsePlatformData(value: unknown): PlatformData {
  if (!valid(value)) throw new Error('平台记录格式异常，已保留原文件。');
  return value;
}
