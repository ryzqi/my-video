import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Platform, Script } from '../../packages/schema/src/index.ts';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { renderCoverPng } from '../../packages/workbench-core/src/covers.ts';
import { coverSvg } from '../../packages/workbench-core/src/domain.ts';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { acquireJobLock } from '../../packages/workbench-core/src/job-lock.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';

const root = realpathSync(process.cwd());
const directory = localDirectory(root, '.workbench/covers');

test('封面：导出和外部任务共享项目锁，拒绝并行且失败后不残留 SVG', async t => {
  const scope = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'cover-lock-'));
  t.after(() => rmSync(scope, { recursive: true, force: true }));
  const id = randomUUID();
  const request = { action: 'export_cover', data: { scriptId: id, platform: 'douyin' } };
  const first = new WorkbenchRuntime(scope, { dbPath: ':memory:' });
  const second = new WorkbenchRuntime(scope, { dbPath: ':memory:' });
  t.after(async () => { await first.close(); await second.close(); });
  const release = acquireJobLock(scope);
  try { await assert.rejects(first.execute(request), /任务锁/); } finally { release(); }
  const task = first.execute(request);
  const results = await Promise.allSettled([task, second.execute(request)]);
  assert.match(String(results[0].status === 'rejected' && results[0].reason), /不存在/);
  assert.match(String(results[1].status === 'rejected' && results[1].reason), /任务锁/);
  assert.equal(existsSync(join(scope, '.workbench/external-job.lock')), false);
  assert.equal(existsSync(join(scope, '.workbench/covers')), false);
});

function fixture(t: TestContext, platform: Platform, folder = directory, extra = '') {
  const script: Script = {
    id: randomUUID(), topicId: randomUUID(), version: 1, hookVariants: [], chosenHook: '', firstFrameSpec: '',
    coverSpec: { headline: '实测<&>双端封面', subtitle: '副'.repeat(18) + '😀后半句', theme: platform === 'douyin' ? 'green' : 'pink' },
    dyTitle: '', xhsTitle: '', rawBody: '', trimmedBody: '', qaPassed: false, updatedAt: '',
    gateReport: { passed: false, issues: [], hookChars: 0, bodyChars: 0, trimRatio: 0, estimatedSeconds: 0 },
  };
  const input = join(folder, `${script.id}-${platform}-${randomUUID()}.svg`);
  const output = input.replace(/\.svg$/u, '.png');
  const source = coverSvg(script, platform).replace('<g ', `${extra}<g `);
  writeFileSync(input, source, { flag: 'wx' });
  t.after(() => { for (const path of [input, output]) rmSync(path, { force: true }); });
  return { input, output, source };
}

for (const [platform, height] of [['xiaohongshu', 1440], ['douyin', 1920]] as const) {
  test(`封面：${platform} 本地 Chromium 实际导出 1080×${height}`, async t => {
    const { input, output, source } = fixture(t, platform);
    assert.doesNotThrow(() => encodeURIComponent(source));
    assert.ok(source.includes('副'.repeat(18) + '😀</text>'));
    assert.equal(await renderCoverPng(root, input, height), output);
    assert.equal(existsSync(input), false);
    const png = readFileSync(output);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1080);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png.subarray(-8, -4).toString(), 'IEND');
  });
}

test('封面：已存在的 PNG 不得覆盖，回收已验证的中间 SVG', async t => {
  const { input, output } = fixture(t, 'douyin');
  writeFileSync(output, '保留原图', { flag: 'wx' });
  await assert.rejects(renderCoverPng(root, input, 1920), /覆盖/u);
  assert.equal(readFileSync(output, 'utf8'), '保留原图');
  assert.equal(existsSync(input), false);
});

test('封面：非导出目录、平台高度错配、脚本及外部资源一律拒绝且不删除输入', async t => {
  const cases = [
    fixture(t, 'douyin', localDirectory(root, '.scratch/workbench')),
    fixture(t, 'xiaohongshu'),
    fixture(t, 'douyin', directory, '<script>throw 1</script>'),
    fixture(t, 'douyin', directory, '<image href="https://invalid.invalid/"/>'),
  ];
  for (const { input, output, source } of cases) {
    await assert.rejects(renderCoverPng(root, input, 1920), /工作台封面/u);
    assert.equal(readFileSync(input, 'utf8'), source);
    assert.equal(existsSync(output), false);
  }
});

test('封面：worker 独占落盘，不覆盖渲染时已占用的目标', async t => {
  const { input, output } = fixture(t, 'douyin');
  writeFileSync(output, '保留并发写入', { flag: 'wx' });
  const result = await runLocal(root, join(root, '.tools/node/node.exe'), [join(root, 'scripts/workbench/cover-worker.ts')], {
    input: JSON.stringify({ rootDir: root, svgPath: input, height: 1920 }),
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /EEXIST/u);
  assert.equal(readFileSync(output, 'utf8'), '保留并发写入');
});

test('封面：直接调用 worker 也不能指定任意根目录或注入 SVG 事件', async t => {
  const cases = [
    { rootDir: directory, ...fixture(t, 'douyin') },
    { rootDir: root, ...fixture(t, 'douyin', directory, '<g onload="throw 1"/>') },
  ];
  for (const { rootDir, input, output } of cases) {
    const result = await runLocal(root, join(root, '.tools/node/node.exe'), [join(root, 'scripts/workbench/cover-worker.ts')], {
      input: JSON.stringify({ rootDir, svgPath: input, height: 1920 }),
    });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /工作台封面/u);
    assert.equal(existsSync(output), false);
  }
});
