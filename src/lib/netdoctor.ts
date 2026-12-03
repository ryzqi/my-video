/**
 * 联网体检：只读探测，不发任何写请求。
 * 目的：把「GitHub 直连不通 / 模型站在代理后面 / 注册表慢」这类环境事实一次测出来，
 * 而不是等每次安装失败再猜。curl 可用时同时测「走环境代理」和「直连」两条路径；
 * 没有 curl 时退回 Node 自己的 fetch（只代表直连）。代理值从不打印。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface NetTarget {
  id: string;
  url: string;
}

export interface NetProbe {
  id: string;
  url: string;
  mode: 'proxy' | 'direct';
  ok: boolean;
  status: string;
  seconds: number;
  note: string;
}

const DEFAULT_TARGETS: NetTarget[] = [
  { id: 'github', url: 'https://github.com' },
  { id: 'github-api', url: 'https://api.github.com' },
  { id: 'raw', url: 'https://raw.githubusercontent.com' },
  { id: 'huggingface', url: 'https://huggingface.co' },
  { id: 'npm-registry', url: 'https://registry.npmjs.org' },
];

const MAX_SECONDS = 10;

const curlPath = (): string | null => {
  const candidates = [
    process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'curl.exe') : '/usr/bin/curl',
    process.platform === 'win32' ? 'C:/Windows/System32/curl.exe' : '/usr/local/bin/curl',
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  return null;
};

/** 代理环境只报告「有没有、有没有账号密码」，不打印值。 */
export const proxySummary = (): { present: boolean; hasCredentials: boolean; sanitized: boolean } => {
  const value = process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy;
  if (!value) return { present: false, hasCredentials: false, sanitized: true };
  let hasCredentials = false;
  try {
    new URL(value);
    hasCredentials = /\/\/[^/@]+@/.test(value);
  } catch {
    hasCredentials = /\/\/[^/@]+@/.test(value);
  }
  return { present: true, hasCredentials, sanitized: !hasCredentials };
};

const runCurl = (curl: string, url: string, direct: boolean): Promise<{ ok: boolean; status: string; seconds: number; note: string }> =>
  new Promise(resolvePromise => {
    const args = ['-sS', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-I', '-L',
      '--max-time', String(MAX_SECONDS), '--ssl-revoke-best-effort', '-w', '%{http_code} %{time_total}'];
    if (direct) args.push('--noproxy', '*');
    const started = Date.now();
    const child = spawn(curl, [...args, url], { windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), (MAX_SECONDS + 5) * 1000);
    child.on('error', error => {
      clearTimeout(timer);
      resolvePromise({ ok: false, status: 'spawn-error', seconds: (Date.now() - started) / 1000, note: error.message });
    });
    child.on('close', code => {
      clearTimeout(timer);
      const seconds = (Date.now() - started) / 1000;
      const match = /^(\d{3}) ([\d.]+)$/m.exec(stdout.trim());
      const ok = Boolean(match && /^[123]/.test(match[1] ?? ''));
      const lastError = stderr.trim().split(/\r?\n/).slice(-1)[0]?.slice(0, 140) ?? '';
      return resolvePromise({
        ok,
        status: match ? `HTTP ${match[1]}` : `exit ${code ?? '?'}`,
        seconds: match ? Number(match[2]) : seconds,
        note: ok ? '' : lastError,
      });
    });
  });

const runFetch = async (url: string): Promise<{ ok: boolean; status: string; seconds: number; note: string }> => {
  const started = Date.now();
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(MAX_SECONDS * 1000) });
    return { ok: response.ok, status: `HTTP ${response.status}`, seconds: (Date.now() - started) / 1000, note: '' };
  } catch (error) {
    const seconds = (Date.now() - started) / 1000;
    const cause = (error as { cause?: { code?: string }; name?: string }).cause?.code ?? (error as Error).name;
    return { ok: false, status: 'fetch-fail', seconds, note: String(cause).slice(0, 80) };
  }
};

export async function probeNetwork(targets: NetTarget[] = DEFAULT_TARGETS): Promise<NetProbe[]> {
  const proxy = proxySummary();
  const curl = curlPath();
  const probes: NetProbe[] = [];
  for (const target of targets) {
    if (curl && proxy.present && !proxy.hasCredentials) {
      const viaProxy = await runCurl(curl, target.url, false);
      probes.push({ id: target.id, url: target.url, mode: 'proxy', ...viaProxy });
      const direct = await runCurl(curl, target.url, true);
      probes.push({ id: target.id, url: target.url, mode: 'direct', ...direct });
      continue;
    }
    const direct = curl ? await runCurl(curl, target.url, true) : await runFetch(target.url);
    probes.push({ id: target.id, url: target.url, mode: 'direct', ...direct });
  }
  return probes;
}

/** 结论只描述本次探测：哪些站能直连、哪些只有代理通、哪些都不通。 */
export const networkVerdict = (probes: NetProbe[]): string[] => {
  const directOk = probes.filter(p => p.mode === 'direct' && p.ok).map(p => p.id);
  const proxyOnly = probes.filter(p => p.mode === 'proxy' && p.ok).filter(p => !directOk.includes(p.id)).map(p => p.id);
  const dead = [...new Set(probes.filter(p => !p.ok).map(p => p.id))].filter(id => !directOk.includes(id) && !proxyOnly.includes(id));
  const lines: string[] = [];
  if (directOk.length) lines.push(`直连可用：${directOk.join('、')}`);
  if (proxyOnly.length) lines.push(`只有代理通：${proxyOnly.join('、')}（下载/拉取需要无账号密码的 HTTP(S)_PROXY 透传）`);
  if (dead.length) lines.push(`本次都不通：${dead.join('、')}（先解决网络再开跑，别让安装阶段替你试）`);
  if (lines.length === 0) lines.push('所有目标都没通：先检查网络或代理，再重试');
  return lines;
};
/** 只读探测一个 URL 当前是否可下载：返回 HTTP 状态与 Content-Length（拿不到就是 null）。
 *  构件交付给读者之前必须回源确认一次——本地缓存命中不能证明明天还下载得到。 */
export interface HttpProbeResult {
  status: number;
  contentLength: number | null;
  note: string;
}

const parseContentLength = (headers: string): number | null => {
  const match = /^content-length:\s*(\d+)\s*$/im.exec(headers);
  return match ? Number(match[1]) : null;
};

const parseContentRangeTotal = (headers: string): number | null => {
  const match = /^content-range:\s*bytes\s+\d+-\d+\/(\d+)\s*$/im.exec(headers);
  return match ? Number(match[1]) : null;
};

const runCurlHeaders = (curl: string, url: string, extra: string[], timeoutSeconds: number): Promise<{ status: number; headers: string; note: string }> =>
  new Promise(resolve => {
    const args = ['-sS', '-L', '-D', '-', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null',
      '--max-time', String(timeoutSeconds), '--ssl-revoke-best-effort', '-w', '\n%{http_code}', ...extra, url];
    const child = spawn(curl, args, { windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), (timeoutSeconds + 5) * 1000);
    child.on('error', error => {
      clearTimeout(timer);
      resolve({ status: 0, headers: '', note: error.message.slice(0, 120) });
    });
    child.on('close', () => {
      clearTimeout(timer);
      const lines = stdout.trimEnd().split(/\r?\n/);
      const code = Number(lines[lines.length - 1]?.trim());
      const headers = lines.slice(0, -1).join('\n');
      resolve({ status: Number.isFinite(code) ? code : 0, headers, note: stderr.trim().split(/\r?\n/).slice(-1)[0]?.slice(0, 140) ?? '' });
    });
  });

export async function probeHttpUrl(url: string, timeoutMs = 20000): Promise<HttpProbeResult> {
  const seconds = Math.max(5, Math.round(timeoutMs / 1000));
  const curl = curlPath();
  if (curl) {
    const head = await runCurlHeaders(curl, url, ['-I'], seconds);
    const headLength = parseContentLength(head.headers);
    // HEAD 有时返回 200 却不给长度（GitHub release 资产常见）：不能当成空文件，退回 Range 0-0 读 Content-Range。
    if ((head.status === 200 || head.status === 206) && headLength !== null && headLength > 0) {
      return { status: head.status, contentLength: headLength, note: head.note };
    }
    // 有些下载节点不接受 HEAD：退回 GET 只取第一个字节，避免整包下载。
    const ranged = await runCurlHeaders(curl, url, ['-r', '0-0'], seconds);
    return {
      status: ranged.status || head.status,
      contentLength: parseContentRangeTotal(ranged.headers) ?? parseContentLength(ranged.headers),
      note: ranged.note || head.note,
    };
  }
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(seconds * 1000) });
    const length = response.headers.get('content-length');
    return { status: response.status, contentLength: length ? Number(length) : null, note: '' };
  } catch (error) {
    return { status: 0, contentLength: null, note: String((error as Error).name).slice(0, 80) };
  }
}
