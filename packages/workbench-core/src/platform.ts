import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord } from '../../schema/src/guards.ts';
import { isKeyword, isOverview, isSitePage, isWorkList, parsePlatformData, platforms, type PlatformData, type PlatformRequest } from '../../schema/src/platform.ts';
import { inside, loadRuntimeConfig, localDirectory, platformEnabled } from './config.ts';
import { acquireJobLock } from './job-lock.ts';
import { EgoReceiptError, egoRunner, SEARCH_MARKER } from './ego-runner.ts';
import { platformScript } from './platform-browser.ts';

const cache = '.workbench/platform-data.json';
function failureReason(error: unknown) {
  if (error instanceof EgoReceiptError) return error.reason;
  return error instanceof Error && error.message === '本地任务超时，已停止进程树。' ? 'timeout' : 'interrupted';
}
export function readPlatformCache(root: string): PlatformData {
  const file = join(root, cache);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { accounts: {}, synced: null, search: null, pending: null, closed: true };
  try {
    if (stat.isFile() && stat.size <= 1_000_000) return parsePlatformData(JSON.parse(readFileSync(inside(root,file),'utf8')));
  } catch { /* 不向界面回显包含个人资料的解析错误。 */ }
  throw new Error('本地平台记录异常，未覆盖原文件。');
}
function save(root: string, data: PlatformData) {
  const temp = join(localDirectory(root,'.workbench'), randomUUID() + '.tmp');
  writeFileSync(temp, JSON.stringify(parsePlatformData(data)), { flag: 'wx' });
  try { renameSync(temp, join(root, cache)); }
  finally { if (existsSync(temp)) unlinkSync(temp); }
}
function request(v: unknown): PlatformRequest {
  if (isRecord(v)) {
    if (Object.keys(v).length === 1 && (v.action === 'read' || v.action === 'sync' || v.action === 'resume')) return { action: v.action };
    if (Object.keys(v).length === 2 && v.action === 'search' && isKeyword(v.query)) return { action: 'search', query: v.query.trim() };
  }
  throw new Error('请输入 1 到 60 字的关键词，请勿输入网址。');
}

// 与自动推荐、制作分开。页面脚本及目标由宿主选择，网页、Pi 工具和普通工作台请求都不能触发此入口。
export async function platformData(root: string, input: unknown) {
  const operation = request(input);
  const config = loadRuntimeConfig(root);
  if (operation.action === 'read') return { enabled: platformEnabled(config), data: readPlatformCache(root) };
  return { enabled: true, data: await platformTask(root, operation, egoRunner(config, 'platform')) };
}

export async function platformTask(root: string, input: unknown, run: (code: string) => Promise<unknown>, pause = () => delay(5000)) {
  const operation = request(input);
  const release = acquireJobLock(root);
  try {
    const data = readPlatformCache(root);
    const resume = operation.action === 'resume' ? data.pending : null;
    if (operation.action === 'resume' && !resume) throw new Error('没有待继续的验证。');
    if (operation.action === 'read') return data;
    if (data.pending && !resume) throw new Error('请先完成浏览器验证，再继续读取。');
    const action = resume?.action ?? operation.action;
    const space = resume?.space ?? '工作台读取 ' + randomUUID().replaceAll('-','').slice(0,12);
    if (operation.action === 'search') data.search = { query: operation.query, completed: [], items: [], source: 'search' };
    if (operation.action === 'sync') data.synced = [];
    data.pending = null;
    data.closed = false;
    delete data.failure;
    let first = true;
    for (const platform of platforms.slice(resume ? platforms.indexOf(resume.platform) : 0)) {
      let stage: 'overview' | 'works' | 'search' = 'overview';
      const fetchPage = async (kind: 'overview' | 'works' | 'search') => {
        stage = kind;
        if (!first) await pause();
        const entry = !first ? 'useTaskSpace' : resume ? 'takeOverTaskSpace' : 'createTaskSpace';
        first = false;
        const result = await run(platformScript(space, entry, platform, kind, action === 'search' ? data.search!.query : ''));
        if (result === 'human') data.pending = { space, action: kind === 'search' ? 'search' : 'sync', platform };
        return result;
      };
      try {
        if (action === 'search' && data.search) {
          const page = await fetchPage('search');
          if (isSitePage(page,platform)) {
            const capturedAt = new Date().toISOString();
            const ids = new Set<string>();
            for (const row of page) {
              const id = row.url.split('/').at(-1)!;
              if (ids.has(id)) continue;
              ids.add(id);
              data.search.items.push({ ...row, platform, capturedAt });
            }
            data.search.completed.push(platform);
          }
        } else {
          const page = await fetchPage('overview');
          if (isOverview(page,platform)) {
            const report = { ...page, capturedAt: new Date().toISOString(), source: 'sync' as const, works: null };
            data.accounts[platform] = report;
            if (!data.synced?.includes(platform)) data.synced?.push(platform);
            const works = await fetchPage('works');
            if (isWorkList(works,platform)) data.accounts[platform] = { ...report, works };
          }
        }
      } catch (error) {
        // 浏览器连接丢失或用户接管时，保留已读取的部分，停止操作该空间。
        data.failure = { platform, stage, reason: failureReason(error) };
        save(root, data);
        return data;
      }
      save(root, data);
      if (data.pending) return data;
    }
    try {
      const finish = 'const task = await useTaskSpace(' + JSON.stringify(space) + ');\nawait task.finish({ keep: [] });\n';
      data.closed = await run(finish + 'console.log(' + JSON.stringify(SEARCH_MARKER) + ' + JSON.stringify("closed"));') === 'closed';
      if (!data.closed) data.failure = { platform: null, stage: 'finish', reason: 'receipt' };
    } catch (error) { data.failure = { platform: null, stage: 'finish', reason: failureReason(error) }; }
    save(root, data);
    return data;
  } finally { release(); }
}
