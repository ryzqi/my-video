import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

type DeliveryState = 'exported_not_published' | 'preview_not_publishable';
type DeliveryVersion = '1.0.0' | '2.0.0' | '3.0.0' | '4.0.0';
export type LifeDelivery = {
  id: string;
  directory: string;
  state: DeliveryState;
  hashes: Record<string, string>;
  paths: Record<string, string>;
};
const shortsAsset = 'shorts-cover.jpg';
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

function deliveryPaths(id: string, version: DeliveryVersion = '4.0.0'): Record<string, string> {
  if (!safeId.test(id)) throw new Error('选题 ID 无效');
  const meta = `.life/${id}`;
  const paths: Record<string, string> = {
    'editorial.json': `${meta}/editorial.json`,
    'selection.json': `${meta}/selection.json`,
    [`${id}/maitian-handoff.json`]: `${meta}/maitian-handoff.json`,
  };
  for (const [locale, language] of [['zh', '中文'], ['en', '英文']] as const) {
    const source = `${id}/${id}-${locale}`;
    paths[`${source}/publish.json`] = `${meta}/${locale}-publish.json`;
    paths[`${source}/成片.mp4`] = `${id}-${language}.mp4`;
    paths[`${source}/字幕.srt`] = version === '4.0.0' ? `${meta}/${locale}-subtitles.srt` : `${id}-${language}.srt`;
    paths[`${source}/发布素材.md`] = `${id}-${language}-发布素材.md`;
  }
  if (version !== '4.0.0') {
    paths[`${id}/${id}-zh/封面/cover-4x3.png`] = `${id}-抖音封面.png`;
    paths[`${id}/${id}-zh/封面/cover-3x4.png`] = `${id}-小红书封面.png`;
    paths[`${id}/${id}-en/封面/cover-16x9.jpg`] = `${id}-YouTube封面.jpg`;
    if (version === '3.0.0') paths[shortsAsset] = `${id}-YouTube-Shorts竖封面.jpg`;
  }
  return paths;
}

async function directory(path: string): Promise<void> {
  try { await mkdir(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('拒绝使用链接目录或普通文件作为交付目录');
}

export async function lifeInventory(dir: string, sub = ''): Promise<Record<string, string>> {
  const hashes: Record<string, string> = Object.create(null);
  for (const name of (await readdir(join(dir, sub))).sort()) {
    if (!sub && name === 'receipt.json') continue;
    const path = sub ? `${sub}/${name}` : name;
    const abs = join(dir, path);
    const info = await lstat(abs);
    if (info.isDirectory() && !info.isSymbolicLink()) Object.assign(hashes, await lifeInventory(dir, path));
    else if (info.isFile()) hashes[path] = await hash(abs);
    else throw new Error(`交付中出现非常规文件：${path}`);
  }
  return hashes;
}

/** Locate by topic ID across dates; legacy directories remain readable, never overwritten. */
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
  const meta = date ? join(dir, '.life', id) : dir;
  const receiptPath = join(meta, 'receipt.json');
  const expectedMeta = relative(await realpath(output), await realpath(meta));
  if (expectedMeta !== relative(output, meta) || isAbsolute(expectedMeta) || expectedMeta.split(sep).includes('..') ||
      !(await lstat(receiptPath)).isFile()) throw new Error('交付路径或凭证无效');
  const receipt = object(JSON.parse(await readFile(receiptPath, 'utf8')));
  const hashes = object(receipt.hashes);
  const version = receipt.schema_version;
  if (version !== '1.0.0' && version !== '2.0.0' && version !== '3.0.0' && version !== '4.0.0') {
    throw new Error('交付凭证版本无效');
  }
  if (date ? version === '1.0.0' : version !== '1.0.0') throw new Error('交付凭证版本与目录不一致');
  const paths = date ? deliveryPaths(id, version)
    : Object.fromEntries(Object.keys(deliveryPaths(id, '1.0.0')).map(path => [path, path]));
  if (receipt.id !== id || receipt.state !== state || receipt.zh !== `${id}/${id}-zh` || receipt.en !== `${id}/${id}-en` ||
      (date && receipt.date !== date) ||
      Object.keys(hashes).length !== Object.keys(paths).length) throw new Error('交付凭证与选题或文件清单不一致');
  if (date) {
    const recorded = object(receipt.paths);
    if (Object.keys(recorded).length !== Object.keys(paths).length || Object.entries(paths).some(([key, value]) => recorded[key] !== value)) {
      throw new Error('交付路径映射无效');
    }
    const metaFiles = await lifeInventory(meta);
    const expected = Object.values(paths).filter(path => path.startsWith(`.life/${id}/`)).map(path => path.slice(`.life/${id}/`.length));
    if (Object.keys(metaFiles).length !== expected.length || expected.some(path => !metaFiles[path])) throw new Error('交付元数据缺文件或混入额外文件');
  } else {
    const files = await lifeInventory(dir);
    if (Object.keys(files).length !== Object.keys(paths).length) throw new Error('交付缺文件或混入额外文件');
  }
  const verified: Record<string, string> = {};
  for (const [source, target] of Object.entries(paths)) {
    const file = join(dir, target);
    if (!(await lstat(file)).isFile() || relative(await realpath(dir), await realpath(file)).split(sep).join('/') !== target ||
        typeof hashes[source] !== 'string' || await hash(file) !== hashes[source]) throw new Error('交付缺文件或哈希发生改动：' + target);
    verified[source] = hashes[source];
  }
  return { id, directory: dir, state, hashes: verified, paths };
}

/** Flatten a validated native assembly. Metadata is committed last; failed copies roll back only new files. */
export async function exportLifeDelivery(input: {
  assembled: string; outputDir: string; id: string; date: string; state: DeliveryState;
  /** Legacy full export only: false = v2, true = v3. Omit for the current videos-and-copy delivery. */
  verticalCover?: boolean;
}): Promise<string> {
  const version: DeliveryVersion = input.verticalCover === undefined ? '4.0.0' : input.verticalCover ? '3.0.0' : '2.0.0';
  const paths = deliveryPaths(input.id, version);
  if (!datePattern.test(input.date) || new Date(`${input.date}T12:00:00Z`).toISOString().slice(0, 10) !== input.date) throw new Error('交付日期无效');
  const hashes = await lifeInventory(input.assembled);
  if (Object.keys(hashes).length !== Object.keys(paths).length || Object.keys(paths).some(path => !hashes[path])) {
    throw new Error('交付需要双语视频、发布素材及完整元数据；内部字幕须保留，旧版还需对应封面');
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
  try {
    for (const [source, target] of Object.entries(paths)) {
      const internal = target.startsWith(`.life/${input.id}/`);
      const to = internal ? join(staged, target.slice(`.life/${input.id}/`.length)) : join(dest, target);
      // Hard links fail on existing targets and publish already-complete bytes on this project volume.
      await link(join(input.assembled, source), to);
      if (!internal) created.push(to);
    }
    await writeFile(join(staged, 'receipt.json'), JSON.stringify({
      schema_version: version, id: input.id, state: input.state, date: input.date,
      zh: `${input.id}/${input.id}-zh`, en: `${input.id}/${input.id}-en`, paths, hashes,
    }, null, 2) + '\n', { flag: 'wx' });
    await rename(staged, meta);
    return dest;
  } catch (error) {
    for (const path of created) await rm(path);
    throw error;
  } finally { await rm(staged, { recursive: true, force: true }); }
}

/** Rebuild the unchanged native publisher layout only for an explicit handoff. */
export async function materializeLifeDelivery(delivery: LifeDelivery, target: string): Promise<void> {
  for (const [source, path] of Object.entries(delivery.paths)) {
    if (source === shortsAsset) continue; // Operator asset, not part of the pinned Maitian schema.
    const file = join(delivery.directory, path);
    if (await hash(file) !== delivery.hashes[source]) throw new Error('交付内容已变化：' + path);
    const dest = join(target, source);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(file, dest, constants.COPYFILE_EXCL);
    if (await hash(dest) !== delivery.hashes[source]) throw new Error('交接副本哈希不一致：' + source);
  }
}
