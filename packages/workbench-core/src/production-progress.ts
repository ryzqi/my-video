import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localDirectory } from './config.ts';
import type { ProductionProgress } from '../../schema/src/index.ts';

// 小回执独立于长任务读取，窗口查询进度不会等待制作队列。
export function recordProductionProgress(root: string, id: string, stage: ProductionProgress['stage'], startedAt: string) {
  const directory = localDirectory(root, '.workbench');
  const file = join(directory, 'production-progress.json');
  const now = new Date().toISOString();
  const record: ProductionProgress = { id, stage, startedAt, updatedAt: now };
  const temporary = join(directory, 'production-progress.tmp');
  writeFileSync(temporary, JSON.stringify(record), 'utf8');
  renameSync(temporary, file);
}
