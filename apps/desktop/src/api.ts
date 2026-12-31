import type { WorkRequest } from '../../../packages/schema/src/index';
function unwrap(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || !('ok' in input) || typeof input.ok !== 'boolean') throw new Error('工作台返回了无效响应，请检查本地服务版本。');
  if (!input.ok) throw new Error('error' in input && typeof input.error === 'string' ? input.error : '操作未完成，请检查工具配置后重试。');
  return 'data' in input ? input.data : undefined;
}
export async function caseCoverUrl(caseId: string, frame?: number): Promise<string> {
  if (frame !== undefined && (!Number.isInteger(frame) || frame < 0 || frame > 2)) throw new Error('无效的首帧编号。');
  if ('__TAURI_INTERNALS__' in window) {
    const {
      invoke
    } = await import('@tauri-apps/api/core');
    const result: unknown = await invoke('workbench_media', {
      caseId, frame
    });
    if (typeof result !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(result)) throw new Error('本地封面响应无效，请检查媒体桥接。');
    return result;
  }
  return `/api/workbench/media?caseId=${encodeURIComponent(caseId)}${frame === undefined ? '' : `&frame=${frame}`}`;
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
