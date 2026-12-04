#!/usr/bin/env node
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lifeEvidenceKey, selectLifeTopics } from './selection.ts';
import { LIFE_TOPIC_SOURCES } from './topic-sources.ts';
import { LIFE_MOTION_RENDERER } from './motion.ts';
import { lifeTtsMode, prepareLifeScenes } from './media.ts';
import { prepareLifeNote, renderLifeNote } from './note.ts';
import { reviewLifeWriting } from './writing.ts';
import { exportLifeDelivery, lifeDeliveryDate, lifeInventory as inventory, locateLifeDelivery, materializeLifeDelivery, verifyLifeDelivery } from './delivery.ts';

const root = resolve(import.meta.dirname, '../..');
const safeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const usage = `普通人生活研究所

  npm run life -- sources
  npm run life -- select --board <项目内 JSON>
  npm run life -- check --episode <项目内 JSON>
  npm run life -- run --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- preview --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- verify --id <选题 ID>
  npm run life -- verify-preview --id <选题 ID>
  npm run life -- maitian-check --id <选题 ID> --maitian-root <已安装麦田目录>
  npm run life -- maitian-plan --id <选题 ID> --maitian-root <已安装麦田目录> --inbox <麦田发布根或其子目录>
  npm run life -- feedback --id <选题 ID> --db <麦田数据库>

run 制作抖音视频和小红书图文到 output/本机日期/选题ID/，不登录或发布。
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
type Voice = { ttsExecutable: string; ttsArgs: string[]; fontFile?: string };
type Config = { voice: Voice; ffmpeg?: string; ffprobe?: string };
const mapping = (x: unknown): Record<string, unknown> => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('制作配置不是对象');
  return x as Record<string, unknown>;
};
function config(value: unknown): Config {
  const c = mapping(value);
  if (c.schema_version !== '2.0.0' || Object.keys(c).some(key => !['schema_version', 'voice', 'ffmpeg', 'ffprobe'].includes(key))) {
    throw new Error('制作配置须使用现行 2.0.0 单路中文配音配置');
  }
  const media = (x: unknown, label: string) => {
    if (x === undefined) return undefined;
    if (typeof x !== 'string' || !x.trim() || x.includes('\0')) throw new Error(`制作配置无效：${label}`);
    return x;
  };
  const voice = (): Voice => {
    const v = mapping(c.voice);
    const exe = media(v.ttsExecutable, 'voice.ttsExecutable');
    if (!exe || !Array.isArray(v.ttsArgs) || v.ttsArgs.length > 36 || !v.ttsArgs.every(x => typeof x === 'string' && !x.includes('\0'))) {
      throw new Error(`缺少可运行的中文配音设置`);
    }
    const ttsArgs = v.ttsArgs as string[];
    lifeTtsMode(ttsArgs);
    const fontFile = media(v.fontFile, 'voice.fontFile');
    return { ttsExecutable: exe, ttsArgs, ...(fontFile ? { fontFile } : {}) };
  };
  return { voice: voice(), ffmpeg: media(c.ffmpeg, 'ffmpeg'), ffprobe: media(c.ffprobe, 'ffprobe') };
}

export async function lifeMain(args: string[]): Promise<number> {
  const [command = 'help', ...tail] = args;
  if (command === 'help' || command === '--help') { console.log(usage); return 0; }
  if (await realpath(process.cwd()) !== await realpath(root)) throw new Error('请在项目根运行 life 命令');
  if (command === 'sources') {
    flags(tail, []);
    json(LIFE_TOPIC_SOURCES);
    return 0;
  }
  if (command === 'select') {
    const opt = flags(tail, ['--board']);
    const result = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    json(result);
    return result.shortlist.length ? 0 : 2;
  }
  if (command === 'check' || command === 'run' || command === 'preview') {
    const opt = flags(tail, command === 'check' ? ['--episode'] : ['--board','--episode','--config']);
    const { assertLifeNarrativeReady, assertLifePublicationAllowed } = await import('./editorial.ts');
    const draft = assertLifeNarrativeReady(await input(opt('--episode')));
    const cards = draft.xhs_cards;
    if (!cards) throw new Error('当前工作流需要 xhs_cards（5 页独立小红书图文）；旧稿补齐后再制作');
    if (draft.risk === 'low') prepareLifeNote(cards);
    const writing = reviewLifeWriting(draft);
    const blockers = writing.issues.filter(issue => issue.level === 'error');
    if (command === 'check') {
      if (draft.risk === 'low') {
        prepareLifeScenes(draft.scenes, 'zh-CN');
      }
      json({ id: draft.id, risk: draft.risk, sources: draft.sources.length, claims: draft.claims.length, xhs_pages: cards.length,
        decision: draft.risk !== 'low' ? 'human_review_required' : blockers.length ? 'revise_writing' : 'structure_checked', writing });
      return draft.risk === 'low' && !blockers.length ? 0 : 2;
    }
    assertLifePublicationAllowed(draft);
    if (blockers.length) throw new Error(`请先改稿（life check 可见全部问题）：
${blockers.map(issue => `${issue.path}：${issue.fix}`).join('\n')}`);
    if (!safeId.test(draft.id) || draft.id.startsWith('selftest-')) throw new Error('正式制作需要非夹具选题 ID');
    const selected = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    const preview = command === 'preview';
    if (!preview && selected.fixture) throw new Error('测试需求板不能用于正式交付，请用 life preview');
    const chosen = selected.shortlist.find(x => x.id === draft.id);
    if (!chosen || chosen.pillar !== draft.pillar || chosen.topic !== draft.topic) throw new Error('稿件未对应当前入围选题，或选题信息不一致');
    const factAnchors = new Set(chosen.decision.fact_basis.map(row => lifeEvidenceKey(row.url)));
    const matchedSources = new Set(draft.sources.filter(source =>
      source.kind === 'primary' && factAnchors.has(lifeEvidenceKey(source.url))).map(source => source.id));
    const mechanismClaims = new Set(draft.claims.filter(claim =>
      claim.source_ids.some(id => matchedSources.has(id))).map(claim => claim.id));
    if (!draft.scenes.some(scene => scene.beat === 'mechanism' && scene.claim_ids.some(id => mechanismClaims.has(id)))) {
      throw new Error('机制分镜须引用选题板 decision.fact_basis 中实际使用的一手出处');
    }
    if (!cards.find(card => card.role === 'explain')!.claim_ids.some(id => mechanismClaims.has(id))) {
      throw new Error('小红书机制页须引用选题板实际使用的一手出处');
    }
    prepareLifeScenes(draft.scenes, 'zh-CN');
    const c = config(await input(opt('--config')));
    const { renderLifeVideo } = await import('./media.ts');
    const { exportMaitianEpisode, platformCopySection } = await import('./maitian.ts');
    const output = await localDirectory(preview ? '.scratch/life-preview' : 'output');
    const work = await localDirectory('.scratch/life');
    const status = preview ? 'preview_not_publishable' : 'exported_not_published';
    const date = lifeDeliveryDate();
    const lock = join(work, draft.id);
    if (await locateLifeDelivery(output, draft.id)) throw new Error('成片已存在，不覆盖');
    try { await mkdir(lock); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('同一选题正在制作或上次进程未退出；确认无运行后再清除该选题的 .scratch/life 目录'); throw e; }
    let reviewDir: string | undefined;
    let exported = false;
    try {
      const common = { ffmpeg: c.ffmpeg, ffprobe: c.ffprobe };
      const assembled = join(lock, 'assembled');
      const note = join(assembled, 'note');
      await renderLifeNote({ ...common, fontFile: c.voice.fontFile, cards, prop: draft.scenes[0]!.visual!.prop, outputDir: note });
      await writeFile(join(note, '笔记.md'), '# ' + draft.copy.xhs.title + '\n\n'
        + platformCopySection('小红书发布文案', draft.copy.xhs)
        + '\n\n---\n上传时按 01–05 顺序选择同目录的 JPG，首图即封面。仅复制标题、正文和话题。\n', {flag: 'wx'});
      const zh = await renderLifeVideo({ ...common, ...c.voice, language: 'zh-CN', scenes: draft.scenes, outputDir: join(lock, 'zh'), reviewFrames: true });
      if (zh.motion.renderer !== LIFE_MOTION_RENDERER || zh.motion.matched + zh.motion.handoffs !== draft.scenes.length - 1) {
        throw new Error('连续镜头合成未覆盖全部分镜，拒绝交付');
      }
      await exportMaitianEpisode({
        contentId: draft.id, name: draft.topic, outputDir: assembled,
        zh: { video: zh.videoPath, subtitle: zh.subtitlePath, durationSec: zh.durationSeconds },
        copy: {douyin: draft.copy.douyin}
      });
      await write(join(assembled, 'editorial.json'), draft);
      await write(join(assembled, 'selection.json'), { ...chosen, selected_at: selected.as_of, target_mix: selected.target_mix });
      if (!zh.reviewPath) throw new Error('未生成成片抽帧');
      reviewDir = await mkdtemp(join(await localDirectory('.scratch/life-review'), `${draft.id}-`));
      const reviewFile = join(reviewDir, 'frames.jpg');
      await copyFile(zh.reviewPath, reviewFile);
      const dest = await exportLifeDelivery({ assembled, outputDir: output, id: draft.id, date, state: status, format: 'split' });
      exported = true;
      json({ id: draft.id, status, path: relative(root, join(dest, draft.id)), formats: {douyin: 'video', xhs: 'image_note'}, motion: zh.motion, review: relative(root, reviewFile) });
      return 0;
    } finally {
      if (!exported && reviewDir) await rm(reviewDir, { recursive: true, force: true });
      await rm(lock, { recursive: true, force: true });
    }
  }
  if (command === 'verify' || command === 'verify-preview' || command === 'maitian-check' || command === 'maitian-plan' || command === 'feedback') {
    const opt = flags(tail, command === 'maitian-plan' ? ['--id','--maitian-root','--inbox'] : command === 'maitian-check' ? ['--id','--maitian-root'] : command === 'feedback' ? ['--id','--db'] : ['--id']);
    const id = opt('--id');
    if (!safeId.test(id)) throw new Error('选题 ID 无效');
    const preview = command === 'verify-preview';
    const output = await localDirectory(preview ? '.scratch/life-preview' : 'output');
    const delivery = await verifyLifeDelivery(output, id, preview ? 'preview_not_publishable' : 'exported_not_published');
    const dir = delivery.directory;
    const files = delivery.hashes;
    if (command === 'maitian-check' || command === 'maitian-plan') {
      if (delivery.format !== 'split') throw new Error('历史共用视频仅核验，不由新链路重新登记或交接');
      const { validateMaitianEpisode, planMaitianEpisode } = await import('./maitian.ts');
      const planning = command === 'maitian-plan';
      const handoff = await mkdtemp(join(await localDirectory('.scratch/life-handoff'), `${id}-`));
      try {
        await materializeLifeDelivery(delivery, handoff);
        let bundle = join(handoff, id);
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
        const paths = { manifest: join(bundle, 'maitian-handoff.json'), zh: join(bundle, `${id}-zh`) };
        const result = await (planning ? planMaitianEpisode : validateMaitianEpisode)(opt('--maitian-root'), paths);
        json({ id, status: planning ? 'maitian_registered_unscheduled' : 'maitian_validated_not_published', result });
      } finally { await rm(handoff, { recursive: true, force: true }); }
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
