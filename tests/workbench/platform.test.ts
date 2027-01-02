import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { platformTask } from '../../packages/workbench-core/src/platform.ts';
import { parsePlatformData } from '../../packages/schema/src/platform.ts';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'creator-platform-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: join(root, '.workbench/platform-data.json') };
}
const dy = { title: '剪映识别字幕', url: 'https://www.douyin.com/video/1234567890123456789', author: '作者甲', likes: '1.2万' };
const note = { ...dy, url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567' };
const overview = { name: '工作室', period: '2026.12.24-2026.12.30', totals: [{ label: '粉丝指数', value: '17' }], metrics: [{ label: '播放量', value: '0' }] };
const xhs = { ...overview, period: '12-24 至 12-30', totals: [{ label: '粉丝数', value: '12' }], metrics: [{ label: '观看数', value: '633' }] };
const work = { title: '一键生成字幕', published: '2026年12月25日 12:39', metrics: [{ label: '播放', value: '47' }] };
const skip = async () => {};
function responses(...items: unknown[]) { return async () => items.shift(); }

test('站内搜索只接收受控词和两端作品，去重、保留平台单位，搜索结果不进入选题或复盘', async t => {
  const { root, file } = fixture(t);
  for (const query of ['', 'a'.repeat(61), 'https://example.org', '../', 'x\ny']) {
    await assert.rejects(platformTask(root, { action: 'search', query }, responses(), skip));
  }
  await assert.rejects(platformTask(root, { action: 'sync', url: 'https://example.org' }, responses(), skip));
  assert.equal(existsSync(file), false);
  const data = await platformTask(root, { action: 'search', query: ' AI字幕 ' }, responses([dy, dy], [note], 'closed'), skip);
  assert.equal(data.search?.query, 'AI字幕');
  assert.deepEqual(data.search?.items.map(item => item.likes), ['1.2万','1.2万']);
  assert.deepEqual(data.search?.completed, ['douyin', 'xiaohongshu']);
  assert.equal(existsSync(join(root, '.workbench/workbench.sqlite')), false);
  const invalid = await platformTask(root, { action: 'search', query: '新词' }, responses([note], [{ ...note, url: note.url + '?secret' }], 'closed'), skip);
  assert.deepEqual(invalid.search?.items, []);
  assert.deepEqual(invalid.search?.completed, []);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret/);
});

test('账号同步保留真实零值、作品和来源时间，失败不混用两个账号，也不伪造 24h 数据', async t => {
  const { root, file } = fixture(t);
  const data = await platformTask(root, { action: 'sync' }, responses(overview, [work], xhs, [], 'closed'), skip);
  assert.deepEqual(data.accounts.douyin?.works, [work]);
  assert.equal(data.accounts.douyin?.metrics[0].value, '0');
  assert.equal(data.accounts.xiaohongshu?.name, '工作室');
  const next = await platformTask(root, { action: 'sync' }, responses('unrecognized', { ...xhs, name: '新账号' }, 'unrecognized', 'closed'), skip);
  assert.deepEqual(next.accounts.douyin, data.accounts.douyin);
  assert.equal(next.accounts.xiaohongshu?.name, '新账号');
  assert.equal(next.accounts.xiaohongshu?.works, null);
  assert.deepEqual(next.synced, ['xiaohongshu']);
  assert.deepEqual(parsePlatformData(JSON.parse(readFileSync(file,'utf8'))), next);
  assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
  writeFileSync(file, '{bad');
  await assert.rejects(platformTask(root, { action: 'sync' }, responses(), skip));
  assert.equal(readFileSync(file, 'utf8'), '{bad');
});

test('验证时立即停止，只有明确继续才能接回同一任务，结束失败单独提示', async t => {
  const { root } = fixture(t);
  const scripts: string[] = [];
  const handoff = await platformTask(root, { action: 'search', query: '字幕' }, async script => { scripts.push(script); return 'human'; }, skip);
  assert.equal(scripts.length, 1);
  assert.ok(handoff.pending);
  const run = responses([dy], [], 'error');
  const done = await platformTask(root, { action: 'resume' }, async script => { scripts.push(script); return run(); }, skip);
  assert.ok(scripts[1].includes('takeOverTaskSpace') && scripts[1].includes(handoff.pending.space));
  assert.equal(done.pending, null);
  assert.equal(done.closed, false);
  assert.equal(done.failure?.stage, 'finish');
  assert.equal(done.search?.items.length, 1);
  await assert.rejects(platformTask(root, { action: 'resume' }, responses(), skip));
});

test('同步中断只记录平台、阶段和错误类别，保留已读作品，恢复后清除旧故障', async t => {
  const { root, file } = fixture(t);
  const replies = responses(overview, [work]);
  const failed = await platformTask(root, { action: 'sync' }, async () => {
    const row = await replies();
    if (!row) throw new Error('敏感浏览器原文');
    return row;
  }, skip);
  assert.deepEqual(failed.failure, { platform: 'xiaohongshu', stage: 'overview', reason: 'interrupted' });
  assert.deepEqual(failed.synced, ['douyin']);
  assert.equal(failed.closed, false);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /敏感浏览器原文/);
  assert.throws(() => parsePlatformData({ ...failed, failure: { ...failed.failure, reason: '任意原文' } }));
  const done = await platformTask(root, { action: 'sync' }, responses(overview, [work], xhs, [], 'closed'), skip);
  assert.equal(done.failure, undefined);
  assert.equal(done.closed, true);
});
