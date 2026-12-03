/** 从已经核验的教程生成可打印 PDF。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { at } from '../lib/fsx.ts';
import { launchChromium } from '../lib/browser.ts';
import { loadPipelineConfig } from '../lib/config.ts';
import { scratchRoot, withScratch } from '../lib/scratch.ts';
import type { RunContext } from '../lib/run.ts';

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
type MarkdownNode = { type: string; value?: string; url?: string; alt?: string; depth?: number; ordered?: boolean; children?: MarkdownNode[] };

/** 只渲染已知 Markdown 节点；原始 HTML 当作文字，图片只读取本次交付的证据。 */
async function markdownHtml(node: MarkdownNode, staging: string): Promise<string> {
  const children = async (): Promise<string> => (await Promise.all((node.children ?? []).map(child => markdownHtml(child, staging)))).join('');
  switch (node.type) {
    case 'root': return children();
    case 'text': case 'html': return escapeHtml(node.value ?? '');
    case 'paragraph': return `<p>${await children()}</p>`;
    case 'heading': { const depth = Math.max(1, Math.min(6, node.depth ?? 2)); return `<h${depth}>${await children()}</h${depth}>`; }
    case 'blockquote': return `<blockquote>${await children()}</blockquote>`;
    case 'list': { const tag = node.ordered ? 'ol' : 'ul'; return `<${tag}>${await children()}</${tag}>`; }
    case 'listItem': return `<li>${await children()}</li>`;
    case 'strong': return `<strong>${await children()}</strong>`;
    case 'emphasis': return `<em>${await children()}</em>`;
    case 'inlineCode': return `<code>${escapeHtml(node.value ?? '')}</code>`;
    case 'code': return `<pre><code>${escapeHtml(node.value ?? '')}</code></pre>`;
    case 'break': return '<br>';
    case 'thematicBreak': return '<hr>';
    case 'link': return `${await children()}（${escapeHtml(node.url ?? '')}）`;
    case 'image': {
      const match = /^evidence\/([a-zA-Z0-9_-]+\.png)$/.exec(node.url ?? '');
      if (!match) return escapeHtml(node.alt ?? '');
      const image = await readFile(join(staging, 'evidence', match[1]!));
      return `<figure><img src="data:image/png;base64,${image.toString('base64')}"><figcaption>${escapeHtml(node.alt ?? '')}</figcaption></figure>`;
    }
    default: return children();
  }
}

export async function renderTutorialPdf(ctx: RunContext, markdown: string, staging: string, output: string): Promise<void> {
  const font = (await readFile(at('assets/fonts/NotoSansSC-VF.ttf'))).toString('base64');
  const tree = unified().use(remarkParse).parse(markdown) as MarkdownNode;
  const body = await markdownHtml(tree, staging);
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@font-face { font-family: TutorialFont; src: url(data:font/ttf;base64,${font}) format('truetype'); }
body { font-family: TutorialFont; font-size: 10pt; line-height: 1.65; color: #222; overflow-wrap: anywhere; }
h1, h2, h3 { break-after: avoid; } blockquote { border-left: 3px solid #888; padding-left: 1em; margin-left: 0; }
pre { white-space: pre-wrap; overflow-wrap: break-word; word-break: break-all; break-inside: avoid; background: #f2f2f2; padding: 0.6em; } figure { margin: 1em 0; break-inside: avoid; } img { max-width: 100%; } figcaption { font-size: 9pt; color: #555; }
</style></head><body>${body}</body></html>`;
  const scratch = scratchRoot(ctx.contentId, ctx.runId);
  await withScratch(scratch, async () => {
    const browser = await launchChromium((await loadPipelineConfig()).capture, scratch);
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.pdf({ path: output, format: 'A4', printBackground: true, margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' } });
    } finally {
      await browser.close();
    }
  });
  const bytes = await readFile(output);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('教程 PDF 生成失败');
}
