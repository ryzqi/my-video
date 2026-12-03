#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectLifeTopics } from './selection.ts';

const root = resolve(import.meta.dirname, '../..');
const safeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const usage = `普通人生活研究所

  npm run life -- select --board <项目内 JSON>
  npm run life -- check --episode <项目内 JSON>
  npm run life -- run --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- preview --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- verify --id <选题 ID>
  npm run life -- verify-preview --id <选题 ID>
  npm run life -- maitian-check --id <选题 ID> --maitian-root <已安装麦田目录>
  npm run life -- maitian-plan --id <选题 ID> --maitian-root <已安装麦田目录> --inbox <麦田发布根或其子目录>
  npm run life -- feedback --id <选题 ID> --db <麦田数据库>

run 只制作并导出麦田项目，不访问创作者后台或点击发布。
`;

function flags(args: string[], required: string[]) {
  const out = new Map<string, string>();
  if (args.length !== required.length * 2) throw new Error('参数缺失或多余，见 help');
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!;
    const value = args[i + 1]!;
    if (!required.includes(key) || out.has(key) || !value || value.startsWith('--')) throw new Error(`无效参数：${key}`);
    out.set(key, value);
  }
  return (key: string) => out.get(key)!;
}

const within = (base: string, path: string) => {
  const r = relative(base, path);
  return r !== '' && !isAbsolute(r) && r !== '..' && !r.startsWith(`..${sep}`);
};
const projectPath = async (raw: string) => {
  const path = await realpath(resolve(root, raw));
  if (!within(await realpath(root), path)) throw new Error('输入必须位于项目目录内');
  return path;
};
async function localDirectory(raw: string) {
  let dir = root;
  for (const part of raw.split('/')) {
    dir = join(dir, part);
    try { await mkdir(dir); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('拒绝使用链接目录或普通文件作为输出目录');
  }
  return dir;
}
const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const input = async (path: string) => readJson(await projectPath(path));
const write = (path: string, data: unknown) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const json = (data: unknown) => console.log(JSON.stringify(data, null, 2));
const hash = async (path: string) => {
  const sha = createHash('sha256');
  for await (const bytes of createReadStream(path)) sha.update(bytes);
  return sha.digest('hex');
};

async function inventory(dir: string, sub = ''): Promise<Record<string, string>> {
  const hashes: Record<string, string> = Object.create(null);
  for (const name of (await readdir(join(dir, sub))).sort()) {
    if (!sub && name === 'receipt.json') continue;
    const path = sub ? `${sub}/${name}` : name;
    const abs = join(dir, path);
    const info = await lstat(abs);
    if (info.isDirectory()) Object.assign(hashes, await inventory(dir, path));
    else if (info.isFile()) hashes[path] = await hash(abs);
    else throw new Error(`交付中出现非常规文件：${path}`);
  }
  return hashes;
}

type Voice = { ttsExecutable: string; ttsArgs: string[]; fontFile?: string };
type Config = { zh: Voice; en: Voice; ffmpeg?: string; ffprobe?: string };
const mapping = (x: unknown): Record<string, unknown> => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('制作配置不是对象');
  return x as Record<string, unknown>;
};
function config(value: unknown): Config {
  const c = mapping(value);
  if (c.schema_version !== '1.0.0') throw new Error('制作配置版本错误');
  const media = (x: unknown, label: string) => {
    if (x === undefined) return undefined;
    if (typeof x !== 'string' || !x.trim() || x.includes('\0')) throw new Error(`制作配置无效：${label}`);
    return x;
  };
  const voice = (name: 'zh' | 'en'): Voice => {
    const v = mapping(c[name]);
    const exe = media(v.ttsExecutable, `${name}.ttsExecutable`);
    if (!exe || !Array.isArray(v.ttsArgs) || v.ttsArgs.length > 36 || !v.ttsArgs.every(x => typeof x === 'string' && !x.includes('\0'))) {
      throw new Error(`缺少可运行的 ${name} 配音设置`);
    }
    const ttsArgs = v.ttsArgs as string[];
    if (!['{language}', '{textFile}', '{output}'].every(x => ttsArgs.includes(x))) throw new Error(`配音配置缺少参数占位符：${name}`);
    const fontFile = media(v.fontFile, `${name}.fontFile`);
    return { ttsExecutable: exe, ttsArgs, ...(fontFile ? { fontFile } : {}) };
  };
  return { zh: voice('zh'), en: voice('en'), ffmpeg: media(c.ffmpeg, 'ffmpeg'), ffprobe: media(c.ffprobe, 'ffprobe') };
}

export async function lifeMain(args: string[]): Promise<number> {
  const [command = 'help', ...tail] = args;
  if (command === 'help' || command === '--help') { console.log(usage); return 0; }
  if (await realpath(process.cwd()) !== await realpath(root)) throw new Error('请在项目根运行 life 命令');
  if (command === 'select') {
    const opt = flags(tail, ['--board']);
    const result = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    json(result);
    return result.shortlist.length ? 0 : 2;
  }
  if (command === 'check' || command === 'run' || command === 'preview') {
    const opt = flags(tail, command === 'check' ? ['--episode'] : ['--board','--episode','--config']);
    const { validateLifeEditorial, assertLifePublicationAllowed } = await import('./editorial.ts');
    const draft = validateLifeEditorial(await input(opt('--episode')));
    if (command === 'check') {
      json({ id: draft.id, risk: draft.risk, sources: draft.sources.length, claims: draft.claims.length,
        decision: draft.risk === 'low' ? 'structure_checked' : 'human_review_required' });
      return draft.risk === 'low' ? 0 : 2;
    }
    assertLifePublicationAllowed(draft);
    if (!safeId.test(draft.id) || draft.id.startsWith('selftest-')) throw new Error('正式制作需要非夹具选题 ID');
    const selected = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    const preview = command === 'preview';
    if (!preview && selected.fixture) throw new Error('测试需求板不能用于正式交付，请用 life preview');
    const chosen = selected.shortlist.find(x => x.id === draft.id);
    if (!chosen || chosen.pillar !== draft.pillar || chosen.topic !== draft.topic) throw new Error('稿件未对应当前入围选题，或选题信息不一致');
    const c = config(await input(opt('--config')));
    const { renderLifeVideo, renderLifeCovers } = await import('./media.ts');
    const { exportMaitianEpisode } = await import('./maitian.ts');
    const output = await localDirectory(preview ? '.scratch/life-preview' : 'output/life');
    const work = await localDirectory('.scratch/life');
    const status = preview ? 'preview_not_publishable' : 'exported_not_published';
    const dest = join(output, draft.id);
    const lock = join(work, draft.id);
    try { await lstat(dest); throw new Error('成片已存在，不覆盖'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    try { await mkdir(lock); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('同一选题正在制作或上次进程未退出；确认无运行后再清除该选题的 .scratch/life 目录'); throw e; }
    try {
      const common = { ffmpeg: c.ffmpeg, ffprobe: c.ffprobe };
      const zh = await renderLifeVideo({ ...common, ...c.zh, language: 'zh-CN', scenes: draft.versions.zh.scenes, outputDir: join(lock, 'zh') });
      const en = await renderLifeVideo({ ...common, ...c.en, language: 'en-US', scenes: draft.versions.en.scenes, outputDir: join(lock, 'en') });
      if (await hash(zh.videoPath) === await hash(en.videoPath)) throw new Error('中英文成片相同，拒绝交付');
      const zhCovers = await renderLifeCovers({ ...common, ...c.zh, language: 'zh-CN', headline: draft.versions.zh.scenes[0]!.headline, outputDir: join(lock, 'cover-zh') });
      const enCovers = await renderLifeCovers({ ...common, ...c.en, language: 'en-US', headline: draft.versions.en.scenes[0]!.headline, outputDir: join(lock, 'cover-en') });
      if (!zhCovers.douyin || !zhCovers.xiaohongshu || !enCovers.youtube) throw new Error('缺少平台封面');
      const assembled = join(lock, 'assembled');
      await mkdir(assembled);
      const exported = await exportMaitianEpisode({
        contentId: draft.id, name: draft.topic, outputDir: assembled,
        zh: { video: zh.videoPath, subtitle: zh.subtitlePath, durationSec: zh.durationSeconds, covers: { '4x3': zhCovers.douyin, '3x4': zhCovers.xiaohongshu } },
        en: { video: en.videoPath, subtitle: en.subtitlePath, durationSec: en.durationSeconds, covers: { '16x9': enCovers.youtube } },
        copy: draft.copy
      });
      await write(join(assembled, 'editorial.json'), draft);
      await write(join(assembled, 'selection.json'), { ...chosen, selected_at: selected.as_of, target_mix: selected.target_mix });
      await write(join(assembled, 'receipt.json'), {
        schema_version: '1.0.0', id: draft.id, state: status,
        zh: relative(assembled, exported.zh).split(sep).join('/'),
        en: relative(assembled, exported.en).split(sep).join('/'), hashes: await inventory(assembled)
      });
      await rename(assembled, dest);
      json({ id: draft.id, status, path: relative(root, dest) });
      return 0;
    } finally { await rm(lock, { recursive: true, force: true }); }
  }
  if (command === 'verify' || command === 'verify-preview' || command === 'maitian-check' || command === 'maitian-plan' || command === 'feedback') {
    const opt = flags(tail, command === 'maitian-plan' ? ['--id','--maitian-root','--inbox'] : command === 'maitian-check' ? ['--id','--maitian-root'] : command === 'feedback' ? ['--id','--db'] : ['--id']);
    const id = opt('--id');
    if (!safeId.test(id)) throw new Error('选题 ID 无效');
    const preview = command === 'verify-preview';
    const zone = preview ? ['.scratch', 'life-preview'] : ['output', 'life'];
    const dir = await projectPath(join(...zone, id));
    if (!within(join(await realpath(root), ...zone), dir)) throw new Error('交付路径无效');
    const receiptPath = join(dir, 'receipt.json');
    if (!(await lstat(receiptPath)).isFile()) throw new Error('缺少有效交付凭证');
    const receipt = mapping(await readJson(receiptPath));
    const files = await inventory(dir);
    const expected = mapping(receipt.hashes);
    const zh = `${id}/${id}-zh`, en = `${id}/${id}-en`;
    if (receipt.id !== id || receipt.schema_version !== '1.0.0' || receipt.state !== (preview ? 'preview_not_publishable' : 'exported_not_published') ||
      receipt.zh !== zh || receipt.en !== en || !files[`${zh}/publish.json`] || !files[`${en}/publish.json`] ||
      Object.keys(expected).length !== Object.keys(files).length ||
      Object.entries(files).some(([k, v]) => expected[k] !== v)) throw new Error('交付缺文件、混入额外文件，或哈希发生改动');
    if (command === 'maitian-check' || command === 'maitian-plan') {
      const { validateMaitianEpisode, planMaitianEpisode } = await import('./maitian.ts');
      const planning = command === 'maitian-plan';
      let bundle = join(dir, id);
      if (planning) {
        // The upstream publisher may update receipts in its own working copy; keep our export immutable.
        const inbox = await realpath(opt('--inbox'));
        if (!(await lstat(inbox)).isDirectory() || inbox === dir || within(dir, inbox) || within(inbox, dir)) {
          throw new Error('选择与原始交付分离、已存在的麦田目录');
        }
        const dest = join(inbox, id);
        try {
          const d = await lstat(dest);
          if (!d.isDirectory() || d.isSymbolicLink()) throw new Error('麦田副本路径无效');
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          const staged = await mkdtemp(join(inbox, '.life-handoff-'));
          try {
            await cp(bundle, join(staged, id), { recursive: true, force: false, errorOnExist: true });
            await rename(join(staged, id), dest);
          } finally { await rm(staged, { recursive: true, force: true }); }
        }
        const digest = await inventory(dest);
        const original = Object.entries(files).filter(([k]) => k.startsWith(`${id}/`));
        if (original.length !== Object.keys(digest).length ||
            original.some(([k, v]) => digest[k.slice(id.length + 1)] !== v)) {
          throw new Error('麦田工作副本已修改，拒绝重新覆盖或登记，请核对既有计划');
        }
        bundle = dest;
      }
      const paths = { manifest: join(bundle, 'maitian-handoff.json'), zh: join(bundle, `${id}-zh`), en: join(bundle, `${id}-en`) };
      const result = await (planning ? planMaitianEpisode : validateMaitianEpisode)(opt('--maitian-root'), paths);
      json({ id, status: planning ? 'maitian_registered_unscheduled' : 'maitian_validated_not_published', result });
    } else if (command === 'feedback') {
      const { readMaitianFeedback } = await import('./maitian.ts');
      json(readMaitianFeedback(opt('--db'), id));
    } else json({ id, status: preview ? 'verified_preview_not_publishable' : 'verified_export_not_published', files: Object.keys(files).length });
    return 0;
  }
  throw new Error(`未知 life 命令：${command}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  lifeMain(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
