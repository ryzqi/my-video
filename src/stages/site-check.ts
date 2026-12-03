/**
 * 站点/App 主体的核验阶段。
 *
 * 闭源网站和应用商店 App 没有源码可以安装，教程只能绑定"本次真实打开过的公开页面"：
 * 每个页面记 HTTP 状态、标题、正文与整页截图，并计算哈希。没有登录、没有付款的部分
 * 不属于本阶段能力，写进 limitations，不许在教程里当成已验证。
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPipelineConfig } from '../lib/config.ts';
import { launchChromium, type Page } from '../lib/browser.ts';
import { at, ensureDir, writeJson, writeText } from '../lib/fsx.ts';
import { sha256File } from '../lib/hash.ts';
import { log } from '../lib/log.ts';
import { extractReadable } from '../lib/readable.ts';
import { browserRobotsFetcher, createFetchGate, PAGE_SETTLE_MS } from '../lib/fetch-page.ts';
import { validateArtifact } from '../lib/schema.ts';
import { scratchRel } from '../lib/scratch.ts';
import { assertPublic, inside } from '../lib/workflow-io.ts';
import { loadToolInput } from './capture.ts';
import type { RunContext } from '../lib/run.ts';

/**
 * 官方站点有防刷与 Cloudflare 心跳：同一会话连续打开多个页面时偶发 403，这里只重试一次，
 * 两次都失败仍然抛错，不把失败记成成功。
 */
const openWithRetry = async (tab: Page, url: string, timeoutMs: number): Promise<number> => {
  let status = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, PAGE_SETTLE_MS * 4));
    const response = await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await new Promise((resolve) => setTimeout(resolve, PAGE_SETTLE_MS));
    status = response?.status() ?? 0;
    if (status >= 200 && status < 400) return status;
    log.warn('site-check', `${url} 第 ${attempt + 1} 次打开返回 HTTP ${status}，稍后重试`);
  }
  return status;
};

export const EXECUTOR = 'src/stages/site-check.ts';
export const EXECUTOR_VERSION = '1.0.0';

export interface SiteCheckPage {
  page_id: string;
  role: 'official_site' | 'pricing' | 'release_notes' | 'help_center' | 'other_official';
  url: string;
  final_url: string;
  http_status: number;
  title: string;
  text_path: string;
  text_sha256: string;
  screenshot_path: string;
  screenshot_sha256: string;
  text_chars: number;
  observations: string[];
}

export interface SiteCheck {
  schema_version: '1.0.0';
  content_id: string;
  subject: { subject_id: string; kind: 'site' | 'app'; name: string; url: string };
  status: 'passed' | 'failed';
  checked_at: string;
  environment: { engine: string; viewport: string; platform: string; user_agent: string };
  pages: SiteCheckPage[];
  limitations: string[];
}

/** 只记录页面上真实出现的计数与文本片段，不做推断。 */
const observe = (text: string, title: string): string[] => {
  const normalized = text.replace(/\s+/g, ' ');
  const count = (pattern: RegExp): number => (normalized.match(pattern) ?? []).length;
  const observations = [`页面标题：${title || '（无标题）'}`, `正文 ${text.trim().length} 字`];
  const pricing = count(/定价|价格|价位|pricing|\$\s?\d|¥\s?\d|免费|free trial/gi);
  if (pricing > 0) observations.push(`正文出现价格/免费相关字样 ${pricing} 处（只统计出现次数，未验证付费流程）`);
  const account = count(/登录|登入|注册|sign in|log in|sign up|create account/gi);
  if (account > 0) observations.push(`页面出现登录/注册入口 ${account} 处（本次未使用账号）`);
  const download = count(/下载|download|获取|get started|try for free/gi);
  if (download > 0) observations.push(`页面出现下载/开始使用入口 ${download} 处（本次未走完整流程）`);
  return observations;
};

const STORE_HOST = /(^|\.)(apps\.apple\.com|play\.google\.com)$/;

const appLimitation = (storeOpened: boolean): string => storeOpened
  ? '本次只打开应用商店的公开介绍页，没有在手机上安装或使用该 App；实际体验与内购价格以商店当前页面为准。'
  : '本次没有打开应用商店的商品页（本机被地区重定向），只用产品官方站点页面与 Apple 官方商品数据核验；没有在手机上安装或使用该 App，也没有走内购，实际体验与价格以商店当前页面为准。';

const subjectLimitations = (kind: 'site' | 'app', storeOpened: boolean): string[] => [
  kind === 'site'
    ? '本次只打开公开页面，没有注册或登录账号，也没有走付费流程；登录后的功能与计费结果未验证。'
    : appLimitation(storeOpened),
  '页面内容会随产品更新变化，这里核验的是本次抓取时刻的版本；哈希对不上即视为页面已变。',
];

export async function siteCheckStage(ctx: RunContext): Promise<SiteCheck> {
  const config = await loadPipelineConfig();
  const input = await loadToolInput(ctx.contentId);
  const subject = input.subject;
  if (!subject) throw new Error('input.json 没有 subject；仓库主体走 repository/install_plan，站点/App 主体才用 site-check');
  if (subject.kind === 'repo') throw new Error('仓库主体不走 site-check：README、安装与功能复验见 install_plan/installation');
  const subjectKind: 'site' | 'app' = subject.kind;

  return ctx.runStage(
    {
      name: 'site-check',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: [`input/${ctx.contentId}/input.json`],
      currency: config.budget.currency,
    },
    async () => {
      const browser = await launchChromium(config.capture, at(scratchRel(ctx.contentId, ctx.runId)));
      const context = await browser.newContext({
        userAgent: config.capture.user_agent,
        viewport: { width: 1440, height: 1000 },
      });
      const gate = createFetchGate({ settings: config.capture, robotsFetcher: browserRobotsFetcher(context), scope: 'site-check' });
      const outDir = ctx.abs('site-check');
      await ensureDir(outDir);
      const pages: SiteCheckPage[] = [];
      try {
        for (const [pageIndex, page] of input.pages.entries()) {
          const target = new URL(page.url);
          const decision = await gate.admit(target);
          if (!decision.allowed) throw new Error(`${page.id} 不允许抓取：${decision.reason}`);
          await gate.waitTurn(target);
          if (pageIndex > 0) await new Promise((resolve) => setTimeout(resolve, PAGE_SETTLE_MS));
          const tab = await context.newPage();
          try {
            const status = await openWithRetry(tab, page.url, config.capture.timeout_ms);
            if (status < 200 || status >= 400) throw new Error(`${page.id} 打开失败：HTTP ${status} ${tab.url()}`);
            const html = await tab.content();
            const finalUrl = tab.url();
            const readable = extractReadable(html, finalUrl);
            if (readable.text.trim().length < config.scan.min_content_chars) {
              throw new Error(`${page.id} 正文只有 ${readable.text.trim().length} 字，按错误页处理：${finalUrl}`);
            }
            await assertPublic(readable.text);
            const textPath = `site-check/${page.id}.txt`;
            const shotPath = `site-check/${page.id}.png`;
            await writeText(ctx.abs(textPath), readable.text);
            await tab.screenshot({ path: ctx.abs(shotPath), fullPage: true });
            const observations = observe(readable.text, readable.title);
            await assertPublic(JSON.stringify(observations));
            pages.push({
              page_id: page.id,
              role: page.role,
              url: page.url,
              final_url: finalUrl,
              http_status: status,
              title: readable.title,
              text_path: textPath,
              text_sha256: await sha256File(ctx.abs(textPath)),
              screenshot_path: shotPath,
              screenshot_sha256: await sha256File(ctx.abs(shotPath)),
              text_chars: readable.text.length,
              observations,
            });
            log.ok('site-check', `${page.id} HTTP ${status}，正文 ${readable.text.length} 字 → ${shotPath}`);
          } finally {
            await tab.close();
          }
        }
      } finally {
        await context.close();
        await browser.close();
      }

      const check: SiteCheck = {
        schema_version: '1.0.0',
        content_id: ctx.contentId,
        subject: { subject_id: subject.subject_id, kind: subjectKind, name: subject.name, url: subject.url },
        status: pages.length === input.pages.length && pages.length > 0 ? 'passed' : 'failed',
        checked_at: new Date().toISOString(),
        environment: {
          engine: 'Chromium（playwright-core，headless）',
          viewport: '1440x1000',
          platform: `${process.platform} ${process.arch} / Node ${process.version}`,
          user_agent: config.capture.user_agent,
        },
        pages,
        limitations: subjectLimitations(subjectKind, pages.some((page) => STORE_HOST.test(new URL(page.final_url).host))),
      };
      const validation = await validateArtifact('site_check', check);
      if (!validation.ok) throw new Error(`site_check.json 不符合契约：${validation.errors.join('；')}`);
      await writeJson(ctx.abs('site_check.json'), check);
      log.ok('site-check', `${check.status}：${pages.length} 个页面，环境 ${check.environment.platform}`);
      return check;
    },
  );
}

/** 读取并复核 site_check.json：页面文件与哈希必须和记录一致。 */
export async function loadSiteCheck(ctx: RunContext): Promise<SiteCheck> {
  const raw = JSON.parse(await readFile(join(ctx.dir, 'site_check.json'), 'utf8')) as SiteCheck;
  const validation = await validateArtifact('site_check', raw);
  if (!validation.ok) throw new Error(`site_check.json 不符合契约：${validation.errors.join('；')}`);
  if (raw.content_id !== ctx.contentId) throw new Error('site_check.json 不属于本次内容');
  for (const page of raw.pages) {
    const textAbs = await inside(ctx.dir, page.text_path);
    const shotAbs = await inside(ctx.dir, page.screenshot_path);
    if (await sha256File(textAbs) !== page.text_sha256) throw new Error(`页面文本哈希不符：${page.page_id}`);
    if (await sha256File(shotAbs) !== page.screenshot_sha256) throw new Error(`页面截图哈希不符：${page.page_id}`);
    const bytes = await readFile(shotAbs);
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error(`页面截图不是 PNG：${page.page_id}`);
  }
  return raw;
}
