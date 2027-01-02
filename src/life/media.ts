import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectRoot } from '../lib/fsx.ts';
import { parseAll } from './records.ts';
import { parseLifeCanvas, type CanvasLayer } from './canvas.ts';
import { canvasBackdrop, readingShift, sameEvidenceStage, surfaceTiming, surfaceTransform, bridgeEase, bridgeHero, diagramBeats, heroPose, LIFE_MOTION_RENDERER, eased, LIFE_LAYOUTS, LIFE_PALETTES, LIFE_PROPS, lifePaletteFor, prepareCoverArt, prepareLifeBackdrop, prepareMotion, type LifeMotion, type LifeVisual } from './motion.ts';
import { LIFE_MOBILE } from './mobile-layout.ts';
import type { LifeVideoLook } from './creative-direction.ts';
import { prepareProofImages } from './proof-images.ts';
import { LIFE_BRAND, layoutUnits, parseLifePanels } from './visual-contract.ts';
import type { LifeScene } from './editorial.ts';
export { layoutUnits } from './visual-contract.ts';
export type { LifeVisual } from './motion.ts';

export type LifeLanguage = 'zh-CN';
export interface LifeMediaScene {
  narration: string; headline: string; detail?: string; visual?: LifeVisual;
  visual_action?: Pick<NonNullable<LifeScene['visual_action']>,'visual_type'>;
}
export interface LifeMediaInput {
  look?: LifeVideoLook;
  language: LifeLanguage;
  scenes: LifeMediaScene[];
  outputDir: string;
  ffmpeg?: string;
  ffprobe?: string;
  /** From trusted operator configuration only, never from an editorial artifact. */
  ttsExecutable: string;
  /** Exact-token placeholders: {language}/{textFile}/{output}, or one {jobFile} for batch synthesis. */
  ttsArgs?: string[];
  fontFile?: string;
}
export interface LifeMediaResult {
  videoPath: string; coverPath: string; subtitlePath: string; durationSeconds: number;
  motion: { renderer: typeof LIFE_MOTION_RENDERER; matched: number; handoffs: number };
  inspection: { peak_db:number; black_intervals:number; fps:number; subtitle_count:number;
    voice?: Awaited<ReturnType<typeof readVoiceSummary>>;
    scenes: {scene:number; start_frame:number; end_frame:number; cue_frames:number[]; beats_seconds:number[];
      cues: {id:string; start_ms:number; end_ms:number; spoken_ms:number}[]}[] };
}

const { width, height, safe, caption } = LIFE_MOBILE;
const FPS = 30;
const HZ = 48_000;
const MAX_CUE_SECONDS = 12;
const MAX_VIDEO_SECONDS = 180;
const REQUIRED = ['{language}', '{textFile}', '{output}'] as const;
/** Batch jobs include the language and every requested WAV path, so models load once per version. */
export function lifeTtsMode(args: string[]): 'batch' | 'cue' {
  const count = (key: string) => args.filter(arg => arg === key).length;
  if (count('{jobFile}') === 1 && REQUIRED.every(key => count(key) === 0)) return 'batch';
  if (count('{jobFile}') === 0 && REQUIRED.every(key => count(key) === 1)) return 'cue';
  throw new Error('TTS 参数须恰好包含一个 {jobFile}，或各一个 {language}、{textFile}、{output}；不能混用');
}
const clean = (text: string): string => text.normalize('NFC').replace(/[\r\n\t\u0000-\u001F]/gu, ' ').replace(/\s+/gu, ' ').trim();
const captionText = (text: string): string => text.replaceAll('<', '‹').replaceAll('>', '›').replaceAll('{', '｛').replaceAll('}', '｝');

export function command(file: string, args: string[], cwd: string, timeoutMs = 180_000, stream: 'stdout'|'stderr' = 'stdout'): Promise<string> {
  return new Promise((ok, fail) => {
    const child = spawn(file, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout = (stdout + chunk).slice(-262_144); });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-65_536); });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    timer.unref();
    child.on('error', error => { clearTimeout(timer); fail(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) ok(stream === 'stderr' ? stderr : stdout);
      else fail(new Error(`${file} ${timedOut ? 'timed out' : `failed (${code ?? signal})`}: ${stderr.slice(-2500)}`));
    });
  });
}

/** Keep the full decode check. Inspect sustained black frames and the final encoded audio in that same pass. */
export async function inspectLifeVideo(ffmpeg: string, work: string, file: string) {
  const report = await command(ffmpeg, ['-v','info','-hide_banner','-nostats','-xerror','-i',file,
    '-vf','blackdetect=d=0.10:pic_th=0.99:pix_th=0.02','-af','volumedetect','-f','null','-'],work,180_000,'stderr');
  if (/black_start:/u.test(report)) throw new Error('成片出现连续黑屏，请核对镜头衔接');
  const peak_db = Number(/max_volume:\s*(-?[\d.]+) dB/u.exec(report)?.[1]);
  if (!Number.isFinite(peak_db) || peak_db <= -55) throw new Error('成片静音、音量过低或缺少音频测量');
  return {peak_db,black_intervals:0};
}

function assertBelow(root: string, target: string): void {
  const path = relative(root, target);
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error('媒体输出必须位于项目目录内');
}

export async function projectOutput(outputDir: string, { createNew = false } = {}): Promise<string> {
  const lexicalRoot = projectRoot();
  const abs = resolve(lexicalRoot, outputDir);
  assertBelow(lexicalRoot, abs);
  const root = await realpath(lexicalRoot);
  const parts = relative(lexicalRoot, abs).split(sep);
  let previous = root;
  for (const [index, part] of parts.entries()) {
    previous = join(previous, part);
    if (createNew && index === parts.length - 1) {
      await mkdir(previous);
      return previous;
    }
    try {
      // Reject junctions and symlinks, including intermediate directories.
      if (!(await lstat(previous)).isDirectory() || (await realpath(previous)) !== previous) throw new Error(`媒体目录必须是项目内普通目录：${part}`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      // EEXIST is allowed only for a real directory subsequently rechecked.
      await mkdir(previous).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'EEXIST') throw err; });
      if (!(await lstat(previous)).isDirectory() || (await realpath(previous)) !== previous) throw new Error(`媒体目录必须是项目内普通目录：${part}`);
    }
  }
  return previous;
}

// Use full-width equivalents for editorial limits and conservative widths for the mobile typesetting.
const units = (s: string): number => Array.from(s).reduce((sum, char) => sum + (/^[\u0000-\u007f]$/u.test(char) ? 0.62 : 1), 0);
export function wrap(text: string, width: number, measure = units, stickClosing = false): string[] {
  const parts = text.match(/[A-Za-z0-9][A-Za-z0-9.+/%_-]*|./gu) ?? [];
  const chunks: string[] = [];
  for (const part of parts) {
    const previous = chunks.at(-1);
    // Treat closing punctuation as part of the preceding unit so it cannot wrap alone.
    if (stickClosing && /^[。！？、，；：）】》」』”’…,.!?;:)]$/u.test(part) && previous?.trim()) {
      const glyphs = Array.from(previous);
      const tail = glyphs.at(-1)!;
      if (measure(previous + part) <= width) { chunks[chunks.length - 1] = previous + part; continue; }
      if (measure(tail + part) <= width && glyphs.length > 1) {
        chunks[chunks.length - 1] = glyphs.slice(0, -1).join('');
        chunks.push(tail + part);
        continue;
      }
    }
    if (measure(part) <= width) { chunks.push(part); continue; }
    let chunk = '';
    for (const glyph of part) {
      if (chunk && measure(chunk + glyph) > width) { chunks.push(chunk); chunk = ''; }
      chunk += glyph;
    }
    if (chunk) chunks.push(chunk);
  }
  const result: string[] = [];
  let line = '';
  for (const chunk of chunks) {
    if (line && measure(line + chunk) > width) { result.push(line.trim()); line = ''; }
    line = line ? line + chunk : chunk.trimStart();
  }
  if (line.trim()) result.push(line.trim());
  // 中文字幕优先在停顿处折行。没有合适的停顿时，只对孤字按词边界重排。
  const tail = result.at(-1), previous = result.at(-2);
  if (previous && tail && text.trimEnd().endsWith(previous + tail)) {
    const joined = previous + tail;
    if (stickClosing) {
      const pauses = Array.from(joined.matchAll(/[，。！？；：](?=[\p{Script=Han}A-Za-z0-9])/gu), match => {
        const index = match.index + 1;
        const left = joined.slice(0, index), right = joined.slice(index);
        return { left, right, a: measure(left), b: measure(right) };
      }).filter(({a,b}) => a >= 3 && b >= 3 && a <= width && b <= width);
      const best = pauses.sort((p,q) => Math.abs(p.a - p.b) - Math.abs(q.a - q.b))[0];
      if (best) return [...result.slice(0, -2), best.left, best.right];
    }
    if (!/^\p{Script=Han}{1,2}\p{P}*$/u.test(tail)) return result;
    const breaks = Array.from(new Intl.Segmenter('zh-CN', {granularity:'word'}).segment(joined))
      .filter(({index, isWordLike}) => isWordLike && index > 0 && index < previous.length
        && /\p{Script=Han}/u.test(joined[index]!) && !/[\s（《“「]$/u.test(joined.slice(0, index)))
      .map(({index}) => {
        const left = joined.slice(0, index), right = joined.slice(index);
        const a = measure(left), b = measure(right);
        const score = Math.abs(a - b) - (/[，。！？；、：]$/u.test(left) ? width / 2 : 0);
        return {left, right, a, b, score};
      })
      .filter(({a,b}) => a >= 3 && b >= 3 && b <= width)
      .sort((a,b) => a.score - b.score);
    const best = breaks[0];
    if (best) result.splice(-2, 2, best.left, best.right);
  }
  return result;
}

function cueStrings(narration: string, lang: LifeLanguage): string[] {
  const segmenter = new Intl.Segmenter(lang, { granularity: 'sentence' });
  const result: string[] = [];
  for (const { segment } of segmenter.segment(narration)) {
    const sentence = segment.trim();
    if (!sentence) continue;
    if (units(sentence) > 48) throw new Error(`旁白句子过长，第 ${result.length + 1} 句最多 48 个显示单位，请按语意用句号拆分`);
    result.push(sentence);
  }
  return result;
}

function srtTime(ms: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
}

export async function chooseFont(language: LifeLanguage, override?: string): Promise<string> {
  const linux = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf'];
  const windows = join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'msyh.ttc');
  const mac = '/System/Library/Fonts/PingFang.ttc';
  for (const path of override ? [resolve(override)] : process.platform === 'win32' ? [windows] : process.platform === 'darwin' ? [mac] : linux) {
    if ((await stat(path).catch(() => undefined))?.isFile()) return path;
  }
  throw new Error(`找不到 ${language} 字体；请用媒体配置指定本机字体文件`);
}

interface ProbeStream { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; sample_aspect_ratio?: string; pix_fmt?: string; sample_rate?: string }
async function probe(ffprobe: string, file: string, cwd: string): Promise<{ duration: number; streams: ProbeStream[] }> {
  const raw = JSON.parse(await command(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], cwd)) as {
    format?: { duration?: string }; streams?: ProbeStream[]
  };
  const duration = Number(raw.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(raw.streams)) throw new Error(`无有效媒体时长或轨道：${file}`);
  return { duration, streams: raw.streams };
}

async function assertFaststart(output: string): Promise<void> {
  const buffer = await readFile(output);
  for (let offset = 0; offset + 8 <= buffer.length;) {
    const size = buffer.readUInt32BE(offset);
    const tag = buffer.toString('latin1', offset + 4, offset + 8);
    if (tag === 'moov') return;
    if (tag === 'mdat') break;
    if (size < 8 || offset + size > buffer.length) break;
    offset += size;
  }
  throw new Error('MP4 未通过 faststart 检查');
}

export const draw = (file: string, size: number, x: number | string, y: number | string, color: string, spacing = 14, extra = '') =>
  `drawtext=fontfile=font.bin:textfile=${file}:expansion=none:fontsize=${size}:fontcolor=0x${color}:x='${x}':y='${y}':line_spacing=${spacing}${extra}`;

// Position each line independently: drawtext's multiline advance differs across fonts,
// and using it to center a three-line block can make the last line drop out of the panel.
export const writeTextLines = (dir: string, prefix: string, lines: string[]): Promise<string[]> =>
  Promise.all(lines.map(async (line, i) => {
    const file = `${prefix}-${i}.txt`;
    await writeFile(join(dir, file), line);
    return file;
  }));


function parseVisual(raw: LifeVisual | undefined, index: number, total: number): LifeVisual {
  if (!raw) {
    const layout = index === 0 ? 'moment' : index === total - 1 ? 'resolve' : index % 2 ? 'compare' : 'explain';
    return { layout, prop: 'book' };
  }
  if (!LIFE_LAYOUTS.includes(raw.layout) || !LIFE_PROPS.includes(raw.prop)) throw new Error('不支持的分镜视觉布局或道具');
  if (raw.layout === 'canvas') {
    if (raw.labels !== undefined || raw.panels !== undefined) throw new Error('canvas 不接受旧面板和标签');
    return {layout:raw.layout,prop:raw.prop,canvas:parseLifeCanvas(raw.canvas,'visual.canvas')};
  }
  if (raw.canvas !== undefined) throw new Error('只有 canvas 布局可以指定图层');
  if (raw.labels !== undefined && (!Array.isArray(raw.labels)
    || raw.labels.length < (raw.layout === 'compare' || raw.layout === 'steps' ? 2 : 1)
    || raw.labels.length > (raw.layout === 'steps' ? 3 : 2)
    || raw.labels.some(label => typeof label !== 'string' || !clean(label) || layoutUnits(clean(label)) > 8))) {
    throw new Error('分镜视觉标签数量不匹配，或文字超过 8 个显示单位');
  }
  return {layout: raw.layout, prop: raw.prop, ...(raw.labels ? {labels: raw.labels.map(clean)} : {}),
    ...(raw.panels === undefined ? {} : {panels: parseLifePanels(raw.panels, raw.layout)})};
}

export function prepareLifeScenes(scenes: LifeMediaScene[], language: LifeLanguage, look?: LifeVideoLook) {
  if (language !== 'zh-CN') throw new Error('未知的媒体语言');
  if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > 16) throw new Error('媒体要求 1–16 个分镜');
  const parsed = parseAll(scenes, (scene, index) => {
    if (typeof scene?.narration !== 'string' || typeof scene.headline !== 'string' || (scene.detail !== undefined && typeof scene.detail !== 'string')) throw new Error(`分镜 ${index + 1} 文案缺失或格式错误`);
    const headline = scene.visual?.layout === 'canvas' ? [clean(scene.headline)] : wrap(clean(scene.headline), 10, layoutUnits, true);
    const detail = wrap(clean(scene.detail ?? ''), 21, layoutUnits, true);
    try {
      const cues = cueStrings(clean(scene.narration), language);
      const captionLines = cues.map(cue => wrap(captionText(cue), 17, layoutUnits, true));
      if (headline.length < 1 || headline.length > 3 || detail.length > 4 || cues.length < 1 || cues.length > 8) throw new Error('分镜文字为空或过长，请缩短画面文案和旁白');
      if (captionLines.some(lines => lines.length > 3)) throw new Error('字幕超过三行；请拆短旁白');
      const visual = parseVisual(scene.visual, index, scenes.length);
      if (visual.canvas?.layers.some(layer => (layer.cue ?? 0) >= cues.length)) throw new Error('canvas 图层 cue 必须指向本镜实际存在的旁白句，从 0 开始');
      if (!visual.canvas && scene.visual_action?.visual_type === 'process') visual.followSteps = true;
      const path = visual.panels?.[0]?.focus_path;
      if (path && (path.length > cues.length || cues.slice(0, path.length).some(cue => !/[\p{L}\p{N}]/u.test(cue)))) {
        throw new Error('focus_path 每一行都需要一句有内容的旁白；按顺序对应前几句或仅保留 focus');
      }
      if (look === 'studio' && headline.length === 1 && detail.length <= 1 && visual.layout !== 'steps'
        && (!visual.labels || visual.layout === 'compare') && visual.panels?.every(p => p.image_sha256 && p.lines.length === 1)) {
        visual.studioPoster = true;
      }
      return { headline, detail, cues, captionLines, visual };
    } catch (error) {
      throw new Error(`${language} 分镜 ${index + 1}：${error instanceof Error ? error.message : String(error)}`, {cause: error});
    }
  });
  if (parsed.reduce((count, scene) => count + scene.cues.length, 0) > 40) throw new Error('全片最多 40 个字幕句');
  return parsed;
}

// 有 from 的对象先停在起点，轮到这一句再移动。没有 from 的对象到句首才出现。
function canvasPose(layer: CanvasLayer, x: number, y: number, clock: string, at: (cue: number) => number, duration: number) {
  const start = at(layer.cue ?? 0);
  if (!layer.from) return {x:String(x),y:String(y),show:start ? `:enable='gte(${clock},${start.toFixed(6)})'` : ''};
  const ease = eased(clock,start,Math.min(.42,(duration-start)*.7));
  return {x:`${x}+(${layer.from[0]})*${ease}`,y:`${y}+(${layer.from[1]})*${ease}`,show:''};
}

/** Shared text placement for static layout proofs and the production compositor. */
async function prepareSceneText(work: string, prefix: string, scene: ReturnType<typeof prepareLifeScenes>[number],
  plan: LifeMotion, index: number, total: number) {
  if (scene.visual.canvas) {
    const files = await writeTextLines(work,`${prefix}-canvas`,plan.textSlots.map(slot => slot.text));
    return (clock: string, at: (cue: number) => number, _last: number, _cover = false, duration = 10) =>
      plan.textSlots.map((slot,i) => {
        const pose = canvasPose(slot.canvasLayer!,slot.x,slot.y,clock,at,duration);
        return draw(files[i]!,slot.size,pose.x,`${pose.y}-text_h/2`,slot.color,0,`:borderw=${slot.size >= 64 ? 2 : 1}:bordercolor=0x${slot.color}${pose.show}`);
      });
  }
  const headline = await writeTextLines(work, `${prefix}-headline`, scene.headline);
  const detail = await writeTextLines(work, `${prefix}-detail`, scene.detail);
  const labels = await writeTextLines(work, `${prefix}-label`, scene.visual.labels ?? []);
  const panels = await writeTextLines(work, `${prefix}-panel-text`, plan.textSlots.map(slot => slot.text));
  const [folio] = await writeTextLines(work, `${prefix}-folio`, [`${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`]);
  const p = plan.palette;
  const titleSize = index === 0 || index === total - 1 ? 72 : plan.look === 'kinetic-type' ? 69 : 62;
  const poster = scene.visual.studioPoster;
  const headlineY = poster ? (scene.visual.layout === 'moment' ? 899 : 349) : plan.look === 'studio' ? 873 : 343;
  const headlineX = (row: number) => poster || plan.look === 'proof-board' ? '486-text_w/2'
    : plan.look === 'workflow' || (plan.look === 'kinetic-type' && row % 2 === 1) ? '852-text_w' : '120';
  return (clock: string, enterAt: (beat: number, settle?: number) => number, lastBeat: number, cover = false, duration = 10): string[] => {
    const titleMove = eased(clock, .10, .42);
    const reveal = eased(clock, enterAt(lastBeat), .30);
    return [
      draw('brand.txt', 28, 153, '246-text_h/2', p.soft, 0, `:borderw=1:bordercolor=0x${p.soft}`),
      ...(cover ? [] : [draw(folio!, 27, '852-text_w', '246-text_h/2', p.soft, 0, `:borderw=1:bordercolor=0x${p.soft}`)]),
      ...headline.map((file, row) => {
        const x = headlineX(row);
        const title = draw(file, titleSize, index && plan.look === 'kinetic-type' ? `${x}+${row%2 ? 18:-18}*${titleMove}` : x,
          `${headlineY + row * (titleSize+10)}-text_h/2${index && plan.look !== 'kinetic-type' ? `+12*${titleMove}` : ''}`,
          p.ink, 0, `:borderw=${plan.look === 'documentary' ? 1 : 3}:bordercolor=0x${p.ink}${index ? `:alpha='1-${titleMove}'` : ''}`);
        return plan.look === 'documentary' ? title.replace('fontfile=font.bin','fontfile=headline.bin') : title;
      }),
      ...panels.map((file, i) => {
        const slot = plan.textSlots[i]!;
        const pose = slot.surface ? surfaceTransform(slot.surface,clock,enterAt,duration) : undefined;
        const alpha = pose ? `:alpha='${pose.alpha}'` : slot.beat === undefined ? '' : `:alpha='1-${eased(clock, enterAt(slot.beat), .15)}'`;
        return draw(file, slot.size, pose ? `${slot.x}+(${pose.x})` : slot.x, `${slot.y}-text_h/2${pose?`+(${pose.y})`:''}`, slot.color, 0,
          `:borderw=${slot.weight ?? 1}:bordercolor=0x${slot.color}${alpha}`);
      }),
      ...labels.map((file, i) => {
        const {x, y, beat, surface} = plan.labelSlots[i]!;
        const pose = surface ? surfaceTransform(surface,clock,enterAt,duration) : undefined;
        const ease = plan.evidenceReady && scene.visual.layout === 'compare' ? '0' : eased(clock, enterAt(beat), .28);
        return draw(file, 34, `${x}-text_w/2${pose?`+(${pose.x})`:''}`, `${y}-text_h/2+7*${ease}${pose?`+(${pose.y})`:''}`, p.ink, 0,
          `:borderw=1:bordercolor=0x${p.ink}:alpha='(1-${ease})${pose?`*${pose.alpha}`:''}'`);
      }),
      ...(cover && !poster ? [] : detail).map((file, row) => draw(file, poster ? 35 : 32, 120,
        `${poster ? 1177 : 1102 + row * 37}-text_h/2+17*${reveal}`, poster ? p.white : p.soft, 0,
        `${poster ? ':borderw=1:bordercolor=0x'+p.white : ':borderw=1:bordercolor=0x'+p.soft}:alpha='1-${reveal}'`)),
    ];
  };
}

function captionFilters(files: string[], white: string): string[] {
  return files.map((file, row) => draw(file, caption.size, `${caption.x + caption.width / 2}-text_w/2`,
    `${caption.y + caption.height / 2 + (row - (files.length - 1) / 2) * caption.linePitch}-text_h/2`,
    white, 0, `:borderw=1:bordercolor=0x${white}`));
}

/** Reuse the full-bleed plate outside the content window; decorative marks may extend there, foreground may not. */
function safePictureGraph(overlays: string[], lastLayer: number, text: string) {
  const crop = `crop=${safe.right-safe.left}:${safe.bottom-safe.top}:${safe.left}:${safe.top}`;
  return `[0:v]format=yuv420p,split[stage][paper];${overlays.join(';')};[layer${lastLayer}]${text},${crop}[safe];` +
    `[paper][safe]overlay=${safe.left}:${safe.top},setsar=1[picture]`;
}

/** Render with final, registered object and text positions. The cover is not a random frame from a moving shot. */
async function composeStill(ffmpeg: string, work: string, background: string, plan: LifeMotion, text: string[], file: string) {
  const overlays = plan.layers.map((layer, i) =>
    `[${i === 0 ? 'stage' : `layer${i}`}][${i+1}:v]overlay=${layer.x}:${layer.y}:format=yuv420[layer${i+1}]`);
  const graph = safePictureGraph(overlays,plan.layers.length,text.join(','));
  await command(ffmpeg,['-v','error','-n','-filter_complex_threads','2','-i',background,
    ...plan.layers.flatMap(layer=>['-i',layer.file]),'-filter_complex',graph,'-map','[picture]','-frames:v','1',
    ...(file.endsWith('.jpg')?['-q:v','2']:[]),'-threads','1',file],work);
}

async function prepareFonts(work: string, font: string, look?: LifeVideoLook) {
  await copyFile(font,join(work,'font.bin'));
  if (look === 'documentary') await copyFile(join(projectRoot(),'assets/fonts/NotoSerifSC-VF.ttf'),join(work,'headline.bin'));
}

function sceneBackground(work: string, palette: LifeMotion['palette'], look?: LifeVideoLook) {
  let regular: Promise<string> | undefined, poster: Promise<string> | undefined;
  const plates = new Map<string,Promise<string>>();
  return (visual: LifeVisual) => {
    if (visual.canvas) {
      const color = visual.canvas.background;
      if (!plates.has(color)) plates.set(color,canvasBackdrop(work,color));
      return plates.get(color)!;
    }
    return visual.studioPoster
      ? (poster ??= prepareLifeBackdrop(work,palette,look,true,true))
      : (regular ??= prepareLifeBackdrop(work,palette,look));
  };
}

/** Static final poses only: no TTS, timing estimate, motion review or production receipt. */
export async function renderLifeStoryboard(input: Pick<LifeMediaInput, 'scenes' | 'outputDir' | 'fontFile' | 'ffmpeg' | 'look'>): Promise<string[]> {
  const parsed = prepareLifeScenes(input.scenes, 'zh-CN', input.look);
  const output = await projectOutput(input.outputDir);
  const work = await mkdtemp(join(output, '.storyboard-'));
  const committed: string[] = [];
  try {
    await prepareFonts(work,await chooseFont('zh-CN', input.fontFile),input.look);
    await writeFile(join(work, 'brand.txt'), LIFE_BRAND);
    const palette = lifePaletteFor(parsed[0]!.visual.prop,input.look);
    const backgroundFor = sceneBackground(work,palette,input.look);
    const verified = await prepareProofImages(work, parsed.map(s => s.visual), input.ffmpeg ?? 'ffmpeg', command);
    for (const [i, scene] of parsed.entries()) {
      const prefix = `scene-${String(i + 1).padStart(2, '0')}`;
      const background = await backgroundFor(scene.visual);
      const plan = await prepareMotion(work, prefix, scene.visual, palette, background, i === 0, verified,input.look);
      const text = await prepareSceneText(work, prefix, scene, plan, i, parsed.length);
      const longest = scene.captionLines.reduce((a, b) => a.join('').length >= b.join('').length ? a : b);
      const subtitle = await writeTextLines(work, `${prefix}-caption`, longest);
      await composeStill(input.ffmpeg ?? 'ffmpeg',work,background,plan,[...text('10',()=>0,0),...captionFilters(subtitle,scene.visual.studioPoster ? palette.ink : palette.white)],`${prefix}.png`);
      const target = join(output, `${prefix}.png`);
      await copyFile(join(work, `${prefix}.png`), target, constants.COPYFILE_EXCL);
      committed.push(target);
    }
    return committed;
  } catch (error) {
    await Promise.all(committed.map(path => rm(path, {force: true})));
    throw error;
  } finally {
    await rm(work, {recursive: true, force: true});
  }
}

/** 只用已渲染的静帧核对画面。去掉字幕区，保留标题、证据与说明。 */
export async function renderLifeOverview(output: string, ffmpeg: string, scenes: string[], pages?: string[]) {
  const sheet = async (images: string[], name: string, filter: string) => {
    const cells = images.map((_, i) => `[${i}:v]${filter},setsar=1,format=rgb24[c${i}]`);
    const joinCells = images.map((_, i) => `[c${i}]`).join('') + `concat=n=${images.length}:v=1:a=0,` +
      `tile=3x${Math.ceil(images.length / 3)}:nb_frames=${images.length}:padding=12:color=0x272C31[grid]`;
    await command(ffmpeg, ['-v','error','-n','-filter_complex_threads','2', ...images.flatMap(file => ['-i',file]),
      '-filter_complex',[...cells,joinCells].join(';'),'-map','[grid]','-frames:v','1','-threads','1',name], output);
    return join(output, name);
  };
  const muted = await sheet(scenes, '去字幕分镜.png', `crop=iw:1056:0:${caption.y - 1056},scale=360:352`);
  const note = pages && await sheet(pages, '图文总览.png', 'scale=360:480');
  return {muted, note};
}

// 保留本批次的真实测量。内部作业路径、参考音配置及全文不进入交付摘要。
async function readVoiceSummary(work: string, segments: {id:string; output:string}[]) {
  const file = join(work, 'tts_result.json');
  const data = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (data === undefined) return; // 通用 PCM 提供方不生成 CosyVoice 回执。
  const receipt = JSON.parse(data);
  const {engine, device_used, sample_rate, acoustic, decoder, synthesis, peak_vram_mib, peak_vram_reserved_mib, load_s} = receipt;
  if (engine?.name !== 'cosyvoice3' || typeof engine.model !== 'string' || !Number.isFinite(engine.speed)
    || !['cpu','cuda'].includes(device_used) || sample_rate !== 24000 || !Array.isArray(receipt.segments)
    || receipt.segments.length !== segments.length || !Array.isArray(receipt.failures) || receipt.failures.length
    || segments.some(({id, output}, i) => receipt.segments[i]?.id !== id || receipt.segments[i].out_path !== output)
    || ![acoustic, decoder, synthesis].every(row => typeof row?.backend === 'string')
    || ![peak_vram_mib, peak_vram_reserved_mib, load_s].every(Number.isFinite)) {
    throw new Error('CosyVoice3 配音回执与批量作业不符');
  }
  return {engine:engine.name, model:engine.model, speed:engine.speed, segments:segments.length, device_used, sample_rate,
    acoustic, decoder, synthesis, peak_vram_mib, peak_vram_reserved_mib, load_s};
}

export async function renderLifeVideo(input: LifeMediaInput): Promise<LifeMediaResult> {
  const { language, scenes } = input;
  const parsed = prepareLifeScenes(scenes, language, input.look);
  const ttsArgs = input.ttsArgs ?? [...REQUIRED];
  if (!input.ttsExecutable?.trim()) throw new Error('TTS 必须配置执行器');
  const ttsMode = lifeTtsMode(ttsArgs);
  const output = await projectOutput(input.outputDir);
  const font = await chooseFont(language, input.fontFile);
  const ffmpeg = input.ffmpeg ? (input.ffmpeg.includes('/') || input.ffmpeg.includes('\\') ? resolve(input.ffmpeg) : input.ffmpeg) : 'ffmpeg';
  const ffprobe = input.ffprobe ? (input.ffprobe.includes('/') || input.ffprobe.includes('\\') ? resolve(input.ffprobe) : input.ffprobe) : 'ffprobe';
  const tts = input.ttsExecutable.includes('/') || input.ttsExecutable.includes('\\') ? resolve(input.ttsExecutable) : input.ttsExecutable;
  const work = await mkdtemp(join(output, '.life-media-'));
  const videoPath = join(output, 'video.mp4');
  const subtitlePath = join(output, 'captions.srt');
  const coverPath = join(output,'cover.jpg');
  const committed: string[] = [];
  try {
    await prepareFonts(work,font,input.look);
    await writeFile(join(work, 'brand.txt'), LIFE_BRAND);
    const verified = await prepareProofImages(work, parsed.map(s => s.visual), ffmpeg, command);
    let voice: LifeMediaResult['inspection']['voice'];
    if (ttsMode === 'batch') {
      const jobFile = join(work, 'speech-job.json');
      const segments = parsed.flatMap((scene, index) => scene.cues.map((text, cueIndex) => ({
        id: `s${index}-c${cueIndex}`, text, output: join(work, `s${index}-c${cueIndex}-source.wav`),
      })));
      await writeFile(jobFile, JSON.stringify({ schema_version: '1.0.0', language, segments }));
      await command(tts, ttsArgs.map(arg => arg === '{jobFile}' ? jobFile : arg), projectRoot(), 600_000);
      voice = await readVoiceSummary(work, segments);
    }
    const clips: string[] = [], wavs: string[] = [], captions: string[] = [];
    const timings: LifeMediaResult['inspection']['scenes'] = [];
    let frames = 0;
    const palette = lifePaletteFor(parsed[0]!.visual.prop,input.look);
    const backgroundFor = sceneBackground(work,palette,input.look);
    let previous: { plan: LifeMotion; pose: [number, number] } | undefined;
    const motion: LifeMediaResult['motion'] = { renderer: LIFE_MOTION_RENDERER, matched: 0, handoffs: 0 };
    for (const [index, scene] of parsed.entries()) {
      const scenePrefix = `s${index}`;
      const continuing = sameEvidenceStage(parsed[index-1]?.visual,scene.visual);
      const plan = await prepareMotion(work, scenePrefix, scene.visual, palette, await backgroundFor(scene.visual), index === 0 || continuing, verified,input.look);
      const sceneText = await prepareSceneText(work, scenePrefix, scene, plan, index, parsed.length);
      if (index === 0) {
        const plate = scene.visual.canvas ? await canvasBackdrop(work,scene.visual.canvas.background,false)
          : await prepareLifeBackdrop(work,palette,input.look,false,scene.visual.studioPoster);
        await composeStill(ffmpeg,work,plate,plan,sceneText('10',()=>0,0,true),'cover.jpg');
        const decoded = JSON.parse(await command(ffprobe,['-v','error','-show_entries','stream=codec_name,width,height','-of','json','cover.jpg'],work));
        const [cover] = Array.isArray(decoded?.streams) ? decoded.streams : [];
        if (decoded?.streams?.length !== 1 || cover?.codec_name !== 'mjpeg' || cover.width !== width || cover.height !== height)
          throw new Error('抖音封面须为 1080×1920 的独立 JPEG');
      }
      const bridge = previous && !previous.plan.fixedSurface && !plan.fixedSurface ? bridgeHero(previous.plan, plan, previous.pose) : undefined;
      if (bridge) motion[bridge.kind === 'match' ? 'matched' : 'handoffs']++;
      const audioCues: {prefix: string; audio: string; cueFrames: number; startFrame: number}[] = [];
      const cues: LifeMediaResult['inspection']['scenes'][number]['cues'] = [];
      let decodedFrames = frames;
      for (const [cueIndex, cue] of scene.cues.entries()) {
        const prefix = `${scenePrefix}-c${cueIndex}`;
        const textFile = `${prefix}.txt`, spoken = `${prefix}-source.wav`, audio = `${prefix}.wav`;
        await writeFile(join(work, textFile), cue);
        const argMap: Record<string, string> = {
          '{language}': language, '{textFile}': join(work, textFile), '{output}': join(work, spoken),
        };
        if (ttsMode === 'cue') await command(tts, ttsArgs.map(arg => Object.hasOwn(argMap, arg) ? argMap[arg]! : arg), projectRoot());
        if (!(await lstat(join(work, spoken))).isFile()) throw new Error('TTS 未输出普通 WAV 文件');
        const source = await probe(ffprobe, spoken, work);
        if (source.streams.length !== 1 || source.streams[0]?.codec_type !== 'audio' || !source.streams[0].codec_name?.startsWith('pcm_')
          || source.duration < 0.2 || source.duration > MAX_CUE_SECONDS) throw new Error('TTS 必须为每句输出 0.2–12 秒 PCM WAV');
        const cueFrames = Math.ceil(source.duration * FPS);
        const start_ms = Math.round(decodedFrames * 1000 / FPS);
        decodedFrames += cueFrames;
        cues.push({id:prefix, start_ms, end_ms:Math.round(decodedFrames * 1000 / FPS), spoken_ms:Math.round(source.duration * 1000)});
        if (decodedFrames > MAX_VIDEO_SECONDS * FPS) throw new Error('视频超过 180 秒');
        // Check actual amplitude; an empty/silent track is a provider failure, not valid dubbing.
        const volumeLog = join(work, `${prefix}-amplitude.txt`);
        await command(ffmpeg, ['-v', 'error', '-y', '-i', spoken, '-af', `astats=metadata=1:reset=0,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=${prefix}-amplitude.txt`, '-f', 'null', '-'], work);
        const peak = [...(await readFile(volumeLog, 'utf8')).matchAll(/Peak_level=(-?(?:\d+(?:\.\d+)?|inf))/gu)].at(-1)?.[1];
        if (!peak || !Number.isFinite(Number(peak)) || Number(peak) <= -55) throw new Error('TTS 输出静音或音量过低，拒绝无声成片');
        await command(ffmpeg, ['-v', 'error', '-y', '-i', spoken, '-af', `aresample=${HZ},apad,atrim=end_sample=${cueFrames * (HZ / FPS)}`,
          '-ar', String(HZ), '-ac', '1', '-c:a', 'pcm_s16le', audio], work);
        audioCues.push({prefix, audio, cueFrames, startFrame: decodedFrames - frames - cueFrames});
      }
      const beats = scene.visual.canvas ? audioCues.map(cue => cue.startFrame / FPS)
        : diagramBeats(audioCues.map(cue => cue.cueFrames),
        Math.max(1, scene.visual.labels?.length ?? 0, ...plan.layers.map(layer => layer.before && audioCues.length > 1 ? 2 : (layer.beat ?? 0) + 1)), FPS);
      const duration = (decodedFrames - frames) / FPS;
      timings.push({scene:index+1,start_frame:frames,end_frame:decodedFrames,
        cues, cue_frames:audioCues.map(c=>c.cueFrames),beats_seconds:beats});
      let sceneFrames = 0;
      for (const [cueIndex, {prefix, audio, cueFrames}] of audioCues.entries()) {
        const clip = `${prefix}.mp4`;
        const lines = scene.captionLines[cueIndex]!;
        const subtitle = await writeTextLines(work, `${prefix}-caption`, lines);
        const clock = `(t+${(sceneFrames / FPS).toFixed(6)})`;
        // Keep one scene clock across sentence clips, so the visual does not restart with each caption.
        const layers = [...(bridge?.outgoing ? [bridge.outgoing] : []), ...plan.layers];
        const highlightCap = plan.evidenceReady && scene.visual.layout === 'compare' ? 1.45 : Infinity;
        const enterAt = (beat: number, settle = 0) => scene.visual.canvas ? beats[beat]! : Math.min(duration * .78, Math.min(beats[beat]!, highlightCap) + settle);
        const loopImage = (file: string) => ['-loop', '1', '-framerate', String(FPS), '-i', file];
        const inputs = layers.flatMap(layer => layer.before ? loopImage(layer.file) : ['-i',layer.file]);
        let nextInput = layers.length + 1;
        const overlays = layers.map((layer, number) => {
          const base = number === 0 ? '[stage]' : `[layer${number}]`;
          let x: string, y: string;
          if (layer.canvasLayer) {
            const pose = canvasPose(layer.canvasLayer,layer.x,layer.y,clock,enterAt,duration);
            return `${base}[${number+1}:v]overlay=x='${pose.x}':y='${pose.y}':eval=frame:format=yuv420${pose.show}[layer${number+1}]`;
          }
          if (layer === bridge?.outgoing) {
            const progress = `(1-${eased(clock, 0, .48)})`;
            x = `${layer.x}-(${layer.x - safe.left + 344})*${progress}`;
            y = `${layer.y}+55*${progress}`;
          } else if (layer === plan.hero && bridge) {
            const ease = bridgeEase(clock);
            x = `${layer.x}+(${bridge.from[0] - layer.x})*${ease}`;
            y = `${layer.y}+(${bridge.from[1] - layer.y})*${ease}`;
          } else if (layer.readingOffsets) {
            x = String(layer.x);
            y = continuing ? String(layer.y) : `${layer.y}+(${readingShift(layer.readingOffsets,cueIndex,cueFrames/FPS)})`;
          } else if (layer.track?.length) {
            const stops = layer.track;
            const axis = (k: 'x' | 'y') => stops.slice(1).reduce((expr,stop,i) => {
              const span = Math.max(1/FPS,Math.min(.34,enterAt(stop.beat)-enterAt(stops[i]!.beat)));
              return `${expr}+(${stop[k]-stops[i]![k]})*(1-${eased(clock,enterAt(stop.beat),span)})`;
            },String(stops[0]![k]));
            x = axis('x'); y = axis('y');
          } else {
            const delay = layer.beat === undefined ? layer.delay : enterAt(layer.beat, layer.delay);
            const ease = eased(clock, delay, layer.length);
            x = `${layer.x}+(${layer.dx})*${ease}`;
            y = `${layer.y}+(${layer.dy})*${ease}+${layer.drift}*sin(${clock}*2.7)*(1-${ease})`;
          }
          let source = `[${number+1}:v]`, sourceFilters = '';
          if (layer.surface) {
            const pose=surfaceTransform(layer.surface,clock,enterAt,duration);
            x += `+(${pose.x})`; y += `+(${pose.y})`;
            const timing=surfaceTiming(layer.surface,enterAt,duration), offset=sceneFrames/FPS;
            // Replay a tiny source stream from its scene origin, then trim to the current cue.
            // A fade must not restart when only the subtitle/audio sentence changes.
            if(offset < timing.delay+timing.length) {
              source=`[surface${number}]`;
              sourceFilters=`[${number+1}:v]format=rgba,loop=loop=-1:size=1:start=0,settb=expr=1/${FPS},setpts=N,`+
                `fade=t=in:st=${timing.delay.toFixed(3)}:d=${timing.length.toFixed(3)}:alpha=1,`+
                `trim=start=${offset.toFixed(6)},setpts=PTS-STARTPTS${source};`;
            }
          }
          const show = layer.beat !== undefined ? `:enable='gte(${clock},${enterAt(layer.beat, layer.delay).toFixed(3)})'` : '';
          if (layer.before) {
            // Reveal aligned pixels in place, including alpha. T is local to a subtitle clip.
            inputs.push(...loopImage(layer.before));
            const start = enterAt(index && beats.length > 1 ? 1 : 0, index ? .04 : .32);
            const span = Math.min(.86, Math.max(1 / FPS, duration - start - .18));
            const remaining = eased(clock.replace('t','T'), start, span);
            return `[${nextInput++}:v]format=yuva444p[before${number}];[${number+1}:v]format=yuva444p[after${number}];` +
              `[before${number}][after${number}]blend=all_expr='if(lt(X,W*(1-${remaining})),B,A)'[reveal${number}];` +
              `${base}[reveal${number}]overlay=${layer.x}:${layer.y}:format=yuv420[layer${number+1}]`;
          }
          if (layer.wipe) {
            // Animate the annotation within its own transparent mask, never across adjoining text.
            // Use the shared scene clock; a new subtitle clip resumes, rather than replaying, the stroke.
            const {width: w, height: h, axis='x'} = layer.wipe;
            const delay = enterAt(layer.beat!, layer.delay);
            const length = Math.min(layer.length, Math.max(1 / FPS, duration - delay - 1 / FPS));
            const progress = eased(clock, delay, length);
            return sourceFilters + `color=c=black@0:s=${w}x${h}:r=${FPS},format=yuva420p[mask${number}];` +
              `[mask${number}]${source}overlay=x='${axis==='x'?`-${w}*${progress}`:'0'}':y='${axis==='y'?`-${h}*${progress}`:'0'}':format=auto[stroke${number}];` +
              `${base}[stroke${number}]overlay=x='${x}':y='${y}':eval=frame:format=yuv420[layer${number + 1}]`;
          }
          return sourceFilters + `${base}${source}overlay=x='${x}':y='${y}':eval=frame:eof_action=repeat:format=yuv420${show}[layer${number + 1}]`;
        });
        const filter = [
          ...sceneText(clock, enterAt, beats.length - 1, false, duration),
          ...captionFilters(subtitle, scene.visual.studioPoster ? palette.ink : palette.white),
        ].join(',');
        // Recompose only the interactive foreground window on the same full-bleed backdrop.
        // Even when the hero enters/exits or moves between layouts, it cannot leak into app chrome.
        const graph = safePictureGraph(overlays,layers.length,filter);
        await command(ffmpeg, ['-v', 'error', '-y', '-filter_complex_threads', '2',
          ...loopImage(plan.background), ...inputs,
          '-filter_complex', graph, '-map', '[picture]', '-an', '-frames:v', String(cueFrames), '-c:v', 'libx264', '-threads', '2',
          '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), clip], work);
        sceneFrames += cueFrames;
        clips.push(clip); wavs.push(audio);
        const {start_ms, end_ms} = cues[cueIndex]!;
        frames += cueFrames;
        captions.push(`${captions.length + 1}\n${srtTime(start_ms)} --> ${srtTime(end_ms)}\n${lines.join('\n')}\n`);
      }
      previous = { plan, pose: heroPose(plan.hero, (sceneFrames - 1) / FPS, bridge?.from) };
    }
    const list = (paths: string[]) => paths.map(file => `file '${file}'`).join('\n') + '\n';
    await writeFile(join(work, 'video.concat'), list(clips));
    await writeFile(join(work, 'audio.concat'), list(wavs));
    await writeFile(join(work, 'captions.srt'), captions.join('\n'));
    const duration = frames / FPS;
    await command(ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', 'video.concat', '-f', 'concat', '-safe', '1', '-i', 'audio.concat',
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', String(HZ),
      '-c:a', 'aac', '-b:a', '128k', '-metadata:s:a:0', 'language=zho', '-movflags', '+faststart',
      'video.mp4'], work);
    const rendered = await probe(ffprobe, 'video.mp4', work);
    const video = rendered.streams.find(stream => stream.codec_type === 'video');
    const audio = rendered.streams.find(stream => stream.codec_type === 'audio');
    if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height || video.sample_aspect_ratio !== '1:1' || video.pix_fmt !== 'yuv420p'
      || Math.abs(rendered.duration - duration) > 0.12 || audio?.codec_name !== 'aac' || audio.sample_rate !== String(HZ)) throw new Error('成片未通过视频规格、音轨或时长检查');
    await assertFaststart(join(work, 'video.mp4'));
    const quality = await inspectLifeVideo(ffmpeg,work,'video.mp4');
    for (const [name, path] of [['video.mp4',videoPath], ['captions.srt',subtitlePath], ['cover.jpg',coverPath]] as const) {
      await copyFile(join(work, name), path, constants.COPYFILE_EXCL);
      committed.push(path);
    }
    return { videoPath, coverPath, subtitlePath, durationSeconds: rendered.duration, motion,
      inspection:{...quality,voice,fps:FPS,subtitle_count:captions.length,scenes:timings} };
  } catch (error) {
    await Promise.all(committed.map(path => rm(path, { force: true })));
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export type LifeCoverPlatform = 'douyin' | 'xiaohongshu';
export interface LifeCoverInput {
  language: LifeLanguage;
  headline: string;
  outputDir: string;
  ffmpeg?: string;
  fontFile?: string;
  platforms?: LifeCoverPlatform[];
  prop?: LifeVisual['prop'];
}

const COVER_SPECS = {
  douyin: { width: 1440, height: 1080, extension: 'png', palette: LIFE_PALETTES[1]! },
  xiaohongshu: { width: 1080, height: 1440, extension: 'png', palette: LIFE_PALETTES[2]! },
} as const;

export async function renderLifeCovers(input: LifeCoverInput): Promise<Partial<Record<LifeCoverPlatform, string>>> {
  const { language } = input;
  if (language !== 'zh-CN') throw new Error('未知的封面语言');
  const platforms = input.platforms ?? ['douyin', 'xiaohongshu'];
  if (!platforms.length || new Set(platforms).size !== platforms.length || platforms.some(platform =>
    !Object.hasOwn(COVER_SPECS, platform))) {
    throw new Error('封面平台与语言不匹配，或有重复平台');
  }
  const prop = input.prop ?? 'book';
  if (!LIFE_PROPS.includes(prop)) throw new Error('不支持的封面道具');
  const headline = clean(input.headline);
  if (!headline || units(headline) > 50) throw new Error('封面标题为空或过长，请使用简短提炼的封面文案');
  const output = await projectOutput(input.outputDir);
  const font = await chooseFont(language, input.fontFile);
  const ffmpeg = input.ffmpeg ? (input.ffmpeg.includes('/') || input.ffmpeg.includes('\\') ? resolve(input.ffmpeg) : input.ffmpeg) : 'ffmpeg';
  const work = await mkdtemp(join(output, '.life-cover-'));
  const paths: Partial<Record<LifeCoverPlatform, string>> = {};
  try {
    await copyFile(font, join(work, 'font.bin'));
    await writeFile(join(work, 'brand.txt'), LIFE_BRAND);
    for (const platform of platforms) {
      const { width, height, extension, palette } = COVER_SPECS[platform];
      const portrait = height > width;
      const inset = Math.round(width * (portrait ? 0.09 : 0.11));
      const titleWidth = portrait ? 10 : platform === 'douyin' ? 13 : 17;
      const lines = wrap(headline, titleWidth);
      if (lines.length > 5) throw new Error('封面标题超过五行');
      const titleSpace = portrait || lines.length > 3 ? width - inset * 2 : width - inset * 2 - Math.round(height * .40) - 42;
      const titleY = Math.round(height * (portrait ? 0.28 : 0.34));
      const titleHeight = Math.round(height * .84) - titleY - 24;
      const titleSize = Math.min(Math.floor(titleSpace / (titleWidth + 1)), Math.floor(titleHeight / lines.length) - 20, portrait ? 87 : 101);
      const file = `${platform}.${extension}`;
      await writeFile(join(work, 'cover-title.txt'), lines.join('\n'));
      const frame = (x: number, y: number, w: number, h: number, c: string) =>
        `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x${c}:t=fill`;
      const footer = Math.round(height * 0.84);
      const filter = [
        frame(inset, Math.round(height * 0.195), width - inset * 2, 4, palette.ink),
        frame(inset, Math.round(height * 0.15), 22, 22, palette.punch),
        frame(inset, footer, width - inset * 2, 4, palette.ink),
        frame(inset, footer + 23, Math.round(width * 0.29), 21, palette.accent),
        frame(inset, footer + 23, Math.round(width * 0.08), 21, palette.punch),
        draw('brand.txt', portrait ? 36 : 40, inset + 38, Math.round(height * .145), palette.soft),
        draw('cover-title.txt', titleSize, inset, titleY, palette.ink, 20, `:borderw=1:bordercolor=0x${palette.ink}`),
      ].join(',');
      const art = 'cover-art.pam';
      await prepareCoverArt(join(work, art), prop, palette);
      const compact = lines.length > 3;
      const artSize = Math.round(height * (compact ? .10 : portrait ? .26 : .40) / 2) * 2;
      const artX = width - inset - artSize;
      const artY = Math.round(height * (compact ? .065 : portrait ? .57 : .32));
      // Landscape title width is capped on the left, so illustrations never obscure the title.
      const graph = `[1:v]scale=${artSize}:${artSize}[art];[0:v][art]overlay=${artX}:${artY},${filter}[cover]`;
      await command(ffmpeg, ['-v', 'error', '-y', '-filter_complex_threads', '2', '-f', 'lavfi', '-i', `color=c=0x${palette.paper}:s=${width}x${height}`,
        '-i', art, '-frames:v', '1', '-filter_complex', graph, '-map', '[cover]', '-threads', '1',
        '-update', '1', file], work);
      if ((await stat(join(work, file))).size < 1024) throw new Error(`封面未生成：${platform}`);
      const target = join(output, file);
      await copyFile(join(work, file), target, constants.COPYFILE_EXCL);
      paths[platform] = target;
    }
    return paths;
  } catch (error) {
    await Promise.all(Object.values(paths).map(path => rm(path, { force: true })));
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
