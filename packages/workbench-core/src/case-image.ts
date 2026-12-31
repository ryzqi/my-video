import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { inside } from './config.ts';

const project = resolve(import.meta.dirname, '../../..');

function checkFrame(bytes: Buffer, mime: string): void {
  const format = mime === 'image/png' ? 'png_pipe' : mime === 'image/jpeg' ? 'jpeg_pipe' : 'webp_pipe';
  // 只解码已读取的字节；限制解码像素与线程，丢弃像素输出，但必须实际产出一帧。
  const result = spawnSync(inside(project, '.tools/ffmpeg/ffmpeg.exe'), [
    '-nostdin', '-v', 'error', '-xerror', '-abort_on', 'empty_output',
    '-protocol_whitelist', 'pipe', '-f', format, '-threads', '1', '-max_pixels', '33554432',
    '-err_detect', 'explode', '-i', 'pipe:0', '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'
  ], {
    input: bytes, cwd: project, windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024,
    // 不继承宿主 FFREPORT、代理或凭据。输入输出均走管道，无需落盘。
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
  });
  if (result.error || result.status !== 0 || result.stderr.length) throw new Error('案例图片无法解码。');
}

// 入库前验证文件内容，只保存相对路径，使整个工作区可迁移。
export function caseImagePath(rootDir: string, source: string): string {
  const path = inside(rootDir, source);
  readCaseImage(rootDir, path);
  return relative(rootDir, path);
}

// 导入与按 ID 读取使用同一套文件边界和格式检查，图片替换后也要重新验。
export function readCaseImage(rootDir: string, source: string): { bytes: Buffer; mime: string } {
  const path = inside(rootDir, source);
  const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[extname(path).toLowerCase()];
  const stat = statSync(path);
  if (!mime || !stat.isFile() || stat.size > 12_000_000) throw new Error('案例图片须为项目内、不超过 12 MB 的 PNG / JPG / WebP。');
  const bytes = readFileSync(path);
  const matches = mime === 'image/png'
    ? bytes.length >= 45 && bytes.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' && bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082'
    : mime === 'image/jpeg'
      ? bytes.length > 10 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.includes(Buffer.from([0xff, 0xd9]), 3)
      : bytes.length > 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) + 8 === bytes.length && /^WEBPVP8[ LX]$/u.test(bytes.toString('ascii', 8, 16));
  if (!matches) throw new Error('案例图片内容与扩展名不符。');
  checkFrame(bytes, mime);
  return { bytes, mime };
}
