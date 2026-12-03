/**
 * 配音阶段的编排：把批准脚本按句拆成配音段 → 检查读音 → 调用本地中文 TTS → 记录真实时长。
 *
 * - 各句共用一次模型加载，每句单独出 WAV。
 * - 送到 TTS 的文本（speech_text）与批准文本（approved_text）分开存：
 *   字幕用批准文本，朗读用替换过读音的文本，ASR 结果永不覆盖两者。
 * - 读音词表外的新词一律阻断，不许猜读音；英文例外：视频里的英文按英文原样朗读，不要求登记，
 *   只有要改成别的读法时才在词表或 input/<content_id>/pronunciation.json 里覆盖。
 */

import { loadPipelineConfig, loadVoiceLexicon, selectVoiceEngine, type VoiceLexicon } from '../lib/config.ts';
import { pathExists, readJson, writeJson, at } from '../lib/fsx.ts';
import { sha256File, sha256Text } from '../lib/hash.ts';
import { log } from '../lib/log.ts';
import { runPythonScript } from '../lib/python.ts';
import { scratchRoot } from '../lib/scratch.ts';
import { applyReadings, scanPronunciation, type PronunciationEntry, type PronunciationIssue } from '../lib/text.ts';
import { validateArtifact } from '../lib/schema.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import type { Script, VoiceIndex, VoiceSegment } from '../lib/artifacts.ts';

const EXECUTOR = 'src/stages/voice.ts';
const EXECUTOR_VERSION = '0.3.0';

export interface PlannedSegment {
  voice_segment_id: string;
  line_ids: string[];
  approved_text: string;
  speech_text: string;
  readings_applied: PronunciationEntry[];
  out_path: string;
}

export interface VoicePlan {
  segments: PlannedSegment[];
  /** 规则也判不了的孤例：只有这些需要人定，其余数字读法已自动推定。 */
  unknown: { token: string; kind: string; reason: string; segment_id: string; context: string }[];
  /** 全部数字/版本号的读法判定（含自动推定的），供人一次性复核而不必逐个回答。 */
  readings: {
    token: string;
    kind: string;
    rule_id: string;
    read_as: string | null;
    ambiguous: boolean;
    segment_id: string;
    context: string;
  }[];
}

const segmentId = (index: number): string => `V${String(index + 1).padStart(2, '0')}`;

/** 读人工读音表：input/<content_id>/pronunciation.json，格式 { entries: [{token, read_as}] } */
export async function loadPronunciationOverrides(contentId: string): Promise<PronunciationEntry[]> {
  const path = at('input', contentId, 'pronunciation.json');
  if (!(await pathExists(path))) return [];
  const parsed = await readJson<{ entries?: PronunciationEntry[] }>(path);
  const entries = parsed.entries ?? [];
  const bad = entries.filter((e) => !e.token || !e.read_as);
  if (bad.length > 0) throw new Error(`input/${contentId}/pronunciation.json 存在缺少 token/read_as 的条目`);
  return entries;
}

export function planVoiceSegments(script: Script, lexicon: VoiceLexicon, overrides: PronunciationEntry[]): VoicePlan {
  const voiceLines = script.lines.filter((line) => (line.kind ?? 'voice') === 'voice');
  const segments: PlannedSegment[] = [];
  const unknown: VoicePlan['unknown'] = [];
  const readings: VoicePlan['readings'] = [];
  voiceLines.forEach((line, index) => {
    const id = segmentId(index);
    const issues: PronunciationIssue[] = scanPronunciation(line.text, lexicon, overrides);
    for (const issue of issues) {
      readings.push({
        token: issue.token,
        kind: issue.kind,
        rule_id: issue.rule_id,
        read_as: issue.derived_read_as,
        ambiguous: issue.ambiguous,
        segment_id: id,
        context: issue.context,
      });
      // 只有歧义（规则也分不清）才转给人；能推定的已经写进朗读文本，只需在后面复核。
      if (issue.ambiguous) unknown.push({ token: issue.token, kind: issue.kind, reason: issue.reason, segment_id: id, context: issue.context });
    }
    const { speechText, applied } = applyReadings(line.text, lexicon, overrides);
    segments.push({
      voice_segment_id: id,
      line_ids: [line.line_id],
      approved_text: line.text,
      speech_text: speechText,
      readings_applied: applied,
      out_path: `voice/${id}.wav`,
    });
  });
  return { segments, unknown, readings };
}

export interface VoiceStageResult {
  voiceIndexPath: string;
  index: VoiceIndex;
}

export interface VoiceStageOptions {
  /** `voice --device cpu|cuda`：显存不够时明确改走 CPU，不靠重试赌运气。 */
  device?: 'cpu' | 'cuda';
}

export async function voiceStage(
  ctx: RunContext,
  script: Script,
  overrides: PronunciationEntry[],
  options: VoiceStageOptions = {},
): Promise<VoiceStageResult> {
  const [config, lexicon] = await Promise.all([loadPipelineConfig(), loadVoiceLexicon()]);
  return ctx.runStage(
    {
      name: 'voice',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: ['script.json', at('input', ctx.contentId, 'pronunciation.json'), at('config', 'voice-lexicon.json'), at('config', 'pipeline.json')],
      currency: config.budget.currency,
      maxRetries: 1,
    },
    async () => {
      const plan = planVoiceSegments(script, lexicon, overrides);
      if (plan.segments.length === 0) {
        ctx.blocked('voice', ['脚本里没有可朗读的行（全部标为 screen_only？）']);
      }
      // 自动推定的读法必须留痕：人在配音后一次性复核这份清单（而不是开录前逐个回答）。
      // 推定清单为空时不写文件，避免无用的空产物。
      if (plan.readings.length > 0) {
        await ctx.writeJson('voice/pronunciation_review.json', {
          schema_version: '1.0.0',
          note: '扫描到的全部数字/版本号读法。rule_id 说明读法怎么来的（table=词表、cardinal=按数值、version=逐段、year=逐位、percent=百分之…）；ambiguous=true 的已阻断，其余已按规则写进朗读文本，配音后听一下这几处即可。要改读法就在 input/<content_id>/pronunciation.json 里加一条覆盖后重跑 voice。',
          entries: plan.readings,
        });
        ctx.noteOutputs(['voice/pronunciation_review.json']);
      }
      if (plan.unknown.length > 0) {
        const lines = plan.unknown.map((u) => `${u.segment_id} ${u.kind} 「${u.token}」（${u.context}）：${u.reason}`);
        await ctx.writeJson('voice/unknown_pronunciation.json', {
          schema_version: '1.0.0',
          note: '这几个数字的读法按规则也判不了（同一串在不同语境下会读成不同结果）。请在 input/<content_id>/pronunciation.json 里登记读法后重跑 voice；其余数字已按 config/voice-lexicon.json 的 reading_rules 自动定下，见 voice/pronunciation_review.json。',
          entries: plan.unknown,
        });
        ctx.blocked('voice', [
          `${plan.unknown.length} 个数字的读法规则判不了（其余 ${plan.readings.length - plan.unknown.length} 处已自动定），需要你定一下：`,
          ...lines,
        ]);
      }

      // 音色、语速和模型设置进入作业与配音记录，便于按原设置复核。
      const engine = selectVoiceEngine(config);
      const jobPath = ctx.abs('voice/tts_job.json');
      const resultPath = ctx.abs('voice/tts_result.json');
      const job = {
        job_version: '1.0.0',
        engine: {
          name: config.voice.engine,
          model: engine.model,
          voice: engine.voice,
          sample_rate: engine.sample_rate,
          speed: engine.speed,
          supports_pinyin_annotation: engine.supports_pinyin_annotation,
          settings: engine.settings,
        },
        // 句首/句尾裁剪参数随 job 下传：阈值只在 config 里维护一份，python 侧不另设默认。
        audio_trim: config.content.audio_trim,
        segments: plan.segments.map((segment) => ({
          id: segment.voice_segment_id,
          speech_text: segment.speech_text,
          out_path: ctx.abs(segment.out_path),
        })),
      };
      await writeJson(jobPath, job);
      const device = options.device ?? process.env.TTS_DEVICE ?? config.voice.device_default;
      const runEngine = async (): Promise<Awaited<ReturnType<typeof runPythonScript>>> =>
        await runPythonScript({
          scriptRel: engine.script,
          args: ['--job', jobPath, '--device', device, '--fallback', config.voice.device_fallback],
          cwd: ctx.dir,
          scratch: scratchRoot(ctx.contentId, ctx.runId),
          // 线程数固定为 1：这个引擎按核心数开线程池，实测本机 32 线程下模型加载期的
          // 工作内存会把提交内存推过上限（本机无分页文件），结果是 access violation 而不是 OOM。
          extraEnv: { OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
        });
      let outcome = await runEngine();
      // CUDA OOM 往往是别的程序占了显存：重试一次有意义；连续失败就报错并给出 --device cpu。
      const transient = outcome.code !== 4 && /CUDA|out of memory|CUBLAS|device-side/i.test(`${outcome.stderr} ${outcome.stdout}`);
      const retries = Math.min(1, config.budget.max_retries_per_stage ?? 0);
      for (let attempt = 1; outcome.code !== 0 && transient && attempt <= retries; attempt += 1) {
        log.warn('voice', 'TTS 失败像是显存/CUDA 问题，重试一次（仍失败就报错，不静默降级）');
        outcome = await runEngine();
      }
      if (outcome.code !== 0) {
        ctx.blocked(
          'voice',
          [
            `TTS 执行失败（exit=${outcome.code}）`,
            transient ? '疑似显存/CUDA 问题：关掉占显存的程序重跑，或用 node src/cli.ts voice --run <run> --device cpu' : '',
            outcome.stdout.trim().split('\n').at(-1) ?? '',
            outcome.stderr.trim().split('\n').slice(-5).join(' | '),
          ].filter((line) => line.length > 0),
        );
      }
      if (!(await pathExists(resultPath))) {
        ctx.blocked('voice', ['TTS 未写出 voice/tts_result.json']);
      }
      const result = await readJson<{
        device_used: 'cpu' | 'cuda';
        segments: {
          id: string;
          out_path: string;
          audio_duration_s: number;
          raw_audio_duration_s?: number;
          rendered_speech_text?: string;
          sample_rate: number;
          rtf: number;
        }[];
      }>(resultPath);

      const byId = new Map(result.segments.map((s) => [s.id, s]));
      const segments: VoiceSegment[] = [];
      for (const planned of plan.segments) {
        const produced = byId.get(planned.voice_segment_id);
        if (!produced) {
          ctx.blocked('voice', [`TTS 结果缺少 ${planned.voice_segment_id}`]);
        }
        segments.push({
          voice_segment_id: planned.voice_segment_id,
          line_ids: planned.line_ids,
          approved_text: planned.approved_text,
          // 记录的朗读文本必须是**真正送进 TTS 的文本**：注音标记由适配器渲染，渲染结果回写在这里。
          speech_text: produced.rendered_speech_text ?? planned.speech_text,
          readings_applied: planned.readings_applied,
          audio_path: planned.out_path,
          audio_duration_s: produced.audio_duration_s,
          speech_duration_s: null,
          rtf: produced.rtf,
          status: 'ok',
        });
      }

      const index: VoiceIndex = {
        schema_version: '1.0.0',
        content_id: ctx.contentId,
        generated_at: nowIso(),
        producer: { stage: 'voice', executor: EXECUTOR, executor_version: EXECUTOR_VERSION, mode: ctx.mode },
        approved_script_hash: sha256Text(JSON.stringify(script)),
        lexicon_hash: await sha256File(at('config', 'voice-lexicon.json')),
        engine: {
          name: config.voice.engine,
          model: engine.model,
          voice: engine.voice,
          sample_rate: engine.sample_rate,
          speed: engine.speed,
          device: result.device_used,
        },
        segments,
        unknown_tokens: [],
      };
      const outcomeCheck = await validateArtifact('voice_index', index);
      if (!outcomeCheck.ok) {
        ctx.blocked('voice', ['voice_index.json 不符合契约', ...outcomeCheck.errors]);
      }
      await ctx.writeJson('voice_index.json', index);
      ctx.noteOutputs([
        'voice_index.json',
        'voice/tts_job.json',
        'voice/tts_result.json',
        ...segments.map((s) => s.audio_path),
        ...segments.map((s) => `voice/raw/${s.voice_segment_id}.wav`),
      ]);
      const trimmedTotal = segments.reduce((sum, s) => sum + s.audio_duration_s, 0);
      const rawTotal = result.segments.reduce(
        (sum, s) => sum + (s.raw_audio_duration_s ?? s.audio_duration_s),
        0,
      );
      log.ok(
        'voice',
        `${config.voice.engine}: ${segments.length} 段音频，device=${result.device_used}，总时长 ${trimmedTotal.toFixed(2)}s` +
          `（裁前 ${rawTotal.toFixed(2)}s，已裁掉 ${(rawTotal - trimmedTotal).toFixed(2)}s 句首/句尾静音）`,
      );
      return { voiceIndexPath: 'voice_index.json', index };
    },
  );
}
