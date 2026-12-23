import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LifeEditorial, LifeNoteCoverLayout } from './editorial.ts';

export const LIFE_VIDEO_LOOKS = ['documentary', 'proof-board', 'kinetic-type', 'studio', 'workflow'] as const;
export type LifeVideoLook = typeof LIFE_VIDEO_LOOKS[number];
export const LIFE_LOOK_PLAYBOOK = {
  documentary: { noteCover: 'field-guide', brief: '档案与批注：让阅读对象、原文和要核对的一行先出现' },
  'proof-board': { noteCover: 'split-proof', brief: '并列证据板：统一尺度，动效落在左右差异或关键量' },
  'kinetic-type': { noteCover: 'type-poster', brief: '字设计海报：让一条反常识判断或重要限制先被读懂' },
  studio: { noteCover: 'contact-sheet', brief: '作品特写：一行图注给图片让位，同取景前后图可用 before_sha256 原位揭示' },
  workflow: { noteCover: 'field-guide', brief: '操作轨迹：展示按钮或对象从输入到下一状态，而不是连续翻卡' },
} as const satisfies Record<LifeVideoLook, { noteCover: string; brief: string }>;

export type CreativeSignature = { videoLook?: LifeVideoLook; noteCover: LifeNoteCoverLayout; composition?: 'canvas'; geometry?: string };
export type RecentLifeDirection = {
  id: string; signature: CreativeSignature; firstLine?: string; hooks?: {douyin:string; xhs:string};
  premise_key?: string; task?: string; decision_hinge?: string; first_step?: string; payoff?: string;
};
export type LifeCreativeDirection = CreativeSignature & {
  repeats_composition_of?: string;
  brief: string; source: 'author' | 'task'; evidence: string[]; recent: RecentLifeDirection[];
};

type CreativeDraft = Pick<LifeEditorial, 'id' | 'scenes' | 'video_look' | 'xhs_cards'>;

/** Evidence admits eligible looks. History can break ties, but never fabricate missing evidence. */
export function chooseLifeCreativeDirection(draft: CreativeDraft, history: readonly RecentLifeDirection[] = []): LifeCreativeDirection {
  const opening = draft.scenes[0]?.visual;
  const second = draft.scenes[1]?.visual;
  const recent = history.filter(item => item.id !== draft.id).slice(0, 4);
  if (opening?.canvas) {
    // 忽略换字、换色和替换图片，比较整期的构图和移动路径。
    const structure = draft.scenes.map(scene => scene.visual?.canvas?.layers.map(layer => [
      layer.cue ?? 0, layer.from, layer.draw.map(cmd => cmd.slice(0,cmd[0] === 'text' ? -2 : -1)),
    ]));
    const geometry = createHash('sha256').update(JSON.stringify(structure)).digest('hex');
    const repeated = recent.find(item => item.signature.geometry === geometry);
    return {composition:'canvas',geometry,source:'author',recent,
      noteCover:draft.xhs_cards?.[0]?.cover_layout ?? (opening.prop === 'photo' ? 'contact-sheet' : 'field-guide'),
      brief:draft.scenes[0]?.visual_action?.viewer_question ?? draft.scenes[0]!.headline,
      evidence:draft.scenes.flatMap(scene => scene.visual_action ? [scene.visual_action.visual_proof] : []),
      ...(repeated ? {repeats_composition_of:repeated.id} : {})};
  }
  const prop = opening?.prop;
  const photographic = prop === 'photo';
  const twoProofImages = opening?.layout === 'compare' && opening.panels?.filter(panel => panel.image_sha256).length === 2;
  const reveal = draft.scenes.some(scene => scene.visual?.panels?.some(panel => panel.before_sha256));
  const pair = opening?.layout === 'compare' || second?.layout === 'compare';
  const procedure = opening?.layout === 'steps' || second?.layout === 'steps';
  const source = prop === 'document' || prop === 'book' || prop === 'receipt';
  const interfaceTask = prop === 'screen' || prop === 'phone' || prop === 'chat' || prop === 'calendar';
  const fit = new Map<LifeVideoLook, number>();
  if (photographic) { fit.set('studio', 9); fit.set('documentary', 6); }
  if (reveal && photographic) fit.set('studio', 14);
  if (source) { fit.set('documentary', 9); fit.set('kinetic-type', 6); }
  if (interfaceTask) { fit.set('workflow', 9); fit.set('kinetic-type', 6); fit.set('documentary', 5); }
  if (pair) fit.set('proof-board', twoProofImages ? 12 : !photographic ? 10 : 6);
  if (procedure) fit.set('workflow', Math.max(fit.get('workflow') ?? 0, 8));
  if (!fit.size) { fit.set('kinetic-type', 9); fit.set('documentary', 6); }
  const coverFor = (look: LifeVideoLook): LifeNoteCoverLayout => draft.xhs_cards?.[0]?.cover_layout ?? (
    look === 'proof-board' && draft.xhs_cards?.[1]?.items.length !== 2
      ? 'field-guide' : LIFE_LOOK_PLAYBOOK[look].noteCover);
  const penalty = (look: LifeVideoLook) => recent.reduce((score, item, index) =>
    score + (item.signature.videoLook === look ? [3, 1, 1, .5][index]! : 0)
      + (!draft.xhs_cards?.[0]?.cover_layout && item.signature.noteCover === coverFor(look)
        ? [1.5, .5, .5, .25][index]! : 0), 0);
  const ranked = [...fit].sort((a, b) => (b[1] - penalty(b[0])) - (a[1] - penalty(a[0])) || b[1] - a[1]);
  const videoLook = draft.video_look ?? ranked[0]![0];
  const evidence = [...new Set([prop, opening?.layout, second?.layout, reveal ? 'image-reveal' : undefined, twoProofImages ? 'paired-image-proof' : undefined]
    .filter((value): value is NonNullable<typeof value> => !!value))];
  return { videoLook, noteCover: coverFor(videoLook), brief: LIFE_LOOK_PLAYBOOK[videoLook].brief,
    source: draft.video_look ? 'author' : 'task', evidence, recent };
}

const knownCovers = ['headline-first', 'illustration-first', 'split-proof', 'type-poster', 'field-guide', 'contact-sheet'] as const;

type Candidate = {id:string;premise_key:string;selection_brief:{task:string;decision_hinge:string;first_step:string}};
export function topicOverlap(candidate: Candidate, recent: readonly RecentLifeDirection[]) {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]/gu,'');
  return recent.flatMap(item => {
    const fields: string[] = [];
    if (candidate.premise_key === item.premise_key) fields.push('premise_key');
    for (const key of ['task','decision_hinge','first_step'] as const) {
      if (item[key] && normalize(item[key]) === normalize(candidate.selection_brief[key])) fields.push(key);
    }
    return fields.length ? [{id:item.id,fields}] : [];
  });
}
const optionalDirectory = async (path: string) => {
  try { return (await lstat(path)).isDirectory(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
};
async function smallJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > 65_536) return;
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Advisory: only completed production entries with direction metadata. Legacy or preview never count. */
export async function readRecentLifeDirections(output: string, excludeId: string, limit = 4): Promise<RecentLifeDirection[]> {
  if (!(await optionalDirectory(output))) return [];
  const dates = (await readdir(output, { withFileTypes: true })).filter(entry =>
    entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/u.test(entry.name)).map(entry => entry.name).sort().reverse().slice(0, 14);
  const recent: RecentLifeDirection[] = [];
  for (const date of dates) {
    const meta = join(output, date, '.life');
    if (!(await optionalDirectory(meta))) continue;
    const entries = (await readdir(meta, { withFileTypes: true })).filter(entry => entry.isDirectory()
      && entry.name !== excludeId && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(entry.name));
    const episodes: (RecentLifeDirection & { at: string })[] = [];
    for (const entry of entries) {
      const dir = join(meta, entry.name);
      const receipt = await smallJson(join(dir, 'receipt.json'));
      if (receipt?.state !== 'exported_not_published' || receipt.id !== entry.name || receipt.date !== date) continue;
      const data = await smallJson(join(dir, 'selection.json'));
      if (!data) continue;
      const value = data.creative_direction;
      if (!value || typeof value !== 'object' || !('noteCover' in value)) continue;
      const noteCover = knownCovers.find(name => name === value.noteCover);
      const videoLook = 'videoLook' in value && LIFE_VIDEO_LOOKS.find(name => name === value.videoLook);
      const geometry = 'geometry' in value && typeof value.geometry === 'string' && /^[a-f0-9]{64}$/u.test(value.geometry) ? value.geometry : undefined;
      if (!noteCover || (!videoLook && !('composition' in value && value.composition === 'canvas' && geometry))) continue;
      const signature: CreativeSignature = videoLook ? {videoLook,noteCover} : {composition:'canvas',geometry,noteCover};
      const episode: RecentLifeDirection = {id:entry.name,signature};
      if ('firstLine' in value && typeof value.firstLine === 'string') episode.firstLine = value.firstLine.slice(0,160);
      if ('hooks' in value && value.hooks && typeof value.hooks === 'object') {
        const hooks = value.hooks;
        const douyin = 'douyin' in hooks && typeof hooks.douyin === 'string' && hooks.douyin;
        const xhs = 'xhs' in hooks && typeof hooks.xhs === 'string' && hooks.xhs;
        if (douyin && xhs) episode.hooks = {douyin,xhs};
      }
      if (typeof data.premise_key === 'string') episode.premise_key = data.premise_key;
      if (data.selection_brief && typeof data.selection_brief === 'object') {
        const brief = data.selection_brief;
        if ('task' in brief && typeof brief.task === 'string') episode.task = brief.task;
        if ('decision_hinge' in brief && typeof brief.decision_hinge === 'string') episode.decision_hinge = brief.decision_hinge;
        if ('first_step' in brief && typeof brief.first_step === 'string') episode.first_step = brief.first_step;
        if ('payoff' in brief && typeof brief.payoff === 'string') episode.payoff = brief.payoff;
      }
      episodes.push({...episode,at:typeof data.selected_at === 'string' ? data.selected_at : ''});
    }
    for (const { at: _at, ...item } of episodes.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))) recent.push(item);
    if (recent.length >= limit) break;
  }
  return recent.slice(0, limit);
}

export function openingEcho(firstLine: string, history: readonly RecentLifeDirection[]): string | undefined {
  const normalize = (text: string) => text.toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
  const current = normalize(firstLine);
  if (current.length < 12) return;
  return history.find(value => {
    const previous = normalize(value.firstLine ?? '');
    return previous.length >= 12 && current.slice(0, 16) === previous.slice(0, 16);
  })?.id;
}
