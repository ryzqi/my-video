import { linkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { isRecord } from '../../packages/schema/src/guards.ts';
import { inside } from '../../packages/workbench-core/src/config.ts';
import { checkCoverPng, localChromium, readCover } from '../../packages/workbench-core/src/covers.ts';

async function main(): Promise<void> {
  const request: unknown = JSON.parse(await text(process.stdin));
  if (!isRecord(request) || typeof request.rootDir !== 'string' || typeof request.svgPath !== 'string' || typeof request.height !== 'number') {
    throw new Error('工作台封面请求无效。');
  }
  const { rootDir, svgPath, height } = request;
  const { svg, output } = readCover(rootDir, svgPath, height);
  const temporary = process.env.TEMP;
  if (!temporary || temporary !== process.env.TMP || temporary !== process.env.TMPDIR ||
      dirname(temporary) !== join(rootDir, '.scratch/workbench') || !basename(temporary).startsWith('process-') || inside(rootDir, temporary) !== temporary) {
    throw new Error('工作台封面必须在项目内的独立临时目录运行。');
  }
  // 装在源码树下的独立包也不能向上借用开发依赖。
  inside(rootDir, fileURLToPath(import.meta.resolve('playwright-core')));
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: localChromium(rootDir), headless: true,
    args: [`--disk-cache-dir=${join(temporary, 'cache')}`, '--disable-background-networking'],
  });
  let png: Buffer;
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height }, deviceScaleFactor: 1, javaScriptEnabled: false, offline: true, serviceWorkers: 'block' });
    await page.route('**/*', route => route.abort());
    await page.setContent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><body marginwidth="0" marginheight="0">${svg}</body>`);
    png = await page.screenshot({ type: 'png' });
  } finally { await browser.close(); }
  checkCoverPng(png, height);
  // 在 runLocal 专属目录写完整图片，再以硬链接独占发布；同名目标即使在渲染期间出现也不会被覆盖。
  const staged = join(temporary, 'cover.png');
  writeFileSync(staged, png, { flag: 'wx' });
  linkSync(staged, output);
  process.stdout.write(JSON.stringify({ path: output }));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
