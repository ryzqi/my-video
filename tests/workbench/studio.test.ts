import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { parseStudio, parseProductionResult } from '../../packages/schema/src/guards.ts';
import { produce, productionArgs, parseProduction, resolveProductionFocus } from '../../packages/workbench-core/src/production.ts';
import { productionHints, readStudio } from '../../packages/workbench-core/src/studio.ts';
import { acquireJobLock } from '../../packages/workbench-core/src/job-lock.ts';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('创作中心从不同版本去重、保留真实作者、略过搜索和损坏文件，不污染雷达', async t => {
  const root = fixture(t);
  const input = join(root, 'input/life/demo');
  const output = join(root, 'output/2026-12-30/.life/demo');
  mkdirSync(input, { recursive: true }); mkdirSync(output, { recursive: true });
  const community = { url: 'https://github.com/project/app/issues/42', author: 'reader', source_title: '原始问题' };
  const topic = { id: 'demo', topic: '图片排版', observations: [
    { url: community.url + '#issuecomment-99' }, { url: 'javascript:alert(1)' }, { url: 'https://name:password@example.org/' },
    { kind: 'search', platform: 'search', url: 'https://example.org/?q=x' }, { url: 'https://www.v2ex.com/t/456' },
  ] };
  writeFileSync(join(input, 'topics.json'), JSON.stringify({ topics: [topic] }));
  writeFileSync(join(input, 'leads.json'), JSON.stringify({ topics: [], leads: [{ id: 'demo', task: '排版', community }] }));
  writeFileSync(join(input, 'episode.json'), JSON.stringify({ id: 'demo', sources: [{ title: '官方文档', url: 'https://example.org/doc' }] }));
  writeFileSync(join(input, 'research.json'), '{');
  writeFileSync(join(output, 'selection.json'), JSON.stringify({ ...topic, practice: { community } }));
  const app = new WorkbenchRuntime(root, { dbPath: ':memory:' });
  try {
    const library = parseStudio(await app.execute({ action: 'studio' }));
    assert.deepEqual(library.settings, app.service.settings);
    assert.throws(() => parseStudio({ ...library, settings: { tools: [] } }), /来源库响应无效/);
    assert.equal('scripts' in library, false);
    assert.equal(library.skipped, 1);
    assert.equal(library.items.length, 1);
    assert.equal(library.items[0].date, '2026-12-30');
    const links = library.items[0].links;
    assert.equal(links.length, 3);
    assert.equal(links[0].profile, 'https://github.com/reader');
    assert.equal(links[0].title, '原始问题');
    assert.equal(links.find(x => x.url.includes('v2ex'))?.author, '');
    assert.equal(app.service.store.all('watched_creators').length, 0);
    assert.equal(app.service.store.all('viral_cases').length, 0);
    await assert.rejects(app.execute({ action: 'produce', data: { confirmed: true } }));
    await assert.rejects(app.execute({ action: 'studio', data: { path: '..' } }));
  } finally { await app.close(); }
});

test('本地补录按原帖关联，同行参考不冒充原作、不串题、不接收无效主页', async t => {
  const root = fixture(t);
  const input = join(root, 'input/life/demo');
  mkdirSync(input, { recursive: true });
  const url = 'https://www.v2ex.com/t/12345';
  writeFileSync(join(input, 'topics.json'), JSON.stringify({ topics: [{ id: 'demo', topic: '表格识别', observations: [{ url: url + '#r1' }] }] }));
  const app = new WorkbenchRuntime(root, { dbPath: ':memory:' });
  const peer = { topicId: 'demo', author: '办公', url: 'https://www.douyin.com/video/123', title: '表格转换', profile: 'https://www.douyin.com/user/author' };
  try {
    mkdirSync(join(root, '.workbench'), { recursive: true });
    writeFileSync(join(root, '.workbench/studio-sources.json'), JSON.stringify({ checkedOn: '2026-12-31',
      attributions: [{ url, author: 'reader', title: '表格识别问题' }], peers: [peer, peer, { ...peer, topicId: 'no-topic' }, { ...peer, profile: 'javascript:bad' }] }));
    const { items, skipped } = parseStudio(await app.execute({ action: 'studio' }));
    assert.equal(items.length, 1);
    assert.equal(items[0].links.length, 2);
    assert.equal(items[0].links[0].profile, 'https://www.v2ex.com/member/reader');
    assert.equal(items[0].links[1].kind, 'related');
    assert.equal(items[0].links[1].checkedOn, '2026-12-31');
    assert.equal(skipped, 1);
    const hints = productionHints(root, [
      { enabled: true, keywords: ['文字转表格', '识别', '识别'], excludeKeywords: ['带货'] },
      { enabled: false, keywords: ['停用'], excludeKeywords: ['无关'] },
    ]);
    assert.deepEqual(hints, { channels: [{ keywords: ['文字转表格', '识别'], excludeKeywords: ['带货'] }], peers: [peer.url] });
    assert.equal(app.service.store.all('viral_cases').length, 0);
  } finally { await app.close(); }
});

const selection = { itemId: 'demo', focus: '手机快速找照片', confirmed: true };

test('一键制作允许 Pi 自动选题，预发布授权不能与自由文本或历史选题混用', () => {
  const request = parseProduction({ automatic: true, confirmed: true, prepublish: true });
  assert.equal(request.automatic, true);
  assert.equal(request.prepublish, true);
  assert.equal(resolveProductionFocus(request, { items: [] }), '');
  for (const invalid of [
    { automatic: true, confirmed: false, prepublish: true },
    { automatic: true, confirmed: true, prepublish: 'true' },
    { ...selection, automatic: true },
    { automatic: true, confirmed: true, focus: '随便写一题' },
    { automatic: true, confirmed: true, command: 'publish' },
  ]) assert.throws(() => parseProduction(invalid));
});

test('仅允许确认后的已有选题；不接受自由文本、路径、命令或自由工具', () => {
  assert.throws(() => parseProduction({ focus: selection.focus, confirmed: true }));
  assert.throws(() => parseProduction({ ...selection, confirmed: false }));
  assert.throws(() => parseProduction({ ...selection, path: 'abc' }));
  assert.equal(parseProduction(selection).douyinDraft, false, '旧入口未确认上传，只导出本地文件');
  assert.equal(parseProduction({ ...selection, douyinDraft: true }).douyinDraft, true);
  for (const douyinDraft of ['true', 1, null, { path: 'old.mp4' }]) assert.throws(() => parseProduction({ ...selection, douyinDraft }));
  assert.throws(() => parseProduction({ ...selection, douyinDraft: true, confirmed: false }));
  for (const itemId of ['', '  ', 'a'.repeat(241), 'demo\n', 1]) assert.throws(() => parseProduction({ ...selection, itemId }));
  for (const focus of ['a'.repeat(301), '文本\n/skill:test', '  ', '普通人的 AI 实操']) assert.throws(() => parseProduction({ ...selection, focus }));
  const args = productionArgs('C:/profile', { provider: 'localtest', id: 'full/model-id' });
  assert.equal(args[args.indexOf('--provider') + 1], 'localtest');
  assert.equal(args[args.indexOf('--model') + 1], 'full/model-id');
  assert.equal(args[args.indexOf('--thinking') + 1], 'max');
  for (const flag of ['--no-session', '--no-extensions', '--no-context-files', '--no-mcp', '--no-builtin-tools']) assert(args.includes(flag));
  assert(!args[args.indexOf('--tools') + 1].includes('bash'));
});

test('制作只匹配当前来源库的 ID 和原样标题，拒绝错配、改名或移除的条目', t => {
  const root = fixture(t);
  const input = join(root, 'input/life/demo');
  mkdirSync(input, { recursive: true });
  const save = (topic: string) => writeFileSync(join(input, 'research.json'), JSON.stringify({ id: selection.itemId, topic }));
  const resolve = (value = selection) => resolveProductionFocus(parseProduction(value), readStudio(root, [], []));
  save(selection.focus);
  assert.equal(resolve(), selection.focus);
  assert.throws(() => resolve({ ...selection, itemId: 'other' }), /选题不存在/);
  assert.throws(() => resolve({ ...selection, focus: '照片识别成表格' }), /标题已变更/);
  assert.throws(() => resolve({ ...selection, focus: selection.focus + ' ' }), /标题已变更/);
  save('手机快速找视频');
  assert.throws(() => resolve(), /标题已变更/);
  save('');
  assert.throws(() => resolve(), /选题不存在/);
});

test('没有本地生产条件不启动 Pi；其他任务的锁不被覆盖', async t => {
  const root = fixture(t);
  await assert.rejects(produce(root, selection, undefined), /Blocked/);
  assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
  const release = acquireJobLock(root);
  try {
    const owner = join(root, '.workbench/external-job.lock/owner.json');
    const before = readFileSync(owner, 'utf8');
    await assert.rejects(produce(root, selection, root));
    assert.equal(readFileSync(owner, 'utf8'), before);
  } finally { release(); }
});

test('交付仅接受本期双端完整 verify 回执，不信任模型文字、预览和越界路径', () => {
  const id = 'pi-20261231-abc';
  const folder = `output/2026-12-31/${id}`;
  const douyin = ['成片.mp4', '封面.jpg', '发布素材.md'].map(s => `${folder}/抖音/${s}`);
  const xhs = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '笔记.md'].map(s => `${folder}/小红书/${s}`);
  const reply = { id, status: 'verified_export_not_published', source_url: 'https://example.org/post', public_files: { douyin, xhs } };
  assert.equal(parseProductionResult(reply, id).public_files.xhs.length, 6);
  assert.equal(parseProductionResult({ ...reply, douyinDraft: 'filled' }, id).douyinDraft, 'filled');
  assert.deepEqual(parseProductionResult({ ...reply, prepublish: { douyin: 'filled', xiaohongshu: 'human' } }, id).prepublish, { douyin: 'filled', xiaohongshu: 'human' });
  for (const prepublish of [true, { douyin: 'published', xiaohongshu: 'filled' }, { douyin: 'filled' }]) assert.throws(() => parseProductionResult({ ...reply, prepublish }, id));
  for (const douyinDraft of [true, 'published', { status: 'filled' }]) assert.throws(() => parseProductionResult({ ...reply, douyinDraft }, id));
  assert.throws(() => parseProductionResult('已完成', id));
  assert.throws(() => parseProductionResult(reply, 'pi-other'));
  assert.throws(() => parseProductionResult({ ...reply, status: 'verified_preview_not_publishable' }, id));
  assert.throws(() => parseProductionResult({ ...reply, public_files: { douyin, xhs: [] } }, id));
  assert.throws(() => parseProductionResult({ ...reply, public_files: { douyin, xhs: [...xhs.slice(0, 5), `${folder}/小红书/../a.md`] } }, id));
});
