import { existsSync, lstatSync, realpathSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isRecord } from '../../schema/src/guards.ts';
import { inside } from './config.ts';
import { runLocal } from './process.ts';
import { coverSvg } from './domain.ts';

export { localChromium } from './config.ts';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const coverName = new RegExp(`^${uuid}-(douyin|xiaohongshu)-${uuid}\\.svg$`, 'u');
const project = realpathSync(resolve(import.meta.dirname, '../../..'));

function decodeText(value: string): string {
  return value.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
}

export function readCover(rootDir: string, svgPath: string, height: number) {
  const platform = coverName.exec(basename(svgPath))?.[1];
  if (rootDir !== project || dirname(svgPath) !== join(project, '.workbench/covers') || (platform !== 'douyin' && platform !== 'xiaohongshu') ||
      height !== (platform === 'douyin' ? 1920 : 1440) || inside(project, svgPath) !== svgPath) {
    throw new Error('工作台封面路径或平台尺寸无效。');
  }
  const info = lstatSync(svgPath);
  if (!info.isFile() || info.nlink !== 1 || info.size > 8_000_000) throw new Error('工作台封面文件无效。');
  const svg = readFileSync(svgPath, 'utf8');
  const headline = /aria-label="([^"]*)"/u.exec(svg)?.[1];
  const subtitle = />([^<>]*)<\/text><\/svg>$/u.exec(svg)?.[1];
  const theme = /data-theme="(blue|pink|green)"/u.exec(svg)?.[1];
  if (headline === undefined || subtitle === undefined || (theme !== 'blue' && theme !== 'pink' && theme !== 'green')) throw new Error('工作台封面模板无效。');
  // 只接受生成器可逐字重建的内容，不能仅检查 SVG 标签或过滤已知危险属性。
  const canonical = coverSvg({ coverSpec: { headline: decodeText(headline), subtitle: decodeText(subtitle), theme } }, platform);
  if (svg !== canonical) throw new Error('工作台封面内容与生成模板不符。');
  return { svg, output: svgPath.replace(/\.svg$/u, '.png') };
}

export function checkCoverPng(png: Buffer, height: number): void {
  if (png.length < 45 || png.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
      png.readUInt32BE(16) !== 1080 || png.readUInt32BE(20) !== height || png.subarray(-12).toString('hex') !== '0000000049454e44ae426082') {
    throw new Error('PNG 封面格式或尺寸校验未通过。');
  }
}

export async function renderCoverPng(rootDir: string, svgPath: string, height: number): Promise<string> {
  const { output } = readCover(rootDir, svgPath, height);
  try {
    if (existsSync(output)) throw new Error('拒绝覆盖已有封面。');
    const result = await runLocal(rootDir, join(rootDir, '.tools/node/node.exe'), [inside(rootDir, 'scripts/workbench/cover-worker.ts')], {
      input: JSON.stringify({ rootDir, svgPath, height }), timeoutMs: 60_000, maxOutputBytes: 1_000_000,
    });
    if (result.code !== 0) throw new Error(`本地封面渲染失败：${result.stderr.slice(-800)}`);
    const value: unknown = JSON.parse(result.stdout);
    if (!isRecord(value) || value.path !== output || inside(rootDir, output) !== output || !lstatSync(output).isFile()) throw new Error('封面渲染回执无效。');
    checkCoverPng(readFileSync(output), height);
    return output;
  } finally { rmSync(svgPath, { force: true }); }
}
