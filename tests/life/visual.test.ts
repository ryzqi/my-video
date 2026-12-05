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
