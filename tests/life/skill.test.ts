import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const skills = new URL('.pi/skills/pipeline-skills/skills/', root);
const main = new URL('life-video-pipeline/', skills);

test('life production exposes exactly one project skill and all references resolve', async () => {
  const lifeFolders = (await readdir(skills)).filter(s => s.startsWith('life-'));
  const listed = await Promise.all(lifeFolders.map(async name => {
    try { await access(new URL(`${name}/SKILL.md`, skills)); return name; }
    catch { return null; }
  }));
  assert.deepEqual(listed.filter(Boolean), ['life-video-pipeline']);
  const lock = JSON.parse(await readFile(new URL('.pi/skills-lock.json', root), 'utf8'));
  const bundle = lock.sources.find((s: { bundle: string }) => s.bundle === 'pipeline-skills');
  assert.deepEqual(bundle.installed_skills.filter((s: string) => s.startsWith('life-')), ['life-video-pipeline']);
  const text = await readFile(new URL('SKILL.md', main), 'utf8');
  const links = Array.from(text.matchAll(/\]\(([^)]+)\)/g), ([, path]) => path!);
  assert.equal(links.filter(s => s.startsWith('references/')).length, 3);
  for (const path of links) await access(new URL(path, main));
  let last = 0;
  for (const step of ['select --board', 'check --episode', 'run --board', 'verify --id']) {
    const next = text.indexOf(`npm run life -- ${step}`, last);
    assert.ok(next >= last, `missing or out-of-order step: ${step}`);
    last = next + step.length;
  }
  assert.match(text, /human_review_required/);
  assert.match(text, /verified_export_not_published/);
  assert.match(text, /不得自动执行 `hub run`/);
});
