/**
 * 运行上下文：run 目录、过程账本（幂等 / 缓存 / 费用 / 重试 / 错误类型）。
 * 每次重跑新建 runs/<content_id>/<run_id>/，旧 run 保留。
 */

import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { BlockedError, log, StageFailedError } from './log.ts';
import { ensureDir, pathExists, readJson, toRelative, writeJson, at } from './fsx.ts';
import { manifestHash, sha256File } from './hash.ts';
import { implementationHash } from './implementation.ts';
import { deliverableAbs, deliverableVideoPath, isDeliverablePath } from './deliverables.ts';

export interface StageRecord {
  name: string;
  executor: string;
  executor_version: string;
  implementation_hash?: string;
  input_hash: string;
  output_files: string[];
  output_hashes?: Record<string, string>;
  started_at: string;
  finished_at: string | null;
  cost: { amount: number; currency: string };
  retries: number;
  error_type: string | null;
  status: 'OK' | 'BLOCKED' | 'FAILED' | 'SKIPPED';
  cached: boolean;
}

export interface RunFile {
  schema_version: '1.0.0';
  run_id: string;
  content_id: string;
  started_at: string;
  finished_at: string | null;
  mode: 'dev' | 'prod';
  status: 'OK' | 'BLOCKED' | 'FAILED' | 'SKIPPED';
  stages: StageRecord[];
  blocked_reasons: string[];
}

export interface StageOptions {
  name: string;
  executor: string;
  executorVersion: string;
  inputs: string[];
  currency?: string;
  maxRetries?: number;
}

export const nowIso = (): string => new Date().toISOString();

const makeRunId = (): string => {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
};

export class RunContext {
  readonly contentId: string;
  readonly runId: string;
  readonly dir: string;
  readonly mode: 'dev' | 'prod';
  readonly startedAt: string;
  private stages: StageRecord[] = [];
  private activeStages: StageRecord[] = [];
  private blockedReasons: string[] = [];
  /** 按阶段记下的阻断原因：同阶段后续重试成功时要撤掉，避免状态 OK 却留着旧的阻断理由。 */
  private reasonsByStage = new Map<string, string[]>();
  private runPath: string;

  private constructor(contentId: string, runId: string, dir: string, mode: 'dev' | 'prod', startedAt: string) {
    this.contentId = contentId;
    this.runId = runId;
    this.dir = dir;
    this.mode = mode;
    this.startedAt = startedAt;
    this.runPath = join(dir, 'run.json');
  }

  static async create(contentId: string, mode: 'dev' | 'prod' = 'prod'): Promise<RunContext> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(contentId)) throw new Error('content_id 仅允许小写字母、数字与连字符');
    const runId = makeRunId();
    const dir = at('runs', contentId, runId);
    await ensureDir(dir);
    const ctx = new RunContext(contentId, runId, dir, mode, nowIso());
    await ctx.persist('SKIPPED');
    log.ok('run', `新建 run: ${toRelative(at(), dir)}`);
    await ctx.inheritScanCandidate();
    return ctx;
  }

  /** 复制选题及发现依据；事件候选仅用于历史记录和回归测试。 */
  private async inheritScanCandidate(): Promise<void> {
    const inputPath = at('input', this.contentId, 'input.json');
    if (!(await pathExists(inputPath))) return;
    const scanId = (await readJson<{ scan_id?: string }>(inputPath)).scan_id;
    if (!scanId) return;
    if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(scanId)) throw new Error('scan_id 非法');
    if (await pathExists(at('scan',scanId,'selection.json'))) {
      const { verifySelection } = await import('../stages/discovery.ts');
      const selection = await verifySelection(at('scan',scanId));
      if (!selection.chosen_subject && !selection.chosen_repository) throw new Error('本次扫描无合格选题');
      const { inheritDiscovery } = await import('../stages/deployment.ts');
      await inheritDiscovery(this,scanId);
      return;
    }
    // 仅用于没有 selection.json 的 run 与注入测试读取事件候选，不是生产入口。
    const source = at('scan', scanId, 'candidate.json');
    if (!(await pathExists(source))) return;
    const target = join(this.dir, 'candidate.json');
    if (await pathExists(target)) return;
    await writeJson(target, await readJson(source));
    log.ok('run', `已把 scan/${scanId}/candidate.json 带进 run（含 screen 块）`);
  }

  static async open(runDir: string, mode: 'dev' | 'prod' = 'prod'): Promise<RunContext> {
    const runFile = await readJson<RunFile>(join(runDir, 'run.json'));
    const ctx = new RunContext(runFile.content_id, runFile.run_id, runDir, mode, runFile.started_at);
    ctx.stages = runFile.stages;
    ctx.blockedReasons = runFile.blocked_reasons;
    log.ok('run', `打开既有 run: ${runFile.run_id}（${ctx.stages.length} 个阶段）`);
    return ctx;
  }

  abs(relPath = ''): string {
    return relPath ? join(this.dir, relPath) : this.dir;
  }

  /** 本次 run 的成片路径（项目根相对，落在 output/<日期>/ 下）。 */
  deliverableVideo(): string {
    return deliverableVideoPath(this.contentId, this.runId);
  }

  /** 统一解析产物路径：`output/...` 走项目根（产物目录），其余走本 run 目录。 */
  artifactAbs(relPath: string): string {
    return isDeliverablePath(relPath) ? deliverableAbs(relPath) : this.abs(relPath);
  }

  artifactExists(relPath: string): Promise<boolean> {
    return pathExists(this.artifactAbs(relPath));
  }

  async exists(relPath: string): Promise<boolean> {
    return pathExists(this.abs(relPath));
  }

  async writeJson(relPath: string, value: unknown): Promise<string> {
    await writeJson(this.abs(relPath), value);
    return relPath;
  }

  /** 组合输入的哈希：文件缺失记为 #missing，避免"少了一个输入"被静默当成同样的输入。 */
  private async inputHash(inputs: string[]): Promise<string> {
    const entries: Record<string, string> = {};
    for (const rel of inputs) {
      const abs = rel.startsWith('.') || rel.includes(':') ? rel : this.artifactAbs(rel);
      entries[rel] = (await pathExists(abs)) ? await sha256File(abs) : '#missing';
    }
    return manifestHash(entries);
  }

  /** 文件存在不代表有效：输入变化、产物缺失或内容被改动都必须重建。 */
  async stageIsCurrent(name: string, inputs: string[]): Promise<boolean> {
    const record = this.stages.findLast(stage => stage.name === name);
    if (!record || record.status !== 'OK' || !record.output_hashes || Object.keys(record.output_hashes).length === 0 || record.input_hash !== await this.inputHash(inputs)) return false;
    if (record.implementation_hash !== await implementationHash(record.executor)) return false;
    for (const [path, hash] of Object.entries(record.output_hashes)) {
      if (!await this.artifactExists(path) || await sha256File(this.artifactAbs(path)) !== hash) return false;
    }
    return true;
  }

  async runStage<T>(options: StageOptions, fn: () => Promise<T>): Promise<T> {
    const inputHash = await this.inputHash(options.inputs);
    const startedAt = nowIso();
    const record: StageRecord = {
      name: options.name,
      executor: options.executor,
      executor_version: options.executorVersion,
      implementation_hash: await implementationHash(options.executor),
      input_hash: inputHash,
      output_files: [],
      started_at: startedAt,
      finished_at: null,
      cost: { amount: 0, currency: options.currency ?? 'CNY' },
      retries: 0,
      error_type: null,
      status: 'SKIPPED',
      cached: false,
    };
    this.stages.push(record);
    const maxRetries = options.maxRetries ?? 0;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        this.activeStages.push(record);
        let result: T;
        try {
          result = await fn();
        } finally {
          this.activeStages.pop();
        }
        record.output_hashes = {};
        for (const path of record.output_files) {
          const absolute = this.artifactAbs(path);
          if ((await stat(absolute)).isFile()) record.output_hashes[path] = await sha256File(absolute);
        }
        record.status = 'OK';
        record.finished_at = nowIso();
        const resolved = this.reasonsByStage.get(options.name);
        if (resolved) {
          this.blockedReasons = this.blockedReasons.filter((reason) => !resolved.includes(reason));
          this.reasonsByStage.delete(options.name);
        }
        await this.persist('SKIPPED');
        return result;
      } catch (err) {
        if (err instanceof BlockedError) {
          record.status = 'BLOCKED';
          record.error_type = 'evidence_insufficient';
          record.finished_at = nowIso();
          this.blockedReasons.push(...err.reasons);
          this.reasonsByStage.set(options.name, [...(this.reasonsByStage.get(options.name) ?? []), ...err.reasons]);
          await this.persist('BLOCKED');
          throw err;
        }
        if (err instanceof StageFailedError) {
          record.status = 'FAILED';
          record.error_type = err.errorType;
          record.finished_at = nowIso();
          await this.persist('FAILED');
          throw err;
        }
        record.retries = attempt + 1;
        const message = err instanceof Error ? err.message : String(err);
        if (attempt === maxRetries) {
          record.status = 'FAILED';
          record.error_type = classifyError(message);
          record.finished_at = nowIso();
          await this.persist('FAILED');
          throw err;
        }
        log.warn(options.name, `第 ${attempt + 1} 次失败，重试：${message}`);
      }
    }
    throw new Error(`阶段 ${options.name} 未执行完成`);
  }

  noteOutputs(relPaths: string[]): void {
    const current = this.activeStages.at(-1);
    if (!current) return;
    for (const rel of relPaths) if (!current.output_files.includes(rel)) current.output_files.push(rel);
  }

  /** 记录阻断原因并抛错；阶段状态由 runStage 保存。 */
  blocked(stage: string, reasons: string[]): never {
    this.blockedReasons.push(...reasons);
    this.reasonsByStage.set(stage, [...(this.reasonsByStage.get(stage) ?? []), ...reasons]);
    throw new BlockedError(stage, reasons);
  }

  async finish(status: RunFile['status']): Promise<void> {
    await this.persist(status, nowIso());
  }

  private async persist(status: RunFile['status'], finishedAt: string | null = null): Promise<void> {
    const effective = status === 'SKIPPED' && this.statusOf() ? this.statusOf() : status;
    // 全部阶段的最新一次执行都通过时，旧的阻断理由已不影响当前状态（重开 run 后 Map 为空也适用）。
    const reasons = effective === 'OK' ? [] : this.blockedReasons;
    const payload: RunFile = {
      schema_version: '1.0.0',
      run_id: this.runId,
      content_id: this.contentId,
      started_at: this.startedAt,
      finished_at: finishedAt,
      mode: this.mode,
      status: effective,
      stages: this.stages,
      blocked_reasons: reasons,
    };
    await writeJson(this.runPath, payload);
  }

  private statusOf(): RunFile['status'] {
    // 同一阶段的 --retry 会留下多条记录；只有最近一次执行代表当前状态。
    const latest = new Map<string, StageRecord>();
    for (const stage of this.stages) latest.set(stage.name, stage);
    const current = [...latest.values()];
    if (current.some((s) => s.status === 'FAILED')) return 'FAILED';
    if (current.some((s) => s.status === 'BLOCKED')) return 'BLOCKED';
    return 'OK';
  }

}

const classifyError = (message: string): string => {
  if (/ETIMEDOUT|timeout|超时/i.test(message)) return 'timeout';
  if (/ENOENT|not found|找不到/i.test(message)) return 'missing_dependency';
  if (/ENOSPC|disk/i.test(message)) return 'disk_full';
  if (/ECONN|network|网络|fetch failed/i.test(message)) return 'network';
  return 'unknown_error';
};
