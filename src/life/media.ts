import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectRoot } from '../lib/fsx.ts';

export type LifeLanguage = 'zh-CN' | 'en-US';
export interface LifeMediaScene { narration: string; headline: string; detail?: string }
export interface LifeMediaInput {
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
export interface LifeMediaResult { videoPath: string; subtitlePath: string; durationSeconds: number }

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
const PALETTES = [
  { background: '132725', card: '1C3832', accent: '72D4A7', surface: '0E211D' },
  { background: '222D44', card: '354668', accent: '9DC2FF', surface: '172136' },
  { background: '3C2523', card: '5A3530', accent: 'FFAC87', surface: '321E1C' },
  { background: '2E2341', card: '44335E', accent: 'D5B1FF', surface: '241A34' },
];
const clean = (text: string): string => text.normalize('NFC').replace(/[\r\n\t\u0000-\u001F]/gu, ' ').replace(/\s+/gu, ' ').trim();
const captionText = (text: string): string => text.replaceAll('<', '‹').replaceAll('>', '›').replaceAll('{', '｛').replaceAll('}', '｝');

function command(file: string, args: string[], cwd: string, timeoutMs = 180_000): Promise<string> {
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
      if (code === 0 && !timedOut) ok(stdout);
      else fail(new Error(`${file} ${timedOut ? 'timed out' : `failed (${code ?? signal})`}: ${stderr.slice(-2500)}`));
    });
  });
}

function assertBelow(root: string, target: string): void {
  const path = relative(root, target);
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error('媒体输出必须位于项目目录内');
}

async function projectOutput(outputDir: string): Promise<string> {
  const lexicalRoot = projectRoot();
  const abs = resolve(lexicalRoot, outputDir);
  assertBelow(lexicalRoot, abs);
  const root = await realpath(lexicalRoot);
  let previous = root;
  for (const part of relative(lexicalRoot, abs).split(sep)) {
    previous = join(previous, part);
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

// Estimate width using full-width equivalents, so the same cards work for both locales.
const units = (s: string): number => Array.from(s).reduce((sum, char) => sum + (/^[\u0000-\u007f]$/u.test(char) ? 0.62 : 1), 0);
function wrap(text: string, width: number, lang: LifeLanguage): string[] {
  const parts = lang === 'zh-CN' ? (text.match(/[A-Za-z0-9][A-Za-z0-9.+/%_-]*|./gu) ?? []) : text.split(' ');
  const result: string[] = [];
  let line = '';
  for (const part of parts) {
    const chunks = units(part) <= width ? [part] : Array.from(part).reduce<string[]>((out, char) => {
      if (out.length && units(out.at(-1)! + char) <= width) out[out.length - 1] += char;
      else out.push(char);
      return out;
    }, []);
    for (const chunk of chunks) {
      const joiner = lang === 'en-US' && line ? ' ' : '';
      if (line && units(line + joiner + chunk) > width) { result.push(line.trim()); line = ''; }
      line = line ? line + joiner + chunk : chunk.trimStart();
    }
  }
  if (line.trim()) result.push(line.trim());
  return result;
}

function cueStrings(narration: string, lang: LifeLanguage): string[] {
  const segmenter = new Intl.Segmenter(lang, { granularity: 'sentence' });
  const result: string[] = [];
  for (const { segment } of segmenter.segment(narration)) {
    const sentence = segment.trim();
    if (!sentence) continue;
    if (units(sentence) > 48) throw new Error('旁白句子过长；请按自然语意拆成短句，以保证字幕可读');
    result.push(sentence);
  }
  return result;
}

function srtTime(ms: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
}

async function chooseFont(language: LifeLanguage, override?: string): Promise<string> {
  const linux = language === 'zh-CN'
    ? ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf']
    : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf'];
  const windows = join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', language === 'zh-CN' ? 'msyh.ttc' : 'arial.ttf');
  const mac = language === 'zh-CN' ? '/System/Library/Fonts/PingFang.ttc' : '/System/Library/Fonts/Supplemental/Arial.ttf';
  for (const path of override ? [resolve(override)] : process.platform === 'win32' ? [windows] : process.platform === 'darwin' ? [mac] : linux) {
    if ((await stat(path).catch(() => undefined))?.isFile()) return path;
  }
  throw new Error(`找不到 ${language} 字体；请用媒体配置指定本机字体文件`);
}

interface ProbeStream { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; pix_fmt?: string; sample_rate?: string }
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

const draw = (file: string, size: number, x: number, y: number, color: string, spacing = 14) =>
  `drawtext=fontfile=font.bin:textfile=${file}:expansion=none:fontsize=${size}:fontcolor=0x${color}:x=${x}:y=${y}:line_spacing=${spacing}`;

export async function renderLifeVideo(input: LifeMediaInput): Promise<LifeMediaResult> {
  const { language, scenes } = input;
  if (language !== 'zh-CN' && language !== 'en-US') throw new Error('未知的媒体语言');
  if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > 16) throw new Error('媒体要求 1–16 个分镜');
  const parsed = scenes.map(scene => {
    if (typeof scene?.narration !== 'string' || typeof scene.headline !== 'string' || (scene.detail !== undefined && typeof scene.detail !== 'string')) throw new Error('分镜文案缺失或格式错误');
    const headline = wrap(clean(scene.headline), 12, language);
    const detail = wrap(clean(scene.detail ?? ''), 19, language);
    const cues = cueStrings(clean(scene.narration), language);
    if (headline.length < 1 || headline.length > 3 || detail.length > 6 || cues.length < 1 || cues.length > 8) throw new Error('分镜文字为空或过长，请缩短画面文案和旁白');
    return { headline, detail, cues };
  });
  if (parsed.reduce((count, scene) => count + scene.cues.length, 0) > 40) throw new Error('全片最多 40 个字幕句');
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
  let committedVideo = false;
  try {
    await copyFile(font, join(work, 'font.bin'));
    await writeFile(join(work, 'brand.txt'), language === 'zh-CN' ? '普通人生活研究所' : 'Everyday Life Lab');
    if (ttsMode === 'batch') {
      const jobFile = join(work, 'speech-job.json');
      const segments = parsed.flatMap((scene, index) => scene.cues.map((text, cueIndex) => ({
        id: `s${index}-c${cueIndex}`, text, output: join(work, `s${index}-c${cueIndex}-source.wav`),
      })));
      await writeFile(jobFile, JSON.stringify({ schema_version: '1.0.0', language, segments }));
      await command(tts, ttsArgs.map(arg => arg === '{jobFile}' ? jobFile : arg), projectRoot(), 600_000);
    }
    const clips: string[] = [], wavs: string[] = [], captions: string[] = [];
    let frames = 0;
    for (const [index, scene] of parsed.entries()) {
      const scenePrefix = `s${index}`;
      const headline = `${scenePrefix}-headline.txt`, detail = `${scenePrefix}-detail.txt`, section = `${scenePrefix}-section.txt`;
      await writeFile(join(work, headline), scene.headline.join('\n'));
      if (scene.detail.length) await writeFile(join(work, detail), scene.detail.join('\n'));
      await writeFile(join(work, section), `${String(index + 1).padStart(2, '0')} / ${String(parsed.length).padStart(2, '0')}`);
      const palette = PALETTES[index % PALETTES.length]!;
      for (const [cueIndex, cue] of scene.cues.entries()) {
        const prefix = `${scenePrefix}-c${cueIndex}`;
        const textFile = `${prefix}.txt`, spoken = `${prefix}-source.wav`, audio = `${prefix}.wav`, clip = `${prefix}.mp4`, subtitle = `${prefix}-caption.txt`;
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
        if (frames + cueFrames > MAX_VIDEO_SECONDS * FPS) throw new Error('视频超过 180 秒');
        // Check actual amplitude; an empty/silent track is a provider failure, not valid dubbing.
        const volumeLog = join(work, `${prefix}-amplitude.txt`);
        await command(ffmpeg, ['-v', 'error', '-y', '-i', spoken, '-af', `astats=metadata=1:reset=0,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=${prefix}-amplitude.txt`, '-f', 'null', '-'], work);
        const peak = [...(await readFile(volumeLog, 'utf8')).matchAll(/Peak_level=(-?(?:\d+(?:\.\d+)?|inf))/gu)].at(-1)?.[1];
        if (!peak || !Number.isFinite(Number(peak)) || Number(peak) <= -55) throw new Error('TTS 输出静音或音量过低，拒绝无声成片');
        await command(ffmpeg, ['-v', 'error', '-y', '-i', spoken, '-af', `aresample=${HZ},apad,atrim=end_sample=${cueFrames * (HZ / FPS)}`,
          '-ar', String(HZ), '-ac', '1', '-c:a', 'pcm_s16le', audio], work);
        const lines = wrap(captionText(cue), 24, language);
        if (lines.length > 3) throw new Error('字幕超过三行；请拆短旁白');
        await writeFile(join(work, subtitle), lines.join('\n'));
        const progress = Math.round(800 * ((index + (cueIndex + 1) / scene.cues.length) / parsed.length));
        const filter = [
          `drawbox=x=64:y=354:w=800:h=790:color=0x${palette.card}:t=fill`,
          `drawbox=x=64:y=354:w=8:h=790:color=0x${palette.accent}:t=fill`,
          `drawbox=x=64:y=1220:w=800:h=226:color=0x${palette.surface}:t=fill`,
          `drawbox=x=64:y=1470:w=800:h=8:color=0x${palette.card}:t=fill`,
          `drawbox=x=64:y=1470:w=${progress}:h=8:color=0x${palette.accent}:t=fill`,
          draw('brand.txt', 44, 79, 252, 'F0F6F4'),
          draw(section, 35, 100, 407, palette.accent),
          draw(headline, 58, 100, 510, 'FFFFFF', 18),
          ...(scene.detail.length ? [draw(detail, 38, 100, 795, 'E3EEEA', 12)] : []),
          draw(subtitle, 32, 84, 1250, 'FFFFFF', 12),
        ].join(',');
        await command(ffmpeg, ['-v', 'error', '-y', '-filter_threads', '2', '-f', 'lavfi', '-i', `color=c=0x${palette.background}:s=1080x1920:r=${FPS}`,
          '-an', '-frames:v', String(cueFrames), '-vf', filter, '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '20',
          '-pix_fmt', 'yuv420p', '-r', String(FPS), clip], work);
        clips.push(clip); wavs.push(audio);
        const start = Math.round(frames * 1000 / FPS);
        frames += cueFrames;
        captions.push(`${captions.length + 1}\n${srtTime(start)} --> ${srtTime(Math.round(frames * 1000 / FPS))}\n${lines.join('\n')}\n`);
      }
    }
    const list = (paths: string[]) => paths.map(file => `file '${file}'`).join('\n') + '\n';
    await writeFile(join(work, 'video.concat'), list(clips));
    await writeFile(join(work, 'audio.concat'), list(wavs));
    await writeFile(join(work, 'captions.srt'), captions.join('\n'));
    const duration = frames / FPS;
    await command(ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', 'video.concat', '-f', 'concat', '-safe', '1', '-i', 'audio.concat',
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', String(HZ),
      '-c:a', 'aac', '-b:a', '128k', '-metadata:s:a:0', `language=${language === 'en-US' ? 'eng' : 'zho'}`, '-movflags', '+faststart',
      'video.mp4'], work);
    const rendered = await probe(ffprobe, 'video.mp4', work);
    const video = rendered.streams.find(stream => stream.codec_type === 'video');
    const audio = rendered.streams.find(stream => stream.codec_type === 'audio');
    if (video?.codec_name !== 'h264' || video.width !== 1080 || video.height !== 1920 || video.pix_fmt !== 'yuv420p'
      || Math.abs(rendered.duration - duration) > 0.12 || audio?.codec_name !== 'aac' || audio.sample_rate !== String(HZ)) throw new Error('成片未通过视频规格、音轨或时长检查');
    await assertFaststart(join(work, 'video.mp4'));
    await command(ffmpeg, ['-v', 'error', '-xerror', '-i', 'video.mp4', '-f', 'null', '-'], work);
    await copyFile(join(work, 'video.mp4'), videoPath, constants.COPYFILE_EXCL);
    committedVideo = true;
    await copyFile(join(work, 'captions.srt'), subtitlePath, constants.COPYFILE_EXCL);
    return { videoPath, subtitlePath, durationSeconds: rendered.duration };
  } catch (error) {
    if (committedVideo) await rm(videoPath, { force: true });
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export type LifeCoverPlatform = 'douyin' | 'xiaohongshu' | 'youtube';
export interface LifeCoverInput {
  language: LifeLanguage;
  headline: string;
  outputDir: string;
  ffmpeg?: string;
  fontFile?: string;
  platforms?: LifeCoverPlatform[];
}

const COVER_SPECS = {
  douyin: { width: 1440, height: 1080, extension: 'png', palette: PALETTES[1]! },
  xiaohongshu: { width: 1080, height: 1440, extension: 'png', palette: PALETTES[2]! },
  youtube: { width: 1920, height: 1080, extension: 'jpg', palette: PALETTES[0]! },
} as const;

export async function renderLifeCovers(input: LifeCoverInput): Promise<Partial<Record<LifeCoverPlatform, string>>> {
  const { language } = input;
  if (language !== 'zh-CN' && language !== 'en-US') throw new Error('未知的封面语言');
  const platforms = input.platforms ?? (language === 'en-US' ? ['youtube'] : ['douyin', 'xiaohongshu']);
  if (!platforms.length || new Set(platforms).size !== platforms.length || platforms.some(platform =>
    !Object.hasOwn(COVER_SPECS, platform) || ((platform === 'youtube') !== (language === 'en-US')))) {
    throw new Error('封面平台与语言不匹配，或有重复平台');
  }
  const headline = clean(input.headline);
  if (!headline || units(headline) > 50) throw new Error('封面标题为空或过长，请使用简短提炼的封面文案');
  const output = await projectOutput(input.outputDir);
  const font = await chooseFont(language, input.fontFile);
  const ffmpeg = input.ffmpeg ? (input.ffmpeg.includes('/') || input.ffmpeg.includes('\\') ? resolve(input.ffmpeg) : input.ffmpeg) : 'ffmpeg';
  const work = await mkdtemp(join(output, '.life-cover-'));
  const paths: Partial<Record<LifeCoverPlatform, string>> = {};
  try {
    await copyFile(font, join(work, 'font.bin'));
    await writeFile(join(work, 'brand.txt'), language === 'zh-CN' ? '普通人生活研究所' : 'Everyday Life Lab');
    for (const platform of platforms) {
      const { width, height, extension, palette } = COVER_SPECS[platform];
      const portrait = platform === 'xiaohongshu';
      const inset = Math.round(width * (portrait ? 0.09 : 0.11));
      const top = Math.round(height * 0.23);
      const cardPad = Math.round(width * 0.045);
      const titleWidth = portrait ? 11 : platform === 'douyin' ? 15 : 18;
      const lines = wrap(headline, titleWidth, language);
      if (lines.length > 5) throw new Error('封面标题超过五行');
      const titleSize = Math.min(Math.floor((width - inset * 2 - cardPad * 2) / (titleWidth + 1)), portrait ? 86 : 101);
      const titleY = Math.round((height - (titleSize + 20) * lines.length) / 2) + (lines.length === 5 ? 20 : 40);
      const file = `${platform}.${extension}`;
      await writeFile(join(work, 'cover-title.txt'), lines.join('\n'));
      const filter = [
        `drawbox=x=${inset}:y=${top}:w=${width - inset * 2}:h=${Math.round(height * 0.63)}:color=0x${palette.card}:t=fill`,
        `drawbox=x=${inset}:y=${top}:w=${Math.max(10, Math.round(width / 96))}:h=${Math.round(height * 0.63)}:color=0x${palette.accent}:t=fill`,
        `drawbox=x=${inset + cardPad}:y=${Math.round(height * 0.76)}:w=${Math.round(width * 0.12)}:h=8:color=0x${palette.accent}:t=fill`,
        draw('brand.txt', portrait ? 46 : 49, inset + cardPad, Math.round(height * 0.15), palette.accent),
        draw('cover-title.txt', titleSize, inset + cardPad, titleY, 'FFFFFF', 20),
      ].join(',');
      await command(ffmpeg, ['-v', 'error', '-y', '-filter_threads', '2', '-f', 'lavfi', '-i', `color=c=0x${palette.background}:s=${width}x${height}`,
        '-frames:v', '1', '-vf', filter, '-threads', '1', ...(extension === 'jpg' ? ['-q:v', '3'] : []), '-update', '1', file], work);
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
