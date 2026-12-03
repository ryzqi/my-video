/** 只读复核 output：每条仅 MP4 + 两平台标题，且标题内哈希与清理结果一致。 */
import { readdir } from 'node:fs/promises';
import { at, pathExists } from '../../src/lib/fsx.ts';
import { assertCurrentDirectoryIsProjectRoot } from '../../src/lib/boundary.ts';
import { finalPaths, verifyFinalDelivery } from '../../src/lib/final-delivery.ts';
import { buildDeliveredHistory } from '../../src/lib/revision.ts';

assertCurrentDirectoryIsProjectRoot();
const actual = new Set<string>();
const expected = new Set<string>();
let deliveries = 0;
if (await pathExists(at('output'))) {
  for (const day of await readdir(at('output'), { withFileTypes: true })) {
    if (!day.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(day.name)) throw new Error('output 混入非最终目录/文件：' + day.name);
    const root = `output/${day.name}`;
    for (const entry of await readdir(at(root), { withFileTypes: true })) {
      const path = `${root}/${entry.name}`;
      if (entry.isFile() && entry.name.endsWith('.mp4')) actual.add(path);
      else if (entry.isDirectory() && entry.name.endsWith('-titles')) {
        const record = await verifyFinalDelivery(path, { cleaned: true });
        for (const file of finalPaths(record)) expected.add(file);
        for (const title of await readdir(at(path))) actual.add(`${path}/${title}`);
        deliveries++;
      } else throw new Error('output 混入中间产物：' + path);
    }
  }
}
if (actual.size !== expected.size || [...actual].some(path => !expected.has(path))) {
  throw new Error('最终文件集合不一致：缺少标题、缺少视频或存在多余文件');
}
const history = await buildDeliveredHistory();
console.log(`最终产物复核通过：${deliveries} 个视频、${deliveries * 2} 份平台标题、${actual.size} 个文件；${history.sources.length} 个主体有可核对的去重依据。`);
