import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { exportMaitianEpisode, readMaitianFeedback, validateMaitianEpisode } from '../../src/life/maitian.ts';

function atom(type: string, content: string): Buffer {
  const payload = Buffer.from(content);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(head.length + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, payload]);
}
const opening = atom('ftyp', 'isom');
const moov = atom('moov', '');
const srt = (line: string) => '1\n00:00:00,000 --> 00:00:01,000\n' + line + '\n';

const root = await mkdtemp(join(tmpdir(), 'life-maitian-test-'));
try {
  const inputs = join(root, 'input');
  await mkdir(inputs);
  const zh = { video: join(inputs, 'zh.mp4'), subtitle: join(inputs, 'zh.srt'), durationSec: 2 };
  const en = { video: join(inputs, 'en.mp4'), subtitle: join(inputs, 'en.srt'), durationSec: 3.3 };
  await writeFile(zh.video, Buffer.concat([opening, moov, atom('mdat', 'zh')]));
  await writeFile(en.video, Buffer.concat([opening, moov, atom('mdat', 'en')]));
  await writeFile(zh.subtitle, srt('分别算清单价和总成本。'));
  await writeFile(en.subtitle, srt('Compare unit prices and total costs.'));
  const episode = {
    contentId: 'unit-price', name: '价格对比', outputDir: join(root, 'out'), zh, en,
    copy: {
      douyin: { title: '别只看标价', body: '对比单位价格和额外成本。', topics: ['日常消费'] },
      xhs: { title: '超市单价比较', body: '买前算一遍。', topics: ['消费笔记'] },
      youtube: { title: 'Compare unit prices at the store', desc: 'Compare price per unit and total cost.', tags: ['unit price'] },
    },
  };
  const first = await exportMaitianEpisode(episode);
  assert.deepEqual(await exportMaitianEpisode(episode), first);
  const [zhProject, enProject, manifest] = await Promise.all([
    readFile(join(first.zh, 'publish.json'), 'utf8'),
    readFile(join(first.en, 'publish.json'), 'utf8'),
    readFile(first.manifest, 'utf8'),
  ]).then(values => values.map(value => JSON.parse(value)));
  assert.deepEqual(Object.keys(zhProject.platforms), ['douyin', 'xhs']);
  assert.deepEqual(Object.keys(enProject.platforms), ['youtube']);
  assert.deepEqual(manifest.packages.map((p: { id: string }) => p.id), ['unit-price-zh', 'unit-price-en']);
  assert.equal(zhProject.schedule, undefined);
  assert.equal(enProject.durationSec, 3);
  const enVideo = join(first.en, enProject.video);
  assert.deepEqual(await readFile(enVideo), await readFile(en.video));
  assert.notDeepEqual(await readFile(join(first.zh, zhProject.subtitle)), await readFile(join(first.en, enProject.subtitle)));
  assert.deepEqual(await readdir(episode.outputDir), ['unit-price']);
  await assert.rejects(
    exportMaitianEpisode({ ...episode, en: zh, contentId: 'duplicate' }),
    /独立成片/,
  );
  await assert.rejects(
    exportMaitianEpisode({ ...episode, contentId: '../escape' }),
    /content ID/,
  );
  await assert.rejects(
    exportMaitianEpisode({ ...episode, copy: { ...episode.copy, xhs: { ...episode.copy.xhs, body: '访问 https://example.com' } } }),
    /导流/,
  );

  const unsupported = join(inputs, 'lastmoov.mp4');
  await writeFile(unsupported, Buffer.concat([opening, atom('mdat', 'en'), moov]));
  await assert.rejects(exportMaitianEpisode({ ...episode, contentId: 'movie', en: { ...en, video: unsupported } }), /faststart/);
  await assert.rejects(exportMaitianEpisode({ ...episode, name: '修改过的期名' }), /拒绝覆盖/);
  assert.deepEqual(await readdir(episode.outputDir), ['unit-price']);

  // A fake installed validator tests argv/cwd and propagation of upstream rejection without launching Chrome.
  const installed = join(root, 'fake upstream');
  await mkdir(join(installed, 'src'), { recursive: true });
  await writeFile(join(installed, 'src', 'validate.mjs'), [
    "import { readFileSync } from 'node:fs';",
    "import { join } from 'node:path';",
    "const data = JSON.parse(readFileSync(join(process.argv[2], 'publish.json'), 'utf8'));",
    "if (data.schedule || data.version !== 1) process.exit(1);",
    "console.log(data.id);",
  ].join('\n'));
  assert.deepEqual(await validateMaitianEpisode(installed, first), { zh: 'unit-price-zh', en: 'unit-price-en' });
  await writeFile(join(installed, 'src', 'validate.mjs'), "console.error('invalid manifest'); process.exit(1);");
  await assert.rejects(validateMaitianEpisode(installed, first), /invalid manifest/);

  const dbPath = join(root, 'hub.db');
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE tasks (episode_id TEXT, platform TEXT, state TEXT, url TEXT, published_at TEXT, updated_at TEXT); CREATE TABLE metrics (day TEXT, episode_id TEXT, platform TEXT, views INTEGER, likes INTEGER, comments INTEGER, favorites INTEGER, shares INTEGER, collected_at TEXT);");
  db.exec("INSERT INTO tasks VALUES ('unit-price-zh','xhs','awaiting_user',NULL,NULL,'2026-12-03T00:00:00Z'),('unit-price-en','youtube','published','https://example.com/y','2026-12-03T00:00:00Z','2026-12-03T00:00:00Z'),('unit-price-zh','youtube','published','https://example.com/no','2026-12-03T00:00:00Z','2026-12-03T00:00:00Z'); INSERT INTO metrics VALUES ('2026-12-03','unit-price-zh','douyin',150,25,2,NULL,1,'2026-12-03T01:00:00Z');");
  db.close();
  const before = await readFile(dbPath);
  const feedback = readMaitianFeedback(dbPath, episode.contentId);
  assert.deepEqual(feedback.tasks.map(task => task.platform), ['xhs', 'youtube']);
  assert.equal(feedback.days[0]?.views, 150);
  assert.equal(feedback.days[0]?.favorites, null);
  assert.deepEqual(await readFile(dbPath), before);
  assert.throws(() => readMaitianFeedback(join(root, 'missing.db'), episode.contentId));
  await writeFile(enVideo, Buffer.concat([opening, moov, atom('mdat', 'tampered')]));
  await assert.rejects(exportMaitianEpisode(episode), /已变化/);
  console.log('Maitian: two locales, offline validator, no partial export, no overwrite, hashed variants, feedback read-only');
} finally { await rm(root, { recursive: true, force: true }); }
