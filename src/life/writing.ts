import type { LifeEditorial } from './editorial.ts';
import { audienceFirstLine, emptyAttentionLead } from './attention.ts';

export interface WritingIssue {
  path: string;
  code: 'formulaic_hook' | 'engagement_bait' | 'copy_near_duplicate' | 'pasted_narration' | 'repeat_title' | 'repeated_transition' | 'source_process' | 'firstperson_experience';
  level: 'error' | 'suggestion';
  fix: string;
}

const key = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const segments = (text: string): string[] => text.split(/[。！？!?；;\n]/u).map(line => line.trim()).filter(Boolean);

function trigrams(value: string): Map<string, number> {
  const chars = Array.from(value);
  const pairs = new Map<string, number>();
  for (let i = 0; i + 2 < chars.length; i++) {
    const unit = chars.slice(i, i + 3).join('');
    pairs.set(unit, (pairs.get(unit) ?? 0) + 1);
  }
  return pairs;
}

/** Require meaningful shared text, not common nouns or facts. Dice uses repeated units
 * with counts so normal overlap on prices, names and the main topic can pass. */
function nearDuplicate(aText: string, bText: string): boolean {
  const a = key(aText), b = key(bText);
  const aLength = Array.from(a).length, bLength = Array.from(b).length;
  if (Math.min(aLength, bLength) < 24 || Math.min(aLength, bLength) / Math.max(aLength, bLength) < .72) return false;
  const aUnits = trigrams(a), bUnits = trigrams(b);
  const shared = [...aUnits].reduce((total, [unit, count]) => total + Math.min(count, bUnits.get(unit) ?? 0), 0);
  return 2 * shared / (aLength + bLength - 4) >= .79;
}

const emptyAsk = /^(?:(?:记得|赶紧|麻烦|别忘了)?(?:点赞(?:并?关注)?|关注我|点个赞|点个关注|一键三连|转发给(?:需要的)?朋友)(?:一下|哦|吧|呀)?|评论区(?:扣|打|回复)[一二三四五六七八九十0-9]+)[。！!\s]*$/u;
const transition = /^(首先|其次|再次|与此同时|值得注意的是|换句话说|由此可见|总而言之)[，、：:\s]/u;

// Reject editorial scaffolding without treating ordinary instructions ("核对识别结果") as a test report.
const sourceProcess = /(?:原帖(?:作者|中|里|提到|说|报告)|发帖者(?:遇到|说|表示|报告|试了|发现|建议)|作者(?:遇到|踩到|踩了|反馈|自述|试了|发现)|帖子(?:里(?:报告|说|提到)|中(?:报告|提到))|(?:选题)?线索来自|(?:独立|本次|我们|样本|本地|现场)复现|复现(?:步骤|过程|结果|得到|时)|(?:本次|这次)(?:实测|验证|测试)|实测(?:结果|对照|样本)|测试(?:回执|样本)|(?:用|拿)[^。！？\n]{0,18}样本(?:验证|复现|实测))/u;
const firstPersonExperience = /(?:我(?:们)?(?:刚|最近|亲测|实测|实操|自己试|测试|复现|也遇到|也踩|踩过|之前也|以前|用过|试了|试过|用了|学会|学到|发现)|我(?:们)?(?:把|拿|用|一开始|后来)[^。！？\n]{0,28}(?:踩坑|测了|试了|试过|复现|发现|才知道)|亲测(?:有效|可用)|本人实测)/u;

/** A local lint, not a writing score or a verifier for claims, tone, or originality. */
export function reviewLifeWriting(draft: LifeEditorial): { issues: WritingIssue[] } {
  const issues: WritingIssue[] = [];
  const add = (path: string, code: WritingIssue['code'], level: WritingIssue['level'], fix: string) => issues.push({ path, code, level, fix });
  const inspectLead = (path: string, value: string) => {
    if (emptyAttentionLead(value)) add(path, 'formulaic_hook', 'error', '删掉空悬念或营销口号，直接写观众正在比较的对象和一处可验证的冲突。');
  };
  const inspectPublic = (path: string, value?: string) => {
    if (!value) return;
    if (firstPersonExperience.test(value)) {
      add(path, 'firstperson_experience', 'error', '不要写成创作者亲历，改成观众可以直接使用的方法。');
    } else if (sourceProcess.test(value)) {
      add(path, 'source_process', 'error', '省略作者经历和核验过程，直接说怎么做、何时适用；出处与回执单独留档。');
    }
  };
  inspectPublic('topic', draft.topic);
  for (const [i, scene] of draft.scenes.entries()) {
    inspectPublic(`scenes[${i}].narration`, scene.narration);
    inspectPublic(`scenes[${i}].headline`, scene.headline);
    inspectPublic(`scenes[${i}].detail`, scene.detail);
    scene.visual?.labels?.forEach((label, j) => inspectPublic(`scenes[${i}].visual.labels[${j}]`, label));
    scene.visual?.panels?.forEach((panel, j) => {
      inspectPublic(`scenes[${i}].visual.panels[${j}].title`, panel.title);
      panel.lines.forEach((line, k) => inspectPublic(`scenes[${i}].visual.panels[${j}].lines[${k}]`, line));
    });
  }
  draft.xhs_cards?.forEach((card, i) => {
    inspectPublic(`xhs_cards[${i}].headline`, card.headline);
    inspectPublic(`xhs_cards[${i}].detail`, card.detail);
    card.items.forEach((item, j) => {
      inspectPublic(`xhs_cards[${i}].items[${j}].label`, item.label);
      inspectPublic(`xhs_cards[${i}].items[${j}].text`, item.text);
    });
  });
  inspectLead('scenes[0].narration', draft.scenes[0]!.narration);
  inspectLead('scenes[0].headline', draft.scenes[0]!.headline);
  if (draft.xhs_cards?.[0]) inspectLead('xhs_cards[0].headline', draft.xhs_cards[0].headline);
  const copyBodies = [draft.copy.douyin.body, draft.copy.xhs.body].map(key);
  if (nearDuplicate(draft.copy.douyin.body, draft.copy.xhs.body)) {
    add('copy.xhs.body', 'copy_near_duplicate', 'error', '两端正文近似复用。保留相同事实与必要背景，分享按工具→痛点→用法，踩坑按问题→办法；抖音精简说明，小红书另写可照做的步骤和验证条件，不为去重删掉前提。');
  }
  for (const [index, platform] of (['douyin', 'xhs'] as const).entries()) {
    const { title, body, topics } = draft.copy[platform];
    const base = `copy.${platform}`;
    inspectPublic(`${base}.title`, title);
    inspectPublic(`${base}.body`, body);
    topics.forEach((tag, i) => inspectPublic(`${base}.topics[${i}]`, tag));
    inspectLead(`${base}.title`, title);
    inspectLead(`${base}.body`, body);
    const last = segments(body).at(-1) ?? '';
    if (emptyAsk.test(last)) add(`${base}.body`, 'engagement_bait', 'suggestion', '去掉与内容无关的互动口令；有必要时，改问观众真的会遇到的选择。');
    const titleKey = key(title);
    if (Array.from(titleKey).length >= 8 && key(audienceFirstLine(body)) === titleKey) {
      add(`${base}.body`, 'repeat_title', 'suggestion', '正文第一句不再念标题，直接补标题没有交代的场景、尺度或例外。');
    }
    const bodyKey = copyBodies[index]!;
    if (Array.from(bodyKey).length >= 28 && draft.scenes.some(scene => key(scene.narration).includes(bodyKey))) {
      add(`${base}.body`, 'pasted_narration', 'error', '正文整段取自旁白。用这个平台的阅读任务重新组织，不是原样搬字幕。');
    }
  }
  const previous = new Set<string>();
  for (const [i, scene] of draft.scenes.entries()) {
    const start = transition.exec(scene.narration)?.[1];
    if (!start) continue;
    if (previous.has(start)) add(`scenes[${i}].narration`, 'repeated_transition', 'suggestion', `多镜以“${start}”起句；用上一镜刚出现的动作、数字或对象直接接话。`);
    previous.add(start);
  }
  const closing = draft.scenes.at(-1)!;
  if (emptyAsk.test(segments(closing.narration).at(-1) ?? '')) {
    add(`scenes[${draft.scenes.length - 1}].narration`, 'engagement_bait', 'error', '结尾停在下一次该做什么，不再加求关注口令。');
  }
  return { issues };
}
