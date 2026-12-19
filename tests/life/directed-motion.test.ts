import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LIFE_VIDEO_LOOKS } from '../../src/life/creative-direction.ts';
import { sameEvidenceStage, surfaceTiming, surfaceTransform, lifePaletteFor, prepareMotion, readingShift, type LifeVisual } from '../../src/life/motion.ts';
import { prepareLifeScenes } from '../../src/life/media.ts';
import { parseLifePanels } from '../../src/life/visual-contract.ts';

const compare: LifeVisual = {
  layout:'compare', prop:'document', labels:['原文','笔记'],
  panels:[{title:'通知',lines:['周五截止','须带原件'],focus:1},
    {title:'摘录',lines:['周五截止','条件缺失'],focus:1}],
};

test('the reading order must name neighboring evidence rows and have a spoken sentence for each',()=>{
  const panel={title:'通知',lines:['开会时间','报名截止','随身材料'],focus:1,focus_path:[0,1]};
  const parse=(value:unknown)=>parseLifePanels([value],'explain');
  assert.deepEqual(parse(panel),[panel]);
  for (const path of [null, [], [1], [0,0,1], [0,2,1], [0.5,1], [0,1,2], [3,2,1], ['0',1], '0,1']) {
    assert.throws(()=>parse({...panel,focus_path:path}),/focus_path/);
  }
  assert.throws(()=>parse({...panel,focus:undefined}),/focus_path/);
  assert.throws(()=>parseLifePanels([panel,panel],'compare'),/focus_path/);
  const visual: LifeVisual={layout:'explain',prop:'document',panels:[panel]};
  const scene=(narration:string)=>prepareLifeScenes([{headline:'先看报名时间',narration,visual}],'zh-CN');
  assert.throws(()=>scene('不要把开会时间当成报名时间。'),/focus_path/);
  assert.throws(()=>scene('。报名看这一行。'),/focus_path/);
  assert.deepEqual(scene('先看开会时间。再找报名截止。核对原文。')[0]!.visual.panels,[panel]);
});

test('cue-bound guide crosses only the authored text rows in every look, including reverse order and a crop',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'life-guide-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sha='c'.repeat(64);
  const visual:LifeVisual={layout:'explain',prop:'document',panels:[
    {title:'通知',lines:['开会时间','报名截止','随身材料'],focus:0,focus_path:[2,1,0],image_sha256:sha}]};
  for (const look of LIFE_VIDEO_LOOKS) {
    const plan=await prepareMotion(dir,look,visual,lifePaletteFor('document',look),'stub',false,new Map([[sha+'-680x144','proof.pam']]),look);
    const crop=plan.layers.find(layer=>layer.file==='proof.pam')!;
    const guides=plan.layers.filter(layer=>layer.readingOffsets);
    assert.equal(guides.length,1);
    const guide=guides[0]!;
    assert.equal(guide.surface,crop.surface);
    assert.ok(guide.surface && guide.surface.length < .2);
    assert.ok(guide.y>crop.y+144,'the moving strip never covers the crop');
    assert.deepEqual(guide.readingOffsets!.map(d=>guide.y+d+22),plan.textSlots.slice(1).reverse().map(row=>row.y));
    assert.equal(guide.y+22,plan.textSlots[1]!.y,'static proof and final held row coincide');
    assert.equal(readingShift(guide.readingOffsets!,0,.2),'98');
    assert.match(readingShift(guide.readingOffsets!,1,.2),/t\/0\.1000/);
    assert.match(readingShift(guide.readingOffsets!,2,3),/t\/0\.3400/);
    assert.equal(readingShift(guide.readingOffsets!,3,.2),'0');
  }
  const updated=structuredClone(visual);
  updated.panels![0]!.focus_path=[1,0];
  assert.equal(sameEvidenceStage(visual,updated),false,'a new reading order is an intentional new motion');
});

test('different looks stage identical authored evidence differently, without inventing values or moving proof crops', async t => {
  const dir = await mkdtemp(join(tmpdir(),'life-direction-motion-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const values = compare.panels!.flatMap(p=>[p.title,...p.lines]);
  for (const look of LIFE_VIDEO_LOOKS) {
    const plan = await prepareMotion(dir,look,compare,lifePaletteFor('document',look),'stub',true,new Map(),look);
    assert.deepEqual(plan.textSlots.map(slot=>slot.text),values);
    assert.ok(plan.textSlots.every(slot=>slot.beat === undefined), 'both conditions must already be visible on frame zero');
    const title0=plan.textSlots[0]!, title1=plan.textSlots[3]!;
    if (look === 'documentary') {
      assert.equal(title0.x,title1.x);
      assert.ok(title1.y-title0.y >= 200);
      assert.equal(plan.layers.filter(x=>x.wipe).length,2);
    } else {
      assert.equal(title0.y,title1.y);
      assert.ok(title1.x-title0.x >= 340);
    }
    if (look === 'studio') assert.ok(title0.y < 400,'the proof comes before the headline');
    if (look === 'proof-board') {
      const jaw=plan.layers.filter(x=>x.file.includes('panel-register-'));
      assert.equal(jaw.length,4);
      assert.deepEqual(jaw.map(x=>x.dx),[-10,10,-10,10]);
      assert.deepEqual(jaw.map(x=>x.beat),[0,0,1,1]);
    }
  }
  const images: LifeVisual={...compare,panels:compare.panels!.map((p,i)=>({...p,image_sha256:(i?'b':'a').repeat(64)}))};
  for (const look of ['documentary','studio'] as const) {
    const verified=new Map([['a'.repeat(64)+'-296x178','left.pam'],['b'.repeat(64)+'-296x178','right.pam']]);
    const {layers}=await prepareMotion(dir,'crop-'+look,images,lifePaletteFor('document',look),'stub',true,verified,look);
    const crops=layers.filter(l=>l.file==='left.pam'||l.file==='right.pam');
    assert.deepEqual(crops.map(l=>[l.x,l.y,l.beat]),[[148,look==='studio'?408:628,undefined],[540,look==='studio'?408:628,undefined]]);
  }
});

test('workflow cursor travels between the authored actions, away from the output text', async t => {
  const dir = await mkdtemp(join(tmpdir(),'life-direction-flow-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const visual:LifeVisual={layout:'steps',prop:'screen',labels:['预览','确认','应用'],panels:[{title:'预览',lines:['保留扩展名'],focus:0}]};
  const plan=await prepareMotion(dir,'path',visual,lifePaletteFor('screen','workflow'),'stub',false,new Map(),'workflow');
  const cursor=plan.layers.find(x=>x.track);
  assert.ok(cursor?.track);
  assert.deepEqual(cursor.track.map(stop=>[stop.y+13,stop.beat]),plan.labelSlots.map(tag=>[tag.y,tag.beat]));
  assert.ok(cursor.track.every(stop=>stop.x > 500));
  assert.ok(plan.textSlots.every(slot=>slot.x < 500));
  assert.equal(cursor.y,cursor.track.at(-1)!.y,'static storyboard equals the last registered action');
  for (const look of ['studio','documentary','kinetic-type','proof-board'] as const) {
    const narrated = prepareLifeScenes([{headline:'按条件核对',narration:'先找文件。再认出地址。核对门牌号。',visual,
      visual_action:{visual_type:'process'}}], 'zh-CN',look)[0]!;
    const flow=await prepareMotion(dir,look,narrated.visual,lifePaletteFor('screen',look),'stub',false,new Map(),look);
    const path=flow.layers.find(layer=>layer.track)?.track;
    assert.deepEqual(path?.map(stop=>[stop.x+13,stop.y+13]),flow.labelSlots.map(slot=>[slot.x-166,slot.y]));
  }
});

test('later evidence entrances share one transform for surface, crop and glyphs, while opening proof is already visible', async t => {
  const dir=await mkdtemp(join(tmpdir(),'life-registered-proof-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const visual:LifeVisual={...compare,panels:compare.panels!.map((p,i)=>({...p,image_sha256:(i?'b':'a').repeat(64)}))};
  const verified=new Map([['a'.repeat(64)+'-296x178','left.pam'],['b'.repeat(64)+'-296x178','right.pam']]);
  for(const look of LIFE_VIDEO_LOOKS) {
    const first=await prepareMotion(dir,'first-'+look,visual,lifePaletteFor('document',look),'stub',true,verified,look);
    assert.ok(first.layers.every(l=>!l.surface),'do not make viewers wait for opening evidence');
    const later=await prepareMotion(dir,'later-'+look,visual,lifePaletteFor('document',look),'stub',false,verified,look);
    for(const i of [0,1]) {
      const paper=later.layers.find(l=>l.file.includes(`panel-${i}.pam`))!;
      const crop=later.layers.find(l=>l.file===(i?'right.pam':'left.pam'))!;
      const glyphs=later.textSlots.slice(i*3,(i+1)*3);
      assert.ok(paper.surface);
      assert.equal(crop.surface,paper.surface,'never move an approved crop off its own registered surface');
      assert.ok(glyphs.every(g=>g.surface===paper.surface));
      assert.equal(paper.surface.beat,i===1?1:undefined);
      assert.ok(paper.x+paper.surface.dx>=112&&paper.x+paper.surface.dx+344<=864,'enter inward within the safe window');
    }
  }
});

test('workflow traces join action nodes and grow in the same direction as the cursor', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'life-route-trace-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const visual:LifeVisual={layout:'steps',prop:'screen',labels:['预览','确认','应用'],panels:[{title:'目标',lines:['保留扩展名'],focus:0}]};
  const plan=await prepareMotion(dir,'trace',visual,lifePaletteFor('screen','workflow'),'stub',false,new Map(),'workflow');
  const traces=plan.layers.filter(x=>x.file.includes('route-trace-'));
  assert.equal(traces.length,2);
  assert.deepEqual(traces.map(t=>t.beat),[1,2]);
  assert.ok(traces.every(t=>t.wipe?.axis==='y'&&t.wipe.width===4));
  assert.ok(traces.every(t=>t.x>500&&t.x<554),'trace is confined to the action rail, not the proof text');
});


test('surface timing compresses short scenes and transform expressions remain bounded',()=>{
  const surface={dx:18,dy:0,beat:1,length:.38};
  const short=surfaceTiming(surface,()=>.11,.20);
  assert.equal(short.delay,.11);
  assert.ok(short.length>=1/30&&short.delay+short.length<=.18);
  const regular=surfaceTiming(surface,()=>2.06,4);
  assert.equal(regular.length,.38);
  const pose=surfaceTransform(surface,'(t+2.000000)',()=>2.06,4);
  assert.match(pose.x,/clip/);
  assert.match(pose.alpha,/2\.060/,'shared scene clock continues across sentence clips');
});


test('only identical evidence can stay on screen at a new shot; no stale numbers cross claims',()=>{
  assert.equal(sameEvidenceStage(compare,structuredClone(compare)),true);
  assert.equal(sameEvidenceStage(undefined,compare),false);
  assert.equal(sameEvidenceStage({...compare,panels:undefined},compare),false);
  for(const change of [
    (v:LifeVisual)=>{v.panels![0]!.lines[0]='周四截止';},
    (v:LifeVisual)=>{v.panels![0]!.focus=0;},
    (v:LifeVisual)=>{v.prop='photo';},
    (v:LifeVisual)=>{v.labels=['摘要','原文'];},
  ]) {
    const next=structuredClone(compare);change(next);
    assert.equal(sameEvidenceStage(compare,next),false);
  }
});
