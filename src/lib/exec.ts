/** 子进程执行。用于调用 .venv 里的 Python 阶段（TTS / 强制对齐）。 */

import { spawn } from 'node:child_process';
import { isAbsolute, relative, resolve } from 'node:path';
import { projectRoot } from './fsx.ts';

export interface ProcessOutcome {
  code: number;
  stdout: string;
  stderr: string;
  wallSeconds: number;
}

/**
 * 允许执行的命令必须落在项目目录内（`.venv/Scripts/python.exe`、`node_modules` 里的二进制）。
 *
 * 这是对 Semgrep `detect-child-process` 的真实加固，不是消音：命令名不再是可以任取的值，
 * 而是经过路径检查的项目内可执行文件；`spawn` 全程 `shell: false`，参数以数组传递，
 * 因此参数里即使出现 `;`、`|`、`$()` 也不会被 shell 解释。
 */
export function assertTrustedCommand(command: string): string {
  const abs = resolve(command);
  const rel = relative(projectRoot(), abs);
  if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(
      `拒绝执行项目外的命令：${command}\n本项目约定只调用项目内的可执行文件（.venv / node_modules），不依赖全局安装。`,
    );
  }
  return abs;
}

export interface RunProcessOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  scope: string;
  onLine?: (line: string, stream: 'stdout' | 'stderr') => void;
}

export async function runProcess(options: RunProcessOptions): Promise<ProcessOutcome> {
  const startedAt = Date.now();
  const command = assertTrustedCommand(options.command);
  return new Promise<ProcessOutcome>((resolvePromise, reject) => {
    const child = spawn(command, options.args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let timer: NodeJS.Timeout | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        reject(new Error(`${options.scope} 超时（${options.timeoutMs}ms）`));
      }, options.timeoutMs);
    }
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      for (const line of text.split(/\r?\n/)) if (line.trim()) options.onLine?.(line, 'stdout');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      for (const line of text.split(/\r?\n/)) if (line.trim()) options.onLine?.(line, 'stderr');
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolvePromise({
        code: code ?? -1,
        stdout,
        stderr,
        wallSeconds: (Date.now() - startedAt) / 1000,
      });
    });
  });
}
