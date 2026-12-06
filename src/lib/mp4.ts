/**
 * 极简 MP4 解析：只读我们真正需要验证的东西 —— 时长与有没有音视频轨。
 *
 * 为什么不用 ffmpeg：项目内的 ffmpeg 是 Playwright 附带的裁剪构建（只支持它录制用的编码），
 * 连自己的 H.264 MP4 成片都打不开；而"不依赖全局安装"是本项目的硬约定。
 * 所以这里直接读 ISO BMFF 的 box 结构，属于独立于渲染器的另一条验证路径。
 */

import { readFile } from 'node:fs/promises';

export interface Mp4Info {
  ok: boolean;
  durationSeconds: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  brands: string[];
  boxPath: string[];
  error: string | null;
}

const readUint = (buffer: Buffer, offset: number, size: number): number => {
  if (size === 4) return buffer.readUInt32BE(offset);
  if (size === 8) {
    const high = buffer.readUInt32BE(offset);
    const low = buffer.readUInt32BE(offset + 4);
    return high * 2 ** 32 + low;
  }
  throw new Error(`不支持的整数字段宽度: ${size}`);
};

interface Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
}

const readBoxes = (buffer: Buffer, start: number, end: number): Box[] => {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readUint(buffer, offset, 4);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    let headerSize = 8;
    if (size === 1) {
      size = readUint(buffer, offset + 8, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) break;
    boxes.push({ type, start: offset, headerSize, size });
    offset += size;
  }
  return boxes;
};

const findBox = (buffer: Buffer, boxes: Box[], type: string): Box | null =>
  boxes.find((box) => box.type === type && box.start < buffer.length) ?? null;

const children = (buffer: Buffer, box: Box): Box[] =>
  readBoxes(buffer, box.start + box.headerSize, Math.min(box.start + box.size, buffer.length));

export async function readMp4Info(filePath: string): Promise<Mp4Info> {
  let buffer: Buffer;
  try {
    buffer = await readFile(filePath);
  } catch (err) {
    return { ok: false, durationSeconds: null, hasVideo: false, hasAudio: false, brands: [], boxPath: [], error: (err as Error).message };
  }
  const empty = { ok: false, durationSeconds: null, hasVideo: false, hasAudio: false, brands: [] as string[], boxPath: [] as string[] };
  const top = readBoxes(buffer, 0, buffer.length);
  const ftyp = findBox(buffer, top, 'ftyp');
  const brands: string[] = [];
  if (ftyp) {
    const start = ftyp.start + ftyp.headerSize;
    for (let offset = start; offset + 4 <= ftyp.start + ftyp.size; offset += 4) {
      brands.push(buffer.toString('ascii', offset, offset + 4));
    }
  }
  const moov = findBox(buffer, top, 'moov');
  if (!moov) {
    return { ...empty, brands, error: 'MP4 缺少 moov box：文件不完整或不是 MP4' };
  }
  const moovChildren = children(buffer, moov);
  const mvhd = findBox(buffer, moovChildren, 'mvhd');
  if (!mvhd) {
    return { ...empty, brands, error: 'MP4 缺少 mvhd box：读不出时长' };
  }
  const version = buffer.readUInt8(mvhd.start + mvhd.headerSize);
  const timeOffset = mvhd.start + mvhd.headerSize + 4;
  const timescale = version === 1 ? readUint(buffer, timeOffset + 16, 4) : readUint(buffer, timeOffset + 8, 4);
  const duration = version === 1 ? readUint(buffer, timeOffset + 20, 8) : readUint(buffer, timeOffset + 12, 4);
  if (!Number.isFinite(timescale) || timescale === 0) {
    return { ...empty, brands, error: 'MP4 mvhd 的 timescale 非法' };
  }

  let hasVideo = false;
  let hasAudio = false;
  const boxPath: string[] = ['moov', 'mvhd'];
  for (const trak of moovChildren.filter((box) => box.type === 'trak')) {
    const mdia = findBox(buffer, children(buffer, trak), 'mdia');
    if (!mdia) continue;
    const hdlr = findBox(buffer, children(buffer, mdia), 'hdlr');
    if (!hdlr) continue;
    const handler = buffer.toString('ascii', hdlr.start + hdlr.headerSize + 8, hdlr.start + hdlr.headerSize + 12);
    if (handler === 'vide') hasVideo = true;
    if (handler === 'soun') hasAudio = true;
    boxPath.push(`trak:${handler}`);
  }

  return {
    ok: true,
    durationSeconds: duration / timescale,
    hasVideo,
    hasAudio,
    brands,
    boxPath,
    error: null,
  };
}
