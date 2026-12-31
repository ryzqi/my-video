/** 校验最终文件，按本次 run 清单清理现场。 */

import { readdir, rm, rmdir } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { byCodeUnit, pick } from '../lib/collections.ts';
import { at, pathExists, readJson } from '../lib/fsx.ts';
import { sha256Text } from '../lib/hash.ts';
import { assertRelativeInside, assertInsideProjectPath } from '../lib/boundary.ts';
import { scratchRel } from '../lib/scratch.ts';
import { checkDelivery } from './delivery.ts';
import type { Cleanup, RepositoryRecord } from '../lib/workflow.ts';
import type { RunContext } from '../lib/run.ts';
import { nowIso } from '../lib/run.ts';
import { titleDirectory, verifyFinalDelivery, finalPaths } from '../lib/final-delivery.ts';

export type CleanupKind = Cleanup['deleted'][number]['kind'];

export interface CleanupEntry {
  /** 项目根相对路径（正斜杠）。 */
  path: string;
  kind: CleanupKind;
}

export interface CleanupPlan {
  entries: CleanupEntry[];
  destination: string;
  destinationAbs: string;
}

export interface CleanupOutcome {
  deleted: Cleanup['deleted'];
  purged_cache: string[];
  pruned: string[];
  failures: string[];
}

/** 顶层目录永远不删：它们装着共享内容或其它 run 的东西。 */
const PROTECTED_TOP = new Set(['workspaces', 'runs', 'scan', 'input', 'output', '.cache', '.scratch', 'assets', 'templates', 'src', 'config', 'schemas', 'tests', 'scripts', 'third_party', 'docs', 'node_modules', 'apps', 'packages', '.tools', '.workbench']);

const relOf = (abs: string): string => relative(at(), abs).split(sep).join('/');

/** 形状校验：目标至少比顶层多一层；`<top>/<x>` 只允许 scan 与 input（它们就是一级子目录的账本）。 */
const assertDeleteTarget = (path: string, kind: CleanupKind): void => {
  assertRelativeInside(path, `${kind} 清理目标`);
  const parts = path.split('/');
  if (parts.length < 2) throw new Error(`拒绝删除顶层目录：${path}`);
  const patterns: Record<CleanupKind, RegExp> = {
    workspace: /^workspaces\/[a-z0-9][a-z0-9-]*\/\d{8}T\d{6}Z-[0-9a-f]{6}$/,
    run: /^runs\/[a-z0-9][a-z0-9-]*\/\d{8}T\d{6}Z-[0-9a-f]{6}$/,
    scan: /^scan\/scan-\d{4}-\d{2}-\d{2}t\d{6}z$/,
    input: /^input\/[a-z0-9][a-z0-9-]*$/,
    scratch: /^\.scratch\/[a-z0-9][a-z0-9-]*\/\d{8}T\d{6}Z-[0-9a-f]{6}$/,
    cache: /^(?:runs\/_cache\/remotion-bundle(?:\.key\.json)?|\.cache\/artifacts\/[a-f0-9]{64})$/,
  };
  if (!patterns[kind].test(path)) throw new Error(`拒绝删除非标准 ${kind} 清理目标：${path}`);
};

const readIfExists = async <T>(path: string): Promise<T | null> =>
  (await pathExists(path)) ? await readJson<T>(path) : null;

/** 同一 content 下其它 run：清理会删掉与它们共用的 input/scan，必须在记录里说明。 */
async function listOtherRuns(ctx: Pick<RunContext, 'contentId' | 'runId'>): Promise<string[]> {
  const parent = at('runs', ctx.contentId);
  if (!(await pathExists(parent))) return [];
  const names = await readdir(parent, { withFileTypes: true });
  return pick(names, (entry) => entry.isDirectory() && entry.name !== ctx.runId, (entry) => entry.name).sort(byCodeUnit);
}

/** 生成清理清单：只列本次 run 真正产生的现场。 */
export async function planCleanup(
  ctx: RunContext,
  options: { purgeCache?: boolean } = {},
): Promise<CleanupPlan> {
  const entries: CleanupEntry[] = [];
  const repository = await readIfExists<RepositoryRecord>(ctx.abs('repository.json'));
  if (repository) {
    const expected = `workspaces/${ctx.contentId}/${ctx.runId}`;
    if (repository.workspace !== expected) throw new Error(`工作区记录不是本次 run：${repository.workspace}`);
    entries.push({ path: repository.workspace, kind: 'workspace' });
  }
  entries.push({ path: relOf(ctx.dir), kind: 'run' });

  const input = await readIfExists<{ scan_id?: string }>(at('input', ctx.contentId, 'input.json'));
  const discovery = await readIfExists<{ scan_id?: string }>(ctx.abs('discovery/trending.json'));
  const scanId = discovery?.scan_id ?? input?.scan_id;
  const otherRuns = await listOtherRuns(ctx);
  let sharedScan = otherRuns.length > 0;
  if (scanId && await pathExists(at('input'))) {
    for (const entry of await readdir(at('input'), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === ctx.contentId) continue;
      const other = await readIfExists<{ scan_id?: string }>(at('input', entry.name, 'input.json'));
      if (other?.scan_id === scanId) sharedScan = true;
    }
  }
  if (scanId) {
    if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(scanId)) throw new Error(`scan_id 非法：${scanId}`);
    if (!sharedScan) entries.push({ path: `scan/${scanId}`, kind: 'scan' });
  }
  if (otherRuns.length === 0 && (!input?.scan_id || input.scan_id === scanId)) entries.push({ path: `input/${ctx.contentId}`, kind: 'input' });
  entries.push({ path: scratchRel(ctx.contentId, ctx.runId), kind: 'scratch' });
  if (options.purgeCache) {
    for (const name of ['remotion-bundle', 'remotion-bundle.key.json']) {
      entries.push({ path: `runs/_cache/${name}`, kind: 'cache' });
    }
    // 构件缓存按哈希寻址、可重建；逐个子目录删，避免动到 .cache 顶层。
    const artifactsRoot = at('.cache', 'artifacts');
    if (await pathExists(artifactsRoot)) {
      for (const entry of await readdir(artifactsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) entries.push({ path: `.cache/artifacts/${entry.name}`, kind: 'cache' });
      }
    }
  }

  for (const entry of entries) assertDeleteTarget(entry.path, entry.kind);
  const video = ctx.deliverableVideo();
  const destination = titleDirectory(video);
  return { entries, destination, destinationAbs: at(destination) };
}

const removeEmptyDirectory = async (dir: string): Promise<boolean> => {
  const parts = relOf(dir).split('/');
  const top = parts[0] ?? '';
  // 只收掉一层容器目录（如 runs/<content>）；顶层目录（runs、input 等）绝不动。
  if (parts.length !== 2 || !PROTECTED_TOP.has(top)) return false;
  try {
    await rmdir(dir);
    return true;
  } catch {
    return false;
  }
};

/** 按清单删除；每个目标单独记录成败，最后一次性报告，不静默跳过。 */
export async function applyCleanup(plan: CleanupPlan): Promise<CleanupOutcome> {
  const deleted: Cleanup['deleted'] = [];
  const purged: string[] = [];
  const pruned: string[] = [];
  const failures: string[] = [];
  // 先验证整份清单；最后删除 run，任何失败都留下恢复入口。
  for (const entry of plan.entries) {
    assertDeleteTarget(entry.path, entry.kind);
    await assertInsideProjectPath(resolve(at(), entry.path), `${entry.kind} 清理目标`);
  }
  const ordered = [...plan.entries.filter(e => e.kind !== 'run'), ...plan.entries.filter(e => e.kind === 'run')];
  for (const entry of ordered) {
    if (entry.kind === 'run' && failures.length > 0) continue;
    const abs = resolve(at(), entry.path);
    try {
      await assertInsideProjectPath(abs, `${entry.kind} 清理目标`);
      const existed = await pathExists(abs);
      if (existed) {
        await rm(abs, { recursive: true, force: true });
        if (entry.kind === 'cache') purged.push(entry.path);
      }
      deleted.push({ path: entry.path, kind: entry.kind, removed: existed });
      // 删完后顺带收掉空的父目录（`runs/<content>` 这类），但绝不动顶层目录。
      let parent = dirname(abs);
      while (parent !== at() && (await removeEmptyDirectory(parent))) {
        pruned.push(relOf(parent));
        parent = dirname(parent);
      }
    } catch (error) {
      failures.push(`${entry.path}: ${error instanceof Error ? error.message : String(error)}`);
      deleted.push({ path: entry.path, kind: entry.kind, removed: false });
    }
  }
  return { deleted, purged_cache: purged, pruned, failures };
}

/**
 * 交付校验通过 → 删除本次 run 现场 → 复核最终文件及清理结果。
 * 只在 checkDelivery 真正通过后才动手；不通过就什么都不删。
 */
export async function cleanupAfterDelivery(ctx: RunContext, options: { purgeCache?: boolean } = {}): Promise<Cleanup> {
  if (ctx.contentId.startsWith('selftest')) throw new Error('自检夹具不清理：它没有交付物');
  await checkDelivery(ctx);
  // 回收共享缓存是额外操作；每次交付必删自身现场，不影响其它 run。
  if (options.purgeCache) {
    const plan = await planCleanup(ctx, options);
    const caches = plan.entries.filter(e => e.kind === 'cache');
    const outcome = await applyCleanup({ ...plan, entries: caches });
    if (outcome.failures.length) throw new Error('缓存清理未完成：' + outcome.failures.join(' | '));
  }
  return cleanupDelivered(titleDirectory(ctx.deliverableVideo()));
}

/** 标题内保留精确清单，清理中断乃至 run 已删除时仍可幂等恢复。 */
export async function cleanupDelivered(destination: string): Promise<Cleanup> {
  const record = await verifyFinalDelivery(destination);
  for (const entry of record.cleanup) {
    assertDeleteTarget(entry.path, entry.kind);
    const owned = entry.kind === 'scan' || entry.kind === 'cache' || entry.path === [entry.kind === 'scratch' ? '.scratch' : entry.kind === 'workspace' ? 'workspaces' : entry.kind === 'run' ? 'runs' : 'input', record.content_id, ...(entry.kind === 'input' ? [] : [record.run_id])].join('/');
    if (!owned) throw new Error('清理目标不属于当前交付：' + entry.path);
  }
  // 清单生成后可能又启动了使用同一输入/扫描的运行；删除前再次检查。
  const sharedEntries = record.cleanup.filter(entry => entry.kind === 'input' || entry.kind === 'scan');
  const existingShared = [];
  for (const entry of sharedEntries) if (await pathExists(at(entry.path))) existingShared.push(entry);
  if (existingShared.length > 0) {
    if ((await listOtherRuns({ contentId: record.content_id, runId: record.run_id })).length > 0) {
      throw new Error('清理清单已过期：共享输入或扫描有其他运行引用，请在相关运行结束后重试');
    }
    const scanIds = existingShared.filter(entry => entry.kind === 'scan').map(entry => entry.path.slice('scan/'.length));
    if (scanIds.length > 0 && await pathExists(at('input'))) {
      for (const entry of await readdir(at('input'), { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === record.content_id) continue;
        const input = await readIfExists<{ scan_id?: string }>(at('input', entry.name, 'input.json'));
        if (input?.scan_id && scanIds.includes(input.scan_id)) {
          throw new Error('清理清单已过期：共享扫描有其他输入引用，请在相关运行结束后重试');
        }
      }
    }
  }
  const plan: CleanupPlan = { entries: record.cleanup, destination, destinationAbs: at(destination) };
  const outcome = await applyCleanup(plan);
  if (outcome.failures.length) throw new Error('清理未完成：' + outcome.failures.join(' | ') + '；用 cleanup --delivered 重试');
  await verifyFinalDelivery(destination, { cleaned: true });
  return { schema_version: '1.0.0', content_id: record.content_id, run_id: record.run_id, cleaned_at: nowIso(),
    delivery_hash: sha256Text(JSON.stringify(record)), qa_hash: record.qa_hash, deleted: outcome.deleted,
    retained: finalPaths(record), purged_cache: outcome.purged_cache, note: '视频与两平台标题已校验；本次生产现场已清理，校验信息随标题保留。' };
}

/**
 * 交付后的复核：run 已经删掉，只靠交付包自带的哈希依据校验交付物有没有被动过。
 * 这条路径也顺带证明清理确实做完了（清单里的目录不该还存在）。
 */
export async function checkDelivered(destination: string): Promise<void> {
  const destAbs=await assertInsideProjectPath(resolve(at(),destination),'交付目录');
  const packageDir=destAbs.replace(/[\\/]+$/u,'');
  if(!packageDir.endsWith('-titles')) throw new Error('只支持当前 -titles 标题目录交付格式');
  await verifyFinalDelivery(relOf(packageDir),{cleaned:true});
}
