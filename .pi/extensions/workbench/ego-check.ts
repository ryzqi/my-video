import type { ToolInfo } from '@earendil-works/pi-coding-agent';
import { statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inside, loadRuntimeConfig } from '../../../packages/workbench-core/src/config.ts';

// 只核对当前工作台实际指向的程序布局。签名与指南由 prepare-ego.ps1 -CheckOnly 单独核验。
export function inspectEgoFiles(root: string): string {
  const base = '.tools/ego/Application';
  const version = join(base, '0.6.6.32');
  const cli = join(version, 'ego-browser.exe');
  try {
    const config = loadRuntimeConfig(root);
    if (relative(join(config.rootDir, cli), config.egoExecutable)) {
      return 'egoExecutable 与项目版本目录不符，请对照 config/workbench.example.json，不能只复制 CLI。';
    }
  } catch {
    return '无法读取工作台配置，请检查 config/workbench.local.json 的路径和格式。';
  }
  const missing = [cli, join(base, 'ego.exe'), join(version, 'ego-browser-mcp.exe')].filter(path => {
    try {
      const file = statSync(inside(root, path));
      return !file.isFile() || !file.size;
    } catch { return true; }
  });
  return missing.length ? '缺失或不可用：' + missing.join('、') : '三项程序路径齐全（未验签）。';
}

type Entry = Pick<ToolInfo, 'name' | 'namespace' | 'exposure' | 'sourceInfo'>;
type ToolCheck = { state: 'missing' | 'partial' | 'restricted' | 'candidate'; message: string };

// 工具名只能提示候选服务，不证明来源、当前连接、登录状态或页面可用性。
export function inspectEgoTools(tools: readonly Entry[], active: readonly string[]): ToolCheck {
  const indirect = active.includes('codemode') || active.includes('tool_search');
  const groups = new Map<string, { space_open?: boolean; code_run?: boolean }>();
  for (const { name, exposure, namespace, sourceInfo } of tools) {
    if (sourceInfo.source !== 'builtin' || sourceInfo.path !== 'builtin:mcp' || !namespace?.name.startsWith('mcp__')) continue;
    const prefix = namespace.name + '__';
    if (!name.startsWith(prefix)) continue;
    const id = name.slice(prefix.length);
    if (id !== 'space_open' && id !== 'code_run') continue;
    const group = groups.get(namespace.name) ?? {};
    const discoverable = indirect && (exposure === 'codemode' || exposure === 'deferred');
    group[id] = exposure !== 'hidden' && (active.includes(name) || discoverable);
    groups.set(namespace.name, group);
  }
  const entries = [...groups.values()];
  const pairs = entries.filter(group => group.space_open !== undefined && group.code_run !== undefined);
  if (pairs.some(group => group.space_open && group.code_run)) {
    return { state: 'candidate', message: '同一服务有候选工具 space_open 和 code_run；请在 /mcp 核对是否为官方 ego-browser。' };
  }
  if (pairs.length) return { state: 'restricted', message: '工具已登记，但有工具隐藏、未启用或缺少调用入口。请在 /mcp 核对工具可见性。' };
  if (!groups.size) return { state: 'missing', message: '未发现 space_open 和 code_run。此版 ego 不支持自动注册 Pi；如已启用内置 MCP，请在 /mcp 核对状态。' };
  const open = entries.some(group => group.space_open !== undefined);
  const run = entries.some(group => group.code_run !== undefined);
  const reason = open && run ? '两项工具不在同一服务' : open ? '缺少 code_run' : '缺少 space_open';
  return { state: 'partial', message: reason + '，请在 /mcp 核对同一服务的工具列表。' };
}
