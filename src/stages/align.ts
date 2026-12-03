/**
 * 字幕与时间轴：以批准文本为准，用强制对齐得到字级时间，并处理句尾静音。
 *
 * 分工：
 * - **句首/句尾静音裁剪在 voice 阶段完成**（声波测量定边界并加淡入淡出）；
 *   对齐模型给的字末系统性早于真实声波结束，拿它当说话结束去切会切掉最后一个字。
 * - 本阶段只负责：字级时间轴 + 「残留尾巴不超过 max_tail_silence_s」这一层兜底，
 *   并把「对齐字末 vs 声波结束」的差距记进 captions，让审核页看得见。
 */

import { basename } from 'node:path';
import { pick } from '../lib/collections.ts';
import { loadPipelineConfig, selectRenderFont } from '../lib/config.ts';
import { at, readJson, writeJson } from '../lib/fsx.ts';
import { log } from '../lib/log.ts';
import { runPythonScript } from '../lib/python.ts';
import { scratchRoot } from '../lib/scratch.ts';
import { countSpeechChars } from '../lib/text.ts';
import { validateArtifact } from '../lib/schema.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import type { CaptionScene, Captions, Script, Storyboard, VoiceIndex } from '../lib/artifacts.ts';

const EXECUTOR = 'src/stages/align.ts';
const EXECUTOR_VERSION = '0.1.0';

interface AlignSegmentResult {
  id: string;
  audio_path: string;
  approved_text: string;
  audio_duration_s: number;
  speech_start_s: number | null;
  speech_end_s: number | null;
  tail_silence_s: number | null;
  token_count: number;
  approved_chars: number;
  coverage: 'full' | 'partial';
  model_text: string;
  tokens: { text: string; start_s: number; end_s: number }[];
}

export interface AlignOutcome {
  captionsPath: string;
  captions: Captions;
  deviceUsed: string;
}

export async function alignStage(
  ctx: RunContext,
  script: Script,
  storyboard: Storyboard,
  voiceIndex: VoiceIndex,
): Promise<AlignOutcome> {
  const config = await loadPipelineConfig();
  return ctx.runStage(
    {
      name: 'align',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: ['script.json', 'storyboard.json', 'voice_index.json', at('config', 'pipeline.json')],
      currency: config.budget.currency,
      maxRetries: 0,
    },
    async () => {
      const jobPath = ctx.abs('captions/align_job.json');
      await writeJson(jobPath, {
        job_version: '1.0.0',
        model: config.alignment.model,
        segments: voiceIndex.segments.map((segment) => ({
          id: segment.voice_segment_id,
          audio_path: ctx.abs(segment.audio_path),
          approved_text: segment.approved_text,
        })),
      });

      const device = process.env.ALIGN_DEVICE ?? config.alignment.device_default;
      const outcome = await runPythonScript({
        scriptRel: 'scripts/voice/align_sentences.py',
        args: ['--job', jobPath, '--device', device, '--fallback', config.alignment.device_fallback],
        cwd: ctx.dir,
        scratch: scratchRoot(ctx.contentId, ctx.runId),
      });
      if (outcome.code !== 0) {
        ctx.blocked('align', [
          `强制对齐执行失败（exit=${outcome.code}）`,
          outcome.stderr.trim().split('\n').slice(-5).join(' | '),
        ]);
      }
      const result = await readJson<{ device_used: string; segments: AlignSegmentResult[] }>(
        ctx.abs('captions/align_result.json'),
      );
      const byId = new Map(result.segments.map((segment) => [segment.id, segment]));

      // 先对账：脚本里每一句念白都必须有对应的配音段，否则后面必然漏画面。
      const scriptVoiceLines = script.lines.filter((line) => (line.kind ?? 'voice') === 'voice');
      const coveredLineIds = new Set(voiceIndex.segments.flatMap((segment) => segment.line_ids));
      const missingLines = pick(scriptVoiceLines, (line) => !coveredLineIds.has(line.line_id), (line) => line.line_id);
      if (missingLines.length > 0) {
        ctx.blocked('align', [
          `脚本有念白但没有配音段：${missingLines.join(', ')}`,
          '必须先补齐配音（voice 阶段）再对齐',
        ]);
      }

      const usedSegments = new Set<string>();
      const font = await selectRenderFont();
      const scenes: CaptionScene[] = [];
      let cursor = 0;

      for (const scene of storyboard.scenes) {
        const aligned = byId.get(scene.voice_segment_id);
        if (!aligned) {
          ctx.blocked('align', [`场景 ${scene.scene_id} 引用的 ${scene.voice_segment_id} 没有对齐结果`]);
        }
        if (usedSegments.has(scene.voice_segment_id)) {
          ctx.blocked('align', [`${scene.voice_segment_id} 被多个场景重复使用，配音段与场景必须一一对应`]);
        }
        usedSegments.add(scene.voice_segment_id);
        if (aligned.coverage !== 'full' || aligned.speech_end_s === null) {
          ctx.blocked('align', [
            `场景 ${scene.scene_id}（${scene.voice_segment_id}）对齐不完整：批准文本 ${
              aligned.approved_chars
            } 字，对齐 ${aligned.token_count} 字`,
            `模型识别文本：${aligned.model_text.slice(0, 60) || '（空）'}`,
            '不允许用估算时间轴冒充真实时间轴',
          ]);
        }

        const audioDuration = aligned.audio_duration_s;
        const speechEnd = aligned.speech_end_s;
        const speechStart = Math.max(0, aligned.speech_start_s ?? 0);
        // 语速按真实说话时长算（不是音频总长）：句尾静音不属于「语速」。
        const speechSeconds = speechEnd - speechStart;
        const speechChars = countSpeechChars(aligned.approved_text);
        if (speechChars === 0 || speechSeconds <= 0) {
          ctx.blocked('align', [
            `场景 ${scene.scene_id} 算不出语速：有效字数 ${speechChars}，说话时长 ${speechSeconds.toFixed(2)}s`,
            '语速检查不允许用估算值填补',
          ]);
        }
        const speechRateCharsPerS = round(speechChars / speechSeconds);
        const tailSilence = Math.max(0, audioDuration - speechEnd);
        const keptTail = Math.min(tailSilence, config.content.max_tail_silence_s);
        const wanted = Math.max(speechEnd + keptTail, scene.min_duration_s);
        // 场景可以比音频长一点（补静帧），但最多多出一个最短屏时长；再多就是音频没覆盖场景。
        const maxDuration = audioDuration + config.content.min_screen_duration_s;
        if (wanted > maxDuration) {
          ctx.blocked('align', [
            `场景 ${scene.scene_id} 比音频长 ${(wanted - audioDuration).toFixed(2)}s，超出允许的补帧上限`,
          ]);
        }
        const duration = Math.min(audioDuration, wanted);

        scenes.push({
          scene_id: scene.scene_id,
          voice_segment_id: scene.voice_segment_id,
          approved_text: aligned.approved_text,
          audio_path: voiceIndex.segments.find((s) => s.voice_segment_id === scene.voice_segment_id)?.audio_path ?? '',
          audio_duration_s: round(audioDuration),
          speech_start_s: round(aligned.speech_start_s ?? 0),
          speech_end_s: round(speechEnd),
          speech_chars: speechChars,
          speech_rate_chars_per_s: speechRateCharsPerS,
          tail_silence_s: round(Math.max(0, duration - speechEnd)),
          tail_silence_raw_s: round(tailSilence),
          timeline_start_s: round(cursor),
          start_s: round(cursor),
          end_s: round(cursor + duration),
          alignment_source: 'forced_alignment',
          covered: true,
          tokens: aligned.tokens,
        });
        cursor += duration;
      }

      const unused = voiceIndex.segments.filter((segment) => !usedSegments.has(segment.voice_segment_id));
      if (unused.length > 0) {
        ctx.blocked('align', [
          `有配音段没有被任何场景使用：${unused.map((s) => s.voice_segment_id).join(', ')}`,
          '脚本有念白却没有画面 = 漏画面，必须补分镜',
        ]);
      }

      const captions: Captions = {
        schema_version: '1.0.0',
        content_id: ctx.contentId,
        generated_at: nowIso(),
        producer: { stage: 'align', executor: EXECUTOR, executor_version: EXECUTOR_VERSION, mode: ctx.mode },
        video: { width: 1080, height: 1920, fps: 30 },
        font: {
          family: font.family,
          file: `fonts/${basename(font.file)}`,
        },
        scenes,
        total_duration_s: round(cursor),
        checks: {
          all_lines_covered: true,
          no_duplicate_or_missing_lines: true,
          max_tail_silence_s: round(Math.max(...scenes.map((scene) => scene.tail_silence_s ?? 0), 0)),
          monotonic: scenes.every((scene, index) => index === 0 || scene.start_s >= (scenes[index - 1]?.start_s ?? 0)),
          screen_reading_time_ok: scenes.every((scene) => scene.end_s - scene.start_s >= config.content.min_screen_duration_s - 1e-6),
          min_speech_rate_chars_per_s: config.content.speech_rate_chars_per_s.min,
          max_speech_rate_chars_per_s: config.content.speech_rate_chars_per_s.max,
        },
      };
      // 原始句尾空白：裁剪已在 voice 阶段做掉，这里剩下的是裁剪后残留的尾巴，
      // 作为「残留静音是否又冒出来」的第二道眼睛；裁剪前的真实数字在 voice/tts_result.json 里。
      const rawTail = round(Math.max(...scenes.map((scene) => scene.tail_silence_raw_s ?? 0), 0));

      const check = await validateArtifact('captions', captions);
      if (!check.ok) ctx.blocked('align', ['captions.json 不符合契约', ...check.errors]);
      await ctx.writeJson('captions.json', captions);
      ctx.noteOutputs(['captions.json', 'captions/align_job.json', 'captions/align_result.json']);
      log.ok(
        'align',
        `${scenes.length} 个场景，成片 ${captions.total_duration_s.toFixed(2)}s，device=${result.device_used}，` +
          `实留句尾静音 ${captions.checks?.max_tail_silence_s?.toFixed(2)}s（裁剪后残留 ${rawTail.toFixed(2)}s）`,
      );
      return { captionsPath: 'captions.json', captions, deviceUsed: result.device_used };
    },
  );
}

const round = (value: number): number => Math.round(value * 10000) / 10000;
