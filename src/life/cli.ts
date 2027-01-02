#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { assertPracticeReceipt, practiceDraftProblems, type Practice } from './practice.ts';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT_PILLARS, LIFE_TOPIC_BOARD_VERSION, evidenceUrl, lifeEvidenceKey, selectLifeTopics } from './selection.ts';
import { choice, parseGroups } from './records.ts';
import { creatorReport } from './creator.ts';
import { LIFE_TOPIC_SOURCES } from './topic-sources.ts';
import { audienceFirstLine, entryDraftProblems, planLifeHooks } from './attention.ts';
import { solutionDraftProblems } from './solution.ts';
import { lifeTtsMode, prepareLifeScenes, projectOutput, renderLifeStoryboard, renderLifeOverview } from './media.ts';
import { prepareLifeNote, renderLifeNote } from './note.ts';
import { formatLifePublishingCopy } from './publishing-copy.ts';
import { reviewLifeWriting } from './writing.ts';
import { exportLifeDelivery, lifeDeliveryDate, locateLifeDelivery, verifyLifeDelivery } from './delivery.ts';
import { LIFE_METRIC_PLATFORMS, appendLifeMetricRecord, buildLifeMetricsReport, renderLifeMetricsMarkdown, validateLifeMetricHistory, validateLifeMetricRecord, type LifeMetricHistory } from './metrics.ts';
import { assertCreatorStoryboard, validateLifeEditorial, type LifeEditorial } from './editorial.ts';
import { deliveryDigest, reviewPublication } from './publication.ts';
import { chooseLifeCreativeDirection, LIFE_LOOK_PLAYBOOK, openingEcho, readRecentLifeDirections, topicOverlap,
  type LifeCreativeDirection } from './creative-direction.ts';

const root = resolve(import.meta.dirname, '../..');
const safeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const usage = `普通人的 AI 实操实验室

  npm run life -- sources
  npm run life -- practice-proof --receipt <input/life/practice/记录.json>
  npm run life -- select --board <项目内 JSON>
  npm run life -- direction --board <项目内 JSON> --id <已入围选题 ID>
  npm run life -- check --episode <项目内 JSON> [--board <选题板 JSON>]
  npm run life -- layout --episode <项目内 JSON>
  npm run life -- storyboard --episode <项目内 JSON> --out <项目内新目录>
  npm run life -- run --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- preview --board <项目内 JSON> --episode <项目内 JSON> --config <本机可信配置 JSON>
  npm run life -- verify --id <选题 ID>
  npm run life -- verify-preview --id <选题 ID>
  npm run life -- publish-check --id <选题 ID> --platform <douyin|xhs> [--record <可选的历史记录 JSON>]
  npm run life -- metrics add --record <真实平台数据 JSON>
  npm run life -- metrics report
  npm run life -- creator report --record <本地复盘 JSON> --out <新目录>

run 制作抖音视频和小红书图文到 output/本机日期/选题ID/，不登录或发布。
metrics 只记录操作者提供的发布数据，不连接平台账号。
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
async function practiceReceipt(raw: string) {
  if (!/^input\/life\/practice\/[a-z0-9-]+\.json$/.test(raw)) throw new Error('实测回执必须位于 input/life/practice/<id>.json');
  const location = await projectPath(raw);
  if (location !== resolve(await realpath(root), raw)) throw new Error('拒绝使用实测回执链接');
  const info = await lstat(location);
  if (!info.isFile() || info.size > 16_384) throw new Error('实测回执必须为不超过 16 KB 的普通 JSON 文件');
  const bytes = await readFile(location);
  return { hash: createHash('sha256').update(bytes).digest('hex'), document: JSON.parse(bytes.toString('utf8')) as unknown };
}
async function verifyPractice(chosen: {practice: Practice}) {
  const test = chosen.practice.test;
  if (!test) return;
  const { hash, document } = await practiceReceipt(test.receipt);
  if (hash !== test.sha256) throw new Error('实测回执 SHA-256 不匹配，不能用改写过的回执制作');
  assertPracticeReceipt(chosen, document);
}
const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const input = async (path: string) => readJson(await projectPath(path));
const write = (path: string, data: unknown) => writeFile(path, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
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

const directionFor = async (draft: LifeEditorial) => chooseLifeCreativeDirection(draft, await readRecentLifeDirections(join(root, 'output'), draft.id));
const firstLine = (draft: LifeEditorial) => audienceFirstLine(draft.scenes[0]?.narration ?? '');
const coverEvidence = (draft: LifeEditorial) => {
  const visuals = draft.scenes.flatMap(scene => scene.visual ? [scene.visual] : []);
  // Candidate and final covers must use the same factual input when layout alone is changed.
  return visuals.find(visual => visual.layout === 'compare' && visual.panels?.filter(panel => panel.image_sha256).length === 2)
    ?? visuals.find(visual => visual.panels?.some(panel => panel.image_sha256));
};
async function writeLifeStoryboard(draft: LifeEditorial, destination: string, direction: LifeCreativeDirection): Promise<void> {
  const blockers = reviewLifeWriting(draft).issues.filter(issue => issue.level === 'error');
  if (blockers.length) throw new Error(`先改公开文案：${JSON.stringify(blockers)}`);
  const c = config(await input('config/life.cosyvoice.example.json'));
  const outputDir = await projectOutput(destination, {createNew: true});
  try {
    const images = await renderLifeStoryboard({scenes: draft.scenes, outputDir, look: direction.videoLook,
      fontFile: c.voice.fontFile, ffmpeg: c.ffmpeg});
    const cards = draft.xhs_cards;
    const note = cards && await renderLifeNote({cards, prop: draft.scenes[0]!.visual!.prop,
      outputDir: join(outputDir, '小红书'), fontFile: c.voice.fontFile, ffmpeg: c.ffmpeg, ffprobe: c.ffprobe,
      compareCovers: true, coverLayout: direction.noteCover, coverVisual: coverEvidence(draft)});
    const overview = await renderLifeOverview(outputDir, c.ffmpeg ?? 'ffmpeg', images,
      note && [...note.images, ...(note.alternateCover ? [note.alternateCover.image] : [])]);
    json({id: draft.id, status: 'static_layout_only', direction, images, overview, ...(note ? {note} : {}),
      scope: note ? '去字幕总览只截取主体区。图文总览依次为五页和备选封面。逐镜原图保留最长字幕。'
        : '与正式渲染共用构图和文字；每镜停稳状态与最长字幕，不证明语音或运动质量。'});
  } catch (error) {
    await rm(outputDir, {recursive: true, force: true});
    throw error;
  }
}

async function readMetricHistories(): Promise<LifeMetricHistory[]> {
  const historyRoot = await localDirectory('input/life/metrics/history');
  const histories: LifeMetricHistory[] = [];
  const entries = await readdir(historyRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !safeId.test(entry.name)) {
      throw new Error('发布数据历史目录包含非法条目');
    }
    const dir = join(historyRoot, entry.name);
    for (const file of await readdir(dir, { withFileTypes: true })) {
      if (!file.isFile() || file.isSymbolicLink() || !/^(?:douyin|xhs)\.json$/u.test(file.name)) {
        throw new Error('发布数据历史文件名或类型无效');
      }
      const historyPath = join(dir, file.name);
      const info = await lstat(historyPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 1_048_576) throw new Error('发布数据历史必须是小于 1 MB 的普通文件');
      const history = validateLifeMetricHistory(await readJson(historyPath));
      if (history.content_id !== entry.name || `${history.platform}.json` !== file.name) {
        throw new Error('发布数据历史路径与内容不一致');
      }
      histories.push(history);
    }
  }
  return histories;
}

export async function lifeMain(args: string[]): Promise<number> {
  const [command = 'help', ...tail] = args;
  if (command === 'help' || command === '--help') { console.log(usage); return 0; }
  if (await realpath(process.cwd()) !== await realpath(root)) throw new Error('请在项目根运行 life 命令');
  if (command === 'sources') {
    flags(tail, []);
    json({as_of:new Date().toISOString(),...LIFE_TOPIC_SOURCES,recent_exports:await readRecentLifeDirections(join(root,'output'),'',8)});
    return 0;
  }
  if (command === 'practice-proof') {
    const raw = flags(tail, ['--receipt'])('--receipt');
    const proof = await practiceReceipt(raw);
    json({ receipt: raw, sha256: proof.hash });
    return 0;
  }
  if (command === 'select') {
    const opt = flags(tail, ['--board']);
    const result = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    for (const candidate of result.shortlist) await verifyPractice(candidate);
    const recent_exports = await readRecentLifeDirections(join(root,'output'),'',8);
    json({...result,recent_exports,shortlist:result.shortlist.map(row => ({...row,topic_overlap:topicOverlap(row,recent_exports)}))});
    return result.shortlist.length ? 0 : 2;
  }
  if (command === 'direction') {
    const opt = flags(tail, ['--board', '--id']);
    const id = opt('--id');
    const chosen = selectLifeTopics(await input(opt('--board')), new Date().toISOString()).shortlist.find(row => row.id === id);
    if (!chosen) throw new Error('创意策划只接受已入围选题（shortlist）');
    await verifyPractice(chosen);
    const recent = await readRecentLifeDirections(join(root, 'output'), id);
    json({id, selection_brief:chosen.selection_brief,
      ...(chosen.selection_brief.evidence_level ? {composition:'canvas',shot_brief:{
        task:chosen.practice.task,first_frame:chosen.angle.first_frame,decision:chosen.decision.hinge,
        visible_change:chosen.angle.reveal,action:chosen.solution.first_step,limit:chosen.solution.limit,
      }} : {looks:LIFE_LOOK_PLAYBOOK}), recent, hooks: planLifeHooks(chosen, recent.flatMap(row => row.hooks ? [row.hooks] : []))});
    return 0;
  }
  if (command === 'layout' || command === 'storyboard') {
    const opt = flags(tail, command === 'layout' ? ['--episode'] : ['--episode', '--out']);
    const { assertLifeNarrativeReady, assertLifePublicationAllowed } = await import('./editorial.ts');
    const draft = assertLifeNarrativeReady(await input(opt('--episode')));
    assertLifePublicationAllowed(draft);
    const direction = await directionFor(draft);
    if (command === 'storyboard') {
      await writeLifeStoryboard(draft, opt('--out'), direction);
      return 0;
    }
    const cards = draft.xhs_cards;
    if (!cards) throw new Error('排版需有五页独立 xhs_cards');
    const scenes = prepareLifeScenes(draft.scenes, 'zh-CN', direction.videoLook);
    json({
      id: draft.id, direction,
      scenes: scenes.map((scene, i) => ({
        scene: i + 1, headline: scene.headline, detail: scene.detail, visual_action:draft.scenes[i]!.visual_action,
        captions: scene.captionLines, visual: scene.visual,
      })),
      note: prepareLifeNote(cards, direction.noteCover),
    });
    return 0;
  }
  if (command === 'check' || command === 'run' || command === 'preview') {
    const paired = command === 'check' && tail.includes('--board');
    const required = ['--episode'];
    if (paired || command !== 'check') required.push('--board');
    if (command !== 'check') required.push('--config');
    const opt = flags(tail, required);
    const { assertLifeNarrativeReady, assertLifePublicationAllowed } = await import('./editorial.ts');
    const draft = assertLifeNarrativeReady(await input(opt('--episode')));
    const cards = draft.xhs_cards;
    if (!cards) throw new Error('当前工作流需要 xhs_cards（5 页独立小红书图文）；旧稿补齐后再制作');
    const direction = await directionFor(draft);
    if (draft.risk === 'low') prepareLifeNote(cards, direction.noteCover);
    const repeatsOpeningOf = openingEcho(firstLine(draft), direction.recent);
    const writing = reviewLifeWriting(draft);
    const blockers = writing.issues.filter(issue => issue.level === 'error');
    if (command === 'check' && (!paired || draft.risk !== 'low' || blockers.length)) {
      if (draft.risk === 'low') {
        prepareLifeScenes(draft.scenes, 'zh-CN', direction.videoLook);
      }
      // Advisory only: a deliberate transitional shot or an existing episode stays renderable.
      const visualNotes = draft.scenes.flatMap(({beat, visual}, index) =>
        (beat === 'hook' || beat === 'mechanism' || beat === 'example') && !visual?.canvas && !visual?.panels?.length
          ? [{ scene: index + 1, beat, code: 'missing_task_visual',
            fix: '用具体文件、数字或可比较的状态给观众看这一镜的变化；说明不了就改镜头，不用图标代替。' }]
          : []);
      const writingDecision = blockers.length ? 'revise_writing' : 'structure_checked';
      json({ id: draft.id, risk: draft.risk, sources: draft.sources.length, claims: draft.claims.length, xhs_pages: cards.length, direction,
        ...(visualNotes.length ? {visual_notes: visualNotes} : {}), ...(repeatsOpeningOf ? {repeats_opening_of: repeatsOpeningOf} : {}),
        decision: draft.risk === 'low' ? writingDecision : 'human_review_required', writing });
      return draft.risk === 'low' && !blockers.length ? 0 : 2;
    }
    assertLifePublicationAllowed(draft);
    if (blockers.length) throw new Error(`请先改稿（life check 可见全部问题）：
${blockers.map(issue => `${issue.path}：${issue.fix}`).join('\n')}`);
    if (!safeId.test(draft.id) || draft.id.startsWith('selftest-')) throw new Error('正式制作需要非夹具选题 ID');
    const selected = selectLifeTopics(await input(opt('--board')), new Date().toISOString());
    const preview = command === 'preview';
    if (command === 'run' && selected.fixture) throw new Error('测试需求板不能用于正式交付，请用 life preview');
    if (selected.review_queue.some(x => x.id === draft.id)) throw new Error('选题需要人工复核，不得出片');
    const held = selected.candidate_pool.find(x => x.id === draft.id);
    if (held) throw new Error(`选题暂缓：${held.reasons.join('。')}`);
    const chosen = selected.shortlist.find(x => x.id === draft.id);
    if (!chosen || chosen.pillar !== draft.pillar || chosen.topic !== draft.topic) throw new Error('稿件未对应当前入围选题，或选题信息不一致');
    if (selected.schema_version !== LIFE_TOPIC_BOARD_VERSION && (!preview || !selected.fixture)) {
      throw new Error('旧板仅供回看与夹具预览，正式制作请迁移至 7.0.0 并核对独立中文需求');
    }
    parseGroups({
      entry: () => {
        const entryProblems = entryDraftProblems(chosen.entry, draft);
        if (entryProblems.length) throw new Error(`双端入口未兑现：
${entryProblems.join('\n')}`);
      },
      hooks: () => {
        const hooks = draft.hook_lenses;
        if (hooks) {
          const mode = chosen.practice.community ? [planLifeHooks(chosen)]
            : [planLifeHooks(chosen, [], 'share'), planLifeHooks(chosen, [], 'pitfall')];
          if (!mode.some(({eligible}) => eligible.douyin.includes(hooks.douyin) && eligible.xhs.includes(hooks.xhs))) {
            throw new Error('开头思路与入围选题类型或现有证据不匹配；重新运行 life direction，或省略未采用的 hook_lenses');
          }
        }
      },
      facts: () => {
        const explanationAnchor = lifeEvidenceKey(chosen.depth.explanation.fact_url);
        const matchedSources = new Set(draft.sources.filter(source =>
          source.kind === 'primary' && lifeEvidenceKey(source.url) === explanationAnchor).map(source => source.id));
        const mechanismClaims = new Set(draft.claims.filter(claim =>
          claim.source_ids.some(id => matchedSources.has(id))).map(claim => claim.id));
        const videoMechanism = new Set(draft.scenes.filter(scene => scene.beat === 'mechanism').flatMap(scene => scene.claim_ids)
          .filter(id => mechanismClaims.has(id)));
        if (!videoMechanism.size) {
          throw new Error('机制分镜须引用选题板 depth.explanation.fact_url 对应的一手机制出处');
        }
        if (!cards.find(card => card.role === 'explain')!.claim_ids.some(id => videoMechanism.has(id))) {
          throw new Error('小红书机制页须与抖音机制分镜共享同一条有据的机制事实');
        }
      },
      storyboard: () => {
        if (selected.schema_version === LIFE_TOPIC_BOARD_VERSION) assertCreatorStoryboard(draft);
      },
      result: () => {
        const verification = chosen.selection_brief.verification;
        const result = verification?.result_url;
        if (result) {
          const sources = new Set(draft.sources.filter(s => s.kind === 'primary' && lifeEvidenceKey(s.url) === lifeEvidenceKey(result)
            && (!verification.input_excerpt || s.excerpt.includes(verification.input_excerpt))
            && (!verification.result_excerpt || s.excerpt.includes(verification.result_excerpt))).map(s => s.id));
          const claims = draft.claims.filter(c => c.source_ids.some(id => sources.has(id)));
          if (!claims.some(c => draft.scenes.some(s => s.beat === 'example' && s.claim_ids.includes(c.id))
            && cards.some(card => card.role === 'example' && card.claim_ids.includes(c.id)))) {
            throw new Error('公开结果出处须保留对应的输入和结果摘录，并绑定两端例子共享的事实');
          }
        }
      },
      solution: () => {
        const solutionProblems = solutionDraftProblems(chosen.solution, draft);
        if (solutionProblems.length) throw new Error(`解决方法未落地：
${solutionProblems.join('\n')}`);
      },
      practice: () => {
        const practiceProblems = practiceDraftProblems(chosen.practice, draft);
        if (practiceProblems.length) throw new Error(`标题需重写：
${practiceProblems.join('\n')}`);
      },
      layout: () => prepareLifeScenes(draft.scenes, 'zh-CN', direction.videoLook),
    });
    await verifyPractice(chosen);
    const evidenceMap = draft.scenes.map((scene, index) => {
      const sources = new Set(draft.claims.filter(claim => scene.claim_ids.includes(claim.id)).flatMap(claim => claim.source_ids));
      return {
        scene: index + 1, beat: scene.beat, visual_proof: scene.visual_action?.visual_proof, claim_ids: scene.claim_ids,
        source_urls: draft.sources.filter(source => sources.has(source.id)).map(source => source.url),
        note_pages: cards.flatMap((page, i) => page.claim_ids.some(id => scene.claim_ids.includes(id)) ? [i + 1] : []),
      };
    });
    if (paired) {
      json({id:draft.id,decision:'preflight_passed',fixture:selected.fixture,selection_brief:chosen.selection_brief,
        evidence_map: evidenceMap,
        ...(repeatsOpeningOf ? {repeats_opening_of:repeatsOpeningOf} : {}),
        direction,writing});
      return 0;
    }
    const c = config(await input(opt('--config')));
    const { renderLifeVideo } = await import('./media.ts');
    const output = await localDirectory(preview ? '.scratch/life-preview' : 'output');
    const work = await localDirectory('.scratch/life');
    const status = preview ? 'preview_not_publishable' : 'exported_not_published';
    const date = lifeDeliveryDate();
    const lock = join(work, draft.id);
    if (await locateLifeDelivery(output, draft.id)) throw new Error('成片已存在，不覆盖');
    try { await mkdir(lock); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('同一选题正在制作或上次进程未退出；确认无运行后再清除该选题的 .scratch/life 目录'); throw e; }
    try {
      const common = { ffmpeg: c.ffmpeg, ffprobe: c.ffprobe };
      const assembled = join(lock, 'assembled');
      const note = join(assembled, 'note');
      await renderLifeNote({ ...common, fontFile: c.voice.fontFile, cards, prop: draft.scenes[0]!.visual!.prop, outputDir: note,
        coverLayout: direction.noteCover, coverVisual: coverEvidence(draft) });
      await writeFile(join(note, '笔记.md'), formatLifePublishingCopy('xhs', draft.copy.xhs), { flag: 'wx' });
      const videoDir = join(assembled, 'video');
      const media = await renderLifeVideo({ ...common, ...c.voice, language: 'zh-CN', scenes: draft.scenes, outputDir: videoDir, look: direction.videoLook });
      await writeFile(join(videoDir, 'copy.md'), formatLifePublishingCopy('douyin', draft.copy.douyin), { flag: 'wx' });
      await write(join(assembled, 'editorial.json'), draft);
      await write(join(assembled, 'selection.json'), { ...chosen, board_version:selected.schema_version,
        production: {...media.inspection, duration_seconds: media.durationSeconds, motion:media.motion,
          scenes: media.inspection.scenes.map((scene, i) => ({...evidenceMap[i], ...scene}))},
        selected_at: selected.as_of, creative_direction: {
        composition:direction.composition, geometry:direction.geometry,
        videoLook: direction.videoLook, noteCover: direction.noteCover, source: direction.source, firstLine: firstLine(draft),
        ...(draft.hook_lenses ? {hooks: draft.hook_lenses} : {}),
      } });
      const dest = await exportLifeDelivery({ assembled, outputDir: output, id: draft.id, date, state: status });
      json({ id: draft.id, status, path: relative(root, join(dest, draft.id)), formats: {douyin: 'video', xhs: 'image_note'} });
      return 0;
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }
  if (command === 'verify' || command === 'verify-preview' || command === 'publish-check') {
    const single = command === 'publish-check';
    const submitted = single && tail.includes('--record');
    const required = single ? ['--id','--platform'] : ['--id'];
    if (submitted) required.push('--record');
    const opt = flags(tail, required);
    const id = opt('--id');
    const platform = single ? choice(opt('--platform'), LIFE_METRIC_PLATFORMS, 'platform') : undefined;
    if (!safeId.test(id)) throw new Error('选题 ID 无效');
    const preview = command === 'verify-preview';
    const output = await localDirectory(preview ? '.scratch/life-preview' : 'output');
    const delivery = await verifyLifeDelivery(output, id, preview ? 'preview_not_publishable' : 'exported_not_published');
    const files = Object.keys(delivery.hashes).length;
    if (preview) {
      json({ id, status: 'verified_preview_not_publishable', files });
      return 0;
    }
    if (platform && submitted) {
      const review = reviewPublication(delivery, platform, await input(opt('--record')));
      json(review);
      return review.pending.length ? 2 : 0;
    }
    const group = (folder: string) => Object.values(delivery.paths)
      .filter(path => path.startsWith(`${id}/${folder}/`))
      .map(path => relative(root, join(delivery.directory, path)));
    const publicFiles = { douyin: group('抖音'), xhs: group('小红书') };
    const selection = mapping(await readJson(join(delivery.directory, delivery.paths['selection.json']!)));
    const practice = selection.practice === undefined ? undefined : mapping(selection.practice);
    const original = practice ? practice.community ?? practice.peer : undefined;
    const source_url = original ? evidenceUrl(mapping(original).url, 'practice.url') : undefined;
    json({ id, status: 'verified_export_not_published', files, delivery_sha256: deliveryDigest(delivery), source_url,
      platform, public_files: platform ? publicFiles[platform] : publicFiles });
    return 0;
  }
  if (command === 'creator' && tail[0] === 'report') {
    const opt = flags(tail.slice(1), ['--record','--out']);
    const destination = resolve(root,opt('--out'));
    if (within(join(root,'output'),destination) || destination === join(root,'output')) {
      throw new Error('内部复盘不能写入公开交付目录');
    }
    const {report,profile,editorial} = creatorReport(await input(opt('--record')),await readMetricHistories());
    const dir = await projectOutput(destination,{createNew:true});
    await write(join(dir,'creator-report.json'),report);
    await write(join(dir,'editorial-feedback.json'),editorial);
    await writeFile(join(dir,'style-profile.md'),profile,{flag:'wx'});
    json({status:'local_report',path:relative(root,dir),edits:report.edits.length,
      topics:report.feedback.next_topics.length,experiments:report.experiments.length,entries:report.commercial.entries.length});
    return 0;
  }
  if (command === 'metrics') {
    const [action, ...metricArgs] = tail;
    if (action === 'add') {
      const recordPath = await projectPath(flags(metricArgs, ['--record'])('--record'));
      const recordInfo = await lstat(recordPath);
      if (!recordInfo.isFile() || recordInfo.size > 16_384) throw new Error('发布数据输入必须是小于 16 KB 的普通 JSON 文件');
      const record = validateLifeMetricRecord(await readJson(recordPath));
      const output = await localDirectory('output');
      const delivery = await verifyLifeDelivery(output, record.content_id, 'exported_not_published');
      const editorialPath = join(delivery.directory, delivery.paths['editorial.json']!);
      const editorial = validateLifeEditorial(await readJson(editorialPath));
      const selection = mapping(await readJson(join(delivery.directory,delivery.paths['selection.json']!)));
      const content_pillar = selection.board_version === LIFE_TOPIC_BOARD_VERSION
        ? choice(mapping(selection.selection_brief).content_pillar,CONTENT_PILLARS,'content_pillar') : undefined;
      const historyDir = await localDirectory(`input/life/metrics/history/${record.content_id}`);
      const historyPath = join(historyDir, `${record.platform}.json`);
      const lock = join(historyDir, `.${record.platform}.lock`);
      try { await mkdir(lock); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const existing = await lstat(lock);
        if (!existing.isDirectory() || existing.isSymbolicLink()) throw new Error('发布数据锁路径不是普通目录');
        if (Date.now() - existing.mtimeMs < 5 * 60_000) throw new Error('该帖子正在写入发布数据；稍后重试');
        const staleLock = join(root, 'input/life/metrics', `.${record.content_id}-${record.platform}.stale-${process.pid}-${Date.now()}`);
        try { await rename(lock, staleLock); }
        catch { throw new Error('发布数据锁状态已变化；请重试'); }
        await rm(staleLock, { recursive: true, force: true });
        await mkdir(lock);
      }
      try {
        let previous: LifeMetricHistory | undefined;
        try {
          const info = await lstat(historyPath);
          if (!info.isFile() || info.isSymbolicLink() || info.size > 1_048_576) throw new Error('发布数据历史必须是小于 1 MB 的普通文件');
          previous = validateLifeMetricHistory(await readJson(historyPath));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const history = appendLifeMetricRecord(previous, record, { pillar: editorial.pillar, topic: editorial.topic, content_pillar });
        const temp = join(historyDir, `.${record.platform}-${process.pid}-${Date.now()}.tmp`);
        await write(temp, history);
        try { await rename(temp, historyPath); }
        catch (error) { await rm(temp, { force: true }); throw error; }
        json({ status: 'recorded', content_id: record.content_id, platform: record.platform,
          snapshots: history.snapshots.length, path: relative(root, historyPath) });
      } finally {
        await rm(lock, { recursive: true, force: true });
      }
      return 0;
    }
    if (action === 'report') {
      flags(metricArgs, []);
      const histories = await readMetricHistories();
      const report = buildLifeMetricsReport(histories);
      const reportDir = await localDirectory('input/life/metrics');
      const reportPath = join(reportDir, 'report.md');
      await writeFile(reportPath, renderLifeMetricsMarkdown(report), 'utf8');
      json({ status: report.post_count ? 'report_ready' : 'no_data', posts: report.post_count,
        groups: report.groups, likes_goal_groups: report.likes_goal_groups, diagnostics:report.diagnostics, report: relative(root, reportPath) });
      return 0;
    }
    throw new Error('用法：life metrics add --record <JSON>，或 life metrics report');
  }

  throw new Error(`未知 life 命令：${command}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  lifeMain(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
