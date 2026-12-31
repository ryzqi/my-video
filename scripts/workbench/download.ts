import { createHash } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

interface Asset { url: string; size: number; sha256: string }
const CHUNK = 2 * 1024 * 1024;
const CONCURRENCY = 4;

async function readChunk(asset: Asset, start: number, signal: AbortSignal): Promise<Buffer> {
  const end = Math.min(start + CHUNK, asset.size) - 1;
  const length = end - start + 1;
  let target = new URL(asset.url);
  for (let redirects = 0; redirects <= 8; redirects++) {
    if (target.protocol !== 'https:' || target.username || target.password) throw new Error('下载仅允许无凭据 HTTPS。');
    const response = await fetch(target, { redirect: 'manual', signal, headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' } });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get('location'); await response.body?.cancel();
      if (!next) throw new Error('下载跳转缺少地址。');
      target = new URL(next, target); continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      const message = `依赖下载失败 HTTP ${response.status}。`;
      if (response.status >= 500) throw new TypeError(message);
      throw new Error(message);
    }
    const reader = response.body.getReader();
    try {
      if (!(response.status === 200 && length === asset.size) &&
          (response.status !== 206 || response.headers.get('content-range') !== `bytes ${start}-${end}/${asset.size}`)) {
        throw new Error('服务器返回的分段范围或总大小与固定版本不一致。');
      }
      const part = Buffer.allocUnsafe(length);
      let offset = 0;
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        if (offset + value.length > length) throw new Error('分段超过预期长度。');
        part.set(value, offset); offset += value.length;
      }
      if (offset !== length) throw new Error('分段长度不足。');
      return part;
    } finally { await reader.cancel().catch(() => {}); }
  }
  throw new Error('下载跳转次数超限。');
}

async function retryChunk(asset: Asset, start: number, cancelled: AbortSignal): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try { return await readChunk(asset, start, AbortSignal.any([cancelled, AbortSignal.timeout(180_000)])); }
    catch (error) {
      if (attempt >= 5 || cancelled.aborted || !(error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error;
      await pause(500 * (attempt + 1), undefined, { signal: cancelled });
    }
  }
}

// 每组最多缓冲 8 MiB。成功前只写调用方的独占暂存文件，整包校验后才允许解包。
export async function downloadPinned(asset: Asset, destination: string): Promise<void> {
  const handle = await open(destination, 'wx');
  const digest = createHash('sha256');
  const cancel = new AbortController();
  let complete = false;
  try {
    for (let start = 0; start < asset.size; start += CHUNK * CONCURRENCY) {
      const pending: Promise<Buffer>[] = [];
      for (let offset = start; offset < Math.min(start + CHUNK * CONCURRENCY, asset.size); offset += CHUNK) {
        pending.push(retryChunk(asset, offset, cancel.signal));
      }
      for (const part of await Promise.all(pending)) { digest.update(part); await handle.writeFile(part); }
    }
    if (digest.digest('hex') !== asset.sha256) throw new Error('下载内容与官方 SHA-256 不符，拒绝安装。');
    complete = true;
  } finally {
    cancel.abort();
    await handle.close();
    if (!complete) await rm(destination, { force: true });
  }
}
