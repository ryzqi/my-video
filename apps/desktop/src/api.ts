import { isRecord, parseProductionResult } from '../../../packages/schema/src/guards.ts';
import { PRODUCTION_STAGES, type ProductionProgress, type StudioItem, type WorkRequest } from '../../../packages/schema/src/index.ts';
import { parsePlatformData, type PlatformRequest } from '../../../packages/schema/src/platform.ts';
import { parseAgentWorkspace, type AgentWorkspace } from '../../../packages/schema/src/agent.ts';
interface AgentState {
  active: boolean;
  enabled: boolean;
  error: string | null;
  revision?: string;
  workspace: AgentWorkspace;
}
export function parseAgentState(result: unknown, previous?: AgentState): AgentState {
  if (!isRecord(result) || typeof result.active !== 'boolean' || typeof result.enabled !== 'boolean'
    || (result.revision !== undefined && (typeof result.revision !== 'string' || !result.revision))
    || !(result.error === null || typeof result.error === 'string')) throw new Error('Agent 状态无法读取，请保持窗口开启。');
  const { active, enabled, error, revision } = result;
  if (result.workspace === null && previous && revision && revision === previous.revision) {
    if (active === previous.active && enabled === previous.enabled && error === previous.error) return previous;
    return { active, enabled, error, revision, workspace: previous.workspace };
  }
  return { active, enabled, error, revision, workspace: parseAgentWorkspace(result.workspace) };
}
export async function getAgentState(previous?: AgentState) {
  const result: unknown = nativeDesktop()
    ? await (await import('@tauri-apps/api/core')).invoke('agent_state', { revision: previous?.revision ?? null })
    : await dispatch({ action: 'agent_read' });
  return parseAgentState(result, previous);
}
export async function resumeAgent(finish = false) {
  if (!nativeDesktop()) throw new Error('请在桌面工作台继续任务。');
  await (await import('@tauri-apps/api/core')).invoke(finish ? 'finish_agent' : 'resume_agent');
}
export async function retryTrendAnalysis() {
  if (!nativeDesktop()) throw new Error('请在桌面工作台继续热点分析。');
  await (await import('@tauri-apps/api/core')).invoke('retry_trends');
}
export async function getPlatformData(request: PlatformRequest) {
  if (!nativeDesktop()) throw new Error('请在桌面工作台连接账号。');
  const { invoke } = await import('@tauri-apps/api/core');
  const result = unwrap(await invoke('platform_data', { request }));
  if (!isRecord(result) || typeof result.enabled !== 'boolean') throw new Error('无法读取平台数据。');
  return { enabled: result.enabled, data: parsePlatformData(result.data) };
}
function unwrap(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || !('ok' in input) || typeof input.ok !== 'boolean') throw new Error('工作台返回了无效响应，请检查本地服务版本。');
  if (!input.ok) throw new Error('error' in input && typeof input.error === 'string' ? input.error : '操作未完成，请检查工具配置后重试。');
  return 'data' in input ? input.data : undefined;
}
export function nativeDesktop() { return '__TAURI_INTERNALS__' in window; }
export async function productionProgress(): Promise<ProductionProgress | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  const data = await invoke<unknown>('production_progress');
  if (data === null) return null;
  if (!isRecord(data) || typeof data.id !== 'string' || !/^pi-\d{8}-[a-f0-9]{8}$/.test(data.id)
    || typeof data.startedAt !== 'string' || !Number.isFinite(Date.parse(data.startedAt))
    || typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('制作进度回执无效。');
  const stage = PRODUCTION_STAGES.find(stage => stage === data.stage);
  if (!stage) throw new Error('制作阶段无效。');
  return { id: data.id, stage, startedAt: data.startedAt, updatedAt: data.updatedAt };
}
export async function startProduction(item?: Pick<StudioItem, 'id' | 'title'>) {
  if (!nativeDesktop()) throw new Error('请在完整工程的桌面工作台中制作。');
  const { invoke } = await import('@tauri-apps/api/core');
  const request = { ...(item ? { itemId: item.id, focus: item.title } : { automatic: true }), confirmed: true, prepublish: true };
  try { return parseProductionResult(unwrap(await invoke('produce_episode', { request }))); }
  catch (error) { throw error instanceof Error ? error : new Error(String(error)); }
}
export async function openDelivery(date: string, id: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('open_delivery', { date, id });
}
export async function openSource(url: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('open_source', { url });
}
export async function dispatch(request: WorkRequest): Promise<unknown> {
  if ('__TAURI_INTERNALS__' in window) {
    const {
      invoke
    } = await import('@tauri-apps/api/core');
    return unwrap(await invoke<unknown>('workbench', {
      request
    }));
  }
  const response = await fetch('/api/workbench', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(request)
  });
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new Error(`本地服务请求失败（${response.status}），未返回有效 JSON 回执。`); }
  if (!response.ok && !(typeof body === 'object' && body !== null && 'ok' in body && body.ok === false)) throw new Error(`本地服务请求失败（${response.status}），请确认工作台服务已启动后重试。`);
  return unwrap(body);
}
