import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { projectRoot } from '../../src/lib/fsx.ts';
import { renderLifeCovers, renderLifeVideo, lifeTtsMode, type LifeMediaInput } from '../../src/life/media.ts';

const area = join(projectRoot(), '.scratch');
await mkdir(area, { recursive: true });
const temp = await mkdtemp(join(area, 'life-media-test-'));
const input: LifeMediaInput = {
  language: 'en-US',
  scenes: [
    { headline: 'Before a free trial', detail: 'Check the renewal price and date.', narration: 'Start with the renewal date. Write it down before you sign up.' },
    { headline: 'Keep a record', detail: 'Save the terms with the date.', narration: 'Keep a copy of what the screen said.' },
  ],
  outputDir: join(temp, 'normal'),
  ...(process.env.FFMPEG ? { ffmpeg: process.env.FFMPEG } : {}),
  ...(process.env.FFPROBE ? { ffprobe: process.env.FFPROBE } : {}),
  ttsExecutable: process.execPath,
  ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-fixture.mjs'), '{language}', '{textFile}', '{output}'],
};
try {
  const result = await renderLifeVideo(input);
  assert.ok(result.durationSeconds > 3 && result.durationSeconds < 30);
  assert.ok((await stat(result.videoPath)).size > 10_000);
  const srt = await readFile(result.subtitlePath, 'utf8');
  assert.equal([...srt.matchAll(/ --> /gu)].length, 3);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> '));
  assert.ok(srt.includes('Start with the renewal date.'));
  assert.ok(srt.includes('Keep a copy'));
  const batchInput = { ...input, outputDir: join(temp, 'batch'),
    ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-batch-fixture.mjs'), '{jobFile}'] };
  const batch = await renderLifeVideo(batchInput);
  assert.ok(batch.durationSeconds > 3 && batch.durationSeconds < 30);
  assert.equal(await readFile(batch.subtitlePath, 'utf8'), srt);
  assert.equal(lifeTtsMode(['{jobFile}']), 'batch');
  assert.equal(lifeTtsMode(['{language}', '{textFile}', '{output}']), 'cue');
  for (const args of [['{jobFile}', '{output}'], ['{jobFile}', '{jobFile}'], ['{language}', '{output}']]) {
    assert.throws(() => lifeTtsMode(args), /TTS 参数/);
  }
  process.env.LIFE_TEST_MISSING = '1';
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'missing') }), /ENOENT/);
  delete process.env.LIFE_TEST_MISSING;
  const coverInput = { outputDir: join(temp, 'covers'), ...(input.ffmpeg ? { ffmpeg: input.ffmpeg } : {}) };
  const covers = {
    ...await renderLifeCovers({ ...coverInput, language: 'zh-CN', headline: '免费试用前先看续费日' }),
    ...await renderLifeCovers({ ...coverInput, language: 'en-US', headline: 'Before a Free Trial' }),
  };
  for (const [platform, expected] of [
    ['douyin', '1440x1080'], ['xiaohongshu', '1080x1440'], ['youtube', '1920x1080'],
  ] as const) {
    const path = covers[platform];
    assert.ok(path, platform);
    const image = spawnSync(input.ffprobe ?? 'ffprobe', [
      '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', path,
    ], { encoding: 'utf8' });
    assert.equal(image.status, 0, image.stderr);
    assert.equal(image.stdout.trim(), expected);
    assert.ok(path.endsWith(platform === 'youtube' ? '.jpg' : '.png'));
  }
  await assert.rejects(() => renderLifeCovers({ ...coverInput, language: 'zh-CN', headline: '测试', platforms: ['youtube'] }), /语言不匹配/);
  process.env.LIFE_TEST_SILENCE = '1';
  const silentDir = join(temp, 'silent');
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: silentDir }), /静音/);
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'batch-silent') }), /静音/);
  await assert.rejects(() => stat(join(silentDir, 'video.mp4')), /ENOENT/);
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: '..' }), /项目目录内/);
  console.log('English speech, bilingual-renderer English MP4/SRT, three cover formats, silent-input rejection and project path boundary passed.');
} finally {
  delete process.env.LIFE_TEST_SILENCE;
  delete process.env.LIFE_TEST_MISSING;
  await rm(temp, { recursive: true, force: true });
}
