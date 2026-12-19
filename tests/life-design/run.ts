/** End-to-end authoring and media checks; PCM fixture proves rendering, not voice quality. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {crc32} from 'node:zlib';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {projectRoot} from '../../src/lib/fsx.ts';
import {projectOutput, renderLifeVideo} from '../../src/life/media.ts';
import {LIFE_NOTE_FILES, renderLifeNote} from '../../src/life/note.ts';

const cwd = projectRoot();
await mkdir(join(cwd, '.scratch'), {recursive: true});
const dir = await mkdtemp(join(cwd, '.scratch', 'life-design-e2e-'));
const runs: {command: string[]; cwd: string; exit: number | null; log: string}[] = [];
const cli = async (...args: string[]) => {
  const command = [process.execPath, join(cwd, 'src/life/cli.ts'), ...args];
  const r = spawnSync(command[0]!, command.slice(1), {cwd, encoding: 'utf8', windowsHide: true, timeout: 120_000});
  const log = join(dir, `command-${runs.length + 1}.log`);
  await writeFile(log, r.stdout + '\n' + r.stderr + (r.error ? String(r.error) : ''));
  runs.push({command, cwd, exit: r.status, log});
  return r;
};
const testAssets: string[] = [];
let passed = false;
try {
  const draft = JSON.parse(await readFile(join(cwd, 'tests/life-editorial/screenshot-ocr.json'), 'utf8'));
  const recipes = JSON.parse(await readFile(join(cwd, '.pi/skills/life-video-pipeline/assets/visual-recipes.json'), 'utf8'));
  // Unique, locally generated swatches exercise real asset pixels without publishing private examples.
  const sourceDir = await projectOutput('input/life/visuals');
  for (const [i, colour] of ['C42344','43B883'].entries()) {
    const cmd = spawnSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=0x${colour}:s=160x80`,
      '-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','-']);
    assert.equal(cmd.status, 0, cmd.stderr.toString());
    const text = Buffer.from(`tEXtcomment\0${randomUUID()}`), chunk = Buffer.alloc(text.length + 8);
    chunk.writeUInt32BE(text.length - 4); text.copy(chunk,4); chunk.writeUInt32BE(crc32(text),chunk.length - 4);
    const bytes = Buffer.concat([cmd.stdout.subarray(0,-12),chunk,cmd.stdout.subarray(-12)]);
    const sha = createHash('sha256').update(bytes).digest('hex'), asset = join(sourceDir, sha + '.png');
    await writeFile(asset, bytes, {flag:'wx'}); testAssets.push(asset);
    recipes.compare.panels[i].image_sha256 = sha;
  }
  // Schema/render fixtures only: substitute panels into the complete editorial contract.
  // The video pixel reference below is proof-board. Keep both renders independent of local release history.
  draft.video_look = 'proof-board';
  for (const scene of draft.scenes) scene.visual = recipes[scene.visual.layout];
  draft.scenes.splice(4, 0, {...draft.scenes[3], headline: '照着这三步操作',
    narration: '回到原消息打开清晰原图。复制日期和地点。最后逐字核对门牌号。',
    bridge: '保留活动通知，沿左侧的三个动作完成一次识字操作。', visual: recipes.steps});
  const episode = join(dir, 'episode.json');
  await writeFile(episode, JSON.stringify(draft));
  const checked = await cli('check', '--episode', episode);
  assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  const layout = await cli('layout', '--episode', episode);
  assert.equal(layout.status, 0, layout.stderr);
  assert.deepEqual(JSON.parse(layout.stdout).scenes[0].visual.panels, recipes.compare.panels);

  for (const [name, change, expected] of [
    ['overflow', (d: any) => { d.scenes[0].visual.panels[0].lines[0] = '这段内容太长放不进当前的窄面板'; }, /超过 8 个显示单位/],
    ['same-image', (d: typeof draft) => { const panel = d.scenes[0].visual.panels[0]; panel.before_sha256 = panel.image_sha256; }, /before_sha256/],
    ['bad-focus', (d: any) => { d.scenes[0].visual.panels[0].focus = 5; }, /有效行号/],
    ['bad-count', (d: any) => { d.scenes[0].visual.panels.pop(); }, /需要 2 个内容面板/],
    ['unknown-field', (d: any) => { d.scenes[0].visual.panels[0].zoom = 2; }, /未知字段/],
    ['public-copy', (d: any) => { d.scenes[0].visual.panels[0].lines[0] = '我亲测有效'; }, /revise_writing/],
    ['claim-scope', (d: any) => { d.scenes[0].visual.panels[0].lines[0] = '提升50%'; }, /没有对应有据事实/],
    ['unknown-cover-layout', (d: any) => { d.xhs_cards[0].cover_layout = 'grid'; }, /xhs_cards\[0\]\.cover_layout/],
    ['cover-layout-on-inner-page', (d: any) => { d.xhs_cards[1].cover_layout = 'illustration-first'; }, /xhs_cards\[1\]\.cover_layout.*未知字段/],
  ] as const) {
    const invalid = structuredClone(draft);
    change(invalid);
    const path = join(dir, `${name}.json`);
    await writeFile(path, JSON.stringify(invalid));
    const r = await cli('check', '--episode', path);
    assert.notEqual(r.status, 0, name);
    assert.match(r.stdout + r.stderr, expected, name);
  }

  const out = join(dir, 'storyboard');
  const rendered = await cli('storyboard', '--episode', episode, '--out', out);
  assert.equal(rendered.status, 0, rendered.stderr);
  const {images, note, overview} = JSON.parse(rendered.stdout) as {
    images: string[];
    overview: { muted: string; note: string };
    note: { images: string[]; coverLayout: string; alternateCover: { layout: string; image: string } };
  };
  assert.equal(images.length, draft.scenes.length);
  assert.equal(note.coverLayout, 'split-proof');
  assert.notEqual(note.alternateCover.layout, note.coverLayout);
  const noteDir = join(out, '小红书');
  assert.deepEqual(note.images, LIFE_NOTE_FILES.map(name => join(noteDir, name)));
  assert.deepEqual((await readdir(noteDir)).sort(), [...LIFE_NOTE_FILES, `封面备选-${note.alternateCover.layout}.jpg`].sort());
  const proofs = [...images, ...note.images, note.alternateCover.image, overview.muted, overview.note];
  for (const path of [overview.muted, overview.note]) {
    assert.equal(join(out, path === overview.muted ? '去字幕分镜.png' : '图文总览.png'), path);
    const grid = await readFile(path);
    assert.equal(grid.readUInt32BE(16), 3 * 360 + 2 * 12);
    assert.equal(grid.readUInt32BE(20), path === overview.muted ? 2 * 352 + 12 : 2 * 480 + 12);
  }
  const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
  const before = await Promise.all(proofs.map(hash));
  assert.notEqual(await hash(note.images[0]!), await hash(note.alternateCover.image));
  for (const image of images) {
    const data = await readFile(image);
    assert.equal(data.readUInt32BE(16), 1080);
    assert.equal(data.readUInt32BE(20), 1920);
  }
  const duplicate = await cli('storyboard', '--episode', episode, '--out', out);
  assert.notEqual(duplicate.status, 0);
  assert.deepEqual(await Promise.all(proofs.map(hash)), before, 'existing storyboard must remain byte-identical');

  const {xhs_cards, ...legacy} = draft;
  const legacyEpisode = join(dir, 'legacy-episode.json');
  await writeFile(legacyEpisode, JSON.stringify(legacy));
  const legacyProof = await cli('storyboard', '--episode', legacyEpisode, '--out', join(dir, 'legacy-storyboard'));
  assert.equal(legacyProof.status, 0, legacyProof.stderr);
  assert.equal(JSON.parse(legacyProof.stdout).note, undefined);
  assert.deepEqual(await Promise.all((JSON.parse(legacyProof.stdout).images as string[]).map(hash)), before.slice(0, images.length));

  const invalidNote = structuredClone(draft);
  invalidNote.xhs_cards[0].headline = '打开原图核对日期地点门牌，，并记录';
  const invalidEpisode = join(dir, 'invalid-note.json');
  const failedProof = join(dir, 'failed-storyboard');
  await writeFile(invalidEpisode, JSON.stringify(invalidNote));
  const rolledBack = await cli('storyboard', '--episode', invalidEpisode, '--out', failedProof);
  assert.notEqual(rolledBack.status, 0);
  assert.match(rolledBack.stderr, /标点断行/);
  await assert.rejects(stat(failedProof), {code: 'ENOENT'});

  xhs_cards[0].cover_layout = note.alternateCover.layout;
  await writeFile(episode, JSON.stringify(draft));
  const chosenLayout = await cli('layout', '--episode', episode);
  assert.equal(chosenLayout.status, 0, chosenLayout.stderr);
  assert.deepEqual(JSON.parse(chosenLayout.stdout).note[0], {
    ...JSON.parse(layout.stdout).note[0], cover_layout: note.alternateCover.layout,
  });
  const deliveryNote = join(dir, 'delivery-note');
  const selected = await renderLifeNote({cards: draft.xhs_cards,
    coverVisual: draft.scenes[0].visual, prop: draft.scenes[0].visual.prop,
    outputDir: deliveryNote, fontFile: join(cwd, 'assets/fonts/NotoSansSC-VF.ttf')});
  assert.deepEqual((await readdir(deliveryNote)).sort(), [...LIFE_NOTE_FILES].sort());
  assert.deepEqual(await Promise.all(selected.images.map(hash)),
    await Promise.all([note.alternateCover.image, ...note.images.slice(1)].map(hash)),
    'the delivered note must match the chosen proof and four unchanged pages');

  // Probe the actual JPEGs for the two safe comparison layouts;
  // the full-width fallback must keep long labels instead of squeezing to columns.
  const compactCards = structuredClone(draft.xhs_cards);
  compactCards[1].items = [{label:'聊天小图',text:'先找原图'}, {label:'清晰原图',text:'复制后核对日期'}];
  const longCards = structuredClone(compactCards);
  longCards[1].items[1].label = '清晰原图还需要再核对日期';
  const renderCompare = async (cards: typeof draft.xhs_cards, directory: string) => renderLifeNote({
    cards, prop:'photo', outputDir: join(dir, directory), fontFile:join(cwd,'assets/fonts/NotoSansSC-VF.ttf'),
  });
  for (const [cards, expected] of [[compactCards, 'columns'], [longCards, 'stacked']] as const) {
    const file = join(dir, expected + '.json');
    await writeFile(file, JSON.stringify({...draft, xhs_cards: cards}));
    const result = await cli('layout', '--episode', file);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).note[1].comparison_layout, expected);
  }
  const columns = await renderCompare(compactCards, 'compare-columns');
  const stacked = await renderCompare(longCards, 'compare-stacked');
  const cropColor = (path: string) => {
    const r = spawnSync('ffmpeg', ['-v','error','-i',path,'-frames:v','1','-vf',
      'crop=10:4:760:704,format=rgb24','-threads','1','-f','rawvideo','-']);
    assert.equal(r.status, 0, r.stderr.toString());
    assert.equal(r.stdout.length, 120);
    const b = r.stdout;
    return [0, 1, 2].map(k => b.reduce((sum, v, i) => sum + (i % 3 === k ? v : 0), 0) / 40);
  };
  const inkBand = cropColor(columns.images[1]!), fullPanel = cropColor(stacked.images[1]!);
  assert.ok(inkBand[0]! - inkBand[1]! > 60, 'short conditions get two distinct columns');
  assert.ok(Math.abs(fullPanel[0]! - fullPanel[1]!) < 25, 'long label retains a full-width panel');

  const badScene = structuredClone(draft.scenes[0]);
  badScene.visual.panels[0].image_sha256 = 'f'.repeat(64);
  await assert.rejects(renderLifeVideo({language:'zh-CN', scenes:[badScene], outputDir:join(dir,'bad-asset'),
    fontFile:join(cwd,'assets/fonts/NotoSansSC-VF.ttf'), ttsExecutable:'must-not-run-if-asset-is-missing', ttsArgs:['{jobFile}']}),
    /实操裁片：缺少/, 'verify actual files before launching the voice process');
  const video = await renderLifeVideo({language: 'zh-CN', scenes: draft.scenes, outputDir: join(dir, 'media'), look: 'proof-board',
    fontFile: join(cwd, 'assets/fonts/NotoSansSC-VF.ttf'),
    ttsExecutable: process.execPath, ttsArgs: [join(cwd, 'tests/life/tts-fixture.mjs'), '{jobFile}']});
  await writeFile(join(dir, 'media-result.json'), JSON.stringify({
    entry: 'renderLifeVideo', cwd, audio: 'PCM test fixture; no model call', video,
  }, null, 2));
  assert.ok(video.durationSeconds > 0);
  const gray = async (path: string, name: string, time?: number): Promise<Buffer> => {
    const command = ['ffmpeg', '-v', 'error', ...(time === undefined ? [] : ['-ss', String(time)]), '-i', path,
      '-frames:v', '1', '-vf', 'crop=728:424:124:548', '-pix_fmt', 'gray', '-threads', '1', '-f', 'rawvideo', '-'];
    const r = spawnSync(command[0]!, command.slice(1), {cwd, windowsHide: true, maxBuffer: 2_000_000});
    const log = join(dir, `${name}.log`);
    await writeFile(log, r.stderr);
    runs.push({command, cwd, exit: r.status, log});
    assert.equal(r.status, 0, r.stderr.toString());
    return r.stdout;
  };
  const still = await gray(images[0]!, 'still-pixels');
  // Each fixture cue lasts .6s; the first two-cue scene ends at 1.2s.
  const frame = await gray(video.videoPath, 'video-pixels', 1.16);
  assert.equal(frame.length, still.length);
  const opening = await gray(video.videoPath, 'first-frame-proof', 0);
  for (const [x, expectedGray] of [[118,87],[510,143]] as const) {
    const midCrop = 170 * 728 + x;
    assert.ok(Math.abs(still[midCrop]! - expectedGray) < 10, 'actual crop must be visible in the static proof');
    assert.ok(Math.abs(opening[midCrop]! - expectedGray) < 10, 'both actual crops must already be visible on frame zero');
  }
  for (const [left, right] of [[28, 300], [420, 692]]) {
    let expectedInk = 0, actualInk = 0;
    for (let y = 267; y < 374; y++) for (let x = left!; x < right!; x++) {
      if (still[y * 728 + x]! < 100) expectedInk++;
      if (frame[y * 728 + x]! < 100) actualInk++;
    }
    assert.ok(expectedInk > 1000, 'static panel must contain readable text');
    assert.ok(actualInk / expectedInk > .9 && actualInk / expectedInk < 1.1,
      `video panel text must match the static proof: ${actualInk}/${expectedInk}`);
  }
  // Two registered colours. Check the first state, a split, and persistence after a subtitle change.
  const reveal = await renderLifeVideo({language:'zh-CN', look:'studio', outputDir:join(dir,'reveal'),
    scenes:[{headline:'同一处换底色', narration:'先看红色。换成绿色。核对边缘。',
      visual:{layout:'moment',prop:'photo',panels:[{title:'底色',lines:['换色后'],
        before_sha256:recipes.compare.panels[0].image_sha256, image_sha256:recipes.compare.panels[1].image_sha256}]}}],
    fontFile:join(cwd,'assets/fonts/NotoSansSC-VF.ttf'),
    ttsExecutable:process.execPath,ttsArgs:[join(cwd,'tests/life/tts-fixture.mjs'),'{jobFile}']});
  for (const [at, left, right] of [[0,87,87],[.72,143,87],[1.52,143,143]] as const) {
    const pixels = await gray(reveal.videoPath, `reveal-${at}`, at);
    assert.ok(Math.abs(pixels[32*728+72]! - left) < 10 && Math.abs(pixels[32*728+650]! - right) < 10,
      `registered image mismatch at ${at}s, left ${pixels[32*728+72]}, right ${pixels[32*728+650]}`);
  }
  passed = true;
} finally {
  await Promise.all(testAssets.map(path => rm(path, {force:true})));
  await writeFile(join(dir, 'report.json'), JSON.stringify({
    command: 'npm run test:life:design', cwd, passed, runs,
    scope: 'CLI validation, dual-platform static proofs, cover selection and byte parity, legacy drafts, overwrite refusal and rollback, real FFmpeg MP4 encode/decode with fixture audio',
  }, null, 2));
  console.log(JSON.stringify({passed, report: join(dir, 'report.json')}));
}
