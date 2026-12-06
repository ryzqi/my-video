/**
 * 浏览器启动的唯一入口。
 *
 * 浏览器二进制装在仓库内，靠 `config.capture.browsers_path_env`（"0"，Playwright 约定：
 * 与 `node_modules/playwright-core` 同目录的 `.local-browsers/`）指过去。不设这个环境变量时，
 * Playwright 会去系统用户目录找旧版 Chromium，报 `Executable doesn't exist at ...ms-playwright...`——
 * 「浏览器没装对」于是被误记成「来源抓取失败」。任何启动浏览器的阶段都必须走这里。
 *
 * 环境变量必须早于 playwright-core 的模块求值：它的浏览器目录在模块加载时就固定了。
 * 所以这里只做 `import type`，真正加载用动态 import。
 */

import type { Browser, BrowserContext, LaunchOptions, Locator, Page } from 'playwright-core';

export type { BrowserContext, Locator, Page };
import type { CaptureConfig } from './config.ts';
import { prepareScratch, scratchEnv } from './scratch.ts';

/** 浏览器进程需要的系统变量；其余（TEMP/HOME）改到本次 run 的临时目录。 */
const BROWSER_ENV_KEYS = ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','PATHEXT','COMSPEC','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'] as const;

/**
 * `scratch` 给定时，Chromium 的临时 profile 与缓存都落在本次 run 的临时目录里，
 * 不会在被清理后继续留在系统 TEMP 或用户目录。
 */
export async function launchChromium(capture: CaptureConfig, scratch?: string): Promise<Browser> {
  process.env.PLAYWRIGHT_BROWSERS_PATH = capture.browsers_path_env;
  const { chromium } = await import('playwright-core');
  const options: LaunchOptions = { headless: true };
  if (scratch) {
    await prepareScratch(scratch);
    const env: NodeJS.ProcessEnv = { PLAYWRIGHT_BROWSERS_PATH: capture.browsers_path_env };
    for (const key of BROWSER_ENV_KEYS) if (process.env[key]) env[key] = process.env[key];
    options.env = { ...env, ...scratchEnv(scratch) };
  }
  return chromium.launch(options);
}
