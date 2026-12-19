/** Integration sample reel for three fact patterns. Tones test rendering only, never delivery quality. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertLifeNarrativeReady} from '../../src/life/editorial.ts';
import {chooseLifeCreativeDirection} from '../../src/life/creative-direction.ts';
import {renderLifeVideo} from '../../src/life/media.ts';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);
const scratch = join(cwd, '.scratch');
await mkdir(scratch, {recursive: true});
const dest = await mkdtemp(join(scratch, 'life-variety-'));
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const ffprobe = process.env.FFPROBE ?? 'ffprobe';

const mediaShape = async (file: string) => {
  const {stdout} = await run(ffprobe, ['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',file]);
  return JSON.parse(stdout).streams[0];
};
const digest = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');

const samples = [];
for (const [name, look, cover] of [
  ['screenshot-ocr','studio','contact-sheet'],
  ['unit-price','proof-board','split-proof'],
  ['photo-filename','workflow','field-guide'],
] as const) {
  const fixture = join(cwd, 'tests/life-editorial', name + '.json');
  const draft = assertLifeNarrativeReady(JSON.parse(await readFile(fixture, 'utf8')));
  const story = join(dest, name, '分镜');
  await mkdir(join(dest, name));
  if (name === 'unit-price') {
    // Expose the already authored example values on the opening comparison, not only two icons.
    const scene = draft.scenes[0]!;
    scene.headline = '先算每百克，再比价';
    scene.narration = '这两包燕麦，先算每百克，再比价。';
    scene.visual!.panels = [
      {title:'小袋',lines:['12元／300克','每百克4元'],focus:1},
      {title:'大袋',lines:['15元／500克','每百克3元'],focus:1},
    ];
    // Keep amounts and units on screen as the narration advances past the opening.
    draft.scenes[1]!.visual!.panels = [{title:'先读净含量', lines:['小袋：300克','大袋：500克'],focus:1}];
    draft.scenes[2]!.visual!.panels = [{title:'换到同一标尺', lines:['标价除以克数','再乘100，得到每百克价'],focus:1}];
    draft.scenes[3]!.visual!.panels = [
      {title:'小袋',lines:['12元／300克','每百克4元'],focus:1},
      {title:'大袋',lines:['15元／500克','每百克3元'],focus:1},
    ];
    draft.scenes[4]!.visual!.panels = [{title:'按需要买',lines:['先比单价','再看用量'],focus:1}];
  }
  // 先验证无历史时的自动选择，再锁定本轮样张，避免本机正式作品改变对照。
  const direction = chooseLifeCreativeDirection(draft);
  assert.equal(direction.videoLook, look);
  assert.equal(direction.noteCover, cover);
  draft.video_look = direction.videoLook;
  draft.xhs_cards![0]!.cover_layout = direction.noteCover;
  const input = join(dest, name, 'episode.json');
  await writeFile(input, JSON.stringify(draft));
  const {stdout} = await run(process.execPath, ['src/life/cli.ts','storyboard','--episode',input,'--out',story], {cwd,timeout:90_000});
  const data = JSON.parse(stdout);
  assert.equal(data.direction.videoLook, look);
  assert.equal(data.direction.noteCover, cover);
  assert.equal(data.note.coverLayout, cover);
  assert.equal(data.note.images.length, 5);
  const video = await renderLifeVideo({scenes:draft.scenes, look, language:'zh-CN', outputDir:join(dest,name,'抖音'),
    fontFile:join(cwd,'assets/fonts/NotoSansSC-VF.ttf'), ttsExecutable:process.execPath, ffmpeg, ffprobe,
    ttsArgs:[join(cwd,'tests/life/tts-fixture.mjs'),'{jobFile}']});
  assert.deepEqual(await mediaShape(video.videoPath), {width:1080,height:1920});
  assert.deepEqual(await mediaShape(video.coverPath), {width:1080,height:1920});
  assert.deepEqual(await mediaShape(data.note.images[0]), {width:1080,height:1440});
  await run(ffmpeg,['-v','error','-i',video.videoPath,'-f','null','-'],{timeout:45_000});
  samples.push({name,look,cover,douyin:video.coverPath,xhs:data.note.images[0],video:video.videoPath,
    douyinSha:await digest(video.coverPath), xhsSha:await digest(data.note.images[0])});
}
assert.equal(new Set(samples.map(item=>item.douyinSha)).size,3);
assert.equal(new Set(samples.map(item=>item.xhsSha)).size,3);
await writeFile(join(dest,'report.json'),JSON.stringify({scope:'CLI storyboard and actual FFmpeg render/decode; fixture tone, unpublished',samples},null,2)+'\n');
console.log(dest);
