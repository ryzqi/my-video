import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { diagramBeats } from '../../src/life/motion.ts';
import { projectRoot } from '../../src/lib/fsx.ts';
import { inspectLifeVideo, renderLifeCovers, renderLifeVideo, lifeTtsMode, prepareLifeScenes, type LifeMediaInput } from '../../src/life/media.ts';

const area = join(projectRoot(), '.scratch');
await mkdir(area, { recursive: true });
const temp = await mkdtemp(join(area, 'life-media-test-'));
const input: LifeMediaInput = {
  fontFile: join(projectRoot(), 'assets/fonts/NotoSansSC-VF.ttf'),
  language: 'zh-CN',
  scenes: [
    { headline: '免费试用前先查', detail: '留意续费价格与时间。', narration: '先看续费日期。开通之前记下来。',
      visual: {layout: 'compare', prop: 'calendar', labels: ['试用', '续费']} },
    { headline: '留存记录', detail: '保存条款和日期。', narration: '把屏幕上显示的条款留一份。',
      visual: {layout: 'steps', prop: 'calendar', labels: ['检查', '保存', '确认']} },
  ],
  outputDir: join(temp, 'normal'),
  ...(process.env.FFMPEG ? { ffmpeg: process.env.FFMPEG } : {}),
  ...(process.env.FFPROBE ? { ffprobe: process.env.FFPROBE } : {}),
  ttsExecutable: process.execPath,
  ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-fixture.mjs'), '{language}', '{textFile}', '{output}'],
};
try {
  assert.deepEqual(diagramBeats([60, 60], 2, 30), [.25, 2.06]);
  const shortBeats = diagramBeats([6], 3, 30);
  assert.ok(shortBeats[0]! < shortBeats[1]! && shortBeats[1]! < shortBeats[2]! && shortBeats[2]! < .18,
    'compressed shot must leave a settled final frame instead of dropping steps');
  const result = await renderLifeVideo(input);
  assert.deepEqual(result.motion, {renderer: 'evidence-reading-v7', matched: 1, handoffs: 0});
  const ffmpeg = input.ffmpeg ?? 'ffmpeg';
  for (const [colour,sound,error] of [['black','sine',/黑屏/],['white','anullsrc',/静音/]] as const) {
    const file = colour+'.mp4';
    const encoded = spawnSync(ffmpeg,['-v','error','-f','lavfi','-i',`color=c=${colour}:s=160x90:r=30`,
      '-f','lavfi','-i',sound,'-t','0.5','-c:v','libx264','-c:a','aac',file],{cwd:temp,encoding:'utf8',windowsHide:true});
    assert.equal(encoded.status,0,encoded.stderr);
    await assert.rejects(inspectLifeVideo(ffmpeg,temp,file),error);
  }
  assert.ok(result.durationSeconds > 3 && result.durationSeconds < 30);
  assert.ok((await stat(result.videoPath)).size > 10_000);
  const srt = await readFile(result.subtitlePath, 'utf8');
  assert.equal([...srt.matchAll(/ --> /gu)].length, 3);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> '));
  assert.ok(srt.includes('先看续费日期。'));
  assert.ok(srt.includes('把屏幕上显示'));
  const artworkAt = (seconds: number, frameIndex?: number): Buffer => {
    const frame = spawnSync(input.ffmpeg ?? 'ffmpeg', [
      '-v', 'error', ...(frameIndex === undefined ? ['-ss', String(seconds)] : []), '-i', result.videoPath, '-frames:v', '1', '-an',
      '-vf', (frameIndex === undefined ? '' : `select=eq(n\\,${frameIndex}),`) + 'crop=780:480:80:570,scale=78:48,format=gray', '-threads', '1', '-f', 'rawvideo', '-',
    ]);
    assert.equal(frame.status, 0, frame.stderr.toString());
    assert.equal(frame.stdout.length, 78 * 48);
    return frame.stdout;
  };
  const start = artworkAt(0), settled = artworkAt(.90);
  const delta = (a: Buffer, b: Buffer) => a.reduce((total, channel, i) => total + Math.abs(channel - b[i]!), 0) / a.length;
  assert.ok(delta(start, settled) > 2, 'central artwork must actually move within one cue');
  const end = srt.match(/--> 00:00:(\d+),(\d+)/u);
  assert.ok(end);
  const cueBoundary = Number(end[1]) + Number(end[2]) / 1000;
  const region = (pixels: Buffer, x0: number, x1: number) => Buffer.concat(Array.from({length: 29}, (_, y) =>
    pixels.subarray((y + 6) * 78 + x0, (y + 6) * 78 + x1)));
  const justBefore = artworkAt(cueBoundary - .1), afterReveal = artworkAt(cueBoundary + .60);
  assert.ok(delta(region(justBefore, 4, 30), region(afterReveal, 4, 30)) < 1.5,
    'the first subject must not replay its entrance at the next cue');
  assert.ok(delta(region(justBefore, 45, 75), region(afterReveal, 45, 75)) > 7,
    'the second option must only appear in time with the second cue');
  const match = [...srt.matchAll(/--> 00:00:(\d+),(\d+)/gu)][1]!;
  const shotBoundary = Number(match[1]) + Number(match[2]) / 1000;
  const cut = Math.round(shotBoundary * 30);
  const before = artworkAt(0, cut - 1);
  const after = artworkAt(0, cut);
  const nextPose = artworkAt(shotBoundary + .68);
  // Left option (the shared hero) must still occupy the same pixels at the cut,
  // then move into the checklist on the right. Cropping isolates that identity from new graphics.
  const left = (pixels: Buffer) => region(pixels, 4, 30);
  const crossing = delta(left(before), left(after));
  assert.ok(crossing < 5, `matching hero jumps at the shot boundary: ${crossing.toFixed(2)}`);
  assert.ok(delta(left(before), left(nextPose)) > 6, 'matching hero never changes pose');
  await assert.rejects(() => renderLifeVideo({ ...input, scenes: [
    {headline: '无效对比', narration: '先听这一句旁白。', visual: {layout:'compare',prop:'book',labels:['one']}},
  ] }), /视觉标签/);
  const batchInput: LifeMediaInput = { ...input,
    scenes: [input.scenes[0]!, {...input.scenes[1]!, visual: {layout:'steps', prop:'phone', labels:['检查','保存','确认']}}],
    outputDir: join(temp, 'batch'),
    ttsArgs: [join(projectRoot(), 'tests', 'life-media', 'tts-batch-fixture.mjs'), '{jobFile}'] };
  const batch = await renderLifeVideo(batchInput);
  assert.deepEqual(batch.motion, {renderer: 'evidence-reading-v7', matched: 0, handoffs: 1});
  assert.ok(batch.durationSeconds > 3 && batch.durationSeconds < 30);
  assert.equal(await readFile(batch.subtitlePath, 'utf8'), srt);
  const stream = spawnSync(input.ffprobe ?? 'ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio,display_aspect_ratio',
    '-of', 'json', batch.videoPath,
  ], {encoding: 'utf8'});
  assert.equal(stream.status, 0, stream.stderr);
  assert.deepEqual(JSON.parse(stream.stdout).streams, [
    {width: 1080, height: 1920, sample_aspect_ratio: '1:1', display_aspect_ratio: '9:16'},
  ]);
  const maxCaption = '宽字幕内容用于验证信息流的安全显示'.repeat(2) + '检查文字不会被遮挡。';
  const limitScene: LifeMediaInput['scenes'][number] = {
    headline: '手机页面顶部显示内容'.repeat(3),
    detail: '这行内容用来检查多行说明的手机安全排版'.repeat(4),
    narration: maxCaption,
    visual: {layout: 'explain', prop: 'calendar', labels: ['较长的关键内容', '对比后的选择']},
  };
  assert.equal(prepareLifeScenes([limitScene], 'zh-CN')[0]!.captionLines[0]!.length, 3);
  const limits = await renderLifeVideo({...input, scenes: [limitScene], outputDir: join(temp, 'layout-limits')});
  const grayAt = (path: string, seconds: number): Buffer => {
    const decoded = spawnSync(input.ffmpeg ?? 'ffmpeg', [
      '-v', 'error', '-ss', String(seconds), '-i', path, '-frames:v', '1', '-an', '-pix_fmt', 'gray', '-threads', '1', '-f', 'rawvideo', '-',
    ], {maxBuffer: 3_000_000});
    assert.equal(decoded.status, 0, decoded.stderr.toString());
    assert.equal(decoded.stdout.length, 1080 * 1920);
    return decoded.stdout;
  };
  const frame = grayAt(limits.videoPath, .65);
  const whites = (y0: number, y1: number, x0 = 139, x1 = 855) => {
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (frame[y * 1080 + x]! >= 240) count++;
    return count;
  };
  // The darkest panel makes high-luma subtitle glyphs distinguishable from the backdrop.
  // Require ink on all 3 lines, with both box and glyphs clear of the projected bottom chrome.
  for (const [y0, y1] of [[1272, 1314], [1314, 1358], [1358, 1400]] as const) {
    assert.ok(whites(y0, y1) > 180, `no legible subtitle pixels at y=${y0}–${y1}`);
  }
  assert.equal(whites(1300, 1370, 850, 859), 0, 'subtitle must not be clipped at the right edge');
  // Exercise both cross-shot handoff (moving subject) and cue changes against fixed UI margins.
  // In the forbidden area only the static backdrop may remain; tolerate minor codec variation.
  const reference = grayAt(batch.videoPath, 0);
  for (const time of [.7, shotBoundary + .1, shotBoundary + .3, shotBoundary + .55]) {
    const current = grayAt(batch.videoPath, time);
    let changed = 0, edges = 0;
    for (let y = 0; y < 1920; y += 2) for (let x = 0; x < 1080; x += 2) {
      if (x >= 104 && x < 872 && y >= 216 && y < 1448) continue; // allow 8px H.264 edge spill
      if (Math.abs(current[y * 1080 + x]! - reference[y * 1080 + x]!) > 16) changed++;
      edges++;
    }
    assert.ok(changed / edges < .0005, `foreground found behind the mobile UI at ${time}s: ${changed} pixels`);
  }

  // Registered evidence surfaces exercise the actual alpha/movement graph, not just a layout snapshot.
  const registeredVisual: LifeMediaInput['scenes'][number]['visual']={layout:'compare',prop:'document',labels:['原文','摘要'],
    panels:[{title:'通知',lines:['周五截止','须带原件'],focus:1},{title:'摘录',lines:['周五截止','条件缺失'],focus:1}]};
  const registered=await renderLifeVideo({...input,look:'workflow',outputDir:join(temp,'registered'),scenes:[
    {headline:'核对原文条件',narration:'先找到通知原文。再核对摘要条件。',visual:registeredVisual},
    {headline:'同一条件再看一次',narration:'先看原文中的条件。再看摘要有没有保留。',visual:{...registeredVisual,labels:['原件','摘要']}},
    {headline:'保留原文继续讲',narration:'这条原文条件继续保留。下一步再看操作顺序。',visual:{...registeredVisual,labels:['原件','摘要']}},
    {headline:'顺着动作核对',narration:'打开原文找到条件。核对摘要保留原件要求。',visual:{layout:'steps',prop:'document',labels:['打开','核对'],
      panels:[{title:'原文条件',lines:['须带原件'],focus:0}]}},
  ]});
  const pixels=(b:Buffer,x0:number,y0:number,w:number,h:number)=>Buffer.concat(Array.from({length:h},(_,dy)=>b.subarray((y0+dy)*1080+x0,(y0+dy)*1080+x0+w)));
  const sample=(time:number,x=144,y=638,w=270,h=300)=>pixels(grayAt(registered.videoPath,time),x,y,w,h);
  const hidden=sample(4), middle=sample(4.2), visible=sample(4.5);
  assert.ok(delta(hidden,visible)>8,'later panel must enter from a transparent state rather than hard-appearing');
  assert.ok(delta(hidden,middle)>2&&delta(middle,visible)>2,'entrance must have an actual intermediate decoded state');
  assert.ok(delta(sample(5.9),sample(6.5))<1.5,'first evidence surface must not replay at a caption boundary');
  assert.ok(delta(sample(6,540),sample(6.5,540))>8,'second condition must enter with its own narration');
  assert.ok(delta(sample(7.9,145,635,270,120),sample(8,145,635,270,120))<1.5,'identical authored evidence must remain visible across the shot cut');
  assert.ok(delta(sample(13.9,538,662,16,41),sample(14.5,538,662,16,41))>1.5,
    'workflow path must visibly grow along the step rail at the action cue');

  // The reading guide moves behind the evidence, not the video window or the
  // original words. The .6s fixture gives two stops at 0 and .6 seconds.
  const reading = await renderLifeVideo({...input, look:'documentary', outputDir:join(temp,'reading'),
    ttsArgs:[join(projectRoot(),'tests/life/tts-fixture.mjs'),'{jobFile}'], scenes:[{
      headline:'别把开会时间当截止时间', narration:'开会在周六。报名在周五。回到原文再核对。',
      visual:{layout:'explain',prop:'document',panels:[
        {title:'会议通知',lines:['开会：周六','报名：周五'],focus:1,focus_path:[0,1]},
      ]},
    }]});
  const readAt = (frame:number) => grayAt(reading.videoPath, frame / 30);
  const firstLine = readAt(12), travelling = readAt(22), lastLine = readAt(31), hold = readAt(42);
  // Sample the unobstructed right side of each row and the gutter between them.
  const mean = (b:Buffer, y:number) => pixels(b,670,y-5,86,10).reduce((s,v)=>s+v,0)/860;
  assert.ok(mean(firstLine,734)+20 < mean(firstLine,837));
  assert.ok(mean(travelling,778)+20 < mean(firstLine,778), 'focus must pass through an intermediate pose');
  assert.ok(mean(lastLine,837)+20 < mean(lastLine,734), 'the second sentence must register on row two');
  assert.ok(delta(pixels(lastLine,148,650,660,270), pixels(hold,148,650,660,270)) < 1.5,
    'extra speech holds the last focus and does not replay the first stop');

  assert.equal(lifeTtsMode(['{jobFile}']), 'batch');
  assert.equal(lifeTtsMode(['{language}', '{textFile}', '{output}']), 'cue');
  for (const args of [['{jobFile}', '{output}'], ['{jobFile}', '{jobFile}'], ['{language}', '{output}']]) {
    assert.throws(() => lifeTtsMode(args), /TTS 参数/);
  }
  process.env.LIFE_TEST_WRONG_RECEIPT = '1';
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'wrong-receipt') }), /回执与批量作业不符/);
  delete process.env.LIFE_TEST_WRONG_RECEIPT;
  process.env.LIFE_TEST_MISSING = '1';
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'missing') }), /ENOENT/);
  delete process.env.LIFE_TEST_MISSING;
  const coverInput = { outputDir: join(temp, 'covers'), ...(input.ffmpeg ? { ffmpeg: input.ffmpeg } : {}) };
  const covers = await renderLifeCovers({ ...coverInput, language: 'zh-CN', fontFile: input.fontFile, headline: '免费试用前先看续费日' });
  for (const [platform, expected] of [
    ['douyin', '1440x1080'], ['xiaohongshu', '1080x1440'],
  ] as const) {
    const path = covers[platform];
    assert.ok(path, platform);
    const image = spawnSync(input.ffprobe ?? 'ffprobe', [
      '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', path,
    ], { encoding: 'utf8' });
    assert.equal(image.status, 0, image.stderr);
    assert.equal(image.stdout.trim(), expected);
    assert.ok(path.endsWith('.png'));
  }
  await assert.rejects(() => renderLifeCovers({ ...coverInput, language: 'zh-CN', headline: '测试', platforms: ['other'] as never }), /语言不匹配/);
  process.env.LIFE_TEST_SILENCE = '1';
  const silentDir = join(temp, 'silent');
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: silentDir }), /静音/);
  await assert.rejects(() => renderLifeVideo({ ...batchInput, outputDir: join(temp, 'batch-silent') }), /静音/);
  await assert.rejects(() => stat(join(silentDir, 'video.mp4')), /ENOENT/);
  await assert.rejects(() => renderLifeVideo({ ...input, outputDir: '..' }), /项目目录内/);
  console.log('Chinese renders with fixture audio, 9:16 MP4/SRT, mobile UI margins and three subtitle lines, scene motion + cue and shot continuity, two cover formats, silent-input rejection and project path boundary passed.');
} finally {
  delete process.env.LIFE_TEST_WRONG_RECEIPT;
  delete process.env.LIFE_TEST_SILENCE;
  delete process.env.LIFE_TEST_MISSING;
  if (process.env.LIFE_TEST_KEEP === '1') console.log(temp);
  else await rm(temp, { recursive: true, force: true });
}
