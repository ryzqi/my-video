/** 缓存绑定执行器、其本地模块、锁文件和运行时；源码变化不沿用旧媒体。 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { at, pathExists } from './fsx.ts';
import { manifestHash, sha256File, sha256Text } from './hash.ts';

export async function implementationHash(executor: string): Promise<string> {
  const root = at();
  const files: Record<string, string> = {};
  const visit = async (file: string): Promise<void> => {
    const requested = resolve(root, file);
    const requestedRel = relative(root, requested).replaceAll('\\', '/');
    if (requestedRel.startsWith('..') || isAbsolute(requestedRel)) throw new Error('执行器源码越出项目目录');
    let absolute: string | undefined;
    for (const suffix of ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '/index.ts', '/index.tsx']) {
      const candidate = `${requested}${suffix}`;
      if (await pathExists(candidate) && (await stat(candidate)).isFile()) { absolute = candidate; break; }
    }
    if (!absolute) { files[requestedRel] = '#missing'; return; }
    const rel = relative(root, absolute).replaceAll('\\', '/');
    if (rel in files) return;
    const source = await readFile(absolute);
    files[rel] = sha256Text(source.toString('utf8'));
    if (rel === 'src/lib/run.ts' || !/\.[cm]?tsx?$/.test(rel)) return;
    for (const match of source.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^"']+)["']/g)) {
      await visit(resolve(dirname(absolute), match[1]!));
    }
  };
  await visit(executor);
  await visit('src/lib/run.ts');
  await visit('src/lib/implementation.ts');
  for (const file of ['package.json', 'package-lock.json']) files[file] = await sha256File(at(file));
  // Python 适配器由子进程启动，不在 TypeScript import 图中。
  if (/\/(?:voice|align)\.ts$/.test(executor)) {
    const scripts = async (dir: string): Promise<void> => {
      for (const item of await readdir(at(dir), { withFileTypes: true })) {
        const path = `${dir}/${item.name}`;
        if (item.isDirectory() && item.name !== '__pycache__') await scripts(path);
        else if (item.isFile() && item.name.endsWith('.py')) files[path] = await sha256File(at(path));
      }
    };
    await scripts('scripts/voice');
    files['uv.lock'] = await sha256File(at('uv.lock'));
  }
  return manifestHash({ runtime: process.version, files });
}
