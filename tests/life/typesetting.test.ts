import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutUnits, prepareLifeScenes, wrap } from '../../src/life/media.ts';

test('Chinese punctuation stays with its word, within the same layout budget', () => {
  const text = '要复制图里的字，先把清晰原图找出来。';
  const lines = wrap(text, 17, layoutUnits, true);
  assert.equal(lines.join(''), text);
  assert.ok(lines.every(line => layoutUnits(line) <= 17));
  assert.match(lines.at(-1)!, /来。$/u);
  assert.ok(lines.every(line => !/^[，。！？]/u.test(line)));
  assert.deepEqual(wrap('一二三四五，六七', 5, layoutUnits, true), ['一二三四', '五，六七']);

  const [scene] = prepareLifeScenes([{ narration: text, headline: '先找原图，再识字' }], 'zh-CN');
  assert.deepEqual(scene!.cues, [text], 'do not rewrite narration for subtitle wrapping');
  assert.deepEqual(scene!.captionLines, [lines]);
});
