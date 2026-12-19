import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { exportLifeDelivery, lifeDeliveryDate, lifeInventory, locateLifeDelivery, verifyLifeDelivery } from '../../src/life/delivery.ts';
import { LIFE_NOTE_FILES } from '../../src/life/note.ts';
import { reviewPublication } from '../../src/life/publication.ts';

const area = fileURLToPath(new URL('../../.scratch/', import.meta.url));
const state = 'exported_not_published';
const date = '2026-12-04';

async function assembly(root: string, id: string) {
  const assembled = join(root, id);
  for (const file of ['editorial.json','selection.json','video/video.mp4','video/cover.jpg','video/captions.srt','video/copy.md',
    ...[...LIFE_NOTE_FILES,'笔记.md'].map(name => `note/${name}`)]) {
    const target = join(assembled, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, id + ':' + file);
  }
  return assembled;
}

test('local receipt covers exactly two platform folders, original facts and internal subtitles', async () => {
  await mkdir(area, { recursive: true });
  const root = await mkdtemp(join(area, 'life-delivery-test-'));
  try {
    assert.equal(lifeDeliveryDate(new Date(2026, 11, 4, 0, 30)), date);
    const outputDir = join(root, 'output'), id = 'unit-price';
    const assembled = await assembly(root, id);
    const dir = await exportLifeDelivery({ assembled, outputDir, id, date, state });
    const delivery = await verifyLifeDelivery(outputDir, id, state);
    assert.deepEqual(delivery.hashes, { ...await lifeInventory(assembled) });
    const initial = reviewPublication(delivery,'douyin');
    assert.equal(initial.pending.length,7);
    assert.equal(initial.record.checks.ai_content_disclosure,'pending');
    const checked = {...initial.record, relationships:['sponsor'],
      checks:Object.fromEntries(initial.pending.map(key=>[key,'confirmed']))};
    assert.throws(()=>reviewPublication(delivery,'xhs',checked),/不匹配/);
    assert.throws(()=>reviewPublication(delivery,'douyin',{...checked,delivery_sha256:'different'}),/不匹配/);
    assert.throws(()=>reviewPublication(delivery,'douyin',checked),/披露/);
    const complete = {...checked,disclosure:'正文首行明确标注了品牌合作'};
    assert.deepEqual(reviewPublication(delivery,'douyin',complete).pending,[]);
    assert.deepEqual(reviewPublication(delivery,'douyin',{...complete,checks:{...checked.checks,ai_content_disclosure:'pending'}}).pending,['ai_content_disclosure']);
    assert.equal(Object.keys(delivery.hashes).length, 12);
    const meta = join(dir, '.life', id);
    assert.deepEqual((await readdir(meta)).sort(), ['editorial.json','receipt.json','selection.json','zh-subtitles.srt']);
    assert.equal(JSON.parse(await readFile(join(meta,'receipt.json'),'utf8')).schema_version,'8.0.0');
    assert.deepEqual((await readdir(join(dir,id,'抖音'))).sort(), ['发布素材.md','成片.mp4','封面.jpg'].sort());
    assert.deepEqual((await readdir(join(dir,id,'小红书'))).sort(), [...LIFE_NOTE_FILES,'笔记.md'].sort());
    await assert.rejects(verifyLifeDelivery(outputDir, id, 'preview_not_publishable'), /凭证/);

    const extra = join(dir,id,'receipt.json');
    await writeFile(extra,'not part of the public delivery');
    await assert.rejects(verifyLifeDelivery(outputDir,id,state), /额外文件/);
    await rm(extra);
    const receiptPath = join(meta,'receipt.json');
    const saved = await readFile(receiptPath,'utf8');
    const receipt = JSON.parse(saved);
    receipt.paths['editorial.json'] = '../../outside.json';
    await writeFile(receiptPath,JSON.stringify(receipt));
    await assert.rejects(verifyLifeDelivery(outputDir,id,state), /路径映射/);
    await writeFile(receiptPath,saved);
    const second = 'fresh-topic';
    await exportLifeDelivery({ assembled: await assembly(root,second), outputDir,id:second,date,state });
    await writeFile(join(dir,id,'抖音','成片.mp4'),'tampered');
    await assert.rejects(verifyLifeDelivery(outputDir,id,state), /哈希/);
    await verifyLifeDelivery(outputDir,second,state);

    // Authentic v7 shape remains readable without regenerating a cover.
    const oldReceipt = join(dir, '.life', second, 'receipt.json');
    const v7 = JSON.parse(await readFile(oldReceipt, 'utf8'));
    v7.schema_version = '7.0.0';
    delete v7.paths['video/cover.jpg'];
    delete v7.hashes['video/cover.jpg'];
    await rm(join(dir, second, '抖音', '封面.jpg'));
    await writeFile(oldReceipt, JSON.stringify(v7));
    assert.equal(Object.keys((await verifyLifeDelivery(outputDir, second, state)).hashes).length, 11);

  } finally { await rm(root,{ recursive: true,force:true }); }
});

test('old receipts and pre-existing files stay intact; partial assemblies are refused', async () => {
  await mkdir(area,{ recursive:true });
  const root = await mkdtemp(join(area,'life-delivery-test-'));
  try {
    const outputDir=join(root,'output'), id='old-topic';
    const assembled = await assembly(root,id);
    const legacy = join(outputDir,date,'.life',id);
    await mkdir(legacy,{recursive:true});
    const old = join(legacy,'receipt.json');
    const saved = '{ "schema_version": "6.0.0", "hashes": {} }';
    await writeFile(old,saved);
    await assert.rejects(verifyLifeDelivery(outputDir,id,state),/历史交付/);
    await assert.rejects(exportLifeDelivery({assembled,outputDir,id,date,state}),/已存在/);
    assert.equal(await readFile(old,'utf8'),saved);

    const other = 'collision-topic', preexisting=join(outputDir,date,other);
    await mkdir(preexisting);
    await writeFile(join(preexisting,'keep.txt'),'existing user file');
    const partial = await assembly(root,other);
    await assert.rejects(exportLifeDelivery({assembled:partial,outputDir,id:other,date,state}),/EEXIST/);
    assert.equal(await readFile(join(preexisting,'keep.txt'),'utf8'),'existing user file');
    assert.equal(await locateLifeDelivery(outputDir,other),undefined);
    await rm(join(partial,'video','captions.srt'));
    await assert.rejects(exportLifeDelivery({assembled:partial,outputDir,id:other,date,state}),/完整元数据/);
    await assert.rejects(exportLifeDelivery({assembled,outputDir,id:'../escape',date,state}),/ID/);
    await assert.rejects(exportLifeDelivery({assembled,outputDir,id,date:'2026-02-31',state}),/日期/);
  } finally { await rm(root,{ recursive:true,force:true }); }
});
