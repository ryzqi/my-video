import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { locateLifeDelivery, verifyLifeDelivery } from '../../src/life/delivery.ts';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], { cwd, encoding: 'utf8' });

test('fixture is rejected by production run before TTS or publishing is attempted', () => {
  const r = cli('run', '--board', 'tests/life/board.example.json', '--episode', 'tests/life-editorial/unit-price.json',
    '--config', 'nonexistent-production-config.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /测试需求板不能用于正式交付/);
});
test('provides no direct live publication command', () => {
  for (const command of ['publish', 'feedback']) {
    const r = cli(command);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /未知 life 命令/);
  }
});

test('preview CLI exports one Douyin video and five verified note pages, never one video for both', { timeout: 120_000 }, async () => {
  const area = join(cwd, '.scratch');
  await mkdir(area, { recursive: true });
  const temp = await mkdtemp(join(area, 'life-cli-test-'));
  const id = `fixture-delivery-${randomUUID().slice(0, 8)}`;
  const output = join(area, 'life-preview');
  let review: string | undefined;
  try {
    const board = JSON.parse(await readFile(join(cwd, 'tests/life/board.example.json'), 'utf8'));
    const episode = JSON.parse(await readFile(join(cwd, 'tests/life-editorial/unit-price.json'), 'utf8'));
    const now = new Date().toISOString();
    board.topics[0].id = id;
    // These are explicitly synthetic fixture observations, never production demand evidence.
    for (const observation of board.topics[0].observations) observation.observed_at = observation.signal_at = now;
    episode.id = id;
    const voice = { ttsExecutable: process.execPath, ttsArgs: [join(cwd, 'tests/life/tts-fixture.mjs'), '{jobFile}'] };
    const config = { schema_version: '2.0.0', voice,
      ...(process.env.FFMPEG ? { ffmpeg: process.env.FFMPEG } : {}),
      ...(process.env.FFPROBE ? { ffprobe: process.env.FFPROBE } : {}) };
    for (const [name, data] of [['board', board], ['episode', episode], ['config', config]] as const) {
      await writeFile(join(temp, `${name}.json`), JSON.stringify(data));
    }
    const bogus = structuredClone(board);
    bogus.topics[0].decision.fact_basis[0].url = 'https://example.org/unrelated-facts';
    await writeFile(join(temp, 'unbound.json'), JSON.stringify(bogus));
    const unbound = cli('preview', '--board', join(temp, 'unbound.json'), '--episode', join(temp, 'episode.json'), '--config', join(temp, 'missing-config.json'));
    assert.equal(unbound.status, 1);
    assert.match(unbound.stderr, /机制分镜须引用/);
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
    const rendered = cli('preview', '--board', join(temp, 'board.json'), '--episode', join(temp, 'episode.json'), '--config', join(temp, 'config.json'));
    assert.equal(rendered.status, 0, rendered.stderr);
    const motion = { renderer: 'editorial-illustration-v3', matched: 2, handoffs: 2 };
    const renderReport = JSON.parse(rendered.stdout);
    assert.deepEqual(renderReport.motion, motion);
    const reviewPath = join(cwd, renderReport.review);
    assert.match(renderReport.review, /[\\/]life-review[\\/].+[\\/]frames\.jpg$/u);
    review = reviewPath;
    const jpg = await readFile(reviewPath);
    assert.ok(jpg.length > 10_000);
    assert.equal(jpg.readUInt16BE(), 0xffd8);
    const verified = cli('verify-preview', '--id', id);
    assert.equal(verified.status, 0, verified.stderr);
    assert.deepEqual(JSON.parse(verified.stdout), { id, status: 'verified_preview_not_publishable', files: 11 });
    const delivery = await verifyLifeDelivery(output, id, 'preview_not_publishable');
    const deliveryDir = join(delivery.directory, id);
    assert.deepEqual((await readdir(deliveryDir)).sort(), ['小红书','抖音'].sort());
    assert.deepEqual((await readdir(join(deliveryDir, '抖音'))).sort(), ['发布素材.md', '成片.mp4'].sort());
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
    assert.ok(markdown.includes('2. 标价 ÷ 净含量（克）× 100'));
    assert.ok(!markdown.includes(episode.copy.douyin.title));
    assert.deepEqual((await readdir(join(delivery.directory, '.life', id))).sort(),
      ['editorial.json', 'receipt.json', 'selection.json', 'zh-subtitles.srt']);
    assert.ok((await readFile(join(delivery.directory, '.life', id, 'zh-subtitles.srt'), 'utf8')).includes(' --> '));
    const publishingCopy = await readFile(join(delivery.directory, id, '抖音', '发布素材.md'), 'utf8');
    assert.ok(publishingCopy.includes(episode.copy.douyin.title));
    assert.ok(!publishingCopy.includes(episode.copy.xhs.title));
    await writeFile(join(note,'03-机制.jpg'), 'tampered');
    const tampered = cli('verify-preview','--id', id);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /哈希/);

  } finally {
    if (review) await rm(dirname(review), {recursive: true, force: true});
    const delivery = await locateLifeDelivery(output, id);
    if (delivery) {
      await rm(join(delivery.directory, id), {recursive: true, force: true});
      await rm(join(delivery.directory, '.life', id), { recursive: true, force: true });
    }
    await rm(temp, { recursive: true, force: true });
  }
});

test('exposes Chinese demand, discovery and fact collection routes', () => {
  const result = cli('sources');
  assert.equal(result.status, 0, result.stderr);
  const {board_version, desks, routes} = JSON.parse(result.stdout);
  assert.equal(board_version, '5.0.0');
  assert.deepEqual(desks.map((d: {pillar: string}) => d.pillar), ['children','wealth','health','society']);
  assert.ok(routes.some((x: {role: string}) => x.role === 'reported_case'));
  assert.deepEqual([...new Set(routes.map((x: { market: string }) => x.market))].sort(), ['global','zh']);
  assert.ok(routes.some((x: {role: string; market: string}) => x.role === 'audience_case' && x.market === 'zh'));
  assert.ok(routes.some((x: {role: string}) => x.role === 'discovery'));
  assert.ok(routes.some((x: {role: string}) => x.role === 'fact_only'));
});
