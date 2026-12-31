import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inside, localDirectory } from './config.ts';

export function localEnvironment(rootDir: string, temporary: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'COMSPEC', 'PROCESSOR_ARCHITECTURE']) if (process.env[key]) env[key] = process.env[key];
  const home = localDirectory(rootDir, '.workbench/home');
  const cache = localDirectory(rootDir, '.cache/workbench');
  return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: temporary, TMP: temporary, TMPDIR: temporary, XDG_CACHE_HOME: cache, npm_config_cache: join(rootDir, '.cache/npm'), PIP_CACHE_DIR: join(cache, 'pip'), UV_CACHE_DIR: join(cache, 'uv'), HF_HOME: join(cache, 'huggingface'), PI_CODING_AGENT_DIR: localDirectory(rootDir, '.workbench/pi'), PLAYWRIGHT_BROWSERS_PATH: join(rootDir, '.cache/workbench/browsers'), OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1', ...extra };
}
export function stopTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
    killer.once('error', () => { child.kill(); });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}
export async function runLocal(rootDir: string, executable: string, args: string[], options: { timeoutMs?: number; input?: string; maxOutputBytes?: number; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number; stdout: string; stderr: string; wallSeconds: number }> {
  const command = inside(rootDir, executable);
  if (!statSync(command).isFile()) throw new Error('受控工具路径不是文件。');
  const temporary = localDirectory(rootDir, `.scratch/workbench/process-${randomUUID()}`);
  const started = performance.now();
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: rootDir, env: localEnvironment(rootDir, temporary, options.env), shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe' });
      let stdout = ''; let stderr = ''; let bytes = 0; let failure: Error | undefined;
      const stop = () => stopTree(child);
      process.once('exit', stop);
      const timer = setTimeout(() => { failure = new Error('本地任务超时，已停止进程树。'); stop(); }, options.timeoutMs ?? 300_000);
      const collect = (target: 'stdout' | 'stderr', chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > (options.maxOutputBytes ?? 4_000_000)) { failure ??= new Error('本地工具输出超过上限，已停止任务。'); stop(); return; }
        if (target === 'stdout') stdout += chunk; else stderr += chunk;
      };
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', chunk => collect('stdout', chunk)); child.stderr.on('data', chunk => collect('stderr', chunk));
      child.stdin.on('error', () => { /* 子进程提前退出，由 close 统一返回真实退出码。 */ });
      const clean = () => { clearTimeout(timer); process.removeListener('exit', stop); };
      child.once('error', error => { clean(); reject(error); });
      child.once('close', code => { clean(); if (failure) reject(failure); else resolve({ code: code ?? -1, stdout, stderr, wallSeconds: (performance.now() - started) / 1000 }); });
      child.stdin.end(options.input ?? '');
    });
  } finally { rmSync(inside(rootDir, temporary), { recursive: true, force: true }); }
}
