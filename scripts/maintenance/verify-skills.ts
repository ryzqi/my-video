/** 精简后的技能来源与本地适配完整性；不联网、不升级。 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { at, readJson, writeJson } from '../../src/lib/fsx.ts';
import { sha256File } from '../../src/lib/hash.ts';
import { assertCurrentDirectoryIsProjectRoot } from '../../src/lib/boundary.ts';

assertCurrentDirectoryIsProjectRoot();
type Item = { local_path: string; sha256: string; bytes: number; git_blob?: string; normalization?: string; upstream_sha256?: string };
type Source = { bundle: string; path: string; integrity_manifest?: string; integrity_manifest_sha256?: string; [key: string]: unknown };
const lock = await readJson<{ schema_version: number; entrypoints: string[]; sources: Source[] }>(at('.pi/skills-lock.json'));
const refresh = process.argv.includes('--refresh-adapter');
let count = 0;
const trackedFiles = new Set<string>();
if (lock.schema_version !== 4 || !Array.isArray(lock.entrypoints)) throw new Error('技能清单版本无效');
for (const source of lock.sources) {
  if (!source.integrity_manifest) continue;
  const manifest = await readJson<{ commit?: string; files: Item[]; adapter_files?: Item[] }>(at(source.integrity_manifest));
  if (source.commit && manifest.commit !== source.commit) throw new Error(`来源提交不一致：${source.bundle}`);
  if (await sha256File(at(source.integrity_manifest)) !== source.integrity_manifest_sha256) throw new Error(`来源清单哈希不一致：${source.bundle}`);
  if (refresh && manifest.adapter_files?.length) {
    // 只更新已审阅的项目适配文件；上游原文仍按原哈希核对。
    for (const item of manifest.adapter_files ?? []) {
      item.sha256 = await sha256File(at(item.local_path));
      item.bytes = (await stat(at(item.local_path))).size;
    }
    await writeJson(at(source.integrity_manifest), manifest);
    source.integrity_manifest_sha256 = await sha256File(at(source.integrity_manifest));
  }
  for (const item of [...manifest.files, ...(manifest.adapter_files ?? [])]) {
    const path = item.local_path.startsWith('.pi/')
      ? at(item.local_path)
      : at('.pi/reference-library', source.bundle, item.local_path);
    trackedFiles.add(path);
    const actualHash = await sha256File(path);
    const { size } = await stat(path);
    if (actualHash !== item.sha256 || size !== item.bytes) throw new Error(`技能文件哈希或长度不符：${path}`);
    if (item.git_blob && !item.upstream_sha256) {
      const bytes = item.normalization === 'local CRLF retained'
        ? Buffer.from((await readFile(path, 'utf8')).replaceAll('\r\n', '\n')) : await readFile(path);
      const blob = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
      if (blob !== item.git_blob) throw new Error(`技能文件与来源 Git blob 不符：${path}`);
    }
    count++;
  }
}
// Pi may discover recursive SKILL.md files and stand-alone Markdown from its discovery root.
const discoveryRoot = at('.pi/skills');
const expected = new Set(lock.entrypoints);
for (const name of expected) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error(`技能名无效：${name}`);
  const path = join(discoveryRoot, name, 'SKILL.md');
  if (!trackedFiles.has(path)) throw new Error(`入口未登记在完整性清单：${name}`);
  const doc = await readFile(path, 'utf8');
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(doc)?.[1] ?? '';
  const identity = /^name: ([^\r\n]+)$/m.exec(frontmatter)?.[1]?.trim();
  const description = /^description: (\S[^\r\n]*)$/m.exec(frontmatter)?.[1];
  if (identity !== name || !description || description.length > 1024) throw new Error(`技能元数据无效：${name}`);
}
async function checkDiscovery(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (dir === discoveryRoot && (!entry.isDirectory() || !expected.has(entry.name))) {
      throw new Error(`发现未登记的技能入口或根资源：${entry.name}`);
    }
    if (entry.isSymbolicLink()) throw new Error(`技能目录不接收链接：${relative(discoveryRoot, path)}`);
    if (entry.isDirectory()) await checkDiscovery(path);
    else if (entry.name === 'SKILL.md' && !lock.entrypoints.some(name => path === join(discoveryRoot, name, 'SKILL.md'))) {
      throw new Error(`发现未登记的技能入口：${relative(discoveryRoot, path)}`);
    }
  }
}
await checkDiscovery(discoveryRoot);
if (refresh) {
  const pipeline = lock.sources.find(source => source.bundle === 'pipeline-skills');
  if (!pipeline) throw new Error('技能来源缺少 pipeline-skills');
  await writeJson(at('.pi/skills-lock.json'), lock);
}
console.log(`技能来源完整性通过：${count} 文件，${lock.sources.length} 个来源（含本地技能与只读参考）。`);
