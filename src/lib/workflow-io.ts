import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { readJson } from './fsx.ts';
import { BlockedError } from './log.ts';
import { sha256File } from './hash.ts';
import { validateArtifact, type ArtifactName } from './schema.ts';
import type { Evidence } from './workflow.ts';
import { loadPipelineConfig } from './config.ts';
import { configPatterns, findPatterns } from './text.ts';

/** 文件必须真实位于指定根目录内；同时拦绝对路径、..、符号链接/junction 越界。 */
export async function inside(root: string, path: string): Promise<string> {
  if (isAbsolute(path) || path.includes(':') || path.includes('\\') || path.split('/').includes('..')) throw new Error(`拒绝绝对/非规范相对路径：${path}`);
  const base = await realpath(root);
  const target = await realpath(resolve(base, path));
  const rel = relative(base, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`拒绝越界路径：${path}`);
  return target;
}
export async function contract<T>(root: string, name: ArtifactName): Promise<T> {
  let value: unknown;
  try { value = await readJson<unknown>(await inside(root, `${name}.json`)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') throw new BlockedError('contract',[`缺少 ${name}.json，先完成对应技能阶段`]);
    throw error;
  }
  await assertContract(name, value);
  return value as T; // 唯一边界断言：已通过对应 JSON Schema，不使用默认值。
}
export async function assertContract(name: ArtifactName, value: unknown): Promise<void> {
  const result = await validateArtifact(name, value);
  if (!result.ok) throw new BlockedError('contract',[`${name} 契约失败：${result.errors.join('; ')}`]);
}
export async function assertPublic(text: string): Promise<void> {
  const config = await loadPipelineConfig();
  if (findPatterns(text, configPatterns(config.checks.secret_patterns)).length ||
      /(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9\-._~+/]{20,}=*|-----BEGIN .*PRIVATE KEY-----)/i.test(text)) {
    throw new Error('检测到疑似密钥，拒绝写入公开产物；请清除凭证后重跑');
  }
}
export async function evidenceText(root: string, evidence: Evidence): Promise<string> {
  const path = await inside(root, evidence.path);
  if (await sha256File(path) !== evidence.sha256) throw new Error(`证据哈希不符：${evidence.path}`);
  const text = await readFile(path, 'utf8');
  await assertPublic(text);
  if (!text.includes(evidence.excerpt)) throw new Error(`证据原文不存在：${evidence.path}`);
  let url: URL;
  try { url = new URL(evidence.url); } catch { throw new Error('证据 URL 不合法'); }
  if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) throw new Error('证据 URL 不合法');
  if (!Number.isFinite(Date.parse(evidence.retrieved_at))) throw new Error('证据时间无效');
  return text;
}
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
