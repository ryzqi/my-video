import type { WorkResponse } from '../../schema/src/index.ts';

export async function workResponse(operation: () => Promise<unknown>): Promise<WorkResponse> {
  try { return { ok: true, data: await operation() }; }
  catch (error) {
    const raw = error instanceof Error ? error.message : '工作台请求失败。';
    // 不把疑似凭据、代理认证或外部调用栈暴露给前端。
    const safe = raw.replace(/(?:sk-[a-zA-Z0-9_-]{12,}|Bearer\s+\S+|(?:api[_-]?key|token|password)\s*[:=]\s*[^\s,;]+)/giu, '[已隐藏凭据]').slice(0, 1600);
    return { ok: false, error: safe, code: raw.startsWith('Blocked:') ? 2 : 1 };
  }
}
