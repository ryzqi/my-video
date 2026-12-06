/**
 * 极简 PNG 写出器：只用 Node 内置 zlib，不引入任何依赖。
 *
 * 用途：自检夹具需要一张真实存在的示意图素材（走完整的 staticFile + Img 渲染链路），
 * 而项目内的 ffmpeg 是 Playwright 的裁剪版，不支持 lavfi 合成。
 * 这里直接按 PNG 规范拼字节：确定性输出，可复现。
 */

import { deflateSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Buffer => {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const payload = Buffer.concat([typeBytes, Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(payload), 0);
  return Buffer.concat([length, payload, crc]);
};

export interface PngResult {
  ok: boolean;
  path: string;
  width: number;
  height: number;
  bytes: number;
  error: string | null;
}

/**
 * 写一张纯色（可选带一圈深色边框）的 PNG。
 * 这不是产品界面，也不是"画字"：只作为示意图素材占位。
 */
export async function solidPng(
  path: string,
  hex: string,
  width: number,
  height: number,
  borderHex = '30363d',
): Promise<PngResult> {
  const fill = parseHex(hex);
  const border = parseHex(borderHex);
  if (!fill || !border) {
    return { ok: false, path, width, height, bytes: 0, error: `颜色不是合法的 #RRGGBB：${hex} / ${borderHex}` };
  }
  const bpp = 3;
  const rowBytes = width * bpp + 1;
  const raw = Buffer.alloc(rowBytes * height);
  const borderWidth = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0; // filter type: None
    for (let x = 0; x < width; x += 1) {
      const onBorder = y < borderWidth || y >= height - borderWidth || x < borderWidth || x >= width - borderWidth;
      const color = onBorder ? border : fill;
      const offset = rowStart + 1 + x * bpp;
      raw[offset] = color[0];
      raw[offset + 1] = color[1];
      raw[offset + 2] = color[2];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
  try {
    await writeFile(path, png);
  } catch (err) {
    return { ok: false, path, width, height, bytes: 0, error: (err as Error).message };
  }
  return { ok: true, path, width, height, bytes: png.length, error: null };
}

const parseHex = (hex: string): [number, number, number] | null => {
  const cleaned = hex.replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
};
