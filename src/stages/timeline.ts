/** 显式绑定口播、场景和实录；禁止拉长录屏、伪造帧率或静默冻结末帧。 */
import { at } from '../lib/fsx.ts';
import { sha256File } from '../lib/hash.ts';
import { assertContract, contract, inside } from '../lib/workflow-io.ts';
import { loadProductionConfig, type EditorialReview, type Recordings, type Timeline } from '../lib/production.ts';
import { probeFile } from '../lib/media-tools.ts';
import { scratchRoot } from '../lib/scratch.ts';
import type { RunContext } from '../lib/run.ts';
import type { Assets, Captions, Facts, Script, Storyboard } from '../lib/artifacts.ts';

export async function editorialGate(ctx:RunContext):Promise<void>{
  const review=await contract<EditorialReview>(ctx.dir,'editorial_review'),script=await contract<Script>(ctx.dir,'script'),facts=await contract<Facts>(ctx.dir,'facts');
  if(review.content_id!==ctx.contentId || review.script_hash!==await sha256File(ctx.abs('script.json')) || review.facts_hash!==await sha256File(ctx.abs('facts.json')) || review.voice_profile_hash!==await sha256File(at('config/voice.md')))throw new Error('口播审阅已过期或主体不符，重跑 humanizer 并核对事实');
  if(!review.humanizer_applied || review.issues.length || Object.values(review.checks).some(v=>!v))throw new Error('口播审阅未通过');
  if(review.core_claim_ids.some(id=>!facts.claims.some(c=>c.claim_id===id&&c.status==='verified')))throw new Error('核心卖点缺少已核验事实');
  const config=await loadProductionConfig();
  const clauses=script.lines.filter(l=>l.kind!=='screen_only').flatMap(l=>l.text.split(/[，。！？；：,!?;:\n]/u)).map(t=>t.trim()).filter(Boolean);
  const long=clauses.filter(t=>Array.from(t).length>config.narrative.max_sentence_chars);
  if(long.length)throw new Error(`口播短句超出 ${config.narrative.max_sentence_chars} 字：${long.join(' / ')}`);
  if(script.lines.filter(l=>l.section==='pricing'&&l.kind!=='screen_only').length>config.narrative.max_pricing_lines)throw new Error('价格只能用一句结论，禁止逐档念套餐');
  if(review.core_claim_ids.length>config.narrative.max_features || script.lines.filter(l=>l.section==='feature').length>config.narrative.max_features)throw new Error('卖点过多，请只保留最多三个差异点');
  const pricingUrls=new Set(facts.claims.filter(c=>facts.fact_card.price.claim_ids.includes(c.claim_id)).map(c=>c.source_url).filter(Boolean));
  for(const url of pricingUrls)if(!review.pricing_comparison.some(p=>p.source_url===url && p.resolution.trim()))throw new Error('缺少逐来源的费用口径对照与冲突处理');
  const used=new Set(script.lines.flatMap(l=>l.claim_ids??[]));if(review.core_claim_ids.some(id=>!used.has(id)))throw new Error('审阅的核心卖点未进入脚本');
}
export async function timelineStage(ctx:RunContext):Promise<Timeline>{
  await editorialGate(ctx);
  const config=await loadProductionConfig();
  const inputs=['facts.json','script.json','storyboard.json','captions.json','assets.json','recordings.json','recording_plan.json','editorial_review.json',at('config/production.json'),at('config/voice.md')];
  if (await ctx.stageIsCurrent('timeline', inputs)) return verifyTimeline(ctx);
  return ctx.runStage({name:'timeline',executor:'src/stages/timeline.ts',executorVersion:'2.0.0',inputs,maxRetries:0},async()=>{
    const storyboard=await contract<Storyboard>(ctx.dir,'storyboard'),captions=await contract<Captions>(ctx.dir,'captions'),assets=await contract<Assets>(ctx.dir,'assets'),recordings=await contract<Recordings>(ctx.dir,'recordings');
    if([storyboard,captions,assets,recordings].some(a=>a.content_id!==ctx.contentId))throw new Error('时间轴输入主体不符');
    if(recordings.plan_hash!==await sha256File(ctx.abs('recording_plan.json')))throw new Error('录屏计划改变，重新采集');
    const fps=storyboard.canvas.video.fps;
    if(fps!==30 || captions.video.fps!==fps)throw new Error('时间轴统一使用30fps，不混用帧率');
    const timeline:Timeline={schema_version:'2.0.0',content_id:ctx.contentId,fps,duration_s:Math.ceil(captions.total_duration_s*fps)/fps,input_hashes:{},scenes:[]};
    for(const file of inputs)timeline.input_hashes[file]=await sha256File(file.startsWith(at())?file:ctx.abs(file));
    for(const asset of assets.items){const path=await inside(ctx.dir,asset.file);const hash=await sha256File(path);if(asset.content_hash&&asset.content_hash!==hash)throw new Error(`素材已改变：${asset.asset_id}`);timeline.input_hashes[asset.file]=hash;}
    let cursor=0;
    for(const [index,caption] of captions.scenes.entries()){
      const scene=storyboard.scenes[index];if(!scene||scene.scene_id!==caption.scene_id)throw new Error('字幕与分镜顺序不一致');
      const from=Math.round(caption.start_s*fps),end=Math.round(caption.end_s*fps),duration=(end-from)/fps;
      if(from!==cursor||end<=from)throw new Error('场景时间轴有空隙或重叠');cursor=end;
      if(index===0&&duration>config.narrative.hook_max_seconds)throw new Error('首场钩子超过3秒，请精简口播');
      if(duration>8)throw new Error(`场景过长，需要拆镜：${scene.scene_id}`);
      if(duration-(caption.speech_end_s??caption.audio_duration_s??duration)>config.audio.max_scene_gap_s)throw new Error(`场景尾部空档过长：${scene.scene_id}`);
      const audio=await inside(ctx.dir,caption.audio_path),meta=await probeFile(audio,scratchRoot(ctx.contentId,ctx.runId));
      if(meta.duration>duration+1/fps)throw new Error('配音长于场景，禁止截断句尾');
      const clip=scene.clip;
      let resolved:Timeline['scenes'][number]['clip']=null;
      if(clip){const source=recordings.clips.find(c=>c.clip_id===clip.clip_id);if(!source)throw new Error(`无真实录屏：${clip.clip_id}`);
        if(source.sha256!==await sha256File(await inside(ctx.dir,source.path)))throw new Error('录屏哈希不符');
        if(clip.in_s<0||clip.out_s>source.duration_s+.001||clip.out_s-clip.in_s<duration-1/fps)throw new Error(`录屏不足以覆盖口播，调整分镜而非冻结/拉伸：${scene.scene_id}`);
        if(clip.focus.x+clip.focus.width>1||clip.focus.y+clip.focus.height>1)throw new Error('录屏聚焦区域越界');
        resolved={...clip,path:source.path,sha256:source.sha256,source_fps:source.source_fps};
      }
      timeline.scenes.push({scene_id:scene.scene_id,from_frame:from,duration_frames:end-from,audio_path:caption.audio_path,audio_sha256:await sha256File(audio),speech_end_s:caption.speech_end_s??meta.duration,clip:resolved,sfx:index>0&&scene.template!==storyboard.scenes[index-1]?.template});
    }
    if(storyboard.scenes.length!==timeline.scenes.length)throw new Error('有分镜未绑定字幕');
    if(Math.abs(cursor/fps-timeline.duration_s)>1/fps+.001)throw new Error('时间轴总长不符');
    if(recordings.mode==='interactive'&&timeline.scenes.filter(s=>s.clip).length<3)throw new Error('交互模式至少三场展示真实操作录屏');
    await assertContract('timeline',timeline);await ctx.writeJson('timeline.json',timeline);ctx.noteOutputs(['timeline.json']);return timeline;
  });
}
export async function verifyTimeline(ctx:RunContext):Promise<Timeline>{
  const timeline=await contract<Timeline>(ctx.dir,'timeline');
  const configs=new Set([at('config/production.json'),at('config/voice.md')]);
  for(const required of ['facts.json','script.json','storyboard.json','captions.json','assets.json','recordings.json','recording_plan.json','editorial_review.json',...configs])if(!timeline.input_hashes[required])throw new Error(`时间轴缺少输入绑定：${required}`);
  if(timeline.content_id!==ctx.contentId)throw new Error('时间轴主体不符');
  for(const [path,hash] of Object.entries(timeline.input_hashes)){const abs=configs.has(path)?path:await inside(ctx.dir,path);if(await sha256File(abs)!==hash)throw new Error(`时间轴输入已改变：${path}`);}
  for(const scene of timeline.scenes){if(await sha256File(await inside(ctx.dir,scene.audio_path))!==scene.audio_sha256)throw new Error('配音已改变，请重建时间轴');if(scene.clip&&await sha256File(await inside(ctx.dir,scene.clip.path))!==scene.clip.sha256)throw new Error('录屏已改变，请重建时间轴');}
  return timeline;
}
