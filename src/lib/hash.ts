/**
 * 哈希与稳定序列化。
 *
 * 两条用途分开：
 * - sha256File / sha256Text：给证据快照、成片、脚本做内容指纹。
 * - manifestHash：给对象做稳定哈希（键排序后序列化），用于"同输入同版本复用结果"
 *   与 qa 的哈希绑定。JSON.stringify 的键序不稳定，不能用它做哈希。
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { byCodeUnit } from './collections.ts';

export const sha256Buffer = (buf: Buffer | Uint8Array): string =>
  createHash('sha256').update(buf).digest('hex');

export const sha256Text = (text: string): string => sha256Buffer(Buffer.from(text, 'utf8'));

export async function sha256File(path: string): Promise<string> {
  return sha256Buffer(await readFile(path));
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

/** 递归按键名排序，数组顺序保留（数组顺序本身是内容的一部分）。
 *  遇到 JSON 无法表达的类型直接抛错——哈希不能悄悄把不认识的值吞掉。 */
export function sortKeysDeep(value: unknown): JsonValue {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((item) => sortKeysDeep(item));
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, JsonValue> = {};
    for (const key of Object.keys(source).sort(byCodeUnit)) {
      const item = source[key];
      if (item === undefined) continue;
      out[key] = sortKeysDeep(item);
    }
    return out;
  }
  throw new Error(`无法稳定序列化类型 ${typeof value}：哈希拒绝猜测`);
}

/** 稳定字符串化：同一对象内容永远得到同一段字符串。 */
export const stableStringify = (value: unknown): string =>
  JSON.stringify(sortKeysDeep(value));

export const manifestHash = (value: unknown): string => sha256Text(stableStringify(value));

/** 归一化文本：统一空白与换行，用于"证据原文片段是否真的出现在快照里"这类比对。 */
export const normalizeText = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(/[\u00a0\u3000]/g, ' ').replace(/[ \t]+/g, ' ').trim();

export const containsNormalized = (haystack: string, needle: string): boolean => {
  const h = normalizeText(haystack).replace(/\s+/g, '');
  const n = normalizeText(needle).replace(/\s+/g, '');
  return n.length > 0 && h.includes(n);
};
