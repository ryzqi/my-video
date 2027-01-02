import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { DEFAULT_TREND_SOURCES, runTrendMonitor } from '../../packages/workbench-core/src/trends.ts';

const root = resolve(import.meta.dirname, '../..');
const temporary = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'trends-live-'));
const artifact = mkdtempSync(join(localDirectory(root, '.workbench/verification'), 'trends-live-'));
try {
  const state = await runTrendMonitor(temporary, { fetch, ask: async () => JSON.stringify({ summary: '本次仅验收真实公开来源；未调用付费模型。', queries: [], decisions: [] }) });
  const good = state.sources.filter(s => s.status !== 'failed');
  assert(good.length >= 3, JSON.stringify(state.sources));
  assert(state.items.some(i => i.current));
  const liveCount = state.items.filter(i => i.current).length;
  let repeated = 0;
  await runTrendMonitor(temporary, { fetch: async () => { repeated++; throw new Error('缓存期不得重新采集'); }, ask: async () => { repeated++; throw new Error('缓存期不得调用模型'); } });
  assert.equal(repeated, 0);
  writeFileSync(join(artifact, 'trend-monitor.json'), JSON.stringify(state, null, 2));
  writeFileSync(join(artifact, 'report.json'), JSON.stringify({ command: 'node tests/workbench/trends.e2e.ts', cwd: root, status: 'Verified passing', mode: 'live public NewsNow and RSS; analysis stub; no paid model, production or platform writes', configured: DEFAULT_TREND_SOURCES.length, readable: good.length, liveCount, sources: state.sources, artifact }, null, 2));
  console.log('Verified passing · 真实热点来源 ' + good.length + '/' + DEFAULT_TREND_SOURCES.length + '，' + liveCount + ' 条：' + artifact);
} finally { rmSync(temporary, { recursive: true, force: true }); }
