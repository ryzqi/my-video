import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const skills = new URL('.pi/skills/', root);
const main = new URL('life-video-pipeline/', skills);
const tool = new URL('tool-video-pipeline/', skills);

test('Pi discovers only canonical entrypoints; workflow references resolve', async () => {
  const lock = JSON.parse(await readFile(new URL('.pi/skills-lock.json', root), 'utf8'));
  assert.deepEqual(lock.entrypoints, ['life-video-pipeline', 'tool-video-pipeline', 'workbench-ego']);
  assert.deepEqual((await readdir(skills)).sort(), lock.entrypoints);
  async function checkLinks(file: URL) {
    const text = await readFile(file, 'utf8');
    const links = Array.from(text.matchAll(/\]\(([^)]+)\)/g), ([, path]) => path!);
    for (const path of links) {
      if (/^https?:/.test(path)) continue;
      await access(new URL(path, file));
    }
    return text;
  }
  const text = await checkLinks(new URL('SKILL.md', main));
  await checkLinks(new URL('SKILL.md', tool));
  const ego = await checkLinks(new URL('workbench-ego/SKILL.md', skills));
  const config = JSON.parse(await readFile(new URL('config/workbench.example.json', root), 'utf8'));
  assert.ok(ego.includes(config.egoExecutable));
  assert.ok(ego.includes('references/mcp.md'));
  for (const file of await readdir(new URL('references/', main))) {
    if (file.endsWith('.md')) await checkLinks(new URL(`references/${file}`, main));
  }
  await checkLinks(new URL('references/routing.md', tool));
  let last = 0;
  for (const step of ['select --board', 'direction --board', 'check --episode', 'layout --episode', 'run --board', 'verify --id']) {
    const next = text.indexOf(`npm run life -- ${step}`, last);
    assert.ok(next >= last, `missing or out-of-order step: ${step}`);
    last = next + step.length;
  }
  assert.match(text, /\/skill:life-video-pipeline/);
  assert.match(text, /verified_export_not_published/);
  assert.match(text, /只提供本地文件，不登录、上传、排期或发帖/);
});

test('active authoring sources no longer route to retired life material', async () => {
  const retired = /life-(?:topic-depth|topic-backlog|topic-research-study|explanatory-topics|solving-the-problem|continuous-motion|cross-platform-attention)\.md/u;
  for (const name of ['AGENTS.md', 'README.md', 'docs/life-workflow.md', 'docs/ai-practice-workflow.md', '.pi/skills/life-video-pipeline/SKILL.md']) {
    const doc = await readFile(new URL(name, root), 'utf8');
    assert.doesNotMatch(doc, retired, name);
  }
  for (const file of await readdir(new URL('references/', main))) {
    assert.doesNotMatch(await readFile(new URL(`references/${file}`, main), 'utf8'), retired);
  }
});
