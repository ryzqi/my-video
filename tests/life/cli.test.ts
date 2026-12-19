import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { locateLifeDelivery, verifyLifeDelivery } from '../../src/life/delivery.ts';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], { cwd, encoding: 'utf8' });

test('fixture is rejected by production run before TTS or publishing is attempted', () => {
  const r = cli('run', '--board', 'tests/life/board.example.json', '--episode', 'tests/life-editorial/screenshot-ocr.json',
    '--config', 'nonexistent-production-config.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /测试需求板不能用于正式交付/);
});
test('layout returns actual video and image-note lines without starting TTS', () => {
  const r = cli('layout', '--episode', 'tests/life-editorial/screenshot-ocr.json');
  assert.equal(r.status, 0, r.stderr);
  const layout = JSON.parse(r.stdout);
  assert.equal(layout.id, 'screenshot-ocr-demo');
  assert.equal(layout.scenes[0].visual.prop, 'photo');
  assert.ok(layout.scenes[0].captions.flat().join('').includes('清晰原图'));
  assert.equal(layout.note[3].role, 'example');
  assert.equal(layout.note.length, 5);
  const creator = cli('layout','--episode','tests/life/episode.creator.json');
  assert.equal(creator.status,0,creator.stderr);
  const {note} = JSON.parse(creator.stdout);
  const page = note[1];
  assert.deepEqual(note[4].detail, ['装了 Tesseract 可用它，', '不想安装就试相册识字。']);
  assert.equal(page.comparison_layout, 'columns');
  assert.equal(page.items[0].text.length,2);
  assert.equal(page.items[0].text.join(''),'文字发虚，先回到原消息找清晰图。');
  assert.equal(cli('layout', '--episode', '../missing.json').status, 1);
});
test('check identifies unsupported teaching visuals without blocking existing episodes', () => {
  const iconOnly = cli('check', '--episode', 'tests/life-editorial/unit-price.json');
  assert.equal(iconOnly.status, 0, iconOnly.stderr);
  const notes = JSON.parse(iconOnly.stdout).visual_notes;
  assert.deepEqual(notes.map(({scene, beat, code}: {scene: number; beat: string; code: string}) => [scene, beat, code]), [
    [1, 'hook', 'missing_task_visual'],
    [3, 'mechanism', 'missing_task_visual'],
    [4, 'example', 'missing_task_visual'],
  ]);
  const withEvidence = cli('check', '--episode', 'tests/life-editorial/photo-filename.json');
  assert.equal(withEvidence.status, 0, withEvidence.stderr);
  assert.equal(JSON.parse(withEvidence.stdout).visual_notes, undefined);
});
test('provides no direct live publication command', () => {
  for (const command of ['publish', 'feedback']) {
    const r = cli(command);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /未知 life 命令/);
  }
});

test('legacy single-post boards remain inspectable but cannot enter production', async () => {
  const area = join(cwd, '.scratch');
  await mkdir(area, { recursive: true });
  const temp = await mkdtemp(join(area, 'life-source-only-test-'));
  try {
    const board = JSON.parse(await readFile(join(cwd, 'tests/life/board.example.json'), 'utf8'));
    const topic = board.topics[0];
    const now = new Date().toISOString();
    topic.observations = [];
    topic.gap.references = [];
    topic.practice.reach.contexts = [];
    topic.practice.community.published_at = topic.practice.community.observed_at = now;
    delete topic.decision.case_id;
    delete topic.practice.test;
    const boardPath = join(temp, 'board.json');
    const configPath = join(temp, 'invalid-config.json');
    await writeFile(boardPath, JSON.stringify(board));
    await writeFile(configPath, JSON.stringify({ schema_version: '1.0.0' }));
    const selected = cli('select', '--board', boardPath);
    assert.equal(selected.status, 0, selected.stderr);
    const chosen = JSON.parse(selected.stdout).shortlist[0];
    const direction = cli('direction', '--board', boardPath, '--id', topic.id);
    assert.equal(direction.status, 0, direction.stderr);
    const plan = JSON.parse(direction.stdout);
    assert.equal(plan.id, topic.id);
    assert.equal(Object.keys(plan.looks).length, 5);
    assert.equal(plan.hooks.douyin.length, 2);
    assert.equal(plan.hooks.xhs.length, 2);
    assert.notEqual(plan.hooks.douyin[0].id, plan.hooks.douyin[1].id);
    assert.match(cli('direction', '--board', boardPath, '--id', 'unknown').stderr, /已入围/);
    assert.equal(chosen.id, topic.id);
    assert.equal(chosen.selection_brief.task, topic.practice.task);
    assert.equal(chosen.selection_brief.first_step, topic.solution.first_step);
    assert.equal(chosen.selection_brief.local_test_recorded, false);
    assert.equal(plan.hooks.writing_brief.xhs_note.steps_start_at.text, chosen.selection_brief.first_step);
    assert.equal(chosen.practice.test, undefined);
    assert.deepEqual(chosen.observations, []);

    for (const mode of ['preview', 'run']) {
      board.fixture = mode === 'preview';
      await writeFile(boardPath, JSON.stringify(board));
      const result = cli(mode, '--board', boardPath,
        '--episode', 'tests/life-editorial/screenshot-ocr.json', '--config', configPath);
      assert.equal(result.status, 1);
      assert.match(result.stderr, mode === 'run' ? /7\.0\.0/ : /制作配置须使用现行 2\.0\.0 单路中文配音配置/);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('preview CLI exports video and verified note pages without a motion review artifact', { timeout: 120_000 }, async () => {
  const area = join(cwd, '.scratch');
  await mkdir(area, { recursive: true });
  const temp = await mkdtemp(join(area, 'life-cli-test-'));
  const id = `fixture-delivery-${randomUUID().slice(0, 8)}`;
  const output = join(area, 'life-preview');
  const receipt = `input/life/practice/${id}.json`;
  try {
    const board = JSON.parse(await readFile(join(cwd, 'tests/life/board.creator.json'), 'utf8'));
    const episode = JSON.parse(await readFile(join(cwd, 'tests/life/episode.creator.json'), 'utf8'));
    board.topics[0].practice.test = JSON.parse(await readFile(join(cwd, 'tests/life/board.example.json'), 'utf8')).topics[0].practice.test;
    const now = new Date().toISOString();
    board.topics[0].id = id;
    board.topics[0].solution.resource.checked_at = now;
    // These are explicitly synthetic fixture observations, never production demand evidence.
    for (const observation of board.topics[0].observations) observation.observed_at = observation.signal_at = now;
    episode.id = id;
    const practice = board.topics[0].practice;
    practice.community.published_at = practice.community.observed_at = now;
    const { receipt: _old, sha256: _hash, ...values } = practice.test;
    values.tested_at = now;
    const proof = JSON.stringify({schema_version:'1.0.0', subject:practice.subject, ...values});
    await mkdir(join(cwd, 'input/life/practice'), {recursive: true});
    await writeFile(join(cwd, receipt), proof, {flag:'wx'});
    practice.test = { ...values, receipt, sha256:createHash('sha256').update(proof).digest('hex') };
    assert.deepEqual(JSON.parse(cli('practice-proof', '--receipt', receipt).stdout), {receipt, sha256:practice.test.sha256});

    const voice = { ttsExecutable: process.execPath, ttsArgs: [join(cwd, 'tests/life/tts-fixture.mjs'), '{jobFile}'] };
    const config = { schema_version: '2.0.0', voice,
      ...(process.env.FFMPEG ? { ffmpeg: process.env.FFMPEG } : {}),
      ...(process.env.FFPROBE ? { ffprobe: process.env.FFPROBE } : {}) };
    for (const [name, data] of [['board', board], ['episode', episode], ['config', config]] as const) {
      await writeFile(join(temp, `${name}.json`), JSON.stringify(data));
    }
    const bogus = structuredClone(board);
    bogus.topics[0].depth.explanation.fact_url = 'https://example.org/unrelated-facts';
    bogus.topics[0].decision.fact_basis.push({url: bogus.topics[0].depth.explanation.fact_url, finding: '另一条模拟机制出处，仅用于检验不能用其它引用代替机制锚点'});
    await writeFile(join(temp, 'unbound.json'), JSON.stringify(bogus));
    const unbound = cli('preview', '--board', join(temp, 'unbound.json'), '--episode', join(temp, 'episode.json'), '--config', join(temp, 'missing-config.json'));
    assert.equal(unbound.status, 1);
    assert.match(unbound.stderr, /机制分镜须引用/);
    const splitClaim = structuredClone(episode);
    splitClaim.claims.push({ ...splitClaim.claims[0], id: 'another-fact', zh: '此处只比较同款同数量单位。' });
    splitClaim.scenes.find((scene: {beat: string}) => scene.beat === 'example').claim_ids.push('another-fact');
    splitClaim.xhs_cards.find((card: {role: string}) => card.role === 'explain').claim_ids = ['another-fact'];
    await writeFile(join(temp, 'split-claim.json'), JSON.stringify(splitClaim));
    const sameSourceOnly = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'split-claim.json'),
      '--config', join(temp, 'missing-config.json'));
    assert.equal(sameSourceOnly.status, 1);
    assert.match(sameSourceOnly.stderr, /共享同一条有据的机制事实/);
    const held = structuredClone(board);
    held.topics[0].review_flags = ['unverified_sensitive_claim'];
    await writeFile(join(temp, 'held.json'), JSON.stringify(held));
    const reviewOnly = cli('select', '--board', join(temp, 'held.json'));
    assert.equal(reviewOnly.status, 2);
    assert.equal(JSON.parse(reviewOnly.stdout).review_queue[0].id, id);
    const cannotRender = cli('preview', '--board', join(temp, 'held.json'), '--episode', join(temp, 'episode.json'), '--config', join(temp, 'missing-config.json'));
    assert.equal(cannotRender.status, 1);
    assert.match(cannotRender.stderr, /选题需要人工复核/);
    const oldConfig = join(temp, 'old-config.json');
    await writeFile(oldConfig, JSON.stringify({ schema_version: '1.0.0', zh: voice, en: voice }));
    const retired = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'episode.json'), '--config', oldConfig);
    assert.equal(retired.status, 1);
    assert.match(retired.stderr, /单路中文配音配置/);
    const easy = cli('check', '--episode', join(temp, 'episode.json'));
    assert.equal(easy.status, 0, easy.stderr);
    assert.equal(JSON.parse(easy.stdout).xhs_pages, 5);
    const withoutCards = structuredClone(episode);
    delete withoutCards.xhs_cards;
    await writeFile(join(temp,'legacy-copy.json'),JSON.stringify(withoutCards));
    const legacy = cli('check', '--episode', join(temp, 'legacy-copy.json'));
    assert.equal(legacy.status,1);
    assert.match(legacy.stderr,/5 页独立小红书图文/);
    assert.deepEqual(JSON.parse(easy.stdout).writing.issues, []);
    const badCopy = structuredClone(episode);
    badCopy.copy.douyin.title = '一定要看到最后，超市燕麦这样买';
    await writeFile(join(temp, 'bad-copy.json'), JSON.stringify(badCopy));
    const writing = cli('check', '--episode', join(temp, 'bad-copy.json'));
    assert.equal(writing.status, 2, writing.stderr);
    assert.equal(JSON.parse(writing.stdout).decision, 'revise_writing');
    assert.equal(JSON.parse(writing.stdout).writing.issues[0].path, 'copy.douyin.title');
    for (const mode of ['preview', 'run']) {
      const blocked = cli(mode, '--board', join(temp, 'board.json'), '--episode', join(temp, 'bad-copy.json'), '--config', 'no-tts-config.json');
      assert.equal(blocked.status, 1);
      assert.match(blocked.stderr, /先改稿.*[\s\S]*copy\.douyin\.title/u);
    }
    const mismatch = structuredClone(board);
    mismatch.topics[0].entry.douyin.early_payoff = '本条不会出现在前两镜的补充结论';
    mismatch.topics[0].entry.xhs.page2_payoff = '第二页没有出现的另一项对照';
    for (const mode of ['preview', 'run']) {
      const value = structuredClone(mismatch);
      // Use synthetically shaped public URLs to exercise the run gate, without reaching rendering.
      if (mode === 'run') {
        value.fixture = false;
        value.topics[0].observations[0].url = 'https://www.xiaohongshu.com/explore/test-only-fixture';
        value.topics[0].observations[1].url = 'https://www.baidu.com/s?wd=test-only-fixture';
        value.topics[0].gap.references[0].url = 'https://www.gov.cn/test-only-fixture-a';
        value.topics[0].gap.references[1].url = 'https://www.stats.gov.cn/test-only-fixture-b';
      }
      await writeFile(join(temp, 'unmet-entry.json'), JSON.stringify(value));
      const brokenEntry = cli(mode, '--board', join(temp, 'unmet-entry.json'), '--episode', join(temp, 'episode.json'), '--config', 'no-tts-config.json');
      assert.equal(brokenEntry.status, 1);
      assert.match(brokenEntry.stderr, /双端入口未兑现/);
      assert.match(brokenEntry.stderr, /early_payoff/);
      assert.match(brokenEntry.stderr, /page2_payoff/);
    }
    const voiceOnly = structuredClone(episode);
    voiceOnly.scenes[0].headline = '截图识字时容易遇到的问题';
    await writeFile(join(temp, 'voice-only.json'), JSON.stringify(voiceOnly));
    const invisiblePayoff = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'voice-only.json'), '--config', 'missing-config.json');
    assert.equal(invisiblePayoff.status, 1);
    assert.match(invisiblePayoff.stderr, /首屏标题须直接展示/);
    const noSolution = structuredClone(board);
    noSolution.topics[0].solution.first_step = '先记录过去七天每一单的额外花费';
    await writeFile(join(temp, 'unmet-solution.json'), JSON.stringify(noSolution));
    const missingAction = cli('preview', '--board', join(temp, 'unmet-solution.json'), '--episode', join(temp, 'episode.json'),
      '--config', join(temp, 'missing-config.json'));
    assert.equal(missingAction.status, 1);
    assert.match(missingAction.stderr, /解决方法未落地/);
    assert.match(missingAction.stderr, /抖音结尾/);
    assert.match(missingAction.stderr, /小红书行动页/);
    await writeFile(join(cwd, receipt), proof + '\n');
    const tamperedReceipt = cli('select', '--board', join(temp, 'board.json'));
    assert.equal(tamperedReceipt.status, 1);
    assert.match(tamperedReceipt.stderr, /SHA-256 不匹配/);
    const changed = structuredClone(board);
    changed.topics[0].practice.test.sha256 = createHash('sha256').update(proof + '\n').digest('hex');
    changed.topics[0].practice.test.environment = '临时改写没有验证过的环境';
    await writeFile(join(temp, 'changed-proof.json'), JSON.stringify(changed));
    const forged = cli('preview', '--board', join(temp, 'changed-proof.json'), '--episode', join(temp, 'episode.json'), '--config', 'missing.json');
    assert.match(forged.stderr, /环境.*与选题不一致/);
    await writeFile(join(cwd, receipt), proof);
    const result = cli('select', '--board', join(temp, 'board.json'));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).shortlist[0].practice.route, 'community-original');
    const reportCopy = structuredClone(episode);
    reportCopy.copy.xhs.body += '\n原帖作者遇到识别错误。独立复现得到相同结果。';
    await writeFile(join(temp, 'report-copy.json'), JSON.stringify(reportCopy));
    const reportCheck = cli('check', '--episode', join(temp, 'report-copy.json'));
    assert.equal(reportCheck.status, 2, reportCheck.stderr);
    assert.ok(JSON.parse(reportCheck.stdout).writing.issues.some((entry: {code:string}) => entry.code === 'source_process'));
    const reportPreview = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'report-copy.json'), '--config', join(temp, 'missing-config.json'));
    assert.match(reportPreview.stderr, /省略作者经历和核验过程/);
    const autobiographical = structuredClone(episode);
    autobiographical.copy.douyin.body += ' 我刚踩完这个坑。';
    await writeFile(join(temp, 'autobiographical.json'), JSON.stringify(autobiographical));
    for (const mode of ['preview', 'run']) {
      const current = structuredClone(board);
      if (mode === 'run') {
        current.fixture = false;
        current.topics[0].observations[0].url = 'https://www.xiaohongshu.com/explore/test-only-fixture';
        current.topics[0].observations[1].url = 'https://www.baidu.com/s?wd=test-only-fixture';
        current.topics[0].gap.references[0].url = 'https://www.gov.cn/test-only-fixture-a';
        current.topics[0].gap.references[1].url = 'https://www.stats.gov.cn/test-only-fixture-b';
      }
      await writeFile(join(temp, 'public-board.json'), JSON.stringify(current));
      const blocked = cli(mode, '--board', join(temp, 'public-board.json'), '--episode', join(temp, 'autobiographical.json'), '--config', join(temp, 'missing-config.json'));
      assert.match(blocked.stderr, /不要写成创作者亲历/);
    }
    const rendered = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'episode.json'), '--config', join(temp, 'config.json'));
    assert.equal(rendered.status, 0, rendered.stderr);
    const renderReport = JSON.parse(rendered.stdout);
    assert.deepEqual(Object.keys(renderReport).sort(), ['formats', 'id', 'path', 'status']);
    assert.deepEqual(renderReport.formats, { douyin: 'video', xhs: 'image_note' });
    const priorReviews = await readdir(join(cwd, '.scratch/life-review')).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    assert.ok(!priorReviews.some(name => name.startsWith(id + '-')), 'preview must not create a frame contact sheet');
    const verified = cli('verify-preview', '--id', id);
    assert.equal(verified.status, 0, verified.stderr);
    assert.deepEqual(JSON.parse(verified.stdout), { id, status: 'verified_preview_not_publishable', files: 12 });
    const delivery = await verifyLifeDelivery(output, id, 'preview_not_publishable');
    const deliveryDir = join(delivery.directory, id);
    assert.deepEqual((await readdir(deliveryDir)).sort(), ['小红书','抖音'].sort());
    assert.deepEqual((await readdir(join(deliveryDir, '抖音'))).sort(), ['发布素材.md', '成片.mp4', '封面.jpg'].sort());
    const note = join(deliveryDir, '小红书');
    const notes = await readdir(note);
    assert.deepEqual(notes.sort(), ['01-封面.jpg','02-对照.jpg','03-机制.jpg','04-例子.jpg','05-行动.jpg','笔记.md'].sort());
    for (const name of notes.filter(name => name.endsWith('.jpg'))) {
      const buf = await readFile(join(note, name));
      assert.ok(buf.length > 5000, name);
      assert.equal(buf.readUInt16BE(), 0xffd8, name);
    }
    const markdown = await readFile(join(note, '笔记.md'), 'utf8');
    assert.ok(markdown.includes(episode.copy.xhs.title));
    assert.doesNotMatch(markdown, /Reddit 原帖|独立复现|原帖作者/);
    assert.ok(markdown.includes(episode.copy.xhs.body));
    assert.ok(!markdown.includes(episode.copy.douyin.title));
    assert.deepEqual((await readdir(join(delivery.directory, '.life', id))).sort(),
      ['editorial.json', 'receipt.json', 'selection.json', 'zh-subtitles.srt']);
    assert.ok((await readFile(join(delivery.directory, '.life', id, 'zh-subtitles.srt'), 'utf8')).includes(' --> '));
    const archived = JSON.parse(await readFile(join(delivery.directory, '.life', id, 'selection.json'), 'utf8'));
    assert.equal(archived.creative_direction.videoLook, 'studio');
    assert.equal(archived.creative_direction.noteCover, 'contact-sheet');
    assert.equal((await readFile(join(deliveryDir, '抖音', '封面.jpg'))).readUInt16BE(), 0xffd8);
    assert.equal(archived.practice.community.url, practice.community.url);
    assert.equal(archived.practice.test.visible_result, practice.test.visible_result);
    assert.equal(archived.practice.test.sha256, practice.test.sha256);
    assert.equal(archived.selection_brief.evidence_level, 'L2');
    assert.ok(!('publish_checklist' in archived));
    assert.equal(archived.production.scenes.length, episode.scenes.length);
    assert.ok(archived.production.peak_db > -90);
    assert.equal(archived.production.black_intervals, 0);
    assert.equal(archived.production.voice, undefined, 'fixture audio has no model receipt');
    const timeline = archived.production.scenes;
    assert.equal(timeline[0].visual_proof, episode.scenes[0].visual_action.visual_proof);
    assert.ok(timeline[2].note_pages.includes(3));
    assert.ok(timeline[3].note_pages.includes(4));
    assert.deepEqual(timeline[0].cues[0], {id:'s0-c0',start_ms:0,end_ms:600,spoken_ms:600});
    assert.equal(timeline[1].cues[0].start_ms, timeline[0].cues.at(-1).end_ms);
    assert.equal(timeline.at(-1).cues.at(-1).end_ms, Math.round(timeline.at(-1).end_frame*1000/30));
    const publishingCopy = await readFile(join(delivery.directory, id, '抖音', '发布素材.md'), 'utf8');
    assert.ok(publishingCopy.includes(episode.copy.douyin.title));
    assert.doesNotMatch(publishingCopy, /Reddit 原帖|独立复现|原帖作者/);
    assert.ok(!publishingCopy.includes(episode.copy.xhs.title));
    for (const [document, copy] of [[publishingCopy, episode.copy.douyin], [markdown, episode.copy.xhs]]) {
      assert.doesNotMatch(document, /^## 话题/m);
      assert.ok(document.includes(`${copy.body}\n#${copy.topics.join(' #')}\n`));
    }
    await writeFile(join(note,'03-机制.jpg'), 'tampered');
    const tampered = cli('verify-preview','--id', id);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /哈希/);

  } finally {
    const delivery = await locateLifeDelivery(output, id);
    if (delivery) {
      await rm(join(delivery.directory, id), {recursive: true, force: true});
      await rm(join(delivery.directory, '.life', id), { recursive: true, force: true });
    }
    await rm(join(cwd, receipt), {force:true});
    await rm(temp, { recursive: true, force: true });
  }
});

test('exposes public-source, discovery and fact collection routes', () => {
  const result = cli('sources');
  assert.equal(result.status, 0, result.stderr);
  const {board_version, order, routes, inbox} = JSON.parse(result.stdout);
  assert.equal(board_version, '7.0.0');
  assert.equal(inbox, undefined);
  assert.deepEqual(order, ['community-original','peer-trend']);
  assert.ok(routes.some((x: {role: string}) => x.role === 'reported_case'));
  assert.deepEqual([...new Set(routes.map((x: { market: string }) => x.market))].sort(), ['global','zh']);
  assert.ok(routes.some((x: {role: string; market: string}) => x.role === 'audience_case' && x.market === 'zh'));
  assert.ok(routes.some((x: {role: string}) => x.role === 'discovery'));
  assert.ok(routes.some((x: {role: string}) => x.role === 'fact_only'));
});
