import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

import { LIFE_NOTE_FILES } from './note.ts';

type DeliveryState = 'exported_not_published' | 'preview_not_publishable';
export type LifeDelivery = {
  id: string;
  directory: string;
  state: DeliveryState;
  format: 'split' | 'legacy';
  hashes: Record<string, string>;
  paths: Record<string, string>;
};
const safeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('交付凭证格式无效');
  return value as Record<string, unknown>;
};
const hash = async (path: string) => {
  const sha = createHash('sha256');
  for await (const bytes of createReadStream(path)) sha.update(bytes);
  return sha.digest('hex');
};

/** Use the machine's current calendar date, including when local time differs from UTC. */
export function lifeDeliveryDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function deliveryPaths(id: string, format: LifeDelivery['format'] = 'legacy'): Record<string, string> {
  if (!safeId.test(id)) throw new Error('选题 ID 无效');
  const meta = `.life/${id}`;
  const project = `${id}/${id}-zh`;
  return {
    'editorial.json': `${meta}/editorial.json`,
    'selection.json': `${meta}/selection.json`,
    [`${id}/maitian-handoff.json`]: `${meta}/maitian-handoff.json`,
    [`${project}/publish.json`]: `${meta}/zh-publish.json`,
    [`${project}/成片.mp4`]: format === 'split' ? `${id}/抖音/成片.mp4` : `${id}-中文.mp4`,
    [`${project}/字幕.srt`]: `${meta}/zh-subtitles.srt`,
    [`${project}/发布素材.md`]: format === 'split' ? `${id}/抖音/发布素材.md` : `${id}-中文-发布素材.md`,
    ...(format === 'split' ? Object.fromEntries([...LIFE_NOTE_FILES, '笔记.md'].map(file => [`note/${file}`, `${id}/小红书/${file}`])) : {}),
  };
}

async function directory(path: string): Promise<void> {
  try { await mkdir(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('拒绝使用链接目录或普通文件作为交付目录');
}

export async function lifeInventory(dir: string, sub = '', includeReceipt = false): Promise<Record<string, string>> {
  const hashes: Record<string, string> = Object.create(null);
  for (const name of (await readdir(join(dir, sub))).sort()) {
    if (!includeReceipt && !sub && name === 'receipt.json') continue;
    const path = sub ? `${sub}/${name}` : name;
    const abs = join(dir, path);
    const info = await lstat(abs);
    if (info.isDirectory() && !info.isSymbolicLink()) Object.assign(hashes, await lifeInventory(dir, path));
    else if (info.isFile()) hashes[path] = await hash(abs);
    else throw new Error(`交付中出现非常规文件：${path}`);
  }
  return hashes;
}

/** Locate by topic ID across dates; legacy directories are detected solely to prevent overwrites. */
export async function locateLifeDelivery(output: string, id: string): Promise<{ directory: string; date?: string } | undefined> {
  deliveryPaths(id);
  const found: { directory: string; date?: string }[] = [];
  const probe = async (path: string, result: (typeof found)[number]) => {
    try { await lstat(path); found.push(result); }
    catch (error) { if (!missing(error)) throw error; }
  };
  try {
    for (const entry of await readdir(output, { withFileTypes: true })) {
      if (!datePattern.test(entry.name)) continue;
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('日期交付目录无效');
      const dir = join(output, entry.name);
      await probe(join(dir, '.life', id), { directory: dir, date: entry.name });
    }
  } catch (error) { if (!missing(error)) throw error; }
  // Production used output/life/<id>; preview used <preview root>/<id>.
  const legacy = join(output, 'life', id);
  await probe(legacy, { directory: legacy });
  const oldPreview = join(output, id);
  await probe(oldPreview, { directory: oldPreview });
  if (found.length > 1) throw new Error('同一选题有多个交付记录，请先核对，不自动选择或覆盖');
  return found[0];
}

export async function verifyLifeDelivery(output: string, id: string, state: DeliveryState): Promise<LifeDelivery> {
  const located = await locateLifeDelivery(output, id);
  if (!located) throw new Error('未找到选题交付：' + id);
  const { directory: dir, date } = located;
  if (!date) throw new Error('历史交付不由现行流程重新核验或转换，原文件保持不变');
  const meta = join(dir, '.life', id);
  const receiptPath = join(meta, 'receipt.json');
  const expectedMeta = relative(await realpath(output), await realpath(meta));
  if (expectedMeta !== relative(output, meta) || isAbsolute(expectedMeta) || expectedMeta.split(sep).includes('..') ||
      !(await lstat(receiptPath)).isFile()) throw new Error('交付路径或凭证无效');
  const receipt = object(JSON.parse(await readFile(receiptPath, 'utf8')));
  const hashes = object(receipt.hashes);
  const format = receipt.schema_version === '6.0.0' ? 'split' : receipt.schema_version === '5.0.0' ? 'legacy' : null;
  if (!format) throw new Error('历史交付不由现行流程重新核验或转换，原文件保持不变');
  const paths = deliveryPaths(id, format);
  if (receipt.id !== id || receipt.state !== state || receipt.project !== `${id}/${id}-zh` ||
      receipt.date !== date || Object.keys(hashes).length !== Object.keys(paths).length) throw new Error('交付凭证与选题或文件清单不一致');
  const recorded = object(receipt.paths);
  if (Object.keys(recorded).length !== Object.keys(paths).length || Object.entries(paths).some(([key, value]) => recorded[key] !== value)) {
    throw new Error('交付路径映射无效');
  }
  const metaFiles = await lifeInventory(meta);
  const expected = Object.values(paths).filter(path => path.startsWith(`.life/${id}/`)).map(path => path.slice(`.life/${id}/`.length));
  if (Object.keys(metaFiles).length !== expected.length || expected.some(path => !metaFiles[path])) throw new Error('交付元数据缺文件或混入额外文件');
  if (format === 'split') {
    const expectedFiles = Object.values(paths).filter(path => path.startsWith(`${id}/`)).map(path => path.slice(id.length + 1));
    const publicDir = join(dir, id);
    const info = await lstat(publicDir);
    if (!info.isDirectory() || info.isSymbolicLink()
        || relative(await realpath(dir), await realpath(publicDir)) !== id) throw new Error('双平台目录路径无效');
    const publicFiles = await lifeInventory(publicDir, '', true);
    if (Object.keys(publicFiles).length !== expectedFiles.length || expectedFiles.some(file => !publicFiles[file])) {
      throw new Error('双平台目录缺文件或混入额外文件');
    }
  }
  const verified: Record<string, string> = {};
  for (const [source, target] of Object.entries(paths)) {
    const file = join(dir, target);
    if (!(await lstat(file)).isFile() || relative(await realpath(dir), await realpath(file)).split(sep).join('/') !== target ||
        typeof hashes[source] !== 'string' || await hash(file) !== hashes[source]) throw new Error('交付缺文件或哈希发生改动：' + target);
    verified[source] = hashes[source];
  }
  return { id, directory: dir, state, format, hashes: verified, paths };
}

/** Flatten a validated native assembly. Metadata is committed last; failed copies roll back only new files. */
export async function exportLifeDelivery(input: {
  assembled: string; outputDir: string; id: string; date: string; state: DeliveryState; format?: LifeDelivery['format'];
}): Promise<string> {
  const format = input.format ?? 'legacy';
  const paths = deliveryPaths(input.id, format);
  if (!datePattern.test(input.date) || new Date(`${input.date}T12:00:00Z`).toISOString().slice(0, 10) !== input.date) throw new Error('交付日期无效');
  if (await locateLifeDelivery(input.outputDir, input.id)) throw new Error('成片已存在，不覆盖');
  const hashes = await lifeInventory(input.assembled);
  if (Object.keys(hashes).length !== Object.keys(paths).length || Object.keys(paths).some(path => !hashes[path])) {
    throw new Error('交付需要中文视频、发布素材、内部字幕及完整元数据');
  }
  await directory(input.outputDir);
  const dest = join(input.outputDir, input.date);
  await directory(dest);
  await directory(join(dest, '.life'));
  const meta = join(dest, '.life', input.id);
  try { await lstat(meta); throw new Error('成片已存在，不覆盖'); }
  catch (error) { if (!missing(error)) throw error; }
  const staged = await mkdtemp(join(dest, '.life', '.export-'));
  const created: string[] = [];
  let publicDir: string | undefined;
  try {
    if (format === 'split') {
      const target = join(dest, input.id);
      await mkdir(target); // exclusive reservation; never use pre-existing assets or a linked directory
      publicDir = target;
      await mkdir(join(target, '抖音'));
      await mkdir(join(target, '小红书'));
    }
    for (const [source, target] of Object.entries(paths)) {
      const internal = target.startsWith(`.life/${input.id}/`);
      const to = internal ? join(staged, target.slice(`.life/${input.id}/`.length)) : join(dest, target);
      // Hard links fail on existing targets and publish already-complete bytes on this project volume.
      await link(join(input.assembled, source), to);
      if (!internal) created.push(to);
    }
    await writeFile(join(staged, 'receipt.json'), JSON.stringify({
      schema_version: format === 'split' ? '6.0.0' : '5.0.0', id: input.id, state: input.state, date: input.date,
      project: `${input.id}/${input.id}-zh`, paths, hashes,
    }, null, 2) + '\n', { flag: 'wx' });
    await rename(staged, meta);
    return dest;
  } catch (error) {
    for (const path of created) await rm(path, { force: true });
    if (publicDir) for (const folder of [join(publicDir, '抖音'), join(publicDir, '小红书'), publicDir]) {
      await rmdir(folder).catch(() => undefined);
    }
    throw error;
  } finally { await rm(staged, { recursive: true, force: true }); }
}

/** Rebuild the unchanged native publisher layout only for an explicit handoff. */
export async function materializeLifeDelivery(delivery: LifeDelivery, target: string): Promise<void> {
  for (const [source, path] of Object.entries(delivery.paths)) {
    if (delivery.format === 'split' && !source.startsWith(delivery.id + '/')) continue;
    const file = join(delivery.directory, path);
    if (await hash(file) !== delivery.hashes[source]) throw new Error('交付内容已变化：' + path);
    const dest = join(target, source);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(file, dest, constants.COPYFILE_EXCL);
    if (await hash(dest) !== delivery.hashes[source]) throw new Error('交接副本哈希不一致：' + source);
  }
}
