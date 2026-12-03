/** 项目目录边界与 run 路径审计；临时目录和 HOME 由 scratch.ts 配置。 */

import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { projectRoot } from './fsx.ts';

export interface ContainmentAudit {
  ok: boolean;
  issues: string[];
}

/** 路径是否位于 root 内（不含 root 本身）。用的是已解析的绝对路径。 */
export const isInsideRoot = (root: string, target: string): boolean => {
  const rel = relative(resolve(root), resolve(target));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

const normalize = (path: string): string => resolve(path).replace(/[\\/]+$/, '').toLowerCase();

/** 命令必须在项目根执行：别处启动时产物会写到和当前目录不同的地方，直接拒绝而不是照写。 */
export function assertCurrentDirectoryIsProjectRoot(): void {
  const root = projectRoot();
  if (normalize(process.cwd()) !== normalize(root)) {
    throw new Error(
      `必须在项目根执行命令：当前目录 ${process.cwd()}，项目根 ${root}；` +
        '换到项目根重跑，避免产物落在当前目录之外',
    );
  }
}

/** 逐级向上找最近存在的祖先再 realpath：符号链接/junction 越界也能拦住。 */
export async function realpathNearest(path: string): Promise<string> {
  let current = resolve(path);
  for (;;) {
    try {
      return await realpath(current);
    } catch {
      const parent = dirname(current);
      if (parent === current) throw new Error(`无法解析路径的真实位置：${path}`);
      current = parent;
    }
  }
}

/**
 * 校验一个待写/待删路径（项目根相对或绝对）确实落在项目目录内，返回真实绝对路径。
 * 对「即将创建」的路径也能用：找到最近存在的祖先再 realpath。
 */
export async function assertInsideProjectPath(path: string, label: string): Promise<string> {
  const root = await realpathNearest(projectRoot());
  const target = resolve(path);
  const realNearest = await realpathNearest(target);
  if (!isInsideRoot(root, realNearest)) {
    throw new Error(`拒绝越界路径（${label}）：${path} 不在项目目录 ${projectRoot()} 内`);
  }
  return target;
}

/** 相对路径必须规整：不接受绝对路径、盘符、反斜杠与 `..`；用于记录里保存的路径。 */
export function assertRelativeInside(rel: string, label: string): void {
  if (!rel || isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.includes('\\') || rel.split('/').includes('..')) {
    throw new Error(`拒绝绝对/越界路径（${label}）：${rel}`);
  }
}

const readJsonIfExists = async <T>(path: string): Promise<T | null> => {
  try {
    const raw = await readFile(path, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

/**
 * 审计本次 run 记录过、写过、准备删的路径是否都在项目目录内。
 * 只读审计：不修产物、不改状态；发现问题返回 issue，由调用方决定阻断方式。
 */
export interface ContainmentTarget {
  dir: string;
  contentId: string;
  runId: string;
  deliverableVideo(): string;
}

export async function auditRunContainment(ctx: ContainmentTarget): Promise<ContainmentAudit> {
  const issues: string[] = [];
  const check = async (label: string, path: string): Promise<void> => {
    try {
      await assertInsideProjectPath(path, label);
    } catch (error) {
      issues.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const checkRecorded = async (label: string, rel: unknown): Promise<void> => {
    if (typeof rel !== 'string' || rel.length === 0) {
      issues.push(`${label}: 记录里的路径不是非空字符串（${JSON.stringify(rel)}）`);
      return;
    }
    try {
      assertRelativeInside(rel, label);
    } catch (error) {
      issues.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    // 账本同时使用项目根相对路径和 run 相对路径。
    const failures: string[] = [];
    for (const target of [resolve(projectRoot(), rel), resolve(ctx.dir, rel)]) {
      try {
        await assertInsideProjectPath(target, label);
        return;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    issues.push(failures[0] ?? `${label}: ${rel} 无法落到项目内的路径上`);
  };

  await check('run 目录', ctx.dir);
  await check('成片路径', resolve(projectRoot(), ctx.deliverableVideo()));
  await checkRecorded('人工输入', `input/${ctx.contentId}/input.json`);
  await check('项目内共享 home', resolve(projectRoot(), '.cache', 'home'));
  await check('本次临时目录', resolve(projectRoot(), '.scratch', ctx.contentId, ctx.runId));

  const run = await readJsonIfExists<{ stages?: { name?: string; output_files?: unknown[] }[] }>(
    resolve(ctx.dir, 'run.json'),
  );
  for (const [index, stage] of (run?.stages ?? []).entries()) {
    for (const rel of stage.output_files ?? []) {
      await checkRecorded(`run.json 阶段 ${stage.name ?? index} 的产物`, rel);
    }
  }

  type AttemptPaths = { step_id?: string; log_path?: unknown; screenshot_path?: unknown };
  const installation = await readJsonIfExists<{ attempts?: AttemptPaths[]; retry?: { history?: AttemptPaths[] } }>(
    resolve(ctx.dir, 'installation.json'),
  );
  for (const attempt of [...(installation?.attempts ?? []), ...(installation?.retry?.history ?? [])]) {
    await checkRecorded(`安装步骤 ${attempt.step_id ?? '?'} 的日志`, attempt.log_path);
    await checkRecorded(`安装步骤 ${attempt.step_id ?? '?'} 的截图`, attempt.screenshot_path);
  }

  const repository = await readJsonIfExists<{ workspace?: unknown }>(resolve(ctx.dir, 'repository.json'));
  if (repository?.workspace !== undefined) {
    await checkRecorded('第三方工作区', repository.workspace);
    const expected = `workspaces/${ctx.contentId}/${ctx.runId}`;
    if (repository.workspace !== expected) issues.push(`第三方工作区: 记录为 ${String(repository.workspace)}，应为 ${expected}`);
  }

  return { ok: issues.length === 0, issues };
}
