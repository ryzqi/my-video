/** 控制台日志。生产模式输出要保持可粘贴进运行记录：带阶段前缀、不带颜色码。 */

export type LogLevel = 'info' | 'warn' | 'error' | 'ok';

/** 日志级别 → 前缀符号。用查表代替嵌套三元，新级别加一行就行。 */
const MARK: Record<LogLevel, string> = { info: '·', warn: '!', error: '×', ok: '✓' };

const write = (level: LogLevel, scope: string, message: string): void => {
  const mark = MARK[level];
  const line = `[${mark}] ${scope}: ${message}`;
  if (level === 'error') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
};

export const log = {
  info: (scope: string, message: string): void => write('info', scope, message),
  warn: (scope: string, message: string): void => write('warn', scope, message),
  error: (scope: string, message: string): void => write('error', scope, message),
  ok: (scope: string, message: string): void => write('ok', scope, message),
};

export class BlockedError extends Error {
  readonly reasons: string[];
  constructor(stage: string, reasons: string[]) {
    super(`[BLOCKED] ${stage}: ${reasons.join(' | ')}`);
    this.name = 'BlockedError';
    this.reasons = reasons;
  }
}

export class StageFailedError extends Error {
  readonly errorType: string;
  constructor(stage: string, errorType: string, message: string) {
    super(`[FAILED] ${stage} (${errorType}): ${message}`);
    this.name = 'StageFailedError';
    this.errorType = errorType;
  }
}
