/** Approved, redacted local crops only. No network, paths from drafts or images taken from a viewer's device. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { projectRoot } from '../lib/fsx.ts';
import { canvasImages } from './canvas.ts';
import { proofViewport } from './visual-contract.ts';
import type { LifeVisual } from './motion.ts';

const maxBytes = 4 * 1024 * 1024, maxPixels = 4 * 1024 * 1024;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const fail = (reason: string): never => {throw new Error(`实操裁片：${reason}`);};

/** Decode dimensions before invoking a codec. Keep image data but discard author, location, profiles and text.
 * The emitted single-image PNG contains only bounded pixel/palette chunks from the verified asset. */
export function inspectLifePng(bytes: Buffer) {
  if (bytes.length > maxBytes || bytes.length < 45 || !bytes.subarray(0, 8).equals(signature)) return fail('需要不超过 4 MiB 的单帧 PNG');
  const parts: Buffer[] = [signature];
  let offset = 8, width = 0, height = 0, data = false, done = false, chunks = 0;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length || ++chunks > 4096) return fail('PNG 数据不完整或块太多');
    const size = bytes.readUInt32BE(offset), end = offset + 12 + size, type = bytes.toString('ascii', offset + 4, offset + 8);
    if (end > bytes.length || done || (!width && type !== 'IHDR')) return fail('PNG 块或结束标记无效');
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return fail('PNG 数据校验失败');
    if (type === 'IHDR') {
      if (size !== 13 || width) return fail('PNG 头无效');
      width = bytes.readUInt32BE(offset + 8); height = bytes.readUInt32BE(offset + 12);
      if (!width || !height || Math.max(width, height) > 4096 || width * height > maxPixels) return fail('尺寸上限为每边 4096 像素、总计 4194304 像素');
    } else if (type === 'IDAT') data = true;
    else if (type === 'IEND') { if (size || !data) return fail('PNG 缺少图像数据'); done = true; }
    else if (['acTL', 'fcTL', 'fdAT'].includes(type)) return fail('不接受动画 PNG');
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) parts.push(bytes.subarray(offset, end));
    else if (!(bytes[offset + 4]! & 32)) return fail('未知 PNG 关键块');
    offset = end;
  }
  if (!done) return fail('PNG 未结束');
  return {width, height, clean: Buffer.concat(parts)};
}

async function readCrop(root: string, sha: string, work: string, index: number) {
  if (!/^[0-9a-f]{64}$/u.test(sha)) return fail('文件必须由 SHA-256 标识');
  const path = join(root, 'input', 'life', 'visuals', `${sha}.png`);
  const relative = `input/life/visuals/${sha}.png`;
  const actual = await realpath(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return fail(`缺少 ${relative}，请重新导出已授权裁片并校验哈希`);
    throw e;
  });
  if (actual !== path || !(await lstat(path)).isFile()) return fail(`${relative} 必须是普通文件，不能使用链接`);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 45 || stat.size > maxBytes) return fail('裁片须为不超过 4 MiB 的普通文件');
    // A concurrently growing file must not turn a bounded read into an unbounded allocation.
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const read = await file.read(bytes, count, bytes.length - count, count);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    if (count !== stat.size) return fail('读取中大小改变');
    const source = bytes.subarray(0, count);
    if (createHash('sha256').update(source).digest('hex') !== sha) return fail(`${relative} 的 SHA-256 不符，不能使用替换过的图片`);
    const {width, height, clean} = inspectLifePng(source);
    const name = `crop-source-${index}.png`;
    await writeFile(join(work, name), clean, {flag: 'wx'});
    return {width, height, name};
  } finally { await file.close(); }
}
export const proofKey = (hash: string, width: number, height: number) => `${hash}-${width}x${height}`;

/** Store only verified, decoded crops prepared inside this render job. No FFmpeg strings from editorial text. */
export async function prepareProofImages(work: string, visuals: readonly LifeVisual[], ffmpeg: string,
  command: (exe: string, args: string[], cwd: string, timeout: number) => Promise<string>, rootDir = projectRoot()) {
  const ready = new Map<string, string>();
  const files = new Map<string, Awaited<ReturnType<typeof readCrop>>>();
  const root = await realpath(rootDir);
  for (const visual of visuals) {
    const panels = visual.panels;
    const targets = visual.canvas ? canvasImages(visual.canvas) : [];
    if (panels?.some(p => p.image_sha256)) {
      const rows = Math.max(...panels.map(panel => panel.lines.length));
      const {width:w,height:h} = proofViewport(visual.layout, rows, visual.studioPoster);
      for (const panel of panels) {
        if (panel.before_sha256) targets.push({sha:panel.before_sha256,w,h});
        if (!panel.image_sha256) return fail('图片对照须有两张等像素尺寸裁片');
        targets.push({sha:panel.image_sha256,w,h});
      }
    }
    let dimensions: string | undefined;
    for (const {sha,w,h} of targets) {
      if (!sha) return fail('图片对照须有两张等像素尺寸裁片');
      const source = files.get(sha) ?? await readCrop(root, sha, work, files.size);
      files.set(sha, source);
      const size = `${source.width}x${source.height}`;
      if (panels && dimensions && dimensions !== size) return fail('两侧裁片须同像素尺寸，前后图也须同尺寸、同取景');
      dimensions = size;
      const key = proofKey(sha, w, h);
      if (ready.has(key)) continue;
      const name = `crop-display-${ready.size}.pam`;
      await command(ffmpeg, ['-v', 'error', '-n', '-xerror', '-max_alloc', '67108864', '-f', 'image2', '-c:v', 'png', '-i', source.name,
        '-frames:v', '1', '-map_metadata', '-1', '-vf', `format=rgba,scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
        '-pix_fmt', 'rgba', '-c:v', 'pam', '-threads', '1', name], work, 15_000);
      ready.set(key, name);
    }
  }
  return ready;
}
