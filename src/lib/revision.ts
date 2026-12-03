/**
 * 已交付选题账本：交付成功后 run 目录会被 cleanup 删掉，
 * output/ 下带交付记录的交付包是唯一留存的「这个主体做过了」依据。
 * 每次扫描把当前交付面固定进 scan/<scan_id>/delivered-history.json，
 * 选题据此跳过已经做过的同一主体（仓库 / 网站 / App）；history_hash 随 selection 一起复核。
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { at, pathExists, readJson } from './fsx.ts';
import { sha256File } from './hash.ts';
import { assertContract } from './workflow-io.ts';
import { verifyFinalDelivery, FINAL_FOOTER } from './final-delivery.ts';

const EXECUTOR = 'src/lib/revision.ts';
const EXECUTOR_VERSION = '0.3.0';

export interface DeliveredSource {
  kind: 'delivered';
  content_id: string;
  run_id: string;
  subject_id: string;
  subject_kind: 'repo' | 'site' | 'app';
  repository?: string;
  repository_url?: string;
  output: string;
  delivery: string;
  delivered_at: string;
}

export interface DeliveredHistory {
  schema_version: '1.0.0';
  builder: { stage: 'scan'; executor: string; executor_version: string };
  scope: 'output';
  sources: DeliveredSource[];
  note: string;
}

export interface DeliveredHistoryView {
  hash: string;
  bySubject: Map<string, DeliveredSource>;
  byRepository: Map<string, DeliveredSource>;
}

/** subject_id 的前缀就是主体类型：owner/repo → repo，site:… → site，app:… → app。 */
export const subjectKindOf = (subjectId: string): 'repo' | 'site' | 'app' =>
  subjectId.startsWith('app:') ? 'app' : subjectId.startsWith('site:') ? 'site' : 'repo';

/** 只读取当前格式的标题内交付记录。 */
async function collectSource(outputRel: string, directory: string): Promise<DeliveredSource | null> {
  if (!directory.endsWith('-titles')) return null;
  const title=await readFile(at(outputRel,directory,'标题-抖音.txt'),'utf8');
  const metadata:unknown=JSON.parse(title.split(FINAL_FOOTER)[1] ?? 'null');
  // 已归档的旧文件保留原样，不接入当前生产验证。
  if(metadata && typeof metadata==='object' && 'verification' in metadata && metadata.verification==='legacy-files') return null;
  const record = await verifyFinalDelivery(`${outputRel}/${directory}`, {cleaned:true});
  const kind = subjectKindOf(record.subject_id);
  return {kind:'delivered',content_id:record.content_id,run_id:record.run_id,subject_id:record.subject_id,subject_kind:kind,
    ...(kind==='repo'?{repository:record.subject_id,repository_url:`https://github.com/${record.subject_id}`} : {}),
    output:outputRel,delivery:`${outputRel}/${directory}/标题-抖音.txt`,delivered_at:record.generated_at};
}

/** 扫描阶段调用：把当前 output/ 的交付面固定成账本（没有任何交付包时 sources 为空）。 */
export async function buildDeliveredHistory(): Promise<DeliveredHistory> {
  const sources: DeliveredSource[] = [];
  const root = at('output');
  if (await pathExists(root)) {
    const days = (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
      .map(entry => entry.name)
      .sort();
    for (const day of days) {
      const outputRel = `output/${day}`;
      const entries = (await readdir(at(outputRel), { withFileTypes: true }))
        .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
      for (const entry of entries) {
        const source = await collectSource(outputRel, entry);
        if (source) sources.push(source);
      }
    }
  }
  sources.sort((a, b) => a.delivered_at.localeCompare(b.delivered_at) || a.subject_id.localeCompare(b.subject_id));
  const history: DeliveredHistory = {
    schema_version: '1.0.0',
    builder: { stage: 'scan', executor: EXECUTOR, executor_version: EXECUTOR_VERSION },
    scope: 'output',
    sources,
    note: '已交付选题只从当前 MP4 与标题内的 production 校验记录读取，按主体跳过重复选题。',
  };
  await assertContract('delivered_history', history);
  return history;
}

/** 扫描目录里固定的账本；缺失时返回 null（旧扫描与夹具没有这份依据）。 */
export async function loadDeliveredHistory(scanDir: string): Promise<DeliveredHistoryView | null> {
  const path = join(scanDir, 'delivered-history.json');
  if (!(await pathExists(path))) return null;
  const history = await readJson<DeliveredHistory>(path);
  await assertContract('delivered_history', history);
  const bySubject = new Map<string, DeliveredSource>();
  const byRepository = new Map<string, DeliveredSource>();
  // 契约已保证每条都有 subject_id/subject_kind。
  for (const source of history.sources) {
    // 同一主体交付多次时以最近一次为去重依据。
    const previous = bySubject.get(source.subject_id.toLowerCase());
    if (!previous || previous.delivered_at <= source.delivered_at) bySubject.set(source.subject_id.toLowerCase(), source);
    if (source.repository) {
      const key = source.repository.toLowerCase();
      const seen = byRepository.get(key);
      if (!seen || seen.delivered_at <= source.delivered_at) byRepository.set(key, source);
    }
  }
  return { hash: await sha256File(path), bySubject, byRepository };
}

/** 给审阅与复核用的一行摘要。 */
export const describeDelivered = (source: DeliveredSource): string =>
  `已交付过 ${source.subject_id}（${source.content_id}，${source.delivered_at} 交付）`;
