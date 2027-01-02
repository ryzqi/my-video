import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonInput } from './json-input.ts';
import type { WorkbenchRuntime } from './runtime.ts';
import { workResponse } from './response.ts';

export function workbenchMiddleware(runtime: WorkbenchRuntime, port = 1420) {
  const allowedHosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
  return async (request: IncomingMessage, response: ServerResponse, next: () => void): Promise<void> => {
    const path = request.url?.split('?')[0];
    if (path !== '/api/workbench' && path !== '/api/workbench/media') { next(); return; }
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const origin = request.headers.origin;
    if (!allowedHosts.has(request.headers.host ?? '') || (origin && ![...allowedHosts].some(host => origin === 'http://' + host)) || request.headers['sec-fetch-site'] === 'cross-site') {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify({ ok: false, error: '只接受当前本地工作台来源的请求。' })); return;
    }
    if (path === '/api/workbench/media' && request.method === 'GET') {
      try {
        const url = new URL(request.url ?? '', 'http://127.0.0.1:' + port);
        const query = url.searchParams;
        if (query.getAll('caseId').length !== 1 || query.getAll('frame').length > 1 || [...query.keys()].some(key => key !== 'caseId' && key !== 'frame')) throw new Error('只接受已登记的案例 ID 和可选帧编号。');
        const image = runtime.caseMedia(query.get('caseId'), query.get('frame') ?? undefined);
        response.writeHead(200, { 'Content-Type': image.mime, 'Content-Length': image.bytes.length }); response.end(image.bytes);
      } catch { response.writeHead(404); response.end(); }
      return;
    }
    if (request.method !== 'POST' || !/^application\/json(?:;|$)/iu.test(request.headers['content-type'] ?? '')) {
      response.writeHead(405, { Allow: 'POST' }); response.end(); return;
    }
    const result = await workResponse(async () => runtime.execute(await readJsonInput(request)));
    response.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(result));
  };
}
