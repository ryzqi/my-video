/** 只执行本机配置中的两个媒体工具；不扩大第三方安装器的执行权限。 */
import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { loadProductionConfig } from './production.ts';
import { at, ensureDir } from './fsx.ts';
import { prepareScratch, scratchEnv } from './scratch.ts';
export async function mediaCommand(tool: 'ffmpeg' | 'ffprobe', args: string[], scratch: string): Promise<{stdout: string; stderr: string}> {
  const config = await loadProductionConfig();
  const configured = config.media[tool];
  if (!isAbsolute(configured) || !configured.replaceAll('\\','/').endsWith(`/${tool}.exe`)) throw new Error(`媒体工具需要显式绝对路径：${tool}`);
  const executable = await realpath(configured);
  if (resolve(executable).toLowerCase() !== resolve(configured).toLowerCase()) throw new Error('媒体工具不能通过链接重定向');
  await prepareScratch(scratch);
  const env: NodeJS.ProcessEnv = {...scratchEnv(scratch)};
  for (const key of ['Path','PATH','SystemRoot','WINDIR','PATHEXT']) if (process.env[key]) env[key]=process.env[key];
  return new Promise((res, rej) => {
    const child=spawn(executable,args,{cwd:at(),env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='',overflow=false;
    const add=(current:string,data:Buffer)=>{const next=current+data.toString('utf8');if(next.length>2_000_000){overflow=true;child.kill();}return next.slice(-2_000_000);};
    child.stdout.on('data',(b:Buffer)=>{stdout=add(stdout,b);}); child.stderr.on('data',(b:Buffer)=>{stderr=add(stderr,b);});
    const timer=setTimeout(()=>{child.kill();rej(new Error(`${tool} 超时`));},config.media.timeout_seconds*1000);
    child.once('error',e=>{clearTimeout(timer);rej(e);});
    child.once('close',code=>{clearTimeout(timer);if(code!==0 || overflow)rej(new Error(`${tool} 失败 (${code})\n${stderr.slice(-6000)}`));else res({stdout,stderr});});
  });
}
export interface MediaProbe {
  duration: number; fps: number; nominal_fps: number; width: number; height: number; audio: boolean;
  video_codec: string | null; audio_codec: string | null; sample_rate: number | null; channels: number | null;
  sample_aspect_ratio: string | null; display_aspect_ratio: string | null; pixel_format: string | null;
  rotations: number[]; video_streams: number; audio_streams: number;
}
const probeObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const probeNumber = (value: unknown): number | null => {
  if (value === undefined) return null;
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '' || !Number.isFinite(Number(value))) throw new Error('ffprobe 数值无效');
  return Number(value);
};
const probeString = (value: unknown): string | null => typeof value === 'string' ? value : null;
const probeRate = (value: unknown): number => {
  if (typeof value !== 'string' || !/^\d+\/\d+$/.test(value)) return 0;
  const [n, d] = value.split('/').map(Number);
  return d! > 0 ? n! / d! : 0;
};
export async function probeFile(path: string, scratch: string): Promise<MediaProbe> {
  const {stdout} = await mediaCommand('ffprobe', ['-v','error','-show_streams','-show_format','-of','json',path], scratch);
  const result: unknown = JSON.parse(stdout);
  if (!probeObject(result) || !Array.isArray(result.streams) || !result.streams.every(probeObject) || !probeObject(result.format)) throw new Error('ffprobe 响应结构不符');
  const videos = result.streams.filter(s => s.codec_type === 'video');
  const audios = result.streams.filter(s => s.codec_type === 'audio');
  const video = videos[0]; const audio = audios[0];
  const duration = probeNumber(result.format.duration);
  if (duration === null || duration <= 0) throw new Error('媒体时长无效');
  const rotations: number[] = [];
  if (video && probeObject(video.tags) && video.tags.rotate !== undefined) rotations.push(probeNumber(video.tags.rotate)!);
  if (video?.side_data_list !== undefined) {
    if (!Array.isArray(video.side_data_list) || !video.side_data_list.every(probeObject)) throw new Error('ffprobe 旋转元数据无效');
    for (const side of video.side_data_list) if (side.rotation !== undefined) rotations.push(probeNumber(side.rotation)!);
  }
  return {
    duration, fps: probeRate(video?.avg_frame_rate), nominal_fps: probeRate(video?.r_frame_rate),
    width: probeNumber(video?.width) ?? 0, height: probeNumber(video?.height) ?? 0, audio: audios.length > 0,
    video_codec: probeString(video?.codec_name), audio_codec: probeString(audio?.codec_name),
    sample_rate: probeNumber(audio?.sample_rate), channels: probeNumber(audio?.channels),
    sample_aspect_ratio: probeString(video?.sample_aspect_ratio), display_aspect_ratio: probeString(video?.display_aspect_ratio),
    pixel_format: probeString(video?.pix_fmt), rotations, video_streams: videos.length, audio_streams: audios.length,
  };
}
export async function ensureMediaOutput(path: string): Promise<void> {await ensureDir(resolve(path,'..'));}
