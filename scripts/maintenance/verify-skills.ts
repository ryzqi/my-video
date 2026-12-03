/** 精简后的技能来源与本地适配完整性；不联网、不升级。 */
import { stat } from 'node:fs/promises';
import { at, readJson, writeJson } from '../../src/lib/fsx.ts';
import { sha256File } from '../../src/lib/hash.ts';
import { assertCurrentDirectoryIsProjectRoot } from '../../src/lib/boundary.ts';

assertCurrentDirectoryIsProjectRoot();
type Item = { local_path: string; sha256: string; bytes: number };
type Source = { bundle: string; path: string; integrity_manifest?: string; integrity_manifest_sha256?: string; [key: string]: unknown };
const lock = await readJson<{ sources: Source[] }>(at('.pi/skills-lock.json'));
const refresh = process.argv.includes('--refresh-adapter');
let count = 0;
for (const source of lock.sources) {
  if (!source.integrity_manifest) continue;
  const manifest = await readJson<{ files: Item[]; adapter_files?: Item[] }>(at(source.integrity_manifest));
  if (refresh && manifest.adapter_files?.length) {
    // 只更新已审阅的项目适配文件；上游原文仍按原哈希核对。
    for (const item of manifest.adapter_files ?? []) {
      item.sha256 = await sha256File(at(item.local_path));
      item.bytes = (await stat(at(item.local_path))).size;
    }
    await writeJson(at(source.integrity_manifest), manifest);
    source.integrity_manifest_sha256 = await sha256File(at(source.integrity_manifest));
  }
  if (await sha256File(at(source.integrity_manifest)) !== source.integrity_manifest_sha256) throw new Error(`来源清单哈希不一致：${source.bundle}`);
  for (const item of [...manifest.files, ...(manifest.adapter_files ?? [])]) {
    let path = at('.pi/skills', source.bundle, item.local_path);
    if (item.local_path.startsWith('.pi/')) path = at(item.local_path);
    else if (source.path.startsWith('.pi/references/')) path = at(source.path, item.local_path);
    const actualHash = await sha256File(path);
    const { size } = await stat(path);
    if (actualHash !== item.sha256 || size !== item.bytes) throw new Error(`技能文件哈希或长度不符：${path}`);
    count++;
  }
}
if (refresh) {
  const pipeline = lock.sources.find(source => source.bundle === 'pipeline-skills');
  if (!pipeline) throw new Error('技能来源缺少 pipeline-skills');
  pipeline.role = '多来源大众选题、真实核验、介绍视频与两平台标题的本地交付和自动清理';
  pipeline.stage_map = '选题（scan/完整screening/select） → 准备与真实核验（capture/固定提交安装或site-check/内容包） → run --bundle（自动录屏/配音/字幕/时间线/混音/渲染/QA/交付/清理/复核；译文/教程/封面按需）';
  await writeJson(at('.pi/skills-lock.json'), lock);
}
console.log(`技能来源完整性通过：${count} 文件，${lock.sources.length} 个来源（含本地技能与只读参考）。`);
