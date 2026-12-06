/**
 * 采集：把人工提供的官方页面抓成「证据快照 + 正文 + 内容哈希」。
 *
 * 这不是选题池：第一阶段只处理人工给出的链接。抓到的内容一律作为资料，
 * 页面里出现"请执行…"这类文本只记录，不执行、不改规则。
 */

import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { loadPipelineConfig } from '../lib/config.ts';
import { ensureDir, readJson, writeJson, at } from '../lib/fsx.ts';
import { launchChromium } from '../lib/browser.ts';
import { manifestHash, sha256Text } from '../lib/hash.ts';
import { findPatterns, configPatterns } from '../lib/text.ts';
import { extractReadable } from '../lib/readable.ts';
import { log } from '../lib/log.ts';
import { browserRobotsFetcher, createFetchGate, PAGE_SETTLE_MS, sleep } from '../lib/fetch-page.ts';
import { validateArtifact } from '../lib/schema.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import { scratchRoot } from '../lib/scratch.ts';
import type { CaptureEvidence, EvidenceEntry, ToolInput } from '../lib/artifacts.ts';

const EXECUTOR = 'src/stages/capture.ts';
const EXECUTOR_VERSION = '0.1.0';

export const inputDir = (contentId: string): string => at('input', contentId);

export async function loadToolInput(contentId: string): Promise<ToolInput> {
  const path = join(inputDir(contentId), 'input.json');
  const parsed = await readJson<ToolInput>(path);
  const outcome = await validateArtifact('input', parsed);
  if (!outcome.ok) {
    throw new Error(`input/${contentId}/input.json 不符合契约:\n  - ${outcome.errors.join('\n  - ')}`);
  }
  if (parsed.content_id !== contentId) {
    throw new Error(`input.json 的 content_id (${parsed.content_id}) 与目录/参数 (${contentId}) 不一致`);
  }
  return parsed;
}

export interface CaptureOutcome {
  evidencePath: string;
  pages: EvidenceEntry[];
  failures: { page_id: string; url: string; error: string }[];
}

export async function captureStage(ctx: RunContext, input: ToolInput): Promise<CaptureOutcome> {
  const config = await loadPipelineConfig();
  const inputHash = manifestHash(input);
  return ctx.runStage(
    {
      name: 'capture',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: [`input/${ctx.contentId}/input.json`],
      currency: config.budget.currency,
      maxRetries: 1,
    },
    async () => {
      const pages = input.pages.slice(0, config.capture.max_pages_per_run);
      if (pages.length !== input.pages.length) {
        ctx.blocked('capture', [
          `输入页数 ${input.pages.length} 超过 config.capture.max_pages_per_run=${config.capture.max_pages_per_run}`,
        ]);
      }
      // run 内另存一份输入副本：交付依据按 run 相对路径读取 input/input.json（与 input/<content_id>/ 内容一致）。
      await ctx.writeJson('input/input.json', input);
      await ensureDir(ctx.abs('capture/snapshots'));
      await ensureDir(ctx.abs('capture/text'));
      await ensureDir(ctx.abs('capture/markdown'));

      const evidence: EvidenceEntry[] = [];
      const failures: { page_id: string; url: string; error: string }[] = [];

      const browser = await launchChromium(config.capture, scratchRoot(ctx.contentId, ctx.runId));
      const context = await browser.newContext({
        userAgent: config.capture.user_agent,
        viewport: { width: 1440, height: 1000 },
      });
      const gate = createFetchGate({
        settings: config.capture,
        robotsFetcher: browserRobotsFetcher(context),
        scope: 'capture',
      });
      try {
        for (const page of pages) {
          const target = new URL(page.url);
          const decision = await gate.admit(target);
          if (!decision.allowed) {
            failures.push({ page_id: page.id, url: page.url, error: decision.reason });
            log.warn('capture', `${page.id} 跳过：${decision.reason}`);
            continue;
          }
          await gate.waitTurn(target);

          const tab = await context.newPage();
          try {
            const response = await tab.goto(page.url, {
              waitUntil: 'domcontentloaded',
              timeout: config.capture.timeout_ms,
            });
            await sleep(PAGE_SETTLE_MS);
            const html = await tab.content();
            const finalUrl = tab.url();
            const readable = extractReadable(html, finalUrl);

            const htmlPath = `capture/snapshots/${page.id}.html`;
            const textPath = `capture/text/${page.id}.txt`;
            const markdownPath = `capture/markdown/${page.id}.md`;
            await writeFile(ctx.abs(htmlPath), html, 'utf8');
            await writeFile(ctx.abs(textPath), readable.text, 'utf8');
            await writeFile(ctx.abs(markdownPath), readable.markdown, 'utf8');

            const injection = findPatterns(readable.text, configPatterns(config.checks.injection_markers));
            const secrets = findPatterns(readable.text, configPatterns(config.checks.secret_patterns));
            if (injection.length > 0) {
              log.warn('capture', `${page.id} 命中注入特征 ${injection.length} 处：只记录，不执行`);
            }

            evidence.push({
              page_id: page.id,
              role: page.role,
              source_id: page.source_id ?? null,
              layer: page.source_id ? 'official' : 'manual',
              source_url: page.url,
              final_url: finalUrl,
              retrieved_at: nowIso(),
              title: readable.title,
              text_path: textPath,
              content_hash: sha256Text(readable.text),
              html_path: htmlPath,
              html_hash: sha256Text(html),
              markdown_path: markdownPath,
              text_chars: readable.text.length,
              injection_markers: injection.map((hit) => hit.term),
              secret_hits: secrets.map((hit) => hit.term),
              http_status: response?.status() ?? null,
              note: page.note,
            });
            log.ok('capture', `${page.id} ${readable.text.length} 字 → ${textPath}`);
          } catch (err) {
            failures.push({ page_id: page.id, url: page.url, error: (err as Error).message });
            log.warn('capture', `${page.id} 抓取失败：${(err as Error).message}`);
          } finally {
            await tab.close();
          }
        }
      } finally {
        await context.close();
        await browser.close();
      }

      if (evidence.length === 0) {
        ctx.blocked('capture', [
          '没有抓到任何页面，无法进入核验阶段',
          ...failures.map((f) => `${f.page_id}: ${f.error}`),
        ]);
      }

      const payload: CaptureEvidence = {
        schema_version: '1.0.0',
        content_id: ctx.contentId,
        generated_at: nowIso(),
        producer: { stage: 'capture', executor: EXECUTOR, executor_version: EXECUTOR_VERSION, mode: ctx.mode },
        input_hash: inputHash,
        pages: evidence,
        failures,
        note: '正文快照（capture/text/*.txt）与它的哈希成对保存；claim 的证据原文片段必须能在该文件里逐字找到，content_hash 必须等于该文件的哈希。原始 HTML 与 Markdown 各留一份供人取证。',
      };
      await writeJson(ctx.abs('capture/evidence.json'), payload);
      ctx.noteOutputs([
        'capture/evidence.json',
        ...evidence.map((e) => e.html_path),
        ...evidence.map((e) => e.text_path),
        ...evidence.map((e) => e.markdown_path),
      ]);
      return { evidencePath: 'capture/evidence.json', pages: evidence, failures };
    },
  );
}
