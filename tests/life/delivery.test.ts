import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { exportLifeDelivery, lifeDeliveryDate, lifeInventory, locateLifeDelivery, materializeLifeDelivery, verifyLifeDelivery } from '../../src/life/delivery.ts';
import { exportMaitianEpisode, validateMaitianEpisode } from '../../src/life/maitian.ts';

const area = fileURLToPath(new URL('../../.scratch/', import.meta.url));
const date = '2026-12-04';
const state = 'exported_not_published';
function atom(type: string, content: string): Buffer {
  const payload = Buffer.from(content);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(head.length + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, payload]);
}
async function assembly(root: string, id: string, legacyCovers = false): Promise<string> {
  const dir = join(root, id);
  const inputs = join(dir, 'inputs');
  await mkdir(inputs, { recursive: true });
  const media = async (locale: string) => {
    const video = join(inputs, `${locale}.mp4`), subtitle = join(inputs, `${locale}.srt`);
    await writeFile(video, Buffer.concat([atom('ftyp', 'isom'), atom('moov', ''), atom('mdat', locale)]));
    await writeFile(subtitle, `1\n00:00:00,000 --> 00:00:01,000\n${locale}\n`);
    return { video, subtitle, durationSec: 1 };
  };
  const cover = join(inputs, 'cover.png');
  await writeFile(cover, 'fixture cover, not a rendered production image');
  const assembled = join(dir, 'assembled');
  await exportMaitianEpisode({
    contentId: id, name: '比单位价格', outputDir: assembled,
    zh: { ...await media('中文'), ...(legacyCovers ? { covers: { '4x3': cover, '3x4': cover } } : {}) },
    en: { ...await media('English'), ...(legacyCovers ? { covers: { '16x9': cover } } : {}) },
    copy: {
      douyin: { title: '比单位价格', body: '统一单位再比。', topics: ['日常消费'] },
      xhs: { title: '单位价格怎么算', body: '统一单位再比。', topics: ['购物比价'] },
      youtube: { title: 'Compare unit prices', desc: 'Use the same unit.', tags: ['unit price'] },
    },
  });
  await writeFile(join(assembled, 'editorial.json'), JSON.stringify({ id }));
  await writeFile(join(assembled, 'selection.json'), JSON.stringify({ id }));
  return assembled;
}

test('date delivery exposes only videos and publishing copy, retains internal subtitles and rebuilds publisher projects', async () => {
  await mkdir(area, { recursive: true });
  const root = await mkdtemp(join(area, 'life-delivery-test-'));
  try {
    assert.equal(lifeDeliveryDate(new Date(2026, 11, 4, 0, 30)), date);
    const output = join(root, 'output');
    const id = 'unit-price';
    const assembled = await assembly(root, id);
    const dir = await exportLifeDelivery({ assembled, outputDir: output, id, date, state });
    assert.equal(dir, join(output, date));
    assert.deepEqual((await readdir(dir)).sort(), [
      '.life', `${id}-中文.mp4`, `${id}-英文.mp4`, `${id}-中文-发布素材.md`, `${id}-英文-发布素材.md`,
    ].sort());
    const delivered = await verifyLifeDelivery(output, id, state);
    assert.equal(Object.keys(delivered.hashes).length, 11);
    const receiptPath = join(dir, '.life', id, 'receipt.json');
    assert.equal(JSON.parse(await readFile(receiptPath, 'utf8')).schema_version, '4.0.0');
    for (const locale of ['zh', 'en']) {
      const source = `${id}/${id}-${locale}/字幕.srt`;
      assert.equal(delivered.paths[source], `.life/${id}/${locale}-subtitles.srt`);
      assert.equal(await readFile(join(dir, delivered.paths[source]!), 'utf8'),
        await readFile(join(assembled, source), 'utf8'));
    }
    assert.deepEqual(delivered.hashes, { ...await lifeInventory(assembled) });
    const handoff = join(root, 'handoff');
    await materializeLifeDelivery(delivered, handoff);
    assert.deepEqual(await lifeInventory(handoff), await lifeInventory(assembled));
    const project = JSON.parse(await readFile(join(handoff, id, `${id}-zh`, 'publish.json'), 'utf8'));
    assert.deepEqual(project.covers, {});
    assert.deepEqual(project.platforms.douyin.covers, []);
    assert.deepEqual(project.platforms.xhs.covers, []);
    const upstream = join(root, 'upstream');
    await mkdir(join(upstream, 'src'), { recursive: true });
    await writeFile(join(upstream, 'src', 'validate.mjs'), [
      "import { readFileSync } from 'node:fs'; import { join } from 'node:path';",
      "const p = JSON.parse(readFileSync(join(process.argv[2], 'publish.json'), 'utf8'));",
      "for (const file of [p.video, p.subtitle, p.source_backup, ...Object.values(p.covers)]) readFileSync(join(process.argv[2], file));",
      "console.log(p.id);",
    ].join('\n'));
    assert.deepEqual(await validateMaitianEpisode(upstream, {
      zh: join(handoff, id, `${id}-zh`), en: join(handoff, id, `${id}-en`), manifest: join(handoff, id, 'maitian-handoff.json'),
    }), { zh: `${id}-zh`, en: `${id}-en` });
    await assert.rejects(exportLifeDelivery({ assembled, outputDir: output, id, date, state }), /已存在/);
    const second = 'another-topic';
    await exportLifeDelivery({ assembled: await assembly(root, second), outputDir: output, id: second, date, state });
    await writeFile(join(dir, '其他任务.txt'), 'keep this file');
    await verifyLifeDelivery(output, id, state);
    await verifyLifeDelivery(output, second, state);
    await assert.rejects(verifyLifeDelivery(output, id, 'preview_not_publishable'), /凭证/);

    const receiptText = await readFile(receiptPath, 'utf8');
    const receipt = JSON.parse(receiptText);
    receipt.schema_version = '99.0.0';
    await writeFile(receiptPath, JSON.stringify(receipt));
    await assert.rejects(verifyLifeDelivery(output, id, state), /凭证版本/);
    receipt.schema_version = '4.0.0';
    receipt.paths['editorial.json'] = '../../outside.json';
    await writeFile(receiptPath, JSON.stringify(receipt));
    await assert.rejects(verifyLifeDelivery(output, id, state), /路径映射/);
    await writeFile(receiptPath, receiptText);
    await writeFile(join(dir, `${id}-英文.mp4`), 'tampered video');
    await assert.rejects(verifyLifeDelivery(output, id, state), /哈希/);
    await verifyLifeDelivery(output, second, state);
    assert.equal(await readFile(join(dir, '其他任务.txt'), 'utf8'), 'keep this file');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('legacy lookup, duplicate detection, incomplete assembly and collision rollback preserve existing files', async () => {
  await mkdir(area, { recursive: true });
  const root = await mkdtemp(join(area, 'life-delivery-test-'));
  try {
    const id = 'legacy-topic';
    const output = join(root, 'output');
    const assembled = await assembly(root, id, true);
    const legacy = join(output, 'life', id);
    await mkdir(legacy, { recursive: true });
    const { cp } = await import('node:fs/promises');
    await cp(assembled, legacy, { recursive: true });
    await writeFile(join(legacy, 'receipt.json'), JSON.stringify({
      schema_version: '1.0.0', id, state, zh: `${id}/${id}-zh`, en: `${id}/${id}-en`, hashes: await lifeInventory(legacy),
    }));
    assert.equal((await verifyLifeDelivery(output, id, state)).directory, legacy);
    await exportLifeDelivery({ assembled, outputDir: output, id, date, state, verticalCover: false });
    await assert.rejects(locateLifeDelivery(output, id), /多个交付记录/);
    await rm(legacy, { recursive: true });
    await verifyLifeDelivery(output, id, state);
    assert.equal(await locateLifeDelivery(output, 'absent-topic'), undefined);
    const collisionId = 'collision-topic';
    const collision = await assembly(root, collisionId, true);
    const protectedFile = join(output, date, `${collisionId}-英文.mp4`);
    await writeFile(protectedFile, 'existing user file');
    await assert.rejects(exportLifeDelivery({ assembled: collision, outputDir: output, id: collisionId, date, state, verticalCover: false }), /EEXIST/);
    assert.equal(await readFile(protectedFile, 'utf8'), 'existing user file');
    assert.equal(await locateLifeDelivery(output, collisionId), undefined);
    assert.equal((await readdir(join(output, date))).filter(name => name.startsWith(collisionId)).length, 1);
    assert.ok(!(await readdir(join(output, date, '.life'))).some(name => name.startsWith('.export-')));
    await rm(join(collision, `${collisionId}/${collisionId}-en/封面/cover-16x9.jpg`));
    await assert.rejects(exportLifeDelivery({ assembled: collision, outputDir: output, id: collisionId, date, state, verticalCover: false }), /完整元数据/);
    await assert.rejects(exportLifeDelivery({ assembled, outputDir: output, id: '../escape', date, state }), /ID/);
    await assert.rejects(exportLifeDelivery({ assembled, outputDir: output, id, date: '2026-02-31', state }), /日期/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('legacy vertical Shorts cover remains required and hashed, excluded from the native Maitian handoff', async () => {
  await mkdir(area, { recursive: true });
  const root = await mkdtemp(join(area, 'life-delivery-test-'));
  try {
    const id = 'shorts-cover-topic', outputDir = join(root, 'output');
    const assembled = await assembly(root, id, true);
    const input = { assembled, outputDir, id, date, state, verticalCover: true } as const;
    await assert.rejects(exportLifeDelivery(input), /完整元数据/);
    await writeFile(join(assembled, 'shorts-cover.jpg'), 'fixture vertical cover');
    const dir = await exportLifeDelivery(input);
    const delivery = await verifyLifeDelivery(outputDir, id, state);
    assert.equal(Object.keys(delivery.hashes).length, 15);
    assert.equal(delivery.paths['shorts-cover.jpg'], `${id}-YouTube-Shorts竖封面.jpg`);
    const handoff = join(root, 'handoff');
    await materializeLifeDelivery(delivery, handoff);
    assert.equal((await lifeInventory(handoff))['shorts-cover.jpg'], undefined);
    await writeFile(join(dir, delivery.paths['shorts-cover.jpg']!), 'tampered cover');
    await assert.rejects(verifyLifeDelivery(outputDir, id, state), /哈希发生改动/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
