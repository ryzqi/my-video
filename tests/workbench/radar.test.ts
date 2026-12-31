import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { join } from 'node:path';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { parseWorkspaceSnapshot } from '../../packages/schema/src/guards.ts';
import type { RadarCandidate, SeedInput } from '../../packages/schema/src/index.ts';
import { WorkbenchService } from '../../packages/workbench-core/src/service.ts';

const seed: SeedInput = { name: '验收赛道', keywords: ['清单', '步骤', '效率'], excludeKeywords: ['广告'], dyMinLikes: 5000, xhsMinInteract: 1000, dyMinRatio: 0.3, xhsMinRatio: 0.5, dyCreatorMinFans: 100000, xhsCreatorMinFans: 30000, topN: 1, maxAgeDays: 7, cronExpr: '0 9 * * *', enabled: true };
function candidate(id: string, likes: number, platform: RadarCandidate['platform'] = 'douyin'): RadarCandidate {
  return { platform, platformItemId: id, title: `清单 ${id}`, url: `https://example.org/${platform}/${id}`, publishedAt: new Date(Date.now() - 10000).toISOString(), likes, collects: 20, comments: 4, shares: 2, hotComments: ['怎么分组？'], creator: { platformUid: id, nickname: `作者 ${id}`, profileUrl: `https://example.org/u/${id}`, followers: 30000, totalLikes: 100000, recentInteractions: [20, 30, 10, 50], recentViralCount: 2, activeWithin30Days: true } };
}
async function setup(options?: Pick<ConstructorParameters<typeof WorkbenchService>[0], 'external' | 'rootDir'>) {
  const service = new WorkbenchService({ rootDir: process.cwd(), dbPath: ':memory:', ...options });
  await service.execute({ action: 'save_seed', data: seed });
  const seedId = service.store.all('niche_seeds')[0].id;
  const ingest = (...candidates: RadarCandidate[]) => service.execute({ action: 'ingest_radar', data: { seedId, candidates } });
  const snapshot = async () => parseWorkspaceSnapshot(await service.execute({ action: 'snapshot' }));
  return { service, ingest, snapshot };
}

test('雷达：每轮按平台去重、独立排名，历史分数不随更新漂移，未入选仅留可搜索元数据', async t => {
  const { service, ingest, snapshot } = await setup(); t.after(() => service.close());
  const high = candidate('high', 25000), low = candidate('low', 6000), xhs = candidate('high', 1500, 'xiaohongshu');
  assert.deepEqual(await ingest(low, high, high, xhs, { ...candidate('ad', 90000), title: '清单 广告' }), { selected: 2, candidatesFound: 4, creatorsAdded: 4 });
  const { cases, crawlRuns, creators } = await snapshot();
  const dy = cases.find(c => c.platform === 'douyin' && c.platformItemId === 'high')!;
  const note = cases.find(c => c.platform === 'xiaohongshu')!;
  assert.equal(crawlRuns[0].runType, 'manual_import');
  assert.deepEqual(crawlRuns[0].selectedCases, [dy, note].map(c => ({ caseId: c.id, score: c.viralScore })));
  assert.deepEqual(service.store.all('viral_cases', '清单 low')[0].hotComments, []);
  assert.equal(creators.find(c => c.id === dy.creatorId)?.medianInteract, 25);
  await ingest({ ...high, likes: 100 }, low);
  const next = await snapshot();
  assert.deepEqual(next.crawlRuns[0], crawlRuns[0]);
  assert.equal(next.crawlRuns[1].selectedCases?.[0].caseId, cases.find(c => c.title === '清单 low')?.id);
  assert.equal(next.cases.find(c => c.id === dy.id)?.viralScore, 0);
  await service.execute({ action: 'update_creator', data: { id: dy.creatorId, tier: 'blocked', autoTrack: false } });
  assert.deepEqual(await ingest(high), { selected: 0, candidatesFound: 1, creatorsAdded: 0 });
  assert.equal(service.store.get('viral_cases', dy.id).metrics.likes, 100);
  assert.doesNotThrow(() => parseWorkspaceSnapshot({ ...next, crawlRuns: [{ ...crawlRuns[0], selectedCases: undefined }] }));
  assert.throws(() => parseWorkspaceSnapshot({ ...next, crawlRuns: [{ ...crawlRuns[0], selectedCases: [{ caseId: dy.id, score: '1' }] }] }));
});

test('雷达：保存拆解只改三个字段，转选题带入爽点和证据，ASR 覆盖按精选去重，空转写不冒充有效结果', async t => {
  const { service, ingest, snapshot } = await setup(); t.after(() => service.close());
  const first = candidate('first', 30000), second = candidate('second', 6000);
  await ingest(first, second);
  const [item, other] = (await snapshot()).cases;
  const notes = { hookType: '指出症状', singlePayoff: '把清单按动作分组', structure: ['指出混乱', '按动作分组'] };
  const save = (input: object) => service.execute({ action: 'save_deconstruction', data: { caseId: item.id, ...input } });
  for (const invalid of [{ singlePayoff: '字'.repeat(26) }, { hookType: ' ' }, { structure: [] }, { structure: [''] }, { viralScore: 100 }]) await assert.rejects(save({ ...notes, ...invalid }));
  await save(notes);
  assert.deepEqual(service.store.get('viral_cases', item.id), { ...item, ...notes });
  await service.execute({ action: 'topic_from_case', data: { caseId: item.id, comment: '怎么分组？' } });
  const [topic] = (await snapshot()).topics;
  assert.equal(topic.singlePayoff, notes.singlePayoff); assert.equal(topic.sourceViralId, item.id); assert.equal(topic.evidenceUrl, item.url);
  const transcribe = (caseId: string, text = '打开清单') => service.execute({ action: 'save_transcript', data: { caseId, engine: 'fixture', segments: text ? [{ startMs: 0, endMs: 1600, timing: 'segment', text }] : [], frames: [] } });
  await transcribe(other.id); await transcribe(item.id, '');
  assert.equal((await snapshot()).crawlRuns[0].asrProcessed, 0);
  await transcribe(item.id); await transcribe(item.id);
  await ingest(first);
  assert.deepEqual((await snapshot()).crawlRuns.map(r => r.asrProcessed), [1, 1]);
  assert.deepEqual(service.store.get('viral_cases', item.id).structure, notes.structure);
  await transcribe(item.id, '');
  assert.deepEqual((await snapshot()).crawlRuns.map(r => r.asrProcessed), [0, 0]);
});

test('雷达：拆解建议仅接受已入库 ID，回执校验后仍须显式保存', async t => {
  const rootDir = mkdtempSync(join(localDirectory(process.cwd(), '.scratch/workbench'), 'suggest-'));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const notes = { hookType: '直问', singlePayoff: '按动作分组', structure: ['提问', '举例'] };
  let calls = 0;
  const { service, ingest, snapshot } = await setup({ rootDir, external: async () => ++calls === 1 ? { ...notes, title: '不能修改标题' } : notes });
  t.after(() => service.close());
  await ingest(candidate('dy', 6000));
  const [item] = (await snapshot()).cases;
  const suggest = (caseId: string) => service.execute({ action: 'suggest_deconstruction', data: { caseId } });
  await assert.rejects(suggest('missing'), /不存在/);
  assert.equal(calls, 0);
  await assert.rejects(suggest(item.id), /不允许字段/);
  assert.deepEqual(await suggest(item.id), notes);
  assert.deepEqual((await snapshot()).cases, [item]);
});

test('雷达：重复记录更换作者时整批回滚，不把既有转写或拆解嫁接给其他人', async t => {
  const { service, ingest, snapshot } = await setup(); t.after(() => service.close());
  const first = candidate('first', 10000), other = candidate('other', 20000);
  await ingest(first);
  const before = await snapshot();
  await assert.rejects(ingest(other, { ...first, creator: other.creator }), /作者/);
  assert.deepEqual(await snapshot(), before);
});
for (const status of ['idea', 'payoff_locked'] as const) {
  test('选题：重导案例更改分享参数不影响原证据与排期 / ' + status, async t => {
    const { service, ingest, snapshot } = await setup(); t.after(() => service.close());
    const evidence = candidate('source', 20000);
    await ingest(evidence);
    const caseId = (await snapshot()).cases[0].id;
    await service.execute({ action: 'save_deconstruction', data: { caseId, hookType: '问句', singlePayoff: '按动作分组', structure: ['展示清单'] } });
    await service.execute({ action: 'topic_from_case', data: { caseId, comment: '怎么分组？' } });
    const id = (await snapshot()).topics[0].id;
    if (status !== 'idea') await service.execute({ action: 'transition_topic', data: { id, status } });
    await ingest({ ...evidence, url: evidence.url + '?share=1' });
    const { createdAt, ...input } = (await snapshot()).topics[0];
    const scheduledDate = '2027-01-15';
    await service.execute({ action: 'save_topic', data: { ...input, scheduledDate } });
    assert.deepEqual((await snapshot()).topics, [{ ...input, createdAt, scheduledDate, evidenceUrl: evidence.url }]);
    await assert.rejects(service.execute({ action: 'save_topic', data: { ...input, evidenceUrl: 'https://example.org/mismatch' } }));
    await assert.rejects(service.execute({ action: 'save_topic', data: { ...input, id: undefined, status: 'idea' } }), /来源证据/);
  });
}

test('迁移：带库搬到中文空格目录后仍能按案例读取封面和转写首帧', async t => {
  const folder = mkdtempSync(join(localDirectory(process.cwd(), '.scratch/workbench'), 'move-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const original = localDirectory(folder, '原目录');
  const moved = join(folder, '新 工作台');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const path = join(localDirectory(original, '.workbench/evidence'), '首帧.png');
  writeFileSync(path, png);
  const runtime = new WorkbenchRuntime(original);
  let caseId: string;
  try {
    await runtime.execute({ action: 'save_seed', data: seed });
    const seedId = runtime.service.store.all('niche_seeds')[0].id;
    await runtime.execute({ action: 'ingest_radar', data: { seedId, candidates: [{ ...candidate('move', 25000), coverLocalPath: path }] } });
    caseId = runtime.service.store.all('viral_cases')[0].id;
    await runtime.execute({ action: 'save_transcript', data: { caseId, engine: 'fixture', segments: [], frames: [path] } });
  } finally { await runtime.close(); }
  renameSync(original, moved);
  const reopened = new WorkbenchRuntime(moved);
  try {
    assert.deepEqual(reopened.caseMedia(caseId, '0').bytes, png);
    assert.deepEqual(reopened.caseMedia(caseId).bytes, png);
  } finally { await reopened.close(); }
});

test('雷达：封面/三张首帧写入与按 ID 读取校验一致，坏媒体不能覆盖已有证据', async t => {
  const rootDir = mkdtempSync(join(localDirectory(process.cwd(), '.scratch/workbench'), 'media-'));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const runtime = new WorkbenchRuntime(rootDir, { dbPath: ':memory:' }); t.after(() => runtime.close());
  await runtime.execute({ action: 'save_seed', data: seed });
  const seedId = runtime.service.store.all('niche_seeds')[0].id;
  const ingest = (coverLocalPath: string) => runtime.execute({ action: 'ingest_radar', data: { seedId, candidates: [{ ...candidate('media', 25000), coverLocalPath }] } });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  for (const name of ['ok.png', 'wrong.txt', 'wrong.jpg', 'large.png']) writeFileSync(join(rootDir, name), png);
  truncateSync(join(rootDir, 'large.png'), 12_000_001);
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjguMTAxAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEsAAQEAAAAAAAAAAAAAAAAAAAAHAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgACAAIAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8Av4AP/9k=', 'base64');
  const webp = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoIAAgAD8D+JaQAA3AA/uVqAAA=', 'base64');
  const noData = Buffer.concat([png.subarray(0, 33), png.subarray(-12)]);
  assert.equal(noData.length, 45);
  writeFileSync(join(rootDir, 'ok.jpg'), jpg);
  writeFileSync(join(rootDir, 'ok.webp'), webp);
  writeFileSync(join(rootDir, 'fake.webp'), '不是图片');
  writeFileSync(join(rootDir, 'empty.png'), noData);
  writeFileSync(join(rootDir, 'empty.jpg'), Buffer.concat([jpg.subarray(0, 20), jpg.subarray(-2)]));
  writeFileSync(join(rootDir, 'empty.webp'), Buffer.concat([webp.subarray(0, 20), Buffer.alloc(webp.length - 20)]));
  await ingest('ok.png');
  const caseId = runtime.service.store.all('viral_cases')[0].id;
  const frames = (paths: string[]) => runtime.execute({ action: 'save_transcript', data: { caseId, engine: 'fixture', segments: [], frames: paths } });
  await frames(['ok.png', 'ok.jpg', 'ok.webp']);
  const before = await runtime.execute({ action: 'snapshot' });
  for (const name of ['empty.png', 'empty.jpg', 'empty.webp', 'fake.webp', 'large.png', 'wrong.txt', 'wrong.jpg']) {
    await assert.rejects(ingest(name), /图片/);
    await assert.rejects(frames([name]), /图片/);
  }
  await assert.rejects(frames(Array(4).fill('ok.png')), /首帧/);
  assert.deepEqual(await runtime.execute({ action: 'snapshot' }), before);
  for (const index of [undefined, '0']) assert.deepEqual(runtime.caseMedia(caseId, index), { bytes: png, mime: 'image/png' });
  assert.deepEqual(runtime.caseMedia(caseId, '1'), { bytes: jpg, mime: 'image/jpeg' });
  assert.deepEqual(runtime.caseMedia(caseId, '2'), { bytes: webp, mime: 'image/webp' });
  writeFileSync(join(rootDir, 'ok.png'), noData);
  assert.throws(() => runtime.caseMedia(caseId), /图片/);
  assert.throws(() => runtime.caseMedia(caseId, '0'), /图片/);
  writeFileSync(join(rootDir, 'ok.png'), '已更换');
  assert.throws(() => runtime.caseMedia(caseId), /图片/);
});
