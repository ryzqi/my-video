import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { TranscriptSegment, WorkbenchSettings } from '../../schema/src/index.ts';
import { isRecord } from '../../schema/src/guards.ts';
import { inside, localDirectory, SENSEVOICE_DIRECTORY, type RuntimeConfig } from './config.ts';
import { runLocal } from './process.ts';

const ENGINE = 'SenseVoice int8 + Silero VAD (CPU, sherpa-onnx-node 2.0.4)';
const TIMING_NOTE = '时间来自 Silero VAD 语音段，跨 3 秒时按音频切分，不是逐字对齐；情绪和声音事件仅保留 SenseVoice 返回的可辨认段级标签，缺失不补。';
const EMOTIONS = new Set(['NEUTRAL', 'HAPPY', 'SAD', 'ANGRY', 'FEARFUL', 'DISGUSTED', 'SURPRISED']);
const EVENTS = new Set(['Speech', 'BGM', 'Applause', 'Laughter', 'Cry', 'Sneeze', 'Breath', 'Cough']);
function senseVoiceLabel(value: unknown, labels: Set<string>): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error('SenseVoice 标签类型无效。');
  const label = value.trim().replace(/^<\|([^|]+)\|>$/u, '$1');
  return labels.has(label) ? label : undefined;
}
export function parseSenseVoiceResult(result: unknown): Pick<TranscriptSegment, 'text' | 'emotion' | 'events'> | undefined {
  if (!isRecord(result) || typeof result.text !== 'string') throw new Error('SenseVoice 识别结果无效。');
  const text = result.text.replace(/<\|[^|]*\|>/gu, '').trim();
  const emotion = senseVoiceLabel(result.emotion, EMOTIONS);
  const event = senseVoiceLabel(result.event, EVENTS);
  if (!text) return undefined;
  return { text, ...(emotion && { emotion }), ...(event && { events: [event] }) };
}
export function parseAsrSegments(value: unknown, durationSeconds: number): TranscriptSegment[] {
  if (!Array.isArray(value)) throw new Error('ASR 分段回执无效。');
  const durationMs = Math.ceil(durationSeconds * 1000);
  let previousEnd = 0;
  return value.map((s: unknown) => {
    if (!isRecord(s)) throw new Error('ASR 分段回执无效。');
    const { startMs, endMs, text, timing, emotion, events } = s;
    if (typeof startMs !== 'number' || !Number.isSafeInteger(startMs) || typeof endMs !== 'number' || !Number.isSafeInteger(endMs)
      || startMs < previousEnd || startMs >= durationMs || endMs <= startMs || endMs > durationMs + 100 || (startMs < 3000 && endMs > 3000)
      || typeof text !== 'string' || !text.trim() || /<\|[^|]*\|>/u.test(text) || timing !== 'segment') throw new Error('ASR 分段边界或文字无效。');
    if (emotion !== undefined && (typeof emotion !== 'string' || !EMOTIONS.has(emotion))) throw new Error('ASR 情绪标签无效。');
    if (events !== undefined && (!Array.isArray(events) || events.length !== 1 || typeof events[0] !== 'string' || !EVENTS.has(events[0]))) throw new Error('ASR 声音事件无效。');
    previousEnd = Math.min(endMs, durationMs);
    return { startMs, endMs: previousEnd, text, timing, ...(emotion && { emotion }), ...(events && { events }) };
  });
}
const MAX_SECONDS = 3600;
// 排除 HLS/concat/播放列表，避免本地清单转而读取外部媒体或网络。
const INPUT_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,flac,ogg,aac,avi';
function file(root: string, path: string): string {
  const target = inside(root, path);
  if (!statSync(target).isFile()) throw new Error('本地路径必须是普通文件。');
  return target;
}
function models(config: RuntimeConfig, profile: WorkbenchSettings['asrProfile']) {
  if (profile !== 'sensevoice') throw new Error(`Blocked: ${profile} 尚未安装或接通模型；不会冒充 SenseVoice 结果。`);
  try {
    const base = join(config.rootDir, '.tools/models');
    return { model: file(config.rootDir, join(base, SENSEVOICE_DIRECTORY, 'model.int8.onnx')), tokens: file(config.rootDir, join(base, SENSEVOICE_DIRECTORY, 'tokens.txt')), vad: file(config.rootDir, join(base, 'silero_vad.onnx')) };
  } catch { throw new Error('Blocked: SenseVoice / Silero 模型缺失或路径不安全，请运行 npm run workbench:setup -- models。'); }
}
async function worker(config: RuntimeConfig, request: object): Promise<unknown> {
  const node = file(config.rootDir, join(config.rootDir, '.tools/node/node.exe'));
  const script = file(config.rootDir, join(config.rootDir, 'scripts/workbench/asr-worker.ts'));
  // native 及其可选平台包必须留在项目内，实际加载只发生在短进程。
  file(config.rootDir, join(config.rootDir, 'node_modules/sherpa-onnx-node/sherpa-onnx.js'));
  const result = await runLocal(config.rootDir, node, [script], { input: JSON.stringify({ rootDir: config.rootDir, ...request }), timeoutMs: 30 * 60_000, maxOutputBytes: 8_000_000 });
  if (result.code !== 0) throw new Error(`ASR 短进程失败：${result.stderr.slice(-2000)}`);
  const value: unknown = JSON.parse(result.stdout);
  if (!isRecord(value) || value.ok !== true) throw new Error('ASR 短进程回执无效。');
  return value;
}
export async function initializeAsr(config: RuntimeConfig, profile: WorkbenchSettings['asrProfile']): Promise<unknown> {
  const paths = models(config, profile);
  await worker(config, { action: 'initialize', ...paths });
  return { profile, engine: ENGINE, initialized: true, resident: false, timingNote: TIMING_NOTE };
}
export async function transcribeLocal(config: RuntimeConfig, path: string, caseId?: string): Promise<{ caseId?: string; engine: string; segments: TranscriptSegment[]; frames: string[]; durationSeconds: number; wallSeconds: number; timingNote: string }> {
  const started = performance.now();
  if (typeof path !== 'string' || !path.trim() || path.includes('\0') || /^[a-z]+:\/\//iu.test(path)) throw new Error('只接受项目内已获授权的本地媒体路径。');
  if (caseId !== undefined && (typeof caseId !== 'string' || !caseId.trim() || caseId.length > 200)) throw new Error('caseId 无效。');
  const media = file(config.rootDir, path);
  const paths = models(config, config.asrProfile);
  const ffprobe = file(config.rootDir, config.ffprobe); const ffmpeg = file(config.rootDir, config.ffmpeg);
  const probe = await runLocal(config.rootDir, ffprobe, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', INPUT_FORMATS, '-show_format', '-show_streams', '-of', 'json', media], { timeoutMs: 30_000 });
  if (probe.code !== 0) throw new Error('FFprobe 无法读取本地媒体。');
  const metadata: unknown = JSON.parse(probe.stdout);
  if (!isRecord(metadata) || !isRecord(metadata.format) || !Array.isArray(metadata.streams)) throw new Error('媒体元数据无效。');
  const durationSeconds = Number(metadata.format.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > MAX_SECONDS) throw new Error('媒体时长必须在 0 到 3600 秒之间。');
  if (!metadata.streams.some(s => isRecord(s) && s.codec_type === 'audio')) throw new Error('媒体没有音轨。');
  const hasVideo = metadata.streams.some(s => isRecord(s) && s.codec_type === 'video' && !(isRecord(s.disposition) && s.disposition.attached_pic === 1));
  const temporary = localDirectory(config.rootDir, `.scratch/workbench/asr-${randomUUID()}`);
  let evidence: string | undefined; let keepEvidence = false;
  try {
    const wav = join(temporary, 'audio.wav');
    // WAV 不保留起始时间戳；先按媒体零点补静音，再交给 VAD 和首 3 秒切分。
    const extracted = await runLocal(config.rootDir, ffmpeg, ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', INPUT_FORMATS, '-i', media, '-map', '0:a:0', '-vn', '-t', String(MAX_SECONDS), '-af', 'aresample=first_pts=0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-n', wav], { timeoutMs: 300_000 });
    if (extracted.code !== 0) throw new Error('FFmpeg 音轨提取失败。');
    let reply: unknown;
    try { reply = await worker(config, { action: 'transcribe', wav: file(config.rootDir, wav), ...paths }); }
    finally { rmSync(inside(config.rootDir, wav), { force: true }); }
    if (!isRecord(reply)) throw new Error('ASR 分段回执无效。');
    const segments = parseAsrSegments(reply.segments, durationSeconds);
    const frames: string[] = [];
    if (hasVideo) {
      evidence = localDirectory(config.rootDir, `.workbench/evidence/asr-${randomUUID()}`);
      const seconds = [0, 1, 2.5].filter(s => s < durationSeconds);
      const folder = evidence;
      const targets = seconds.map(second => join(folder, `${second}s.webp`));
      // 共用输入解码器，每个输出独立定位；避免开启三个 FFmpeg 进程并重复解码开头。
      const outputs = targets.flatMap((frame, index) => ['-ss', String(seconds[index]), '-map', '0:V:0', '-frames:v', '1', '-an', '-c:v', 'libwebp', frame]);
      const result = await runLocal(config.rootDir, ffmpeg, ['-nostdin', '-v', 'error', '-n', '-xerror', '-protocol_whitelist', 'file,pipe', '-format_whitelist', INPUT_FORMATS, '-i', media, ...outputs], { timeoutMs: 60_000 });
      if (result.code !== 0) throw new Error('FFmpeg 视频帧提取失败。');
      for (const frame of targets) {
        // 音轨可能长于视频轨；正常到达视频末尾时 FFmpeg 可能只留下空文件。
        const output = statSync(frame, { throwIfNoEntry: false });
        if (!output) continue;
        file(config.rootDir, frame);
        if (!output.size) { rmSync(frame); continue; }
        frames.push(frame);
      }
    }
    keepEvidence = frames.length > 0;
    return { caseId, engine: ENGINE, segments, frames, durationSeconds, wallSeconds: (performance.now() - started) / 1000, timingNote: TIMING_NOTE };
  } finally {
    rmSync(inside(config.rootDir, temporary), { recursive: true, force: true });
    if (!keepEvidence && evidence) rmSync(inside(config.rootDir, evidence), { recursive: true, force: true });
  }
}
