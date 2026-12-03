/** 调用 .venv 里的 Python 阶段。本项目约定不依赖全局 Python。 */

import { at, pathExists } from './fsx.ts';
import { log } from './log.ts';
import { runProcess, type ProcessOutcome } from './exec.ts';
import { prepareScratch, scratchEnv } from './scratch.ts';

/** 配音、字幕和检查均使用 uv 同步的项目环境。 */
export async function findPython(): Promise<string> {
  const candidates = [at('.venv', 'Scripts', 'python.exe'), at('.venv', 'bin', 'python')];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  throw new Error('找不到项目 .venv 里的 Python，请在项目根执行 uv sync --locked');
}

export interface PythonRunOptions {
  scriptRel: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  /** 本次 run 的临时目录（.scratch/<content_id>/<run_id>）：torch/onnx 的临时文件不落到系统 TEMP。 */
  scratch?: string;
  /** 额外环境变量：只给确实需要的阶段用（例如 TTS 的线程数限制）。 */
  extraEnv?: Record<string, string>;
}

/** PYTHONIOENCODING 必须显式设置：Windows 控制台默认 GBK，中文日志会直接抛 UnicodeEncodeError。 */
export async function runPythonScript(options: PythonRunOptions): Promise<ProcessOutcome> {
  const python = await findPython();
  const scratch = options.scratch ?? at('.scratch', 'shared');
  await prepareScratch(scratch);
  return runProcess({
    command: python,
    args: ['-X', `pycache_prefix=${at('.cache', 'python')}`, at(options.scriptRel), ...options.args],
    cwd: options.cwd,
    scope: options.scriptRel,
    // 共享字节码缓存留在项目内，避免每次重编译 torch / transformers / FunASR 及其依赖。
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...scratchEnv(scratch), ...(options.extraEnv ?? {}), PYTHONDONTWRITEBYTECODE: '' },
    timeoutMs: options.timeoutMs,
    onLine: (line) => log.info(options.scriptRel, line),
  });
}
