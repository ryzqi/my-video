import { after, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { transcribeLocal, initializeAsr, parseSenseVoiceResult, parseAsrSegments } from '../../packages/workbench-core/src/asr.ts';
import { loadRuntimeConfig, localDirectory, SENSEVOICE_DIRECTORY, type RuntimeConfig } from '../../packages/workbench-core/src/config.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';
import { installSenseVoice } from '../../scripts/workbench/models.ts';

const scratch = localDirectory(process.cwd(), '.scratch/workbench');
const roots: string[] = [];
function root(): string { const path = mkdtempSync(join(scratch, 'asr-test-')); roots.push(path); return path; }
after(() => { for (const path of roots) rmSync(path, { recursive: true, force: true }); });
function config(path: string): RuntimeConfig {
  return loadRuntimeConfig(path);
}
function modelFixture(path: string): void {
  const directory = join(path, '.tools/models', SENSEVOICE_DIRECTORY); mkdirSync(directory, { recursive: true });
  // 仅验证路径/缓存分支；这些字节不是 ONNX，绝不算实际 ASR 验收。
  writeFileSync(join(directory, 'model.int8.onnx'), 'not-an-onnx-test-fixture');
  writeFileSync(join(directory, 'tokens.txt'), 'fixture');
  writeFileSync(join(path, '.tools/models/silero_vad.onnx'), 'not-an-onnx-test-fixture');
}
test('asr: 只采信 SenseVoice 独立字段，去掉控制标记且不引入逐字时间', () => {
  assert.deepEqual(parseSenseVoiceResult({ text: '<|zh|><|SAD|><|Speech|> 你好 ', emotion: '<|HAPPY|>', event: '<|Laughter|>', timestamps: [0.1] }),
    { text: '你好', emotion: 'HAPPY', events: ['Laughter'] });
  assert.deepEqual(parseSenseVoiceResult({ text: '音乐', event: 'BGM' }), { text: '音乐', events: ['BGM'] });
  assert.deepEqual(parseSenseVoiceResult({ text: '你好', emotion: 'NEUTRAL', event: 'Speech' }), { text: '你好', emotion: 'NEUTRAL', events: ['Speech'] });
  assert.deepEqual(parseSenseVoiceResult({ text: '<|HAPPY|><|BGM|>我好开心，听到笑声了' }), { text: '我好开心，听到笑声了' });
  for (const label of ['', ' ', '<|EMO_UNKNOWN|>', 'unknown', 'HAPPY|BGM', '<|zh|>']) {
    assert.deepEqual(parseSenseVoiceResult({ text: '你好', emotion: label, event: label }), { text: '你好' });
  }
  assert.equal(parseSenseVoiceResult({ text: '<|zh|>  ', event: 'BGM' }), undefined);
  for (const result of [null, {}, { text: 1 }, { text: '你好', event: ['BGM'] }, { text: '你好', emotion: false }]) {
    assert.throws(() => parseSenseVoiceResult(result), /SenseVoice/u);
  }
});
test('asr: 回执保留独立段标签和无标注段，拒绝非法标签、逐字或跨 3 秒边界', () => {
  const first = { startMs: 100, endMs: 3000, text: '第一段', timing: 'segment', emotion: 'SAD', events: ['Speech'] };
  const next = { startMs: 3000, endMs: 4000, text: '第二段', timing: 'segment' };
  assert.deepEqual(parseAsrSegments([first, next], 4), [first, next]);
  assert.deepEqual(parseAsrSegments([], 4), []);
  for (const invalid of [null, [first, first], ...[
    { emotion: 1 }, { emotion: '自定义' }, { events: 'Speech' }, { events: ['BGM', 'Speech'] }, { events: [null] }, { events: ['HAPPY'] },
    { timing: 'word' }, { text: ' ' }, { text: '<|BGM|>你好' }, { startMs: 3000 }, { endMs: 3001 }, { startMs: 4001, endMs: 4010 }
  ].map(patch => [{ ...first, ...patch }])]) assert.throws(() => parseAsrSegments(invalid, 4), /ASR/u);
});
function mediaFixture(): RuntimeConfig {
  const directory = root();
  const project = resolve(import.meta.dirname, '../..');
  modelFixture(directory);
  // 真实 FFmpeg 和 FFprobe，仅隔离模型推理。
  for (const path of ['.tools/node', '.tools/ffmpeg', 'scripts/workbench', 'node_modules/sherpa-onnx-node']) mkdirSync(join(directory, path), { recursive: true });
  copyFileSync(process.execPath, join(directory, '.tools/node/node.exe'));
  for (const name of ['ffmpeg.exe', 'ffprobe.exe']) copyFileSync(join(project, '.tools/ffmpeg', name), join(directory, '.tools/ffmpeg', name));
  writeFileSync(join(directory, 'node_modules/sherpa-onnx-node/sherpa-onnx.js'), '');
  return config(directory);
}
test('asr: 送入识别和首 3 秒切分的 WAV 保留首音轨相对视频的起始偏移', async () => {
  const runtime = mediaFixture(); const directory = runtime.rootDir;
  // 截取 worker 实际收到的 WAV，不用模拟的分段时间判断偏移。
  writeFileSync(join(directory, 'scripts/workbench/asr-worker.ts'), `
    import { copyFileSync } from 'node:fs';
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    copyFileSync(JSON.parse(input).wav, 'received.wav');
    process.stdout.write(JSON.stringify({ ok: true, segments: [] }));
  `);
  for (const offset of [0, 4]) {
    const media = join(directory, `offset-${offset}.mkv`);
    const made = await runLocal(directory, runtime.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=5',
      '-itsoffset', String(offset), '-f', 'lavfi', '-i', 'sine=sample_rate=16000:d=1', '-c:v', 'mpeg4', '-c:a', 'flac', '-n', media]);
    assert.equal(made.code, 0, made.stderr);
    await transcribeLocal(runtime, media);
    const wav = readFileSync(join(directory, 'received.wav'));
    const data = wav.indexOf('data'); assert.ok(data > 0);
    const pcm = wav.subarray(data + 8);
    const start = offset * 16000 * 2;
    assert.equal(pcm.length, start + 16000 * 2);
    assert.ok(pcm.subarray(0, start).every(byte => byte === 0));
    assert.ok(pcm.subarray(start, start + 320).some(byte => byte !== 0));
  }
});
test('asr: 短视频轨只保留实际抽到的帧，不截断音频回执；损坏视频仍失败', async () => {
  const runtime = mediaFixture(); const directory = runtime.rootDir;
  const segments = [{ startMs: 3000, endMs: 3900, text: '音频还在继续', timing: 'segment' }];
  writeFileSync(join(directory, 'scripts/workbench/asr-worker.ts'), `process.stdin.resume(); process.stdout.write(${JSON.stringify(JSON.stringify({ ok: true, segments }))});`);
  const media = join(directory, 'short.mp4'); const corrupt = join(directory, 'corrupt.mp4');
  const made = await runLocal(directory, runtime.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=1.2', '-f', 'lavfi', '-i', 'sine=d=4', '-c:v', 'mpeg4', '-c:a', 'aac', '-n', media]);
  assert.equal(made.code, 0, made.stderr);
  const result = await transcribeLocal(runtime, media);
  assert.deepEqual(result.segments, segments);
  const evidence = join(directory, '.workbench/evidence');
  const folders = readdirSync(evidence); assert.equal(folders.length, 1);
  const folder = join(evidence, folders[0]);
  assert.deepEqual(readdirSync(folder).sort(), ['0s.webp', '1s.webp']);
  assert.deepEqual(result.frames, [join(folder, '0s.webp'), join(folder, '1s.webp')]);
  // 不接受三个文件名不同却截到同一帧。用恒定纯色段覆盖 0 / 1 / 2.5 秒。
  const colors = join(directory, 'colors.mp4');
  const colored = await runLocal(directory, runtime.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i',
    'color=red:s=64x64:d=0.8[r];color=green:s=64x64:d=1.2[g];color=blue:s=64x64:d=2[b];[r][g][b]concat=n=3:v=1:a=0',
    '-f', 'lavfi', '-i', 'sine=d=4', '-c:v', 'mpeg4', '-c:a', 'aac', '-n', colors]);
  assert.equal(colored.code, 0, colored.stderr);
  const full = await transcribeLocal(runtime, colors);
  assert.equal(full.frames.length, 3);
  for (const [index, frame] of full.frames.entries()) {
    const pixel = await runLocal(directory, runtime.ffmpeg, ['-v', 'error', '-i', frame, '-vf', 'scale=1:1,format=rgb24', '-f', 'framecrc', '-']);
    assert.equal(pixel.code, 0, pixel.stderr);
    const checksum = /0x([0-9a-f]{8})/u.exec(pixel.stdout)?.[1];
    assert.ok(checksum);
    // Adler-32 对三个字节的权重依次为 3、2、1，最大分量对应基本色。
    const value = Number.parseInt(checksum, 16);
    assert.equal(Math.round((value >>> 16) / (value & 65535)), 3 - index);
  }
  const beforeFailure = readdirSync(evidence);
  const damaged = await runLocal(directory, runtime.ffmpeg, ['-v', 'error', '-i', media, '-c', 'copy', '-bsf:v', 'noise=amount=1', '-n', corrupt]);
  assert.equal(damaged.code, 0, damaged.stderr);
  await assert.rejects(transcribeLocal(runtime, corrupt), /FFmpeg.*视频帧/u);
  assert.deepEqual(readdirSync(evidence), beforeFailure);
});
test('asr: URL、空输入、NUL、项目外路径及目录均在执行前拒绝', async () => {
  const directory = root(); const other = root(); const media = join(other, 'authorized.wav'); writeFileSync(media, 'fixture');
  for (const path of ['', 'https://example.com/video.mp4', 'bad\0path', media, directory]) await assert.rejects(transcribeLocal(config(directory), path));
  assert.equal(existsSync(join(directory, '.scratch')), false);
});
test('asr: junction 指向其他目录时拒绝读取媒体和模型', async () => {
  const directory = root(); const other = root(); writeFileSync(join(other, 'media.wav'), 'fixture');
  symlinkSync(other, join(directory, 'escape'), 'junction');
  await assert.rejects(transcribeLocal(config(directory), join(directory, 'escape/media.wav')), /项目外/u);
  modelFixture(other); mkdirSync(join(directory, '.tools')); symlinkSync(join(other, '.tools/models'), join(directory, '.tools/models'), 'junction');
  await assert.rejects(initializeAsr(config(directory), 'sensevoice'), /Blocked/u);
});
test('asr: 未支持 profile、缺失模型和无效 caseId 明确阻断且无临时媒体', async () => {
  const directory = root(); const media = join(directory, 'input.wav'); writeFileSync(media, 'fixture');
  for (const profile of ['paraformer', 'whisper'] as const) await assert.rejects(initializeAsr(config(directory), profile), /Blocked/u);
  await assert.rejects(initializeAsr(config(directory), 'sensevoice'), /workbench:setup -- models/u);
  await assert.rejects(transcribeLocal(config(directory), media, ''), /caseId/u);
  await assert.rejects(transcribeLocal(config(directory), media, 'x'.repeat(201)), /caseId/u);
  assert.equal(existsSync(join(directory, '.scratch')), false);
});
test('asr: 已安装模型仍校验项目内工具，坏缓存不触发自动下载', async () => {
  const directory = root(); modelFixture(directory); const media = join(directory, 'input.wav'); writeFileSync(media, 'fixture');
  await assert.rejects(initializeAsr(config(directory), 'sensevoice'));
  await assert.rejects(transcribeLocal(config(directory), media));
  assert.equal(existsSync(join(directory, '.scratch')), false);
});
test('models: 仅已有文件的缓存分支；不下载、不声称模型已加载', async () => {
  const directory = root(); modelFixture(directory);
  assert.deepEqual(await installSenseVoice(directory), { installed: true, downloaded: false, modelDirectory: join(directory, '.tools/models', SENSEVOICE_DIRECTORY), vad: join(directory, '.tools/models/silero_vad.onnx') });
  assert.equal(existsSync(join(directory, '.scratch')), false);
  const incomplete = root(); mkdirSync(join(incomplete, '.tools/models', SENSEVOICE_DIRECTORY), { recursive: true });
  await assert.rejects(installSenseVoice(incomplete), /不完整模型目录/u);
});
test('models: 下载失败只清理自身锁和暂存，保留已有模型', async () => {
  const directory = root(); modelFixture(directory);
  rmSync(join(directory, '.tools/models/silero_vad.onnx'));
  const mocked = mock.method(globalThis, 'fetch', async () => { throw new Error('测试下载失败；没有网络请求'); });
  try {
    await assert.rejects(installSenseVoice(directory), /测试下载失败/u);
    assert.equal(existsSync(join(directory, '.tools/models/.sensevoice-install.lock')), false);
    assert.deepEqual(readdirSync(join(directory, '.scratch/workbench')), []);
    assert.equal(existsSync(join(directory, '.tools/models', SENSEVOICE_DIRECTORY, 'model.int8.onnx')), true);
  } finally { mocked.mock.restore(); }
});
test('asr-worker: 坏 JSON / 过大 stdin 在 native 加载前失败，短进程退出且清理自身任务目录', async () => {
  const directory = root(); const node = join(directory, 'node.exe'); copyFileSync(process.execPath, node);
  const script = resolve('scripts/workbench/asr-worker.ts');
  const before = process.listenerCount('exit');
  const invalidAction = await runLocal(directory, node, [script], { input: JSON.stringify({ action: ['initialize'], rootDir: directory }), timeoutMs: 10_000 });
  assert.notEqual(invalidAction.code, 0); assert.match(invalidAction.stderr, /ASR 请求无效/u);
  for (const input of ['{bad', JSON.stringify({ action: 'unknown', rootDir: directory }), 'x'.repeat(40_000)]) {
    const result = await runLocal(directory, node, [script], { input, timeoutMs: 10_000 });
    assert.notEqual(result.code, 0); assert.equal(result.stdout, ''); assert.ok(result.stderr.length > 0);
    assert.equal(process.listenerCount('exit'), before);
    assert.deepEqual(readdirSync(join(directory, '.scratch/workbench')), []);
  }
});
