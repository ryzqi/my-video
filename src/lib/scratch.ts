/**
 * 运行期临时目录与项目内 home。
 *
 * 目标：一次 run 只许在**项目目录内**留下产物。子进程（npm / git / uv）和宿主内库
 * （Chromium / Remotion / torch）默认会把临时文件写进系统 TEMP、把缓存写进用户目录；
 * 那些位置既不在交付里，也不随清理删除。这里把它们统一改到：
 *
 * - `.scratch/<content_id>/<run_id>/tmp`：本次 run 的临时文件，交付清理时一并删除；
 * - `.cache/home`：项目内共享的 HOME/USERPROFILE（模型、浏览器及运行环境）。
 *   安装子进程的 npm/pip/uv 下载缓存另由 deploymentEnv 指向本次 scratch。
 *
 * 隔离不等于 OS 沙箱：这只改变「文件写到哪」，不改变第三方脚本能不能执行。
 */

import { join } from 'node:path';
import { at, ensureDir } from './fsx.ts';

const ENV_KEYS = ['TMP', 'TEMP', 'TMPDIR', 'HOME', 'USERPROFILE'] as const;
type EnvKey = (typeof ENV_KEYS)[number];

/** 本次 run 的项目根相对临时目录。 */
export const scratchRel = (contentId: string, runId: string): string => `.scratch/${contentId}/${runId}`;

/** 本次 run 的绝对临时目录。 */
export const scratchRoot = (contentId: string, runId: string): string => at(scratchRel(contentId, runId));

/** 项目内共享 home：模型、浏览器及运行环境不写到用户主目录。 */
export const sharedHome = (): string => at('.cache', 'home');

/** 子进程/宿主库该看到的环境：临时目录指向本次 run，home 指向项目内共享目录。 */
export const scratchEnv = (scratch: string): NodeJS.ProcessEnv => {
  const tmp = join(scratch, 'tmp');
  return { TMP: tmp, TEMP: tmp, TMPDIR: tmp, HOME: sharedHome(), USERPROFILE: sharedHome() };
};

/** 建好临时目录与共享 home；子进程默认不会自己创建 TEMP 目录。 */
export async function prepareScratch(scratch: string): Promise<void> {
  await ensureDir(join(scratch, 'tmp'));
  await ensureDir(sharedHome());
}

/**
 * 在本次 run 的临时目录生效期间执行宿主内库（Remotion / Playwright）。
 * 结束后一定还原 process.env —— 渲染和抓取可能在同一进程里前后发生。
 */
export async function withScratch<T>(scratch: string, fn: () => Promise<T>): Promise<T> {
  const saved = new Map<EnvKey, string | undefined>();
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  await prepareScratch(scratch);
  Object.assign(process.env, scratchEnv(scratch));
  try {
    return await fn();
  } finally {
    for (const key of ENV_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
