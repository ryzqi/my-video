/** 文件与 JSON 读写。写 JSON 走临时文件再改名，避免中断留下半截产物。 */

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** 写入目标必须位于项目目录内。 */
const assertWritable = (target: string): void => {
  const root = projectRoot();
  const rel = relative(root, resolve(target));
  if (isAbsolute(rel) || rel.startsWith('..')) throw new Error(`拒绝写出项目目录：${target}（项目根 ${root}）`);
};

export async function ensureDir(dir: string): Promise<void> {
  assertWritable(dir);
  await mkdir(dir, { recursive: true });
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function readJson<T = unknown>(path: string): Promise<T> {
  const raw = await readFile(path, 'utf8');
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(`JSON 解析失败: ${path}\n${(err as Error).message}`);
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  assertWritable(path);
  await ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

export async function writeText(path: string, text: string): Promise<void> {
  assertWritable(path);
  await ensureDir(dirname(path));
  await writeFile(path, text, 'utf8');
}

/** 统一用正斜杠的相对路径，Windows 与 POSIX 都能直接读。 */
export const toRelative = (root: string, target: string): string =>
  relative(root, target).split(sep).join('/');

export function resolveInside(root: string, relPath: string): string {
  const abs = resolve(root, relPath);
  const rel = relative(root, abs).split(sep).join('/');
  if (rel.startsWith('..') || rel === '' || /^[A-Za-z]:/.test(relPath)) {
    throw new Error(`拒绝越界路径: ${relPath}`);
  }
  return abs;
}

export const projectRoot = (): string => resolve(import.meta.dirname, '..', '..');
export const at = (...parts: string[]): string => join(projectRoot(), ...parts);
