/**
 * 渲染：把已校验的 storyboard.json + captions.json 交给固定模板，产出
 * 竖屏成片与内部封面静帧。模板负责确定性布局，不重新总结资料。
 */

import { copyFile, readdir, rm, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { byCodeUnit } from '../lib/collections.ts';
import { loadPipelineConfig, resolveFontFile, selectRenderFont, type PipelineConfig } from '../lib/config.ts';
import { ensureDir, pathExists, readJson, writeJson, at } from '../lib/fsx.ts';
import { manifestHash, sha256File } from '../lib/hash.ts';
import { log } from '../lib/log.ts';
import { timelineStage, verifyTimeline } from './timeline.ts';
import { audioMixStage } from './audio-mix.ts';
import type { Timeline } from '../lib/production.ts';
import { inside } from '../lib/workflow-io.ts';
import { mediaCommand } from '../lib/media-tools.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import { scratchRoot, withScratch } from '../lib/scratch.ts';
import type { Assets, Captions, Facts, Script, Storyboard } from '../lib/artifacts.ts';
import type {
  AssetView,
  CaptionSceneView,
  CaptionsView,
  DisclosureView,
  FactCardView,
  StoryboardView,
} from '../../templates/remotion/types.ts';

const EXECUTOR = 'src/stages/render.ts';
const EXECUTOR_VERSION = '2.0.0';
const RENDER_INPUTS = ['facts.json', 'script.json', 'storyboard.json', 'captions.json', 'assets.json', 'timeline.json', 'audio_mix.json', at('config', 'production.json'), at('config', 'pipeline.json'), at('config', 'fonts.json')];

/** bundle 缓存的密钥版本：模板目录结构或复用规则变了就加上去，避免用到过期 bundle。 */
const BUNDLE_KEY_VERSION = '2';

/** 目录内全部文件的哈希（文件名 → sha256），用于判断模板有没有改过。 */
const hashDirectory = async (dir: string): Promise<string> => {
  const entries: Record<string, string> = {};
  const walk = async (current: string, prefix: string): Promise<void> => {
    const names = (await readdir(current, { withFileTypes: true })).map((entry) => entry.name).sort(byCodeUnit);
    for (const name of names) {
      const rel = prefix ? `${prefix}/${name}` : name;
      const abs = join(current, name);
      const info = await stat(abs);
      if (info.isDirectory()) await walk(abs, rel);
      else entries[rel] = await sha256File(abs);
    }
  };
  await walk(dir, '');
  return manifestHash(entries);
};

/**
 * bundle 缓存密钥：模板文件哈希 + 渲染真正会读的那些素材的内容哈希。
 * 为什么不能只看模板：bundle 会把暂存的 publicDir 素材拷进去，
 * 复用另一个 run 的 bundle 会让 staticFile('voice/V01.wav') 指向旧 run 的音频。
 * 因此只有「模板 + 被引用的素材」逐字节相同才允许复用。
 * run 目录里的 JSON 不参与密钥：它们不进 publicDir 的渲染路径。
 */
const computeBundleKey = async (
  ctx: RunContext,
  captions: Captions,
  assets: Assets,
  fontFileRel: string,
  timeline: Timeline,
): Promise<string> => {
  const referenced = [
    ...captions.scenes.map((scene) => scene.audio_path),
    fontFileRel,
    ...assets.items.map((item) => item.file),
    ...timeline.scenes.flatMap(scene => scene.clip ? [scene.clip.path] : []),
  ];
  const publicEntries: Record<string, string> = {};
  for (const rel of [...new Set(referenced)].filter((value) => value.length > 0).sort(byCodeUnit)) {
    const abs = ctx.abs(rel);
    publicEntries[rel] = (await pathExists(abs)) ? await sha256File(abs) : '#missing';
  }
  return manifestHash({
    version: BUNDLE_KEY_VERSION,
    entry: await hashDirectory(at('templates', 'remotion')),
    public: publicEntries,
  });
};

/** 模板、配置、输入和录屏字节均相同时才复用渲染结果。 */
export async function renderIsCurrent(ctx: RunContext): Promise<boolean> {
  try {
    await verifyTimeline(ctx);
    if (!await ctx.stageIsCurrent('render', RENDER_INPUTS)) return false;
    const report = await readJson<RenderReport>(ctx.abs('render/render_report.json'));
    return report.template_hash === await hashDirectory(at('templates', 'remotion'));
  } catch { return false; }
}

export interface RenderReport {
  schema_version: string;
  content_id: string;
  generated_at: string;
  video_path: string;
  video_hash: string;
  template_hash: string;
  video_bytes: number;
  frame_count: number;
  duration_seconds: number;
  cover_path: string | null;
  cover_frame: number | null;
  bundle: { serve_url: string; reused: boolean; wall_seconds: number };
  render: { wall_seconds: number; concurrency: number; codec: string; transcode_steps: number };
  disclosure: { ai_badge: string; statement: string; range_disclaimer: string };
}

export interface RenderOutcome {
  reportPath: string;
  report: RenderReport;
}

export function buildDisclosure(facts: Facts, script: Script, config: PipelineConfig): DisclosureView {
  const verifiedClaims = facts.claims.filter((claim) => claim.status === 'verified');
  const dates = verifiedClaims
    .map((claim) => claim.checked_at ?? claim.retrieved_at ?? '')
    .filter((value) => value.length > 0)
    .sort(byCodeUnit);
  const sources = [...new Set(verifiedClaims.map((claim) => claim.source_url).filter((url): url is string => Boolean(url)))];
  return {
    ai_badge: 'AI 合成',
    statement: script.ai_disclosure.statement,
    range_disclaimer: script.range_disclaimer,
    verified_at: dates.at(-1)?.slice(0, 10) ?? facts.generated_at.slice(0, 10),
    sources,
    price_recheck_note: config.checks.price_recheck_before_publish_required
      ? '发布前复核价格与使用条件。'
      : '',
  };
}

const toViews = (facts: Facts, captions: Captions, storyboard: Storyboard, assets: Assets, disclosure: DisclosureView) => {
  const captionsView: CaptionsView = {
    video: captions.video,
    font: {
      family: captions.font.family,
      file: captions.font.file,
    },
    scenes: captions.scenes.map(
      (scene): CaptionSceneView => ({
        scene_id: scene.scene_id,
        voice_segment_id: scene.voice_segment_id,
        approved_text: scene.approved_text,
        audio_path: scene.audio_path,
        audio_duration_s: scene.audio_duration_s,
        speech_end_s: scene.speech_end_s,
        start_s: scene.start_s,
        end_s: scene.end_s,
        tokens: scene.tokens,
      }),
    ),
    total_duration_s: captions.total_duration_s,
  };
  const storyboardView: StoryboardView = {
    canvas: {
      video: storyboard.canvas.video,
      card: storyboard.canvas.card,
      safe_area_top_px: storyboard.canvas.safe_area_top_px,
      safe_area_bottom_px: storyboard.canvas.safe_area_bottom_px,
      safe_area_right_px: storyboard.canvas.safe_area_right_px,
      min_body_font_px: storyboard.canvas.min_body_font_px,
      max_chars_per_line: storyboard.canvas.max_chars_per_line,
      max_lines_per_screen: storyboard.canvas.max_lines_per_screen,
    },
    scenes: storyboard.scenes.map((scene) => ({
      scene_id: scene.scene_id,
      template: scene.template,
      asset_ids: scene.asset_ids,
      voice_segment_id: scene.voice_segment_id,
      min_duration_s: scene.min_duration_s,
      asset_kind: scene.asset_kind,
      tone: scene.tone,
      scroll: scene.scroll,
      display: scene.display,
    })),
  };
  const assetViews: AssetView[] = assets.items.map((item) => ({
    asset_id: item.asset_id,
    kind: item.kind,
    file: item.file,
    is_illustrative: item.is_illustrative,
  }));
  const factCardView: FactCardView = {
    core_purpose: facts.fact_card.core_purpose,
    price: {
      price_text: facts.fact_card.price.price_text,
      billing_basis: facts.fact_card.price.billing_basis,
      currency: facts.fact_card.price.currency ?? null,
    },
    free_limits: facts.fact_card.free_limits ?? [],
    availability: { countries_regions_text: facts.fact_card.availability.countries_regions_text },
    features: facts.fact_card.features.map((feature) => ({ text: feature.text, release_state: feature.release_state })),
  };
  return { captionsView, storyboardView, assetViews, factCardView, disclosure };
};

export async function renderStage(
  ctx: RunContext,
  facts: Facts,
  script: Script,
  storyboard: Storyboard,
  captions: Captions,
  assets: Assets,
  options: { cover?: boolean } = {},
): Promise<RenderOutcome> {
  const config = await loadPipelineConfig();
  const timeline = await timelineStage(ctx);
  const audioMix = await audioMixStage(ctx);
  return ctx.runStage(
    {
      name: 'render',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: RENDER_INPUTS,
      currency: config.budget.currency,
      maxRetries: 0,
    },
    async () => withScratch(scratchRoot(ctx.contentId, ctx.runId), async () => {
      const font = await selectRenderFont();
      // 配置里记的是项目根相对路径（assets/fonts/…）；写绝对路径也照旧可用。
      const fontSource = resolveFontFile(font);
      if (!(await pathExists(fontSource))) {
        ctx.blocked('render', [`字体文件不存在: ${font.file}（解析为 ${fontSource}）`]);
      }
      await ensureDir(ctx.abs('fonts'));
      const fontTarget = ctx.abs(`fonts/${basename(fontSource)}`);
      await copyFile(fontSource, fontTarget);

      const disclosure = buildDisclosure(facts, script, config);
      const { captionsView, storyboardView, assetViews } = toViews(facts, captions, storyboard, assets, disclosure);
      captionsView.font.file = `fonts/${basename(fontSource)}`;
      for (const scene of storyboardView.scenes) {
        const clip = timeline.scenes.find(s => s.scene_id === scene.scene_id)?.clip;
        if (clip) scene.clip = {path:clip.path,in_s:clip.in_s,out_s:clip.out_s,focus:clip.focus};
      }
      const introProps = { captions: captionsView, storyboard: storyboardView, assets: assetViews, disclosure };
      await writeJson(ctx.abs('render/render_props.json'), introProps);

      // 只打包真正引用的素材；bundle 与静态资源随本次临时目录回收。
      const bundleDir = join(scratchRoot(ctx.contentId, ctx.runId), 'remotion-bundle');
      const bundleKeyPath = join(scratchRoot(ctx.contentId, ctx.runId), 'remotion-bundle.key.json');
      const bundleKey = await computeBundleKey(ctx, captions, assets, `fonts/${basename(fontSource)}`, timeline);
      const cached = (await pathExists(bundleKeyPath))
        ? await readJson<{ key: string; serve_url: string }>(bundleKeyPath)
        : null;
      let serveUrl: string;
      let bundleReused = false;
      let bundleWall = 0;
      if (cached && cached.key === bundleKey && (await pathExists(cached.serve_url))) {
        serveUrl = cached.serve_url;
        bundleReused = true;
        log.info('render', `复用 Remotion bundle（模板与引用素材未变）→ ${serveUrl}`);
      } else {
        await rm(bundleDir, {recursive:true,force:true});
        await ensureDir(bundleDir);
        const publicDir = join(scratchRoot(ctx.contentId, ctx.runId), 'remotion-public');
        await rm(publicDir, {recursive:true,force:true});
        const referenced = [...assets.items.map(item=>item.file), ...timeline.scenes.flatMap(scene=>scene.clip?[scene.clip.path]:[]), `fonts/${basename(fontSource)}`];
        for (const rel of new Set(referenced)) {
          const source = await inside(ctx.dir, rel);
          const target = join(publicDir, rel);
          await ensureDir(dirname(target));
          await copyFile(source, target);
        }
        const bundleStarted = Date.now();
        serveUrl = await bundle({
          entryPoint: at('templates/remotion/index.ts'),
          publicDir,
          outDir: bundleDir,
        });
        bundleWall = (Date.now() - bundleStarted) / 1000;
        await writeJson(bundleKeyPath, {
          key: bundleKey,
          serve_url: serveUrl,
          note: 'bundle 复用密钥：模板目录全部文件的哈希 + 被引用素材的内容哈希。素材一变密钥就变，重新打包。',
        });
        log.info('render', `Remotion bundle 就绪（${bundleWall.toFixed(1)}s）→ ${serveUrl}`);
      }

      const composition = await selectComposition({ serveUrl, id: 'ToolIntro', inputProps: introProps });
      // 成片写进 output/<日期>/；run 内保留待清理的封面与渲染报告。
      const videoRel = ctx.deliverableVideo();
      const videoPath = ctx.artifactAbs(videoRel);
      await ensureDir(dirname(videoPath));
      const renderStarted = Date.now();
      // 并发度不虚报：要么用 config 里钉住的值，要么按本机可用并行度算出来，并把真正传下去的值写进报告。
      const concurrency = config.render?.concurrency ?? Math.max(1, Math.min(8, availableParallelism()));
      await renderMedia({
        composition,
        serveUrl,
        codec: 'h264',
        outputLocation: ctx.abs('render/silent.mp4'),
        muted: true,
        inputProps: introProps,
        concurrency,
        onProgress: ({ progress }) => {
          const percent = Math.round(progress * 100);
          if (percent % 25 === 0) log.info('render', `渲染进度 ${percent}%`);
        },
      });
      await mediaCommand('ffmpeg', ['-y','-hide_banner','-i',ctx.abs('render/silent.mp4'),'-i',ctx.abs(audioMix.path),'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-t',String(composition.durationInFrames/composition.fps),'-movflags','+faststart',videoPath], scratchRoot(ctx.contentId,ctx.runId));
      // 最终 AAC 的响度和完整解码由共享 media-check 执行一次。
      const renderWall = (Date.now() - renderStarted) / 1000;
      let coverFrame: number | null = null;
      if (options.cover) {
        const firstScene = captions.scenes[0];
        if (!firstScene) ctx.blocked('render', ['captions.json 里没有场景']);
        coverFrame = Math.max(0, Math.round(((firstScene.start_s + firstScene.end_s) / 2) * captions.video.fps));
        await ensureDir(ctx.abs('out'));
        await renderStill({ composition, serveUrl, output: ctx.abs('out/cover.png'), inputProps: introProps, frame: coverFrame });
      }

      const bytes = (await stat(videoPath)).size;
      const report: RenderReport = {
        schema_version: '2.0.0',
        content_id: ctx.contentId,
        generated_at: nowIso(),
        video_path: videoRel,
        video_hash: await sha256File(videoPath),
        template_hash: await hashDirectory(at('templates', 'remotion')),
        video_bytes: bytes,
        frame_count: composition.durationInFrames,
        duration_seconds: composition.durationInFrames / composition.fps,
        cover_path: options.cover ? 'out/cover.png' : null,
        cover_frame: coverFrame,
        bundle: { serve_url: serveUrl, reused: bundleReused, wall_seconds: Math.round(bundleWall * 100) / 100 },
        render: {
          wall_seconds: Math.round(renderWall * 100) / 100,
          concurrency,
          codec: 'h264',
          transcode_steps: 1,
        },
        disclosure: {
          ai_badge: disclosure.ai_badge,
          statement: disclosure.statement,
          range_disclaimer: disclosure.range_disclaimer,
        },
      };
      await ctx.writeJson('render/render_report.json', report);
      ctx.noteOutputs(['render/render_props.json', 'render/render_report.json', videoRel, ...(options.cover ? ['out/cover.png'] : []), `fonts/${basename(font.file)}`]);
      log.ok(
        'render',
        `成片 ${report.duration_seconds.toFixed(2)}s / ${report.frame_count} 帧 / ${(bytes / 1024 / 1024).toFixed(2)} MB → ${videoRel}，` +
          (options.cover ? '内部封面已生成' : '未请求内部封面'),
      );
      return { reportPath: 'render/render_report.json', report };
    }),
  );
}
