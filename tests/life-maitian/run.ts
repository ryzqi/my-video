import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { exportMaitianEpisode, planMaitianEpisode, readMaitianFeedback, validateMaitianEpisode } from '../../src/life/maitian.ts';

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
  await writeFile(zh.video, Buffer.concat([opening, moov, atom('mdat', 'zh')]));
  await writeFile(zh.subtitle, srt('分别算清单价和总成本。'));
  const episode = {
    contentId: 'unit-price', name: '价格对比', outputDir: join(root, 'out'), zh,
    copy: {
      douyin: { title: '别只看标价', body: '对比单位价格和额外成本。', topics: ['日常消费'] },
      xhs: { title: '超市单价比较', body: '买前算一遍。', topics: ['消费笔记'] },
    },
  };
  const first = await exportMaitianEpisode(episode);
  assert.deepEqual(await exportMaitianEpisode(episode), first);
  const [zhProject, manifest] = await Promise.all([
    readFile(join(first.zh, 'publish.json'), 'utf8'),
    readFile(first.manifest, 'utf8'),
  ]).then(values => values.map(value => JSON.parse(value)));
  assert.deepEqual(Object.keys(zhProject.platforms), ['douyin', 'xhs']);
  assert.deepEqual(manifest.packages.map((p: { id: string }) => p.id), ['unit-price-zh']);
  assert.equal(zhProject.schedule, undefined);
  assert.deepEqual(await readFile(join(first.zh, zhProject.video)), await readFile(zh.video));
  assert.deepEqual(await readdir(episode.outputDir), ['unit-price']);
  assert.deepEqual((await readdir(join(episode.outputDir, 'unit-price'))).sort(), ['maitian-handoff.json', 'unit-price-zh']);
  await assert.rejects(exportMaitianEpisode({ ...episode, copy: { ...episode.copy, third: episode.copy.xhs } } as Parameters<typeof exportMaitianEpisode>[0]), /仅支持/);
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
  await assert.rejects(exportMaitianEpisode({ ...episode, contentId: 'movie', zh: { ...zh, video: unsupported } }), /faststart/);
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
  assert.deepEqual(await validateMaitianEpisode(installed, first), { zh: 'unit-price-zh' });
  await mkdir(join(installed, 'data'), { recursive: true });
  await writeFile(join(installed, 'config.json'), JSON.stringify({ rootPath: episode.outputDir }));
  await writeFile(join(installed, 'src', 'hub.mjs'), [
    "import { readFileSync } from 'node:fs';",
    "import { join } from 'node:path';",
    "import { DatabaseSync } from 'node:sqlite';",
    "const [, , action, path] = process.argv;",
    "if (action !== 'plan' || process.argv.length !== 4) process.exit(1);",
    "const p = JSON.parse(readFileSync(join(path, 'publish.json'), 'utf8'));",
    "const db = new DatabaseSync('data/hub.db');",
    "db.exec('CREATE TABLE episodes (id TEXT PRIMARY KEY, dir TEXT, schedule TEXT)');",
    "db.prepare('INSERT INTO episodes VALUES (?, ?, NULL)').run(p.id, path);",
    "db.close(); console.log(p.id);",
  ].join('\n'));
  assert.deepEqual(await planMaitianEpisode(installed, first), { zh: 'unit-price-zh' });
  const planned = new DatabaseSync(join(installed, 'data', 'hub.db'), { readOnly: true });
  assert.equal(planned.prepare('SELECT COUNT(*) AS count FROM episodes').get()?.count, 1);
  planned.close();
  const projectPath = join(first.zh, 'publish.json');
  const originalProject = await readFile(projectPath, 'utf8');
  await writeFile(projectPath, JSON.stringify({ ...zhProject, platforms: { ...zhProject.platforms, foreign: {} } }));
  await assert.rejects(planMaitianEpisode(installed, first), /仅接受未定时/);
  await writeFile(projectPath, originalProject);
  await writeFile(join(installed, 'src', 'validate.mjs'), "console.error('invalid manifest'); process.exit(1);");
  await assert.rejects(validateMaitianEpisode(installed, first), /invalid manifest/);

  const dbPath = join(root, 'hub.db');
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE tasks (episode_id TEXT, platform TEXT, state TEXT, url TEXT, published_at TEXT, updated_at TEXT); CREATE TABLE metrics (day TEXT, episode_id TEXT, platform TEXT, views INTEGER, likes INTEGER, comments INTEGER, favorites INTEGER, shares INTEGER, collected_at TEXT);");
  db.exec("INSERT INTO tasks VALUES ('unit-price-zh','xhs','awaiting_user',NULL,NULL,'2026-12-03T00:00:00Z'),('unit-price-zh','other','published',NULL,NULL,'2026-12-03T00:00:00Z'),('other-id','douyin','published',NULL,NULL,'2026-12-03T00:00:00Z'); INSERT INTO metrics VALUES ('2026-12-03','unit-price-zh','douyin',150,25,2,NULL,1,'2026-12-03T01:00:00Z');");
  db.close();
  const before = await readFile(dbPath);
  const feedback = readMaitianFeedback(dbPath, episode.contentId);
  assert.deepEqual(feedback.tasks.map(task => task.platform), ['xhs']);
  assert.equal(feedback.days[0]?.views, 150);
  assert.equal(feedback.days[0]?.favorites, null);
  assert.deepEqual(await readFile(dbPath), before);
  assert.throws(() => readMaitianFeedback(join(root, 'missing.db'), episode.contentId));
  await writeFile(join(first.zh,zhProject.video), Buffer.concat([opening, moov, atom('mdat', 'tampered')]));
  await assert.rejects(exportMaitianEpisode(episode), /已变化/);
  console.log('Maitian: domestic project, offline validator, no partial export, no overwrite, hashed files, feedback read-only');
} finally { await rm(root, { recursive: true, force: true }); }
