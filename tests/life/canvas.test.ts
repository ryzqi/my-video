import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { projectRoot } from '../../src/lib/fsx.ts';
import { verifyLifeDelivery } from '../../src/life/delivery.ts';

const cwd = projectRoot();
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], {cwd, encoding:'utf8'});

test('按题写画面，例子可先于机制，静帧与随句移动的图层都经过交付链', {timeout:120_000}, async t => {
  await mkdir(join(cwd,'.scratch'), {recursive:true});
  const dir = await mkdtemp(join(cwd,'.scratch','life-canvas-'));
  t.diagnostic(dir);
  const id = `canvas-${dir.slice(-6).toLowerCase()}`;
  const board = JSON.parse(await readFile(join(cwd,'tests/life/board.creator.json'),'utf8'));
  const episode = JSON.parse(await readFile(join(cwd,'tests/life/episode.creator.json'),'utf8'));
  const topic = board.topics[0], now = new Date().toISOString();
  topic.id = episode.id = id;
  topic.solution.resource.checked_at = now;
  for (const o of topic.observations) o.observed_at = o.signal_at = now;
  topic.practice.community.published_at = topic.practice.community.observed_at = now;
  delete episode.video_look;
  // 用两个不同的场景表现文字定位与逐笔观察。第二句开始后，红线从日期移到地址。
  const [opening,,why,example,end] = episode.scenes;
  episode.scenes = [opening,example,why,end];
  for (const scene of episode.scenes) {
    delete scene.detail;
    scene.visual_action.visual_type = 'scene';
    scene.visual = {prop:'photo',layout:'canvas',canvas:{background:'F6F2E4',layers:[{draw:[
      ['text',20,90,54,'212B35',scene.headline],['text',32,910,42,'283C51',scene.visual_action.visual_proof],
    ]}]}};
  }
  const canvas = opening.visual.canvas;
  canvas.layers.push({draw:[['box',20,240,700,490,18,'FFFFFF'],['text',74,310,58,'182638','周五归还'],
    ['text',74,530,76,'182638','门牌号 1207']]}, {cue:1,from:[0,-220],draw:[['box',68,605,500,26,10,'D44528']]});
  why.visual.canvas.layers.push({from:[-110,0],draw:[['line',320,350,320,650,48,'25433A'],['disc',320,350,44,'A1C049']]});
  example.visual.canvas.layers.push({cue:1,draw:[['box',45,260,600,240,14,'303756'],['text',90,390,64,'FFFFFF','BY FRIDAY']]});
  end.visual.canvas.layers.push({from:[-70,0],draw:[['line',120,370,320,530,32,'1B7356'],['line',320,530,590,245,32,'1B7356']]});
  const save = (name:string,data:unknown) => writeFile(join(dir,name+'.json'),JSON.stringify(data));
  await save('board', board);
  await save('config', {schema_version:'2.0.0', voice:{ttsExecutable:process.execPath,ttsArgs:[join(cwd,'tests/life/tts-fixture.mjs'),'{jobFile}']}});
  const args = ['--episode',join(dir,'episode.json')], paired = [...args,'--board',join(dir,'board.json')];
  const plan = cli('direction','--board',join(dir,'board.json'),'--id',id);
  assert.equal(plan.status,0,plan.stderr);
  const route = JSON.parse(plan.stdout);
  assert.equal(route.composition,'canvas');
  assert.equal(route.shot_brief.decision,topic.decision.hinge);
  assert.equal(route.shot_brief.first_frame,topic.angle.first_frame);
  const check = async (draft:unknown) => { await save('episode',draft); return cli('check',...paired); };
  for (const [change, reason] of [
    [() => {canvas.layers[2].cue = 2;}, /cue/],
    [() => {canvas.layers[2].from[0] = -200;}, /安全区/],
    [() => {canvas.layers[2].draw[0][6] = 'black:enable=0';}, /颜色/],
    [() => {canvas.layers[1].draw[1][5] = '准确率99%';}, /百分比/],
    [() => {canvas.layers[0].draw.pop();}, /visual_proof/],
    [() => {canvas.layers[0].draw[0][5] = '漏掉首屏';}, /headline/],
    [() => {canvas.layers[2].draw = [['image',50,300,300,200,'https://example.com']];}, /SHA-256/],
  ] as const) {
    const before = structuredClone(canvas.layers);
    change();
    const bad = await check(episode);
    assert.notEqual(bad.status,0);
    assert.match(bad.stderr,reason);
    canvas.layers = before;
  }
  const valid = await check(episode);
  assert.equal(valid.status,0,valid.stderr);
  const result = JSON.parse(valid.stdout);
  assert.equal(result.decision,'preflight_passed');
  assert.equal(result.direction.composition,'canvas');
  assert.equal(result.direction.videoLook,undefined);
  const recolored = structuredClone(episode);
  recolored.scenes[0].visual.canvas.background = 'FFFFEE';
  const other = await check(recolored);
  assert.equal(other.status,0,other.stderr);
  assert.equal(JSON.parse(other.stdout).direction.geometry,result.direction.geometry);
  await save('episode',episode);
  assert.deepEqual(result.evidence_map.map((row:{beat:string})=>row.beat),['hook','example','mechanism','takeaway']);
  const layout = cli('layout',...args);
  assert.equal(layout.status,0,layout.stderr);
  assert.deepEqual(JSON.parse(layout.stdout).scenes[0].visual.canvas,canvas);
  const story = cli('storyboard',...args,'--out',join(dir,'proof'));
  assert.equal(story.status,0,story.stderr);
  assert.equal(JSON.parse(story.stdout).images.length,4);
  const preview = cli('preview',...paired,'--config',join(dir,'config.json'));
  assert.equal(preview.status,0,preview.stderr);
  const verified = cli('verify-preview','--id',id);
  assert.equal(verified.status,0,verified.stderr);
  assert.deepEqual(JSON.parse(verified.stdout),{id,status:'verified_preview_not_publishable',files:12});
  const output = await verifyLifeDelivery(join(cwd,'.scratch/life-preview'),id,'preview_not_publishable');
  const file = (name:string) => join(output.directory,output.paths[name]!);
  const receipt = JSON.parse(await readFile(file('selection.json'),'utf8'));
  assert.equal(receipt.creative_direction.composition,'canvas');
  assert.match(receipt.creative_direction.geometry,/^[a-f0-9]{64}$/);
  assert.equal(receipt.creative_direction.geometry,result.direction.geometry);
  assert.deepEqual(receipt.production.scenes[0].beats_seconds,[0,.6]);
  const redLine = (path:string, time:number, y:number) => {
    const frame = spawnSync(process.env.FFMPEG ?? 'ffmpeg',['-v','error',...(time<0?[]:['-ss',String(time)]),'-i',path,'-frames:v','1',
      '-vf',`crop=80:10:230:${y},scale=1:1,format=rgb24`,'-threads','1','-f','rawvideo','-']);
    assert.equal(frame.status,0,frame.stderr.toString());
    return frame.stdout[0]! - frame.stdout[1]! > 80;
  };
  const video = file('video/video.mp4');
  assert.ok(redLine(video,.48,616) && !redLine(video,.48,836));
  assert.ok(redLine(video,1.12,836) && !redLine(video,1.12,616));
  assert.ok(redLine(join(dir,'proof/scene-01.png'),-1,836) && redLine(file('video/cover.jpg'),-1,836));
  t.diagnostic(verified.stdout.trim());
  // 断言失败时保留现场；成功只清理本次 ID，日期目录可能还有其他预览。
  await rm(join(output.directory,id),{recursive:true});
  await rm(join(output.directory,'.life',id),{recursive:true});
  await rm(dir,{recursive:true});
});
