import type { LifeEditorial } from './editorial.ts';

export interface LifeEntryPlan {
  douyin: { opening: string; first_image: string; early_payoff: string };
  xhs: { search_term: string; cover: string; page2_payoff: string };
}

export const attentionKey = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const audienceFirstLine = (text: string): string => text.split(/[。！？!?；;\n]/u, 1)[0] ?? '';

export function emptyAttentionLead(value: string): boolean {
  const lead = value.trim().normalize('NFKC').replace(/^[\p{P}\p{Z}]+/u, '');
  return /^(?:大家好|哈喽大家好|欢迎(?:来到|收看)|今天(?:我们|给大家|要来)聊|一定要看到最后|看到最后你就懂|不看(?:你就|真的)?亏大了|看完颠覆你的认知|建议反复观看|这条视频一定要收藏|\d{2,3}%的人都不知道|别再交智商税了|后悔没早知道|震惊[！!：:]|再不看就晚了)/u.test(lead);
}

/** Require a real early payoff and an independently readable image entry before production.
 * This checks the approved surface copy, not the truth of a quote or predicted retention. */
export function entryPlanProblems(entry: LifeEntryPlan): string[] {
  const { douyin: d, xhs: x } = entry;
  const early = attentionKey(d.early_payoff);
  const open = attentionKey(d.opening);
  const cover = attentionKey(x.cover);
  const page2 = attentionKey(x.page2_payoff);
  return [
    ...(Array.from(open).length > 26 || attentionKey(audienceFirstLine(d.opening)) !== open ? ['抖音开头只写一句短口播（正文最多 26 个字，不计标点）'] : []),
    ...([d.opening, d.early_payoff, x.cover, x.page2_payoff].some(emptyAttentionLead) ? ['两端开头不得用口号、空悬念或拖到末尾兑现'] : []),
    ...([early, page2].some(phrase => /^(?:(?:让你|帮你|轻松|快速|一键|大幅|显著)?(?:提升效率|提高效率|提升工作效率|解决问题|学会技巧|搞定一切)|效果更好|这招真好用|建议收藏|记得点赞)$/u.test(phrase))
      ? ['首屏回报和第二页回报不能只写效率、热度或互动口号，换成一个能指认的用途、动作或判断'] : []),
    ...(Array.from(early).length > 18 ? ['抖音首个具体用途、方法或判断条件最多 18 字，要能放在首屏'] : []),
    ...(open === cover || early === page2 ? ['视频口播、首个回报与图文封面、第二页要分别写'] : []),
    ...(open === early || cover === page2 ? ['前两镜或第二页必须交付新信息，不能重复开头'] : []),
  ];
}

export function entryDraftProblems(entry: LifeEntryPlan, draft: LifeEditorial): string[] {
  const { douyin: d, xhs: x } = entry;
  const cards = draft.xhs_cards ?? [];
  const cover = cards.find(card => card.role === 'cover');
  const page2 = cards.find(card => card.role === 'compare');
  // Repeated stakes beats are legal. Count actual positions, not beat names.
  const earlyScenes = draft.scenes.slice(0, 2);
  const includes = (text: string, excerpt: string) => attentionKey(text).includes(attentionKey(excerpt));
  return [
    ...(attentionKey(audienceFirstLine(draft.scenes[0]?.narration ?? '')) !== attentionKey(d.opening)
      ? ['抖音第一句与选题板 entry.douyin.opening 不一致'] : []),
    ...(!includes(draft.scenes[0]?.headline ?? '', d.early_payoff)
      ? ['抖音首屏标题须直接展示 entry.douyin.early_payoff；不能只把方法留在后面的旁白或说明'] : []),
    ...(!earlyScenes.some(scene => includes(scene.narration, d.early_payoff))
      ? ['抖音须在前两镜说出 entry.douyin.early_payoff，不能拖到例子或结尾'] : []),
    ...(attentionKey(cover?.headline ?? '') !== attentionKey(x.cover)
      ? ['小红书首图标题与 entry.xhs.cover 不一致'] : []),
    ...(!includes(draft.copy.xhs.title, x.search_term)
      ? ['小红书发布标题缺少 entry.xhs.search_term 的自然检索词'] : []),
    ...(!(page2 && [page2.headline, page2.detail, ...page2.items.map(item => item.text)].some(text => includes(text, x.page2_payoff)))
      ? ['小红书第二页没兑现 entry.xhs.page2_payoff 的可用对照'] : []),
  ];
}
