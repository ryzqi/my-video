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
    { headline: 'Before a free trial', detail: 'Check the renewal price and date.', narration: 'Start with the renewal date. Write it down before you sign up.',
      visual: {layout: 'compare', prop: 'calendar', labels: ['Trial', 'Renewal']} },
    { headline: 'Keep a record', detail: 'Save the terms with the date.', narration: 'Keep a copy of what the screen said.',
      visual: {layout: 'steps', prop: 'calendar', labels: ['Check', 'Save', 'Confirm']} },
  ],
  outputDir: join(temp, 'normal'),
  ...(process.env.FFMPEG ? { ffmpeg: process.env.FFMPEG } : {}),
  ...(process.env.FFPROBE ? { ffprobe: process.env.FFPROBE } : {}),
  ttsExecutable: process.execPath,
  ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-fixture.mjs'), '{language}', '{textFile}', '{output}'],
};
try {
  const result = await renderLifeVideo(input);
  assert.deepEqual(result.motion, {renderer: 'continuous-hero-v1', matched: 1, handoffs: 0});
  assert.ok(result.durationSeconds > 3 && result.durationSeconds < 30);
  assert.ok((await stat(result.videoPath)).size > 10_000);
  const srt = await readFile(result.subtitlePath, 'utf8');
  assert.equal([...srt.matchAll(/ --> /gu)].length, 3);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> '));
  assert.ok(srt.includes('Start with the renewal date.'));
  assert.ok(srt.includes('Keep a copy'));
  const artworkAt = (seconds: number, frameIndex?: number): Buffer => {
    const frame = spawnSync(input.ffmpeg ?? 'ffmpeg', [
      '-v', 'error', ...(frameIndex === undefined ? ['-ss', String(seconds)] : []), '-i', result.videoPath, '-frames:v', '1', '-an',
      '-vf', (frameIndex === undefined ? '' : `select=eq(n\\,${frameIndex}),`) + 'crop=780:480:80:570,scale=78:48,format=gray', '-threads', '1', '-f', 'rawvideo', '-',
    ]);
    assert.equal(frame.status, 0, frame.stderr.toString());
    assert.equal(frame.stdout.length, 78 * 48);
    return frame.stdout;
  };
  const start = artworkAt(0), settled = artworkAt(.90);
  const delta = (a: Buffer, b: Buffer) => a.reduce((total, channel, i) => total + Math.abs(channel - b[i]!), 0) / a.length;
  assert.ok(delta(start, settled) > 2, 'central artwork must actually move within one cue');
  const end = srt.match(/--> 00:00:(\d+),(\d+)/u);
  assert.ok(end);
  const cueBoundary = Number(end[1]) + Number(end[2]) / 1000;
  assert.ok(delta(artworkAt(cueBoundary - .1), artworkAt(cueBoundary + .1)) < 1.5,
    'one scene must not replay its entrance when narration moves to its next cue');
  const match = [...srt.matchAll(/--> 00:00:(\d+),(\d+)/gu)][1]!;
  const shotBoundary = Number(match[1]) + Number(match[2]) / 1000;
  const cut = Math.round(shotBoundary * 30);
  const before = artworkAt(0, cut - 1);
  const after = artworkAt(0, cut);
  const nextPose = artworkAt(shotBoundary + .68);
  // Left option (the shared hero) must still occupy the same pixels at the cut,
  // then move into the checklist on the right. Cropping isolates that identity from new graphics.
  const left = (pixels: Buffer) => Buffer.concat(Array.from({length: 29}, (_, y) =>
    pixels.subarray((y + 6) * 78 + 4, (y + 6) * 78 + 30)));
  const crossing = delta(left(before), left(after));
  assert.ok(crossing < 5, `matching hero jumps at the shot boundary: ${crossing.toFixed(2)}`);
  assert.ok(delta(left(before), left(nextPose)) > 6, 'matching hero never changes pose');
  await assert.rejects(() => renderLifeVideo({ ...input, scenes: [
    {headline: 'Invalid comparison', narration: 'A valid narration.', visual: {layout:'compare',prop:'book',labels:['one']}},
  ] }), /视觉标签/);
  const batchInput: LifeMediaInput = { ...input,
    scenes: [input.scenes[0]!, {...input.scenes[1]!, visual: {layout:'steps', prop:'phone', labels:['Check','Save','Confirm']}}],
    outputDir: join(temp, 'batch'),
    ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-batch-fixture.mjs'), '{jobFile}'] };
  const batch = await renderLifeVideo(batchInput);
  assert.deepEqual(batch.motion, {renderer: 'continuous-hero-v1', matched: 0, handoffs: 1});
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
    ['douyin', '1440x1080'], ['xiaohongshu', '1080x1440'], ['youtube', '1920x1080'], ['youtubeShorts', '1080x1920'],
  ] as const) {
    const path = covers[platform];
    assert.ok(path, platform);
    const image = spawnSync(input.ffprobe ?? 'ffprobe', [
      '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', path,
    ], { encoding: 'utf8' });
    assert.equal(image.status, 0, image.stderr);
    assert.equal(image.stdout.trim(), expected);
    assert.ok(path.endsWith(platform === 'youtube' || platform === 'youtubeShorts' ? '.jpg' : '.png'));
  }
  await assert.rejects(() => renderLifeCovers({ ...coverInput, language: 'zh-CN', headline: '测试', platforms: ['youtube'] }), /语言不匹配/);
  process.env.LIFE_TEST_SILENCE = '1';
  const silentDir = join(temp, 'silent');
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: silentDir }), /静音/);
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'batch-silent') }), /静音/);
  await assert.rejects(() => stat(join(silentDir, 'video.mp4')), /ENOENT/);
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: '..' }), /项目目录内/);
  console.log('English speech, MP4/SRT, scene motion + cue and shot continuity, four cover formats, silent-input rejection and project path boundary passed.');
} finally {
  delete process.env.LIFE_TEST_SILENCE;
  delete process.env.LIFE_TEST_MISSING;
  if (process.env.LIFE_TEST_KEEP === '1') console.log(temp);
  else await rm(temp, { recursive: true, force: true });
}
