/** 真正三层混音：对齐口播 + 原创程序音乐 + 轻提示音；两遍 loudnorm 并复测。 */
import { writeFile } from 'node:fs/promises';
import { at, ensureDir } from '../lib/fsx.ts';
import { mediaCommand, probeFile } from '../lib/media-tools.ts';
import { loadProductionConfig, type AudioMix } from '../lib/production.ts';
import { sha256File } from '../lib/hash.ts';
import { assertContract, contract, inside } from '../lib/workflow-io.ts';
import { scratchRoot } from '../lib/scratch.ts';
import type { RunContext } from '../lib/run.ts';
import { verifyTimeline } from './timeline.ts';

/** 本地确定性原创合成，无采样、无下载；伴奏留足人声空间。 */
export async function writeOriginalAudio(path:string,duration:number,kind:'bed'|'sfx',rate=48000):Promise<void>{
  const frames=Math.ceil(duration*rate),data=Buffer.alloc(44+frames*2);
  data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(frames*2,40);
  const chords=[[130.8128,164.8138,195.9977],[110,130.8128,164.8138],[87.3071,110,130.8128],[97.9989,123.4708,146.8324]];
  for(let i=0;i<frames;i++){const t=i/rate;let value=0;
    if(kind==='sfx')value=.35*Math.sin(2*Math.PI*(920*t+420*t*t))*Math.exp(-t*35)*Math.min(1,t/.005);
    else{const chord=chords[Math.floor(t/4)%chords.length]!;const fade=Math.min(1,t/1.5,(duration-t)/1.5);value=fade*chord.reduce((sum,f,j)=>sum+.12*Math.sin(2*Math.PI*f*t)*(1+.12*Math.sin(2*Math.PI*.125*t+j)),0);const beat=t%.5;value+=.08*Math.sin(2*Math.PI*55*beat)*Math.exp(-beat*24)*Math.min(1,beat/.006);}
    data.writeInt16LE(Math.round(Math.max(-1,Math.min(1,value))*32767),44+i*2);
  }
  await writeFile(path,data);
}
interface Loudness {input_i:string;input_tp:string;input_lra:string;input_thresh:string;target_offset:string}
function loudness(stderr:string):Loudness{
  const matches=[...stderr.matchAll(/\{\s*"input_i"[\s\S]*?\}/g)];const last=matches.at(-1);if(!last)throw new Error('没有响度测量结果');
  const parsed:unknown=JSON.parse(last[0]);if(!parsed||typeof parsed!=='object')throw new Error('响度结果无效');
  for(const key of ['input_i','input_tp','input_lra','input_thresh','target_offset'])if(!(key in parsed)||!Number.isFinite(Number((parsed as Record<string,unknown>)[key])))throw new Error(`响度值无效：${key}`);
  return parsed as Loudness;
}
export async function measureLoudness(path:string,scratch:string):Promise<{integrated_lufs:number;true_peak_dbtp:number}>{
  const {stderr}=await mediaCommand('ffmpeg',['-hide_banner','-i',path,'-af','loudnorm=I=-16:TP=-1.5:LRA=9:print_format=json','-f','null','-'],scratch);const m=loudness(stderr);return {integrated_lufs:Number(m.input_i),true_peak_dbtp:Number(m.input_tp)};
}
export async function audioMixStage(ctx:RunContext):Promise<AudioMix>{
  const timeline=await verifyTimeline(ctx),config=await loadProductionConfig(),scratch=scratchRoot(ctx.contentId,ctx.runId),a=config.audio;
  const inputs = ['timeline.json', at('config/production.json'), ...timeline.scenes.map(s => s.audio_path)];
  if (await ctx.stageIsCurrent('mix', inputs)) return contract<AudioMix>(ctx.dir, 'audio_mix');
  return ctx.runStage({name:'mix',executor:'src/stages/audio-mix.ts',executorVersion:'2.0.0',inputs,maxRetries:0},async()=>{
    await ensureDir(ctx.abs('audio'));const bed='audio/original-bed.wav',sfx='audio/original-tick.wav',voice='audio/voice.wav',premix='audio/premix.wav',output='audio/mixed.wav';
    await writeOriginalAudio(ctx.abs(bed),timeline.duration_s,'bed',a.sample_rate);await writeOriginalAudio(ctx.abs(sfx),.16,'sfx',a.sample_rate);
    const inputs:string[]=[],filters:string[]=[],labels:string[]=[];
    for(const [i,scene] of timeline.scenes.entries()){
      inputs.push('-i',await inside(ctx.dir,scene.audio_path));const length=scene.duration_frames/timeline.fps;
      filters.push(`[${i}:a]aresample=${a.sample_rate},aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${length},asetpts=PTS-STARTPTS[v${i}]`);labels.push(`[v${i}]`);
    }
    filters.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[voice]`);
    await mediaCommand('ffmpeg',['-y','-hide_banner',...inputs,'-filter_complex',filters.join(';'),'-map','[voice]','-c:a','pcm_s16le',ctx.abs(voice)],scratch);
    const mix=[`[0:a]asplit=2[vox][side]`,`[1:a]aformat=channel_layouts=stereo,volume=${a.bgm_gain_db}dB[music]`,`[music][side]sidechaincompress=threshold=0.015:ratio=${a.ducking_ratio}:attack=15:release=250:makeup=1[ducked]`];
    const pops=timeline.scenes.filter(s=>s.sfx&&s.from_frame/timeline.fps>=.25);const channels=['[vox]','[ducked]'];
    if(pops.length){mix.push(`[2:a]asplit=${pops.length}${pops.map((_,i)=>`[p${i}]`).join('')}`);for(const [i,s] of pops.entries()){const delay=Math.round(s.from_frame/timeline.fps*1000);mix.push(`[p${i}]volume=${a.sfx_gain_db}dB,adelay=${delay}:all=1[t${i}]`);channels.push(`[t${i}]`);}}
    mix.push(`${channels.join('')}amix=inputs=${channels.length}:duration=first:dropout_transition=0:normalize=0,atrim=duration=${timeline.duration_s}[mix]`);
    await mediaCommand('ffmpeg',['-y','-hide_banner','-i',ctx.abs(voice),'-i',ctx.abs(bed),'-i',ctx.abs(sfx),'-filter_complex',mix.join(';'),'-map','[mix]','-ar',String(a.sample_rate),ctx.abs(premix)],scratch);
    const norm=`loudnorm=I=${a.target_lufs}:TP=${a.true_peak_dbtp}:LRA=9`;
    const measured=loudness((await mediaCommand('ffmpeg',['-hide_banner','-i',ctx.abs(premix),'-af',`${norm}:print_format=json`,'-f','null','-'],scratch)).stderr);
    await mediaCommand('ffmpeg',['-y','-hide_banner','-i',ctx.abs(premix),'-af',`${norm}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`,'-ar',String(a.sample_rate),'-ac','2',ctx.abs(output)],scratch);
    const actual=await measureLoudness(ctx.abs(output),scratch),meta=await probeFile(ctx.abs(output),scratch);
    if(Math.abs(actual.integrated_lufs-a.target_lufs)>a.tolerance_lu||actual.true_peak_dbtp>a.true_peak_dbtp+.2)throw new Error('混音响度或真峰值未达标');
    const result:AudioMix={schema_version:'2.0.0',content_id:ctx.contentId,timeline_hash:await sha256File(ctx.abs('timeline.json')),config_hash:await sha256File(at('config/production.json')),path:output,sha256:await sha256File(ctx.abs(output)),duration_s:meta.duration,...actual,bgm:{kind:'original-procedural',path:bed,sha256:await sha256File(ctx.abs(bed)),license:'CC0-1.0'},sfx_path:sfx,sfx_sha256:await sha256File(ctx.abs(sfx)),processing:['逐场景口播补齐并串接，禁止重复混入人声','原创和弦伴奏与轻提示音','sidechaincompress：人声触发伴奏闪避','两遍 loudnorm，归一后重新测量']};
    await assertContract('audio_mix',result);await ctx.writeJson('audio_mix.json',result);ctx.noteOutputs(['audio_mix.json',output,bed,sfx,voice,premix]);return result;
  });
}
