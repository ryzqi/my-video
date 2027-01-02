import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exportLifeDelivery, verifyLifeDelivery } from '../../src/life/delivery.ts';
import { LIFE_NOTE_FILES } from '../../src/life/note.ts';
import { deliveryDigest } from '../../src/life/publication.ts';
import { formatLifePublishingCopy } from '../../src/life/publishing-copy.ts';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { parseProductionResult } from '../../packages/schema/src/guards.ts';
import { readDouyinDraft } from '../../packages/workbench-core/src/douyin-draft.ts';
import { readPublishingMaterial } from '../../packages/workbench-core/src/publishing-material.ts';
import { completeProduction } from '../../packages/workbench-core/src/production.ts';
import { dailyDeliveries } from '../../packages/workbench-core/src/studio.ts';

const project = resolve(import.meta.dirname, '../..');
const id = 'pi-20000101-abcdef01';
const date = '2000-01-01';
const state = 'exported_not_published';
async function fixture(t: { after(fn: () => void): void }, mismatch: boolean | 'xhs' = false) {
  const root = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'douyin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(localDirectory(root, 'input/life/' + id), 'visual-direction.md'), '测试');
  const assembled = localDirectory(root, 'assembled');
  const episode = { ...JSON.parse(readFileSync(join(project, 'tests/life/episode.creator.json'), 'utf8')), id };
  writeFileSync(join(assembled, 'editorial.json'), JSON.stringify(episode));
  writeFileSync(join(assembled, 'selection.json'), '{}');
  const copy = episode.copy.douyin;
  const video = localDirectory(assembled, 'video');
  for (const file of ['cover.jpg', 'video.mp4', 'captions.srt']) writeFileSync(join(video, file), 'fixture');
  writeFileSync(join(video, 'copy.md'), mismatch === true ? '他期发布素材' : formatLifePublishingCopy('douyin', copy));
  for (const file of [...LIFE_NOTE_FILES, '笔记.md']) writeFileSync(join(localDirectory(assembled, 'note'), file), 'fixture');
  writeFileSync(join(assembled, 'note/笔记.md'), mismatch === 'xhs' ? '他期笔记' : formatLifePublishingCopy('xhs', episode.copy.xhs));
  const outputDir = join(root, 'output');
  await exportLifeDelivery({ assembled, outputDir, date, id, state });
  const delivery = await verifyLifeDelivery(outputDir, id, state);
  const group = (folder: string) => Object.values(delivery.paths).filter(p => p.startsWith(id + '/' + folder + '/')).map(p => `output/${date}/${p}`);
  const raw = { id, public_files: { douyin: group('抖音'), xhs: group('小红书') }, status: 'verified_export_not_published',
    source_url: 'https://example.org/test', delivery_sha256: deliveryDigest(delivery) };
  return { root, raw, copy };
}

test('按本机自然日核验双端交付，同一套只计一次，旧片、缺图和变更稿不计入', async t => {
  const { root, raw } = await fixture(t);
  const today = new Date(2000, 0, 1, 0, 1);
  const daily = () => dailyDeliveries(root, today);
  assert.deepEqual(await daily(), { date, verified: [id], invalid: 0 });
  assert.deepEqual(await daily(), { date, verified: [id], invalid: 0 });
  assert.deepEqual(await dailyDeliveries(root, new Date(2000, 0, 2)), { date: '2000-01-02', verified: [], invalid: 0 });
  rmSync(join(root, raw.public_files.xhs[1]));
  assert.deepEqual(await daily(), { date, verified: [], invalid: 1 });
  const other = await fixture(t);
  writeFileSync(join(other.root, other.raw.public_files.douyin[2]), '改稿');
  assert.deepEqual(await dailyDeliveries(other.root, today), { date, verified: [], invalid: 1 });
});

test('新片只读取核验过的抖音素材，拒绝换稿、换清单与双端文件变化', async t => {
  const { root, raw, copy } = await fixture(t);
  const receipt = parseProductionResult(raw, id);
  const digest = raw.delivery_sha256;
  assert.deepEqual(await readDouyinDraft(root, receipt, digest), {
    video: join(root, 'output', date, id, '抖音/成片.mp4'), sha256: createHash('sha256').update('fixture').digest('hex'), title: copy.title, caption: copy.body + '\n#截图识字 #开源工具',
  });
  await assert.rejects(readDouyinDraft(root, receipt, '0'.repeat(64)));
  const wrong = structuredClone(receipt);
  wrong.public_files.douyin = wrong.public_files.douyin.map(p => p.replace('成片.mp4', '旧片.mp4'));
  await assert.rejects(readDouyinDraft(root, wrong, digest));
  writeFileSync(join(root, receipt.public_files.xhs[0]), '临时替换');
  await assert.rejects(readDouyinDraft(root, receipt, digest));
  const bad = await fixture(t, true);
  await assert.rejects(readDouyinDraft(bad.root, parseProductionResult(bad.raw, id), bad.raw.delivery_sha256));
});

test('仅当本期核验成功且桌面和项目均授权才可填稿，缺少浏览器不丢失本地交付', async t => {
  const { root, raw } = await fixture(t);
  await assert.rejects(completeProduction(root, 'pi-another', raw, true));
  await assert.rejects(completeProduction(root, id, { ...raw, status: 'verified_preview_not_publishable' }, true));
  await assert.rejects(completeProduction(root, id, { ...raw, douyinDraft: 'filled' }, true));
  const local = await completeProduction(root, id, raw, false);
  assert.equal(local.douyinDraft, undefined);
  const missing = await completeProduction(root, id, raw, true);
  assert.equal(missing.douyinDraft, 'unavailable');
  assert.deepEqual(missing.public_files, raw.public_files);
  assert.equal(missing.status, 'verified_export_not_published');
  const dual = await completeProduction(root, id, raw, false, true);
  assert.deepEqual(dual.prepublish, { douyin: 'unavailable', xiaohongshu: 'unavailable' });
  await assert.rejects(completeProduction(root, id, { ...raw, prepublish: { douyin: 'filled', xiaohongshu: 'filled' } }, false, true));
});

test('双端预发布读取独立文案与顺序固定的五张图，不读取抖音封面上传参数，拒绝小红书换稿', async t => {
  const { root, raw } = await fixture(t);
  const material = await readPublishingMaterial(root, parseProductionResult(raw), raw.delivery_sha256);
  assert.equal('cover' in material, false);
  assert.deepEqual(material.xiaohongshu.images, LIFE_NOTE_FILES.map(file => join(root, 'output', date, id, '小红书', file)));
  assert.equal(material.xiaohongshu.hashes.length, 5);
  assert(material.xiaohongshu.caption.includes('#'));
  const bad = await fixture(t, 'xhs');
  await assert.rejects(readPublishingMaterial(bad.root, parseProductionResult(bad.raw), bad.raw.delivery_sha256), /文案/);
});
