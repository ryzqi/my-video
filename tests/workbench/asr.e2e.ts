import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { runLocal } from '../../packages/workbench-core/src/process.ts';
import { transcribeLocal } from '../../packages/workbench-core/src/asr.ts';
import { inside, loadRuntimeConfig, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { analyzeTranscript } from '../../packages/workbench-core/src/domain.ts';

// 显式传入项目内获授权的中文视频。只保留验收统计，不复制原片、文稿或视频帧。
const config = loadRuntimeConfig(process.cwd());
const input = process.argv[2];
if (!input) throw new Error('请提供项目内含清晰中文语音、长于 3 秒的视频路径。');
const firstMinute = process.argv[3] === '--first-minute';
if (process.argv.length > (firstMinute ? 4 : 3)) throw new Error('可选参数仅接受 --first-minute。');
const source = inside(config.rootDir, input);
async function measure() {
  if (!firstMinute) return transcribeLocal(config, source);
  // 固定一分钟样本，截取在计时前完成。只支持本地 MP4，不跟随播放列表。
  const temporary = localDirectory(config.rootDir, '.scratch/workbench/asr-minute-' + randomUUID());
  const clip = join(temporary, 'first-minute.mp4');
  try {
    const made = await runLocal(config.rootDir, config.ffmpeg, [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2',
      '-i', source, '-map', '0:V:0', '-map', '0:a:0', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '17',
      '-c:a', 'aac', '-b:a', '160k', '-n', clip,
    ]);
    assert.equal(made.code, 0, made.stderr);
    return await transcribeLocal(config, clip);
  } finally {
    rmSync(clip, { force: true });
    rmdirSync(temporary);
  }
}
const result = await measure();
try {
  if (firstMinute) assert.equal(result.durationSeconds, 60, '请提供至少一分钟的完整中文视频。');
  assert.ok(result.durationSeconds > 3 && result.segments.some(s => /\p{Script=Han}/u.test(s.text)), '未检出中文语音');
  assert.ok(result.segments.every(s => s.timing === 'segment' && (s.endMs <= 3000 || s.startMs >= 3000)));
  const opening = analyzeTranscript(result.segments);
  assert.deepEqual(result.frames.map(path => basename(path)), ['0s.webp', '1s.webp', '2.5s.webp']);
  for (const path of result.frames) {
    const bytes = readFileSync(inside(config.rootDir, path));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
  }
  const report = {
    command: 'node tests/workbench/asr.e2e.ts', rootDir: config.rootDir, input: source,
    args: process.argv.slice(2), firstMinute, underThreeSeconds: result.durationSeconds === 60 ? result.wallSeconds < 3 : null,
    engine: result.engine, durationSeconds: result.durationSeconds, wallSeconds: result.wallSeconds,
    segments: result.segments.length, first3sChars: opening.first3sChars, frames: result.frames.length,
    emotionSegments: result.segments.filter(s => s.emotion).length, eventSegments: result.segments.filter(s => s.events?.length).length,
    emotions: [...new Set(result.segments.map(s => s.emotion).filter(Boolean))], events: [...new Set(result.segments.flatMap(s => s.events ?? []))],
    timingNote: result.timingNote, measuredAt: new Date().toISOString(),
  };
  const artifact = join(localDirectory(config.rootDir, '.workbench/verification'), `asr-${randomUUID()}.json`);
  writeFileSync(artifact, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log({ artifact, ...report });
} finally {
  if (result.frames.length) {
    const directory = dirname(result.frames[0]);
    assert.equal(dirname(directory), join(config.rootDir, '.workbench/evidence'));
    assert.match(basename(directory), /^asr-[a-f0-9-]{36}$/u);
    assert.deepEqual(readdirSync(directory).sort(), result.frames.map(path => basename(path)).sort());
    for (const path of result.frames) {
      assert.equal(inside(config.rootDir, path), path);
      assert.equal(dirname(path), directory);
      rmSync(path);
    }
    rmdirSync(directory);
  }
}
