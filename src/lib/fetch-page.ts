/**
 * 抓页面的唯一出口：robots 判定 + 按主机排队 + 浏览器侧 robots 取文本。
 *
 * scan（发现榜单）与 capture（取证快照）过去各写一份，连注释都在重复；探针脚本还有第三份。
 * 三处判定口径必须完全一致，否则「scan 放行、capture 拦下」这种分歧只会让人以为来源不稳定。
 *
 * 两条硬约束：
 * - robots.txt 与页面走**同一条网络路径**。本机对部分域名 DNS 被污染，而 Node 的 fetch 不读
 *   http_proxy，只有浏览器能走系统代理；用 fetch 取 robots 会出现「页面抓得到、robots 拿不到」，
 *   于是只能按拿不准全部跳过。
 * - 请求间隔取 `max(全局最小间隔, Crawl-delay)`：Disallow 优先，Crawl-delay 也不能少等。
 */

import type { BrowserContext } from 'playwright-core';
import type { CaptureConfig } from './config.ts';
import { decideRobots, crawlDelaySeconds, fetchRobots, type RobotsFetchOutcome, type RobotsTextFetcher } from './robots.ts';
import { log } from './log.ts';

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 导航后等页面稳定再取 HTML。固定值，避免各阶段各写一个魔法数。 */
export const PAGE_SETTLE_MS = 800;

/** 浏览器侧的 robots 取文本：与页面同一出口，能走系统代理。 */
export const browserRobotsFetcher =
  (context: BrowserContext): RobotsTextFetcher =>
  async (url, timeoutMs) => {
    const page = await context.newPage();
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      const text = await page.evaluate(() => document.body?.innerText ?? '');
      return { status: response?.status() ?? null, text };
    } finally {
      await page.close();
    }
  };

export interface AdmitDecision {
  allowed: boolean;
  /** 拒绝原因（allowed=false 时给出），可直接写进 failures。 */
  reason: string;
}

export interface FetchGate {
  /** robots 判定：首次访问主机时取 robots.txt，之后用缓存。允许时还应调用 waitTurn。 */
  admit(target: URL): Promise<AdmitDecision>;
  /** 等满本主机允许的最小间隔（min_interval_between_requests_ms 与 Crawl-delay 取大者）。 */
  waitTurn(target: URL): Promise<void>;
}

export interface FetchGateOptions {
  settings: CaptureConfig;
  robotsFetcher: RobotsTextFetcher;
  /** 日志前缀用的阶段名，例如 'scan' / 'capture' / 'probe'。 */
  scope: string;
}

/** robots 拿不准就跳过：返回 null 表示可以抓，返回字符串表示跳过原因。 */
export const robotsSkipReason = (
  outcome: RobotsFetchOutcome | undefined,
  pathname: string,
  userAgent: string,
): string | null => {
  if (!outcome) return 'robots 状态未知，保守起见跳过';
  if (outcome.robotsTxt === null) return outcome.status === 404 ? null : `robots 不可用（${outcome.note}），跳过`;
  const decision = decideRobots(outcome.robotsTxt, userAgent, pathname);
  return decision.allowed ? null : decision.reason;
};

export function createFetchGate({ settings, robotsFetcher, scope }: FetchGateOptions): FetchGate {
  const robots = new Map<string, Promise<RobotsFetchOutcome>>();
  /** 每个主机的 Crawl-delay（秒）；null 表示未声明。 */
  const crawlDelays = new Map<string, number | null>();
  const lastFetchByOrigin = new Map<string, number>();
  const turns = new Map<string, Promise<void>>();

  const ensureRobots = async (origin: string): Promise<RobotsFetchOutcome> => {
    const cached = robots.get(origin);
    if (cached) return cached;
    const pending = (async () => {
      const outcome = await fetchRobots(origin, settings.timeout_ms, robotsFetcher);
      const delay = outcome.robotsTxt === null ? null : crawlDelaySeconds(outcome.robotsTxt, settings.user_agent);
      crawlDelays.set(origin, delay);
      log.info(scope, `robots ${origin}：${outcome.note}${delay === null ? '' : `，Crawl-delay ${delay}s`}`);
      return outcome;
    })();
    robots.set(origin, pending);
    return pending;
  };

  return {
    async admit(target) {
      const outcome = await ensureRobots(target.origin);
      if (!settings.respect_robots) return { allowed: true, reason: 'config 未启用 robots 判定' };
      const skipped = robotsSkipReason(outcome, target.pathname, settings.user_agent);
      return skipped === null ? { allowed: true, reason: 'ok' } : { allowed: false, reason: skipped };
    },
    waitTurn(target) {
      const origin = target.origin;
      // 同域请求串行预约间隔；不同域各自排队，不阻塞其他来源。
      const next = (turns.get(origin) ?? Promise.resolve()).then(async () => {
        const crawlSeconds = crawlDelays.get(origin) ?? null;
        const requiredMs = Math.max(settings.min_interval_between_requests_ms, (crawlSeconds ?? 0) * 1000);
        const wait = requiredMs - (Date.now() - (lastFetchByOrigin.get(origin) ?? 0));
        if (wait > 0) {
          if (crawlSeconds !== null && crawlSeconds * 1000 > settings.min_interval_between_requests_ms) {
            log.info(scope, `${origin} 遵守 Crawl-delay ${crawlSeconds}s，等待 ${(wait / 1000).toFixed(1)}s`);
          }
          await sleep(wait);
        }
        lastFetchByOrigin.set(origin, Date.now());
      });
      turns.set(origin, next);
      return next;
    },
  };
}
