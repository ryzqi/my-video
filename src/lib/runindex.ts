/**
 * run 总览与失败现场回收（只读列表 + 需显式确认的删除）。
 * 目的：一次跑十几个 run 时，能一眼看到哪个失败、失败在哪个阶段、占多少盘；
 * 删除只针对「没有交付物的失败 run 的工作区」，run 日志与交付物一律不动。
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { at, ensureDir, pathExists, readJson, writeJson } from './fsx.ts';
import { assertContract } from './workflow-io.ts';
import type { RunContext, RunFile } from './run.ts';
import type { PruneRecord } from './workflow.ts';

export interface RunSummary {
  contentId: string;
  runId: string;
  status: string;
  minutes: number | null;
  failedStages: string[];
  delivered: boolean;
  workspaceBytes: number | null;
}

const directoryBytes = async (path: string): Promise<number> => {
  let total = 0;
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (entry.isFile()) { const info = await stat(full); total += info.size; }
    }
  };
  await walk(path);
  return total;
};

const summarize = async (contentId: string, runId: string): Promise<RunSummary> => {
  const dir = at('runs', contentId, runId);
  const run = await readJson<RunFile>(join(dir, 'run.json'));
  const finished = run.finished_at ? Date.parse(run.finished_at) : null;
  const minutes = finished === null ? null : (finished - Date.parse(run.started_at)) / 60000;
  const workspace = at('workspaces', contentId, runId);
  const workspaceExists = await pathExists(workspace);
  return {
    contentId,
    runId,
    status: run.status,
    minutes,
    // 同一阶段会因 --retry 留下多条记录：只看最近一次，避免把已解决的历史失败当成当前失败。
    failedStages: [...new Map(run.stages.map(stage => [stage.name, stage])).values()]
      .filter(stage => stage.status !== 'OK' && stage.status !== 'SKIPPED')
      .map(stage => `${stage.name}:${stage.status}`),
    delivered: await pathExists(join(dir, 'final_delivery.json')),
    workspaceBytes: workspaceExists ? await directoryBytes(workspace) : null,
  };
};

export async function listRuns(contentId?: string): Promise<RunSummary[]> {
  const available = await readdir(at('runs'), { withFileTypes: true });
  const contents = contentId ? [contentId] : available
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('_'))
    .map(entry => entry.name);
  const summaries: RunSummary[] = [];
  for (const content of contents) {
    const dir = at('runs', content);
    if (!(await pathExists(dir))) continue;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        summaries.push(await summarize(content, entry.name));
      } catch (error) {
        // 没有 run.json 的目录是中断现场，照样列出来，但标为 unknown。
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        summaries.push({ contentId: content, runId: entry.name, status: 'unknown', minutes: null, failedStages: [], delivered: false, workspaceBytes: null });
      }
    }
  }
  return summaries.sort((a, b) => a.contentId.localeCompare(b.contentId) || a.runId.localeCompare(b.runId));
}

export const formatSize = (bytes: number | null): string => {
  if (bytes === null) return '-';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
};

/** 可以回收的工作区：没有交付物、状态不是 OK 的 run。 */
export const failedWorkspaces = (runs: RunSummary[]): RunSummary[] =>
  runs.filter(run => run.workspaceBytes !== null && !run.delivered && run.status !== 'OK');

const keepReason = (run: RunSummary): string => {
  if (run.delivered) return '已交付';
  if (run.status === 'OK') return '状态 OK';
  return '无工作区';
};

export interface PruneResult {
  contentId: string;
  removed: { path: string; bytes: number }[];
  kept: { runId: string; reason: string }[];
}

/**
 * 删除失败 run 的工作区，保留 run 日志。必须显式 yes，且只动
 * workspaces/<content>/<run> 这一层；夹具内容直接拒绝。
 */
export async function pruneFailedWorkspaces(
  contentId: string,
  options: { dryRun?: boolean; excludeRunId?: string } = {},
): Promise<PruneResult> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(contentId)) throw new Error('content_id 非法');
  if (contentId.startsWith('selftest')) throw new Error('夹具内容不清理：它的现场是回归依据');
  const runs = await listRuns(contentId);
  const removable = failedWorkspaces(runs).filter(run => run.runId !== options.excludeRunId);
  const result: PruneResult = {
    contentId,
    removed: [],
    kept: runs.filter(run => !removable.includes(run)).map(run => ({ runId: run.runId, reason: keepReason(run) })),
  };
  if (options.dryRun) {
    result.removed = removable.map(run => ({ path: `workspaces/${contentId}/${run.runId}`, bytes: run.workspaceBytes ?? 0 }));
    return result;
  }
  const { rm } = await import('node:fs/promises');
  for (const run of removable) {
    const path = `workspaces/${contentId}/${run.runId}`;
    await rm(at(path), { recursive: true, force: true });
    result.removed.push({ path, bytes: run.workspaceBytes ?? 0 });
  }
  return result;
}

/**
 * 交付成功后自动回收：同一内容里没有交付物、状态也不是 OK 的 run，
 * 其 workspaces/ 现场直接删掉（run 日志不动）。当前 run 与夹具永不参与。
 * 回收结果写 prune.json 备份，构建器自己的清理记录会一并归档。
 */
export async function autoPruneAtDelivery(ctx: RunContext): Promise<PruneRecord | null> {
  if (ctx.contentId.startsWith('selftest')) return null;
  const pruned = await pruneFailedWorkspaces(ctx.contentId, { excludeRunId: ctx.runId });
  if (pruned.removed.length === 0) return null;
  const record: PruneRecord = {
    schema_version: '1.0.0',
    content_id: ctx.contentId,
    run_id: ctx.runId,
    pruned_at: new Date().toISOString(),
    trigger: 'delivery',
    removed: pruned.removed.map(item => ({ path: item.path, run_id: item.path.split('/')[2] ?? '', bytes: item.bytes })),
    kept: pruned.kept.map(item => ({ run_id: item.runId, reason: item.runId === ctx.runId ? '已交付（本次）' : item.reason })),
  };
  await assertContract('prune', record);
  await ctx.writeJson('prune.json', record);
  return record;
}
/**
 * 手动回收并留档：把这次删掉的清单写到该内容最新已交付 run 的 prune.json，
 * 以后 cleanup 会把这份记录一起归档进交付包 checks/。
 */
export async function pruneAndRecord(
  contentId: string,
  options: { dryRun?: boolean } = {},
): Promise<{ pruned: PruneResult; recordPath: string | null }> {
  const pruned = await pruneFailedWorkspaces(contentId, { dryRun: options.dryRun });
  if (options.dryRun || pruned.removed.length === 0) return { pruned, recordPath: null };
  const runs = await listRuns(contentId);
  const delivered = runs.filter(run => run.delivered).sort((a, b) => a.runId.localeCompare(b.runId)).at(-1);
  if (!delivered) return { pruned, recordPath: null };
  const record: PruneRecord = {
    schema_version: '1.0.0',
    content_id: contentId,
    run_id: delivered.runId,
    pruned_at: new Date().toISOString(),
    trigger: 'manual',
    removed: pruned.removed.map(item => ({ path: item.path, run_id: item.path.split('/')[2] ?? '', bytes: item.bytes })),
    kept: pruned.kept.map(item => ({ run_id: item.runId, reason: item.runId === delivered.runId ? '已交付（本次）' : item.reason })),
  };
  await assertContract('prune', record);
  const path = at('runs', contentId, delivered.runId, 'prune.json');
  await ensureDir(at('runs', contentId, delivered.runId));
  await writeJson(path, record);
  return { pruned, recordPath: `runs/${contentId}/${delivered.runId}/prune.json` };
}

/**
 * 回收「被取代的返工现场」：同内容里已经有一个更新且已交付的 run 时，
 * 比它更旧、且自己没交付过的 run 连同工作区一起删。
 * 只删 run/ 与 workspaces/ 两层；已交付的 run、最新 run、夹具一律不动。
 */
/** 已交付 run 的现场可能已经 cleanup 掉了：把 output/ 里带交付记录的交付包也算作交付依据。 */
export const deliveredRunIdsFromOutput = async (contentId: string): Promise<string[]> => {
  const { buildDeliveredHistory } = await import('./revision.ts');
  return (await buildDeliveredHistory()).sources.filter(source => source.content_id === contentId).map(source => source.run_id);
};

export const supersededRuns = (runs: RunSummary[], deliveredRunIds: string[] = []): { baseline: RunSummary; removable: RunSummary[] } | null => {
  const deliveredIds = [...new Set([...runs.filter(run => run.delivered).map(run => run.runId), ...deliveredRunIds])].sort();
  const baselineId = deliveredIds.at(-1);
  if (!baselineId) return null;
  const baseline = runs.find(run => run.runId === baselineId) ?? {
    contentId: runs[0]?.contentId ?? '', runId: baselineId, status: 'unknown', minutes: null,
    failedStages: [], delivered: true, workspaceBytes: null,
  };
  const removable = runs.filter(run => run.runId !== baselineId && !run.delivered && run.runId < baselineId);
  return { baseline, removable };
};

export async function pruneSupersededRuns(
  contentId: string,
  options: { dryRun?: boolean } = {},
): Promise<PruneResult & { baseline: string | null }> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(contentId)) throw new Error('content_id 非法');
  if (contentId.startsWith('selftest')) throw new Error('夹具内容不清理：它的现场是回归依据');
  const runs = await listRuns(contentId);
  const fromOutput = await deliveredRunIdsFromOutput(contentId);
  const plan = supersededRuns(runs, fromOutput);
  if (!plan) return { contentId, removed: [], kept: runs.map(run => ({ runId: run.runId, reason: '没有已交付 run（含 output 里的交付记录），不判断取代关系' })), baseline: null };
  const removed: PruneResult['removed'] = [];
  const kept: PruneResult['kept'] = [];
  for (const run of runs) {
    if (!plan.removable.includes(run)) { kept.push({ runId: run.runId, reason: run.runId === plan.baseline.runId ? '最新已交付 run' : keepReason(run) }); continue; }
    removed.push({ path: `runs/${contentId}/${run.runId}`, bytes: 0 });
    removed.push({ path: `workspaces/${contentId}/${run.runId}`, bytes: run.workspaceBytes ?? 0 });
  }
  const result = { contentId, removed, kept, baseline: plan.baseline.runId };
  if (options.dryRun || plan.removable.length === 0) return result;
  const { rm } = await import('node:fs/promises');
  for (const run of plan.removable) {
    await rm(at('runs', contentId, run.runId), { recursive: true, force: true });
    await rm(at('workspaces', contentId, run.runId), { recursive: true, force: true });
  }
  const baselineDir = at('runs', contentId, plan.baseline.runId);
  if (await pathExists(baselineDir)) {
    const record: PruneRecord = {
      schema_version: '1.0.0', content_id: contentId, run_id: plan.baseline.runId, pruned_at: new Date().toISOString(),
      trigger: 'manual',
      removed: removed.filter(entry => entry.path.startsWith('workspaces/')).map(entry => ({ path: entry.path, run_id: entry.path.split('/')[2] ?? '', bytes: entry.bytes })),
      kept: kept.map(entry => ({ run_id: entry.runId, reason: entry.reason })),
    };
    await writeJson(join(baselineDir, 'prune.json'), record);
  }
  return result;
}
