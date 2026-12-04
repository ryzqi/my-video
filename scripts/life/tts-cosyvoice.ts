#!/usr/bin/env node
/** Trusted local batch adapter for the existing, pinned CosyVoice3 engine. */
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectRoot } from '../../src/lib/fsx.ts';
import { runPythonScript } from '../../src/lib/python.ts';

const root = await realpath(projectRoot());
function below(base: string, target: string): boolean {
  const r = relative(base, target);
  return !!r && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r);
}
const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) throw new Error('用法：node scripts/life/tts-cosyvoice.ts <jobFile>');
const jobPath = await realpath(resolve(path));
if (!below(root, jobPath)) throw new Error('配音任务必须位于项目内');
const work = dirname(jobPath);
const raw: unknown = JSON.parse(await readFile(jobPath, 'utf8'));
if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('配音任务不是对象');
const job = raw as Record<string, unknown>;
if (job.schema_version !== '1.0.0' || (job.language !== 'zh-CN' && job.language !== 'en-US')
  || !Array.isArray(job.segments) || !job.segments.length || job.segments.length > 40) throw new Error('配音任务版本、语言或句子数量无效');
const ids = new Set<string>();
const outputs = new Set<string>();
const segments = job.segments.map((value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('配音句子不是对象');
  const s = value as Record<string, unknown>;
  if (typeof s.id !== 'string' || !/^s\d+-c\d+$/.test(s.id) || ids.has(s.id)
    || typeof s.text !== 'string' || !s.text.trim() || s.text.length > 500
    || typeof s.output !== 'string') throw new Error('配音句子字段缺失、重复或过长');
  const output = resolve(s.output);
  if (dirname(output) !== work || !output.endsWith('.wav') || outputs.has(output)) throw new Error('WAV 必须唯一且位于配音任务目录内');
  ids.add(s.id); outputs.add(output);
  return { id: s.id, speech_text: s.text, out_path: output };
});
const pipeline = JSON.parse(await readFile(join(root, 'config/pipeline.json'), 'utf8'));
const engine = structuredClone(pipeline.voice.engines.cosyvoice3);
engine.name = 'cosyvoice3';
// Operator-approved life baseline; do not inherit later speed changes from the tool pipeline.
engine.speed = 1.05;
// Measured RTX 3060 Laptop profile: graph decoding, dynamic TensorRT and a cached acoustic stream.
engine.settings.cudnn = true;
engine.settings.tensorrt = true;
engine.settings.cuda_graph = true;
engine.settings.batch_synthesis = true;
// Instruction precedes the model's end-of-prompt marker, as in the pinned upstream example.
engine.settings.prompt_prefix = 'You are a helpful assistant. ';
engine.settings.instruct = (job.language === 'zh-CN'
  ? '请用自然、轻快的日常聊天语气，稍快的语速说话，重音清楚，避免播音腔。'
  : 'Speak English naturally in a warm, lively conversational voice, at a brisk but clear pace.') + '<|endofprompt|>';
const engineJob = join(work, 'cosyvoice-job.json');
await writeFile(engineJob, JSON.stringify({ job_version: '1.0.0', engine, audio_trim: pipeline.content.audio_trim, segments }));
const result = await runPythonScript({
  scriptRel: engine.script, args: ['--job', engineJob, '--device', 'cuda', '--fallback', 'cpu'],
  cwd: root, scratch: join(work, 'runtime'), timeoutMs: 570_000,
  extraEnv: { OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1', CUDA_MODULE_LOADING: 'LAZY' },
});
if (result.code !== 0) throw new Error(`CosyVoice3 配音失败（${result.code}）：${(result.stderr.trim() || result.stdout.trim()).slice(-1500)}`);
const receipt = JSON.parse(await readFile(join(work, 'tts_result.json'), 'utf8'));
if (!Array.isArray(receipt.segments) || receipt.segments.length !== segments.length || receipt.failures?.length) {
  throw new Error('CosyVoice3 未完成全部句子');
}
