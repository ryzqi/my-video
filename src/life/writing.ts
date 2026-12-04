import type { LifeEditorial } from './editorial.ts';

export interface WritingIssue {
  path: string;
  code: 'formulaic_hook' | 'engagement_bait' | 'copy_near_duplicate' | 'pasted_narration' | 'repeat_title' | 'repeated_transition';
  level: 'error' | 'suggestion';
  fix: string;
}

const key = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const firstSentence = (text: string): string => text.split(/[。！？!?；;\n]/u, 1)[0] ?? '';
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

const cannedLead = /^(?:一定要看到最后|看到最后你就懂|不看(?:你就|真的)?亏大了|看完颠覆你的认知|建议反复观看|这条视频一定要收藏|\d{2,3}[%％]的人都不知道|别再交智商税了|后悔没早知道)/u;
const emptyAsk = /^(?:(?:记得|赶紧|麻烦|别忘了)?(?:点赞(?:并?关注)?|关注我|点个赞|点个关注|一键三连|转发给(?:需要的)?朋友)(?:一下|哦|吧|呀)?|评论区(?:扣|打|回复)[一二三四五六七八九十0-9]+)[。！!\s]*$/u;
const transition = /^(首先|其次|再次|与此同时|值得注意的是|换句话说|由此可见|总而言之)[，、：:\s]/u;

/** A local lint, not a writing score or a verifier for claims, tone, or originality. */
export function reviewLifeWriting(draft: LifeEditorial): { issues: WritingIssue[] } {
  const issues: WritingIssue[] = [];
  const add = (path: string, code: WritingIssue['code'], level: WritingIssue['level'], fix: string) => issues.push({ path, code, level, fix });
  const inspectLead = (path: string, value: string) => {
    const lead = value.trim().normalize('NFKC').replace(/^[\p{P}\p{Z}]+/u, '');
    if (cannedLead.test(lead)) add(path, 'formulaic_hook', 'error', '删掉空悬念或营销口号，直接写观众正在比较的对象和一处可验证的冲突。');
  };
  inspectLead('scenes[0].narration', draft.scenes[0]!.narration);
  const copyBodies = [draft.copy.douyin.body, draft.copy.xhs.body].map(key);
  if (nearDuplicate(draft.copy.douyin.body, draft.copy.xhs.body)) {
    add('copy.xhs.body', 'copy_near_duplicate', 'error', '两端正文近似复用。保留同一个事实结论，抖音说明为什么值得看；小红书另写可在现场照做的步骤或判断条件。');
  }
  for (const [index, platform] of (['douyin', 'xhs'] as const).entries()) {
    const { title, body } = draft.copy[platform];
    const base = `copy.${platform}`;
    inspectLead(`${base}.title`, title);
    inspectLead(`${base}.body`, body);
    const last = segments(body).at(-1) ?? '';
    if (emptyAsk.test(last)) add(`${base}.body`, 'engagement_bait', 'suggestion', '去掉与内容无关的互动口令；有必要时，改问观众真的会遇到的选择。');
    const titleKey = key(title);
    if (Array.from(titleKey).length >= 8 && key(firstSentence(body)) === titleKey) {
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
