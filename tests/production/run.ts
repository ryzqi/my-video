/** 六阶段生产线回归：本地真实浏览器/FFmpeg/Remotion，自动 QA 无需审片记录。 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { rm, appendFile } from 'node:fs/promises';
import { at, readJson, ensureDir } from '../../src/lib/fsx.ts';
import { RunContext, nowIso, type RunFile } from '../../src/lib/run.ts';
import { writeFixture, fixtureInput } from '../../src/stages/selftest-fixture.ts';
import { recordStage } from '../../src/stages/record.ts';
import { timelineStage, editorialGate, verifyTimeline } from '../../src/stages/timeline.ts';
import { audioMixStage, writeOriginalAudio, measureLoudness } from '../../src/stages/audio-mix.ts';
import { renderStage, renderIsCurrent } from '../../src/stages/render.ts';
import { assertVideoProfile, verifyProductionMedia } from '../../src/stages/media-check.ts';
import { qaStage } from '../../src/stages/qa.ts';
import { captionPages } from '../../src/lib/caption-pages.ts';
import { scratchRoot } from '../../src/lib/scratch.ts';
import { probeFile, mediaCommand } from '../../src/lib/media-tools.ts';
import { selectRenderFont } from '../../src/lib/config.ts';
import type { Captions } from '../../src/lib/artifacts.ts';
import type { EditorialReview, RecordingPlan } from '../../src/lib/production.ts';
import { cleanupTestRuns } from '../helpers/cleanup.ts';

const ctx=await RunContext.create('selftest-fixture','dev');
let checks=0,passed=false,clicks=0;
const ok=(description:string)=>{checks++;console.log(`✓ ${description}`);};
const server=createServer((req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(200,{'content-type':'text/plain'});res.end('User-agent: *\nAllow: /\n');return;}
  if(req.url==='/clicked'){clicks++;res.writeHead(200);res.end('ok');return;}
  const dynamic = req.url?.includes('dynamic=1') ? "document.getElementById('later').after(document.getElementById('later').cloneNode(true));" : '';
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><html lang="zh"><head><style>body{margin:0;background:#10182a;color:white;font:24px sans-serif}#demo{margin:60px;width:680px;height:580px;background:#19374c;padding:30px;box-sizing:border-box}button{padding:24px;font-size:28px}#result{margin-top:35px;padding:40px;background:#2b5261;transition:transform .4s}button:hover+#result{transform:translateY(12px)}</style></head><body><main id="demo"><h1>录屏回归夹具</h1><button type="button" id="tab" onclick="fetch('/clicked');${dynamic}document.getElementById('result').textContent='已切换展示内容'">切换展示</button><div id="result">局部真实交互</div><span class="duplicate">甲</span><span class="duplicate">乙</span><span id="later">后续目标</span><button id="hidden" style="display:none">隐藏</button><form><button type="button" id="form-button">保存设置</button></form></main></body></html>`);
});
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  const {facts,brief,script,storyboard,assets}=await writeFixture(ctx);
  await editorialGate(ctx);ok('短口播、人设和逐来源价格对照契约通过（静态夹具审阅数据）');
  const originalReview=await readJson<EditorialReview>(ctx.abs('editorial_review.json'));
  await ctx.writeJson('editorial_review.json',{...originalReview,script_hash:'0'.repeat(64)});
  await assert.rejects(()=>editorialGate(ctx),/过期/);ok('脚本变化使口播审阅失效');
  await ctx.writeJson('editorial_review.json',originalReview);
  const address=server.address();if(!address||typeof address==='string')throw new Error('无本地测试端口');
  const url=`http://127.0.0.1:${address.port}/`;
  const input=fixtureInput();
  await ctx.writeJson('input/input.json',{...input,pages:[{id:'official',url,role:'official_site'}]});
  const plan:RecordingPlan={schema_version:'2.0.0',content_id:ctx.contentId,reviewed_by:'离线回归夹具',reviewed_at:nowIso(),mode:'interactive',limitations:['本地合成产品页，不代表任何真实产品。'],clips:[1,2,3].map(i=>({clip_id:`clip${i}`,url,viewport:{width:960,height:900},focus_selector:'#demo',max_seconds:5,actions:[{type:'hover',selector:'#tab',hold_ms:1100},{type:'click',selector:'#tab',hold_ms:1300}]}))};
  const invalid = structuredClone(plan);
  invalid.clips[1]!.focus_selector = '#missing';
  invalid.clips[2]!.actions = [{ type: 'hover', selector: '.duplicate', hold_ms: 100 }, { type: 'hover', selector: '#hidden', hold_ms: 100 }, { type: 'click', selector: '#form-button', hold_ms: 100 }];
  await ctx.writeJson('recording_plan.json', invalid);
  await assert.rejects(() => recordStage(ctx), error => {
    assert.match((error as Error).message, /clip2.*focus_selector/s);
    assert.match((error as Error).message, /操作定位不唯一.*duplicate/s);
    assert.match((error as Error).message, /操作目标不可见/);
    assert.match((error as Error).message, /拒绝表单/);
    return true;
  });
  assert.equal(await ctx.exists('recordings/raw'), false);
  assert.equal(await ctx.exists('recordings/clip1.mp4'), false);
  assert.equal(clicks, 0);
  ok('全量预检汇总后续片段的缺失、歧义、隐藏和表单目标，失败前不点击或录像');
  const tooLong = structuredClone(plan);
  tooLong.clips[0]!.max_seconds = 1;
  await ctx.writeJson('recording_plan.json', tooLong);
  await assert.rejects(() => recordStage(ctx), /等待总时长/);
  ok('动作最低等待时长超出计划会在浏览器启动前阻断');
  const changed = structuredClone(plan);
  changed.clips[0]!.url = `${url}?dynamic=1`;
  changed.clips[0]!.actions = [{ type: 'click', selector: '#tab', hold_ms: 100 }, { type: 'hover', selector: '#later', hold_ms: 100 }];
  await ctx.writeJson('recording_plan.json', changed);
  await assert.rejects(() => recordStage(ctx), /操作定位不唯一.*later/);
  assert.ok(clicks > 0);
  ok('初始页面预检通过后，真实点击造成的定位歧义仍在动作执行前阻断');
  await ctx.writeJson('recording_plan.json',plan);
  const recordings=await recordStage(ctx);assert.equal(recordings.clips.length,3);
  for(const clip of recordings.clips){assert.ok(clip.source_fps>0&&clip.source_fps<=60);const meta=await probeFile(ctx.abs(clip.path),scratchRoot(ctx.contentId,ctx.runId));assert.equal(meta.fps,30);assert.ok(meta.duration>=2);assert.equal(meta.width,680);}
  ok('真实 Chromium 点击/悬停录制三段局部 MP4，记录实测源帧率并输出30fps');
  const badPlan={...plan,clips:plan.clips.map(c=>({...c,focus_selector:'#missing'}))};
  await ctx.writeJson('recording_plan.json',badPlan);await assert.rejects(()=>recordStage(ctx),/focus_selector/);ok('不存在的真实控件会阻断采集');
  await ctx.writeJson('recording_plan.json',plan);
  const font=await selectRenderFont();await ensureDir(ctx.abs('voice'));
  const captions:Captions={schema_version:'1.0.0',content_id:ctx.contentId,generated_at:nowIso(),producer:{stage:'test',executor:'tests/production',executor_version:'2.0.0',mode:'dev'},video:{width:1080,height:1920,fps:30},font:{family:font.family,file:font.file},total_duration_s:12,scenes:[]};
  for(const [i,scene] of storyboard.scenes.entries()){
    scene.tone=i%2?'paper':'dark';
    if(i>=1&&i<=3)scene.clip={clip_id:`clip${i}`,in_s:0,out_s:2.1,focus:{x:0,y:0,width:1,height:1}};
    const line=script.lines[i]!;const audio=`voice/V0${i+1}.wav`;await writeOriginalAudio(ctx.abs(audio),1.9,'bed');
    const chars=Array.from(line.text);captions.scenes.push({scene_id:scene.scene_id,voice_segment_id:scene.voice_segment_id,approved_text:line.text,audio_path:audio,audio_duration_s:1.9,speech_end_s:1.9,start_s:i*2,end_s:(i+1)*2,tokens:chars.map((text,j)=>({text,start_s:j*1.8/chars.length,end_s:(j+1)*1.8/chars.length}))});
  }
  await ctx.writeJson('storyboard.json',storyboard);await ctx.writeJson('captions.json',captions);
  const tokens=captions.scenes[0]!.tokens,pages=captionPages(tokens,5);assert.deepEqual(pages.flat(),tokens);assert.ok(pages.every(p=>p.map(t=>t.text).join('').length<=5));ok('短字幕分页逐字无漏字，无重排或ASR替换');
  await timelineStage(ctx);await verifyTimeline(ctx);ok('口播、录屏与分镜逐场精确绑定，音频/素材字节均入哈希');
  const mix=await audioMixStage(ctx);const loudness=await measureLoudness(ctx.abs(mix.path),scratchRoot(ctx.contentId,ctx.runId));assert.ok(Math.abs(loudness.integrated_lufs+16)<=1);assert.ok(loudness.true_peak_dbtp<=-1.2);ok(`真实三层混音：${loudness.integrated_lufs} LUFS，真峰值 ${loudness.true_peak_dbtp} dBTP`);
  const {report}=await renderStage(ctx,facts,script,storyboard,captions,assets);assert.equal(await renderIsCurrent(ctx),true);ok('Remotion实际渲染与AAC混流通过');
  assert.equal(report.cover_path, null);
  assert.equal(await ctx.exists('out/cover.png'), false);
  await timelineStage(ctx);
  await audioMixStage(ctx);
  const stageCount = async (name: string): Promise<number> => (await readJson<RunFile>(ctx.abs('run.json'))).stages.filter(stage => stage.name === name).length;
  assert.equal(await stageCount('timeline'), 1);
  assert.equal(await stageCount('mix'), 1);
  ok('默认不生成封面；先手动构建再 render 及重入仍只执行一次时间线和混音');
  const media = await verifyProductionMedia(ctx);
  assert.equal(media.profile.width, 1080);
  assert.equal(media.profile.height, 1920);
  assert.equal(media.profile.sample_aspect_ratio, '1:1');
  assert.equal(media.profile.display_aspect_ratio, '9:16');
  assert.equal(media.fully_decoded, true);
  await verifyProductionMedia(ctx);
  assert.equal(await stageCount('media-check'), 1);
  ok('真实 9:16、方形像素、30fps、H.264/AAC、完整解码及响度实测通过，重复校验复用同一结果');
  for (const changed of [
    { width: 1920, height: 1080 }, { sample_aspect_ratio: '2:1' }, { display_aspect_ratio: '3:4' },
    { rotations: [90] }, { fps: 25 }, { nominal_fps: 25 }, { video_codec: 'hevc' },
    { pixel_format: 'yuv444p' }, { video_streams: 2 }, { audio: false }, { audio_codec: 'mp3' },
    { sample_rate: 44100 }, { channels: 1 }, { audio_streams: 2 },
  ]) assert.throws(() => assertVideoProfile({ ...media.profile, ...changed }), /成片/);
  const scratch = scratchRoot(ctx.contentId, ctx.runId);
  const rotated = `${scratch}/rotated.mp4`;
  await mediaCommand('ffmpeg', ['-y', '-display_rotation:v:0', '90', '-i', ctx.artifactAbs(report.video_path), '-map', '0', '-c', 'copy', rotated], scratch);
  const rotatedProfile = await probeFile(rotated, scratch);
  assert.throws(() => assertVideoProfile(rotatedProfile), /成片比例/);
  const landscape = `${scratch}/landscape.mp4`;
  await mediaCommand('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '0.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', landscape], scratch);
  const landscapeProfile = await probeFile(landscape, scratch);
  assert.throws(() => assertVideoProfile(landscapeProfile), /成片比例/);
  ok('真实横屏/旋转文件及非方形像素、错误帧率/编码/音轨均被成片门禁拒绝');
  await ctx.writeJson('media_check.json', { ...media, fully_decoded: false });
  await verifyProductionMedia(ctx);
  assert.equal(await stageCount('media-check'), 2);
  ok('媒体检查记录被改动后重新完整测量，不沿用伪造的通过结果');
  for(const path of ['visual_review.json','visual_samples.json','review/request.json','review/frames','review.html'])assert.equal(await ctx.exists(path),false);
  const {qa}=await qaStage(ctx,{facts,brief,candidate:null,script,storyboard,assets,captions,renderReport:report,input});
  assert.equal(qa.assertions.find(a=>a.id==='PQ-01')?.status,'pass');
  assert.equal(await stageCount('media-check'), 2);
  ok('没有审片记录或模型服务，自动媒体QA仍通过并复用媒体实测；不生成待审资料');
  await ctx.writeJson('audio_mix.json',{...mix,sha256:'0'.repeat(64)});
  await assert.rejects(()=>verifyProductionMedia(ctx),/混音已过期/);ok('取消审片后混音哈希失配仍会阻断');
  await ctx.writeJson('audio_mix.json',mix);
  await appendFile(ctx.abs(recordings.clips[0]!.path),Buffer.from('tampered'));
  await assert.rejects(()=>verifyTimeline(ctx),/录屏已改变/);assert.equal(await renderIsCurrent(ctx),false);ok('录屏字节篡改使时间轴与渲染复用同时失效');
  passed=true;console.log(`\n生产链路 ${checks} 项通过；无需审片，未执行正式选题生产或发布。`);
}finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(passed&&process.env.KEEP_PRODUCTION_FIXTURE!=='1'){await cleanupTestRuns([ctx]);await rm(at('input',ctx.contentId),{recursive:true,force:true});}
  else console.log(`保留检查现场：${ctx.dir}`);
}
