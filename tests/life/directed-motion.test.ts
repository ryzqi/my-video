import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LIFE_VIDEO_LOOKS } from '../../src/life/creative-direction.ts';
import { lifePaletteFor, prepareMotion, type LifeVisual } from '../../src/life/motion.ts';

const compare: LifeVisual = {
  layout:'compare', prop:'document', labels:['原文','笔记'],
  panels:[{title:'通知',lines:['周五截止','须带原件'],focus:1},
    {title:'摘录',lines:['周五截止','条件缺失'],focus:1}],
};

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
});
