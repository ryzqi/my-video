/** 自动校验真实媒体、混音与来源绑定，不依赖人工审片或模型服务。 */
import { at } from '../lib/fsx.ts';
import { mediaCommand, probeFile, type MediaProbe } from '../lib/media-tools.ts';
import { manifestHash, sha256File, sha256Text } from '../lib/hash.ts';
import { contract, inside, assertContract } from '../lib/workflow-io.ts';
import { loadProductionConfig, type AudioMix } from '../lib/production.ts';
import { scratchRoot } from '../lib/scratch.ts';
import type { RunContext } from '../lib/run.ts';
import { editorialGate, verifyTimeline } from './timeline.ts';
import { measureLoudness } from './audio-mix.ts';

export interface MediaCheck {
  schema_version: '1.0.0'; content_id: string; video_sha256: string;
  tool_versions: { ffmpeg: string; ffprobe: string };
  profile: MediaProbe; integrated_lufs: number; true_peak_dbtp: number; fully_decoded: true;
}

/** 两平台共用一个实际编码为 9:16 的视频，不依赖播放器旋转或非方形像素。 */
export function assertVideoProfile(profile: MediaProbe): void {
  if (profile.width !== 1080 || profile.height !== 1920 || profile.sample_aspect_ratio !== '1:1' ||
      profile.display_aspect_ratio !== '9:16' || profile.rotations.some(rotation => rotation !== 0)) {
    throw new Error('成片比例不符：需要 1080×1920、SAR 1:1、DAR 9:16，且无旋转');
  }
  if (profile.fps !== 30 || profile.nominal_fps !== 30 || profile.video_codec !== 'h264' ||
      !['yuv420p', 'yuvj420p'].includes(profile.pixel_format ?? '') || profile.video_streams !== 1) {
    throw new Error('成片视频编码不符：需要单路 H.264、4:2:0、30fps');
  }
  if (!profile.audio || profile.audio_streams !== 1 || profile.audio_codec !== 'aac' ||
      profile.sample_rate !== 48000 || profile.channels !== 2) {
    throw new Error('成片音频编码不符：需要单路 AAC、48kHz、双声道');
  }
}

/** QA 与交付共用同一自动门禁，来源绑定每次复核，昂贵媒体测量按哈希复用。 */
export async function verifyProductionMedia(ctx: RunContext): Promise<MediaCheck> {
  await editorialGate(ctx);
  await verifyTimeline(ctx);
  const mix = await contract<AudioMix>(ctx.dir, 'audio_mix');
  if (mix.content_id !== ctx.contentId ||
      mix.timeline_hash !== await sha256File(ctx.abs('timeline.json')) ||
      mix.config_hash !== await sha256File(at('config/production.json')) ||
      mix.sha256 !== await sha256File(await inside(ctx.dir, mix.path))) throw new Error('混音已过期');
  return verifyRenderedMedia(ctx);
}

/** 相同成片、配置、执行器和媒体工具只完整解码/测响一次；结果自身也校验哈希。 */
export async function verifyRenderedMedia(ctx: RunContext): Promise<MediaCheck> {
  const config = await loadProductionConfig();
  const video = ctx.artifactAbs(ctx.deliverableVideo());
  const scratch = scratchRoot(ctx.contentId, ctx.runId);
  const toolVersions = {
    ffmpeg: sha256Text((await mediaCommand('ffmpeg', ['-version'], scratch)).stdout),
    ffprobe: sha256Text((await mediaCommand('ffprobe', ['-version'], scratch)).stdout),
  };
  const inputs = [video, at('config/production.json')];
  if (await ctx.stageIsCurrent('media-check', inputs)) {
    const previous = await contract<MediaCheck>(ctx.dir, 'media_check');
    if (previous.content_id === ctx.contentId && manifestHash(previous.tool_versions) === manifestHash(toolVersions)) return previous;
  }
  return ctx.runStage({ name: 'media-check', executor: 'src/stages/media-check.ts', executorVersion: '1.0.0', inputs }, async () => {
    const videoHash = await sha256File(video);
    const profile = await probeFile(video, scratch);
    assertVideoProfile(profile);
    const measured = await measureLoudness(video, scratch);
    if (Math.abs(measured.integrated_lufs - config.audio.target_lufs) > config.audio.tolerance_lu ||
        measured.true_peak_dbtp > config.audio.true_peak_dbtp + .3) throw new Error('最终成片响度或真峰值不达标');
    await mediaCommand('ffmpeg', ['-v', 'error', '-xerror', '-i', video, '-f', 'null', '-'], scratch);
    if (videoHash !== await sha256File(video)) throw new Error('媒体检查期间成片发生变化');
    const result: MediaCheck = {
      schema_version: '1.0.0', content_id: ctx.contentId, video_sha256: videoHash, tool_versions: toolVersions,
      profile, ...measured, fully_decoded: true,
    };
    await assertContract('media_check', result);
    await ctx.writeJson('media_check.json', result);
    ctx.noteOutputs(['media_check.json']);
    return result;
  });
}
