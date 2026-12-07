import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LIFE_VISUAL_PROPS } from '../../src/life/editorial.ts';
import { LIFE_PROPS, lifePaletteFor, prepareCoverArt, prepareMotion } from '../../src/life/motion.ts';

test('AI props are distinct illustrations with supported explain focus and shared palette lookup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ai-practice-art-'));
  try {
    assert.equal(LIFE_VISUAL_PROPS, LIFE_PROPS);
    const hashes = new Set<string>();
    for (const prop of ['screen', 'document', 'photo'] as const) {
      const cover = join(dir, `${prop}.pam`);
      const palette = lifePaletteFor(prop);
      await prepareCoverArt(cover, prop, palette);
      const data = await readFile(cover);
      assert.match(data.subarray(0, 90).toString(), /WIDTH 344\nHEIGHT 344/);
      hashes.add(createHash('sha256').update(data).digest('hex'));
      const motion = await prepareMotion(dir, prop, {layout:'explain', prop, labels:['只看这一项']}, palette, 'stub-bg.pam');
      assert.equal(motion.prop, prop);
      assert.equal(motion.labelSlots.length >= 1, true);
      assert.ok(motion.layers.some(x => x.file.endsWith('-focus.pam')));
    }
    assert.equal(hashes.size, 3);
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
});

test('verified picture comparisons require paired hashes and bounded still pixels; embedded text does not reach the decoder', async () => {
  const {crc32, deflateSync} = await import('node:zlib');
  const {mkdir, writeFile, symlink} = await import('node:fs/promises');
  const {parseLifePanels} = await import('../../src/life/visual-contract.ts');
  const {inspectLifePng, prepareProofImages} = await import('../../src/life/proof-images.ts');
  const root = await mkdtemp(join(tmpdir(), 'proof-crops-'));
  const sourceDir = join(root, 'input/life/visuals'), work = join(root, 'work');
  await mkdir(sourceDir, {recursive:true}); await mkdir(work);
  const chunk = (type: string, bytes: Buffer) => {
    const fields = Buffer.concat([Buffer.from(type), bytes]), frame = Buffer.alloc(12 + bytes.length);
    frame.writeUInt32BE(bytes.length); fields.copy(frame, 4); frame.writeUInt32BE(crc32(fields), frame.length - 4);
    return frame;
  };
  const make = (width: number, gray: number, animation = false) => {
    const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(1, 4); head[8] = 8;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR', head),
      chunk('tEXt', Buffer.from('author\x00discard me')), ...(animation ? [chunk('acTL', Buffer.alloc(8))] : []),
      chunk('IDAT', deflateSync(Buffer.from([0, ...Array(Math.min(width, 4097)).fill(gray)]))), chunk('IEND', Buffer.alloc(0))]);
  };
  const register = async (w: number, gray: number) => {
    const bytes = make(w, gray), sha = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(sourceDir, `${sha}.png`), bytes);
    return sha;
  };
  const panel = (hash?: string) => ({title:'原图',lines:['核对数字'], ...(hash ? {image_sha256: hash} : {})});
  const calls: string[][] = [];
  const run = async (name: string, hashes: string[]) => {
    const scratch = join(work, name); await mkdir(scratch);
    return prepareProofImages(scratch, [{layout:'compare',prop:'photo',panels:hashes.map(panel)}], 'ffmpeg',
      async (_, args) => {calls.push(args); return '';}, root);
  };
  try {
    const a = await register(2, 38), b = await register(2, 86), c = await register(4, 117);
    assert.ok(!inspectLifePng(make(2,38)).clean.includes('discard me'), 'strip author/location/text before handing bytes to codec');
    assert.throws(() => inspectLifePng(make(4097,0)), /尺寸上限/);
    assert.throws(() => inspectLifePng(make(2,0,true)), /动画/);
    const corrupted = make(2,87); corrupted[corrupted.length - 1]! ^= 1;
    assert.throws(() => inspectLifePng(corrupted), /校验/);
    assert.throws(() => parseLifePanels([panel(a),panel()], 'compare'), /两侧/);
    assert.throws(() => parseLifePanels([panel('../../private.png')], 'moment'), /SHA-256/);
    assert.equal((await run('regular', [a,b])).size, 2);
    assert.equal(calls.length, 2);
    assert.equal((await run('repeat', [a,a])).size, 1);
    await assert.rejects(run('mismatch-dims', [a,c]), /同像素尺寸/);
    await assert.rejects(run('missing', ['d'.repeat(64), a]), /缺少 input\/life\/visuals/);
    await writeFile(join(sourceDir, a+'.png'), make(2,0));
    await assert.rejects(run('changed', [a,b]), /SHA-256 不符/);
    if (process.platform !== 'win32') {
      const alias = 'e'.repeat(64);
      await symlink(join(sourceDir, b+'.png'), join(sourceDir, alias+'.png'));
      await assert.rejects(run('link', [alias,b]), /不能使用链接/);
    }
    const withCrops = await prepareMotion(work, 'opening', {layout:'compare',prop:'photo',labels:['缩图','原图'],
      panels:[{...panel(a),focus:0},{...panel(b),focus:0}]}, lifePaletteFor('photo'), 'backdrop.pam', true,
      new Map([[`${a}-296x204`,'a.pam'],[`${b}-296x204`,'b.pam']]));
    assert.deepEqual(withCrops.layers.filter(x => x.file==='a.pam'||x.file==='b.pam').map(x => [x.x,x.y,x.beat]), [[148,628,undefined],[540,628,undefined]]);
    assert.ok(withCrops.textSlots.every(x => x.beat === undefined), 'both conditions visible without speech on the opening frame');
  } finally { await rm(root,{recursive:true,force:true}); }
});
