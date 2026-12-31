import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { readdirSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { parseSenseVoiceResult } from '../../packages/workbench-core/src/asr.ts';
import { inside } from '../../packages/workbench-core/src/config.ts';
import { readJsonInput } from '../../packages/workbench-core/src/json-input.ts';
import { isRecord } from '../../packages/schema/src/guards.ts';
import type { TranscriptSegment } from '../../packages/schema/src/index.ts';

interface Wave { samples: Float32Array; sampleRate: number }
interface Stream { acceptWaveform(wave: Wave): void }
interface Sherpa {
  OfflineRecognizer: new (config: object) => { createStream(): Stream; decode(stream: Stream): void; getResult(stream: Stream): unknown };
  Vad: new (config: object, capacity: number) => { acceptWaveform(samples: Float32Array): void; flush(): void; isEmpty(): boolean; front(): { start: number; samples: Float32Array }; pop(): void };
  readWave(path: string): Wave;
}
export function splitAtOpeningBoundary(start: number, samples: Float32Array): { start: number; samples: Float32Array }[] {
  const boundary = 3 * 16000;
  if (start < boundary && start + samples.length > boundary) {
    const offset = boundary - start;
    return [{ start, samples: samples.subarray(0, offset) }, { start: boundary, samples: samples.subarray(offset) }];
  }
  return [{ start, samples }];
}
async function main(): Promise<void> {
  const request = await readJsonInput(process.stdin, 32_768, 'ASR 请求过大。');
  if (!isRecord(request) || typeof request.rootDir !== 'string' || (request.action !== 'initialize' && request.action !== 'transcribe')) throw new Error('ASR 请求无效。');
  const root = request.rootDir;
  const file = (value: unknown): string => { if (typeof value !== 'string') throw new Error('模型或音频路径无效。'); const path = inside(root, value); if (!statSync(path).isFile()) throw new Error('模型或音频不是文件。'); return path; };
  const model = file(request.model); const tokens = file(request.tokens); const vadModel = file(request.vad);
  const wav = request.action === 'transcribe' ? file(request.wav) : undefined;
  // 仅独立短进程加载 native；2.0.4 的 Vad 无 createStream/process API。
  const require = createRequire(import.meta.url);
  const addonPath = file(require.resolve('sherpa-onnx-node'));
  const packageInfo: unknown = require(file(require.resolve('sherpa-onnx-node/package.json')));
  if (!isRecord(packageInfo) || packageInfo.version !== '2.0.4') throw new Error('需要 sherpa-onnx-node 2.0.4。');
  const originalLog = console.log;
  console.log = (...args: unknown[]) => console.error(...args);
  try {
    const packageDirectory = dirname(addonPath);
    for (const name of readdirSync(packageDirectory).filter(name => /\.(?:js|json)$/u.test(name))) file(join(packageDirectory, name));
    const platform = process.platform === 'win32' ? 'win' : process.platform;
    const nativeDirectory = inside(root, join(packageDirectory, '..', `sherpa-onnx-${platform}-${process.arch}`));
    for (const name of readdirSync(nativeDirectory)) file(join(nativeDirectory, name));
    // 先加载已核验的本地平台 addon，禁止 loader 静默走项目外后备路径。
    require(file(join(nativeDirectory, 'sherpa-onnx.node')));
    const sherpa: Sherpa = require(addonPath);
    // 同一音频的识别回执一致；限制在 6 个逻辑核内，继续加线程在本机已无收益。
    const numThreads = Math.min(6, availableParallelism());
    const recognizer = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { senseVoice: { model, useInverseTextNormalization: 1 }, tokens, numThreads, provider: 'cpu', debug: 0 } });
    const vad = new sherpa.Vad({ sileroVad: { model: vadModel, threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.5, maxSpeechDuration: 5, windowSize: 512 }, sampleRate: 16000, numThreads: 1, provider: 'cpu', debug: false }, 60);
    const segments: TranscriptSegment[] = [];
    if (wav) {
      const wave = sherpa.readWave(wav);
      if (wave.sampleRate !== 16000 || !(wave.samples instanceof Float32Array) || wave.samples.length === 0 || wave.samples.length > 16000 * 3600) throw new Error('工作音频必须为不超过一小时的 16k 单声道 WAV。');
      const drain = () => {
        while (!vad.isEmpty()) {
          const segment = vad.front();
          // 实际音频在 3 秒采样点切段并分别识别，而不是按文字比例伪造首 3 秒。
          for (const part of splitAtOpeningBoundary(segment.start, segment.samples)) {
            const stream = recognizer.createStream();
            stream.acceptWaveform({ samples: part.samples, sampleRate: 16000 });
            recognizer.decode(stream);
            const result = parseSenseVoiceResult(recognizer.getResult(stream));
            if (result) segments.push({ startMs: Math.round(part.start / 16), endMs: Math.min(Math.round((part.start + part.samples.length) / 16), Math.ceil(wave.samples.length / 16)), ...result, timing: 'segment' });
          }
          vad.pop();
        }
      };
      for (let offset = 0; offset < wave.samples.length; offset += 3200) { vad.acceptWaveform(wave.samples.subarray(offset, offset + 3200)); drain(); }
      vad.flush(); drain();
    }
    process.stdout.write(JSON.stringify({ ok: true, segments }));
  } finally { console.log = originalLog; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'ASR 工作进程失败。'); process.exitCode = 1; });
}
