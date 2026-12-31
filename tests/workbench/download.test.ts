import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { downloadPinned } from '../../scripts/workbench/download.ts';

const bytes = Buffer.alloc(2 * 1024 * 1024 + 123, 42);
bytes[bytes.length - 1] = 1;
const asset = { url: 'https://example.org/asset', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
function output(t: import('node:test').TestContext): string {
  const directory = mkdtempSync(join(localDirectory(process.cwd(), '.scratch/workbench'), 'download-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'file');
}

test('依赖下载：仅重试超时的分段，按序组装校验，不覆盖已有文件', async t => {
  const file = output(t);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_target: URL, init: RequestInit) => {
    const range = new Headers(init.headers).get('range'); assert(range);
    calls.push(range);
    if (calls.length === 1) throw new DOMException('timeout', 'TimeoutError');
    const [start, end] = range.slice(6).split('-').map(Number);
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
  });
  await downloadPinned(asset, file);
  assert.equal(calls.length, 3);
  assert.deepEqual(readFileSync(file), bytes);
  await assert.rejects(downloadPinned(asset, file), /EEXIST/u);
  assert.deepEqual(readFileSync(file), bytes);
});

test('依赖下载：拒绝错误分段、截断、摘要不符和非 HTTPS 跳转，清除残留', async t => {
  const file = output(t);
  const small = { ...asset, size: 3 };
  for (const [response, error] of [
    [() => new Response('abc', { status: 206, headers: { 'Content-Range': 'bytes 1-3/4' } }), /分段/u],
    [() => new Response('ab'), /长度/u],
    [() => new Response('abc'), /SHA-256/u],
    [() => Response.redirect('http://example.org/file'), /HTTPS/u],
  ] as const) {
    const mock = t.mock.method(globalThis, 'fetch', response);
    await assert.rejects(downloadPinned(small, file), error);
    assert.equal(existsSync(file), false);
    mock.mock.restore();
  }
});
