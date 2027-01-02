import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutUnits, prepareLifeScenes, wrap } from '../../src/life/media.ts';

test('一次列出全部超长分镜和断句上限，避免逐镜重写', () => {
  const long = { headline: '先找原图', narration: '需要拆成短句'.repeat(10) };
  assert.throws(() => prepareLifeScenes([long, long], 'zh-CN'), /分镜 1[^\n]*48[\s\S]*分镜 2[^\n]*48/);
});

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

test('双行字幕在放得下的停顿处换行，不拆开后半句的词', () => {
  for (const [left, right] of [
    ['Claude 个人账号改不了邮箱，', '别等丢了才处理。'],
    ['上传的原文件和生成的作品正文，', '得另外保存。'],
    ['先从旧邮箱里下载备份，', '再去核对有哪些聊天。'],
  ] as const) {
    assert.deepEqual(wrap(left + right, 17, layoutUnits, true), [left, right]);
  }
  const text = '注意，下一句要查看当前账户的全部订阅和扣费记录。';
  const lines = wrap(text, 17, layoutUnits, true);
  assert.equal(lines.join(''), text);
  assert.ok(lines.every(line => layoutUnits(line) <= 17));
});
