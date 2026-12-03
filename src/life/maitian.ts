import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

type CoverRatio = '3x4' | '4x3' | '16x9';
type DomesticCopy = { title: string; body: string; topics: readonly string[] };
type YouTubeCopy = { title: string; desc: string; tags: readonly string[] };
type EpisodeMedia = { video: string; subtitle: string; durationSec?: number };

export interface MaitianEpisodeInput {
  contentId: string;
  name: string;
  outputDir: string;
  zh: EpisodeMedia & { covers?: Partial<Record<'3x4' | '4x3', string>> };
  en: EpisodeMedia & { covers?: Partial<Record<'16x9', string>> };
  copy: { douyin: DomesticCopy; xhs: DomesticCopy; youtube: YouTubeCopy };
}

export interface MaitianEpisodePaths {
  manifest: string;
  zh: string;
  en: string;
}

const MEDIA = { video: '成片.mp4', subtitle: '字幕.srt', copy: '发布素材.md' };
const COVERS: Record<CoverRatio, string> = {
  '3x4': '封面/cover-3x4.png',
  '4x3': '封面/cover-4x3.png',
  '16x9': '封面/cover-16x9.jpg',
};
const MANIFEST = 'maitian-handoff.json';
const exec = promisify(execFile);
const dump = (o: unknown): string => JSON.stringify(o, null, 2) + '\n';
const idFor = (contentId: string, locale: 'zh' | 'en'): string => contentId + '-' + locale;

function assertId(id: string): void {
  if (!/^[a-z0-9][a-z0-9-]{0,95}$/.test(id)) throw new Error('麦田 content ID 必须由小写字母、数字和短横线组成');
}

function checked(value: string, label: string, max: number, multi = false): string {
  if (typeof value !== 'string') throw new Error(label + '必须是文本');
  const normalized = value.replace(/\r\n/g, '\n').trim();
  if (!normalized || Array.from(normalized).length > max
      || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(normalized)
      || (!multi && normalized.includes('\n'))) throw new Error(label + '为空、超长或含非法控制字符');
  return normalized;
}

function labels(values: readonly string[], label: string, limit: number, singleToken = false): string[] {
  if (!Array.isArray(values) || values.length > limit) throw new Error(label + '数量超出上限 ' + limit);
  const normalized = values.map(value => checked(value, label, 64).replace(/^#/, ''));
  if (normalized.some(value => !value || (singleToken && /[\s#]/.test(value)))) throw new Error(label + '格式无效');
  if (new Set(normalized.map(value => value.toLowerCase())).size !== normalized.length) throw new Error(label + '重复');
  return normalized;
}

function domestic(value: DomesticCopy, platform: '抖音' | '小红书'): DomesticCopy {
  const title = checked(value.title, platform + '标题', platform === '抖音' ? 30 : 20);
  const body = checked(value.body, platform + '正文', platform === '抖音' ? 2000 : 1000, true);
  if (/https?:\/\/|www\.|微信号|评论区领|私信我/iu.test(title + '\n' + body)) throw new Error(platform + '文案包含站外导流');
  return { title, body, topics: labels(value.topics, platform + '话题', platform === '抖音' ? 5 : 10, true) };
}

function youtube(value: YouTubeCopy): YouTubeCopy {
  const title = checked(value.title, 'YouTube title', 100);
  const desc = checked(value.desc, 'YouTube description', 5000, true);
  if (/[<>]/.test(title + desc)) throw new Error('YouTube 文案不能包含尖括号');
  if (!/[a-z]/i.test(title) || !/[a-z]/i.test(desc)) throw new Error('YouTube 需要英文文案');
  return { title, desc, tags: labels(value.tags, 'YouTube tags', 30) };
}

async function assertRegularFile(path: string): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size === 0) throw new Error('不是非空普通文件：' + path);
}

async function checkMp4Faststart(path: string): Promise<void> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(16);
    let offset = 0;
    let hasFtyp = false;
    let hasMoov = false;
    while (size - offset >= 8) {
      const { bytesRead } = await file.read(header, 0, 16, offset);
      if (bytesRead < 8) break;
      const width = header.readUInt32BE(0);
      const wide = width === 1;
      if (wide && bytesRead !== 16) break;
      const length = wide ? header.readBigUInt64BE(8) : BigInt(width || size - offset);
      if (length < BigInt(wide ? 16 : 8) || length > BigInt(size - offset)) break;
      const type = header.toString('latin1', 4, 8);
      if (type === 'ftyp') hasFtyp = true;
      if (type === 'moov') hasMoov = true;
      if (type === 'mdat') {
        if (hasFtyp && hasMoov) return;
        break;
      }
      offset += Number(length);
    }
    throw new Error('成片不是可交付的 faststart MP4：' + path);
  } finally { await file.close(); }
}

async function checkSubtitle(path: string): Promise<void> {
  const value = await readFile(path, 'utf8');
  if (!/^\uFEFF?\s*\d+\r?\n\d{2,}:\d{2}:\d{2},\d{3} --> \d{2,}:\d{2}:\d{2},\d{3}(?:\r?\n|$)/u.test(value)) {
    throw new Error('字幕不是有效的 SRT：' + path);
  }
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(path)) hash.update(piece);
  return hash.digest('hex');
}

type PublishProject = {
  version: 1; id: string; name: string; source: ''; source_backup: string;
  video: string; subtitle: string; requiredTags: never[];
  durationSec?: number; covers: Partial<Record<CoverRatio, string>>;
  platforms: {
    douyin?: DomesticCopy & { covers: CoverRatio[] };
    xhs?: DomesticCopy & { covers: CoverRatio[] };
    youtube?: YouTubeCopy & { covers: CoverRatio[] };
  };
};

async function makeProject(staging: string, id: string, name: string, media: EpisodeMedia & {
  covers?: Partial<Record<CoverRatio, string>>;
}, locale: 'zh' | 'en', copy: MaitianEpisodeInput['copy']) {
  const root = join(staging, id);
  await mkdir(root);
  const at = (p: string) => join(root, p);
  const assets: Record<string, string> = {};
  async function copyAsset(from: string, to: string): Promise<void> {
    await assertRegularFile(from);
    const target = at(to);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(from, target, constants.COPYFILE_EXCL);
    assets[to] = await sha256(target);
  }
  await copyAsset(media.video, MEDIA.video);
  await copyAsset(media.subtitle, MEDIA.subtitle);
  await checkMp4Faststart(at(MEDIA.video));
  await checkSubtitle(at(MEDIA.subtitle));
  const covers: Partial<Record<CoverRatio, string>> = {};
  const allowedRatios: CoverRatio[] = locale === 'zh' ? ['3x4', '4x3'] : ['16x9'];
  for (const ratio of allowedRatios) {
    const source = media.covers?.[ratio];
    if (!source) continue;
    await copyAsset(source, COVERS[ratio]);
    covers[ratio] = COVERS[ratio];
  }
  const durationSec = media.durationSec;
  if (durationSec !== undefined && (!Number.isFinite(durationSec) || durationSec < 0.5)) {
    throw new Error('视频时长必须为正数');
  }
  const pick = (...ratios: CoverRatio[]): CoverRatio[] => ratios.filter(ratio => covers[ratio] !== undefined);
  const platforms: PublishProject['platforms'] = locale === 'zh' ? {
    douyin: { ...copy.douyin, covers: pick('4x3', '3x4') },
    xhs: { ...copy.xhs, covers: pick('3x4') },
  } : { youtube: { ...copy.youtube, covers: pick('16x9') } };
  const project: PublishProject = {
    version: 1, id, name, source: '', source_backup: MEDIA.copy,
    video: MEDIA.video, subtitle: MEDIA.subtitle,
    ...(durationSec === undefined ? {} : { durationSec: Math.round(durationSec) }),
    requiredTags: [], covers, platforms,
  };
  const field = (label: string, content: string) => '**' + label + '：**\n' + content + '\n';
  const domesticSection = (title: string, payload: DomesticCopy) => [
    '## ' + title, field('标题', payload.title), field('正文', payload.body),
    payload.topics.map(tag => '#' + tag).join(' '),
  ].join('\n');
  const md = '# ' + name + '\n\n' + (locale === 'zh'
    ? [domesticSection('四、小红书', copy.xhs), domesticSection('五、抖音', copy.douyin)].join('\n\n')
    : ['## 七、YouTube', field('标题', copy.youtube.title), field('简介', copy.youtube.desc), field('标签', copy.youtube.tags.join(', '))].join('\n'))
    + '\n';
  await writeFile(at('publish.json'), dump(project), { flag: 'wx' });
  await writeFile(at(MEDIA.copy), md, { flag: 'wx' });
  for (const fixed of ['publish.json', MEDIA.copy]) assets[fixed] = await sha256(at(fixed));
  return assets;
}

async function verifyHashes(root: string, entries: Record<string, string>): Promise<void> {
  for (const [name, hash] of Object.entries(entries)) {
    const target = join(root, name);
    await assertRegularFile(target);
    const physical = await realpath(target);
    const expected = relative(await realpath(root), physical);
    if (expected.replaceAll('\\', '/') !== name || await sha256(target) !== hash) throw new Error('现有麦田交付内容已变化，拒绝覆盖：' + name);
  }
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export async function exportMaitianEpisode(input: MaitianEpisodeInput): Promise<MaitianEpisodePaths> {
  assertId(input.contentId);
  const name = checked(input.name, '期名', 150);
  const copy = { douyin: domestic(input.copy.douyin, '抖音'), xhs: domestic(input.copy.xhs, '小红书'), youtube: youtube(input.copy.youtube) };
  const output = resolve(input.outputDir);
  const bundle = join(output, input.contentId);
  const zhId = idFor(input.contentId, 'zh');
  const enId = idFor(input.contentId, 'en');
  const paths = { manifest: join(bundle, MANIFEST), zh: join(bundle, zhId), en: join(bundle, enId) };
  await mkdir(output, { recursive: true });
  const staging = await mkdtemp(join(output, '.maitian-'));
  try {
    const zh = await makeProject(staging, zhId, name, input.zh, 'zh', copy);
    const en = await makeProject(staging, enId, copy.youtube.title, input.en, 'en', copy);
    if (zh[MEDIA.video] === en[MEDIA.video] || zh[MEDIA.subtitle] === en[MEDIA.subtitle]) {
      throw new Error('YouTube 英文版须有独立成片及字幕，不能复用中文版文件');
    }
    const manifest = dump({
      schemaVersion: 1, contentId: input.contentId,
      packages: [
        { id: zhId, locale: 'zh-CN', platforms: ['douyin', 'xhs'], project: zhId + '/publish.json', assets: zh },
        { id: enId, locale: 'en', platforms: ['youtube'], project: enId + '/publish.json', assets: en },
      ],
    });
    const reuse = async (): Promise<boolean> => {
      let info;
      try { info = await lstat(bundle); }
      catch (error) { if (missing(error)) return false; throw error; }
      if (!info.isDirectory()) throw new Error('麦田交付目录不是普通目录，拒绝覆盖');
      await assertRegularFile(paths.manifest);
      if (await readFile(paths.manifest, 'utf8') !== manifest) throw new Error('麦田交付目录已存在且不匹配，拒绝覆盖');
      for (const [dir, assets] of [[paths.zh, zh], [paths.en, en]] as const) {
        if (!(await lstat(dir)).isDirectory()) throw new Error('麦田工程路径不是普通目录');
        await verifyHashes(dir, assets);
      }
      return true;
    };
    if (await reuse()) return paths;
    await writeFile(join(staging, MANIFEST), manifest, { flag: 'wx' });
    try { await rename(staging, bundle); }
    catch (error) { if (!(await reuse())) throw error; }
    return paths;
  } finally { await rm(staging, { recursive: true, force: true }); }
}

/** Uses the installed upstream validator; this function does not run hub, launch Chrome, or submit. */
export async function validateMaitianEpisode(maitianRoot: string, episode: MaitianEpisodePaths): Promise<{ zh: string; en: string }> {
  const cwd = await realpath(resolve(maitianRoot));
  const validator = join(cwd, 'src', 'validate.mjs');
  await assertRegularFile(validator);
  if (!isAbsolute(episode.zh) || !isAbsolute(episode.en)) throw new Error('麦田工程须使用绝对路径');
  // Installed validator may inspect the installed extension's schema, so retain the operator environment.
  const validate = async (directory: string) => {
    const { stdout } = await exec(process.execPath, [validator, directory], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 128 * 1024 });
    return stdout.trim();
  };
  return { zh: await validate(episode.zh), en: await validate(episode.en) };
}

const targetPairs = (id: string): [string, string, string] => [idFor(id, 'zh'), idFor(id, 'zh'), idFor(id, 'en')];

/** Read existing Maitian receipts and daily metrics only. Never create or modify the upstream database. */
export function readMaitianFeedback(databasePath: string, contentId: string) {
  assertId(contentId);
  const keys = targetPairs(contentId);
  const db = new DatabaseSync(resolve(databasePath), { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000;');
    db.exec('BEGIN');
    const filter = "(episode_id = ? AND platform = 'douyin') OR (episode_id = ? AND platform = 'xhs') OR (episode_id = ? AND platform = 'youtube')";
    const tasks = db.prepare('SELECT platform, episode_id, state, url, published_at, updated_at FROM tasks WHERE ' + filter + ' ORDER BY platform').all(...keys);
    const days = db.prepare('SELECT platform, episode_id, day, collected_at, views, likes, comments, favorites, shares FROM metrics WHERE ' + filter + ' ORDER BY day, platform').all(...keys);
    db.exec('COMMIT');
    return { contentId, tasks, days };
  } finally { db.close(); }
}


/** Explicitly register both unscheduled packages. Never starts the upstream run or daemon command. */
export async function planMaitianEpisode(maitianRoot: string, episode: MaitianEpisodePaths): Promise<{ zh: string; en: string }> {
  const cwd = await realpath(resolve(maitianRoot));
  const hub = join(cwd, 'src', 'hub.mjs');
  await assertRegularFile(hub);
  await assertRegularFile(episode.manifest);
  const manifest = JSON.parse(await readFile(episode.manifest, 'utf8')) as { contentId: string; schemaVersion: number };
  if (manifest.schemaVersion !== 1) throw new Error('不支持的麦田交付清单版本');
  assertId(manifest.contentId);
  const configPath = resolve(cwd, process.env.MAITIAN_CONFIG || 'config.json');
  const config = JSON.parse(await readFile(configPath, 'utf8')) as { rootPath?: unknown };
  if (typeof config.rootPath !== 'string' || !config.rootPath || !isAbsolute(config.rootPath)) {
    throw new Error('麦田 config.json 的 rootPath 必须是现有发布根目录的绝对路径');
  }
  const publishRoot = await realpath(config.rootPath);
  const dbPath = resolve(cwd, process.env.MAITIAN_DB || 'data/hub.db');
  const batch = [
    { id: idFor(manifest.contentId, 'zh'), dir: episode.zh, platforms: ['douyin', 'xhs'] },
    { id: idFor(manifest.contentId, 'en'), dir: episode.en, platforms: ['youtube'] },
  ];

  async function readExisting(id: string) {
    try { await lstat(dbPath); }
    catch (error) { if (missing(error)) return null; throw error; }
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'episodes'").get()) return null;
      return db.prepare('SELECT dir, schedule FROM episodes WHERE id = ?').get(id);
    } finally { db.close(); }
  }

  // Preflight both packages before one can be registered.
  for (const entry of batch) {
    const physical = await realpath(entry.dir);
    const rootRel = relative(publishRoot, physical);
    if (!rootRel || isAbsolute(rootRel) || rootRel.split(/[/\\]/)[0] === '..'
        || physical !== await realpath(join(dirname(episode.manifest), entry.id))) {
      throw new Error('发布工程不在麦田发布根目录内或与交付清单不一致：' + entry.id);
    }
    const file = join(physical, 'publish.json');
    await assertRegularFile(file);
    const packageData = JSON.parse(await readFile(file, 'utf8')) as PublishProject & { schedule?: unknown };
    if (packageData.version !== 1 || packageData.id !== entry.id || packageData.schedule !== undefined
        || JSON.stringify(Object.keys(packageData.platforms ?? {}).sort()) !== JSON.stringify(entry.platforms)) {
      throw new Error('麦田仅接受未定时且平台与语言匹配的交付工程：' + entry.id);
    }
    const existing = await readExisting(entry.id);
    if (existing && (existing.dir !== physical || existing.schedule !== null)) {
      throw new Error('麦田已存在不同路径或带定时的同 ID 工程，拒绝登记：' + entry.id);
    }
    entry.dir = physical;
  }

  // Use the actual plugin validator before writing local plan rows.
  await validateMaitianEpisode(cwd, episode);
  const plan = async (entry: (typeof batch)[number]): Promise<string> => {
    const { stdout } = await exec(process.execPath, [hub, 'plan', entry.dir], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 128 * 1024 });
    const existing = await readExisting(entry.id);
    if (!existing || existing.dir !== entry.dir || existing.schedule !== null) {
      throw new Error('麦田未成功登记未定时计划：' + entry.id);
    }
    return stdout.trim();
  };
  return { zh: await plan(batch[0]!), en: await plan(batch[1]!) };
}
