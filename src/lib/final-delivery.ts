/** 最终交付记录嵌在标题 TXT 尾部；无需留下 JSON、教程或过程账本。 */
import { readFile, readdir } from 'node:fs/promises';
import { at, pathExists } from './fsx.ts';
import { sha256File, sha256Text } from './hash.ts';
import { deliverableVideoPath } from './deliverables.ts';
import { assertContract, inside } from './workflow-io.ts';
import { TITLE_FILES } from '../stages/titles.ts';

export const FINAL_FOOTER = '\n--- 交付校验信息（不属于标题） ---\n';
export interface FinalDelivery {
  schema_version: '2.0.0';
  content_id: string;
  run_id: string;
  subject_id: string;
  generated_at: string;
  status: 'passed';
  verification: 'production';
  artifacts: Record<string, string>;
  qa_hash: string;
  sources_hash: string;
  cleanup: { path: string; kind: 'workspace' | 'run' | 'scan' | 'input' | 'scratch' | 'cache' }[];
}
export const titleDirectory = (video: string): string => video.replace(/\.mp4$/u, '-titles');
export const finalPaths = (record: Pick<FinalDelivery, 'content_id' | 'run_id'>): string[] => {
  const video = deliverableVideoPath(record.content_id, record.run_id);
  return [video, ...TITLE_FILES.map(file => `${titleDirectory(video)}/${file}`)];
};

export async function readFinalDelivery(directory: string): Promise<{ record: FinalDelivery; title: string }> {
  const titlePath = `${directory}/${TITLE_FILES[0]}`;
  if (!(await pathExists(at(titlePath)))) throw new Error(`缺少交付标题：${titlePath}`);
  const file = await inside(at(), titlePath);
  const text = await readFile(file, 'utf8');
  const parts = text.split(FINAL_FOOTER);
  if (parts.length !== 2) throw new Error(`标题缺少唯一交付校验信息：${directory}`);
  const record: FinalDelivery = JSON.parse(parts[1]!);
  await assertContract('final_delivery', record);
  const expected = titleDirectory(deliverableVideoPath(record.content_id, record.run_id));
  if (directory !== expected) throw new Error('交付记录与标题目录不一致');
  return { record, title: parts[0]! };
}

/** 只复核本地最终文件；无需访问网络、教程、run 或已删除的证据。 */
export async function verifyFinalDelivery(directory: string, options: { cleaned?: boolean } = {}): Promise<FinalDelivery> {
  const { record, title } = await readFinalDelivery(directory);
  const paths = finalPaths(record);
  if (JSON.stringify(Object.keys(record.artifacts).sort()) !== JSON.stringify([...paths].sort())) throw new Error('最终交付必须恰好包含视频和两平台标题');
  for (const path of paths) {
    const actual = path === paths[1] ? sha256Text(title) : await sha256File(await inside(at(), path));
    if (actual !== record.artifacts[path]) throw new Error(`交付物已变化：${path}`);
  }
  const entries = await readdir(at(directory), { withFileTypes: true });
  if (entries.some(e => !e.isFile()) || JSON.stringify(entries.map(e => e.name).sort()) !== JSON.stringify([...TITLE_FILES].sort())) throw new Error('标题目录混入非最终产物');
  if (options.cleaned) {
    for (const entry of record.cleanup) {
      if (await pathExists(at(entry.path))) throw new Error(`清理未完成：${entry.path}`);
    }
  }
  return record;
}
