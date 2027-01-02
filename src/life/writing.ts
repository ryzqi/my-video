import { canvasText } from './canvas.ts';
import type { LifeEditorial } from './editorial.ts';
import { audienceFirstLine, emptyAttentionLead } from './attention.ts';

export interface WritingIssue {
  path: string;
  code: 'formulaic_hook' | 'engagement_bait' | 'withheld_answer' | 'empty_example' | 'copy_near_duplicate' | 'copy_intro_echo' | 'pasted_narration' | 'repeat_title' | 'repeated_transition' | 'source_process' | 'firstperson_experience' | 'pointer_only_body' | 'dense_narration' | 'duplicated_screen_message' | 'blanket_opening_claim' | 'filler_throat_clearing' | 'multi_payoff_bloat' | 'opening_too_slow' | 'cover_headline_too_long' | 'title_cover_duplicate' | 'compliance_risk' | 'ai_taste_phrasing' | 'douyin_topic_cap' | 'topic_duplicate';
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
// Match direct offers of a withheld resource, not “不能靠点赞解锁功能” or ordinary product instructions.
const withheldAnswer = /^(?:请|先)?(?:点赞(?:收藏)?|点个赞|关注(?:我|账号)?|一键三连)(?:之后|后|才能|破[零一二三四五六七八九十百千万0-9.,]+|过[零一二三四五六七八九十百千万0-9.,]+)?(?:个赞|赞)?[,， ]*(?:我)?(?:才能|再|就|才|即可|可以)?(?:看|拿|领|解锁|公开|公布|揭晓|放出|发给大家|发)(?:到|取)?(?:完整(?:版)?|具体|详细|后续)?(?:教程|答案|步骤|办法|资料|清单|模板|方法|链接|提示词|参数|配方|工作流|下一集|下集)/u;
// 只识别明确以评论换资料的句子；正常反馈问题、否定这种做法不命中。
const commentGatedResource = /^(?:(?:请|先)?(?:在)?评论区(?:扣|打|回复|留言)[^。！？\n]{0,16}(?:领|获取|解锁|发你|发给你|私信发|私发)[^。！？\n]{0,12}(?:提示词|模板|工作流|资料|教程|步骤|清单|参数|配方|链接)|(?:想要|需要)(?:完整(?:版)?)?(?:提示词|模板|工作流|资料|教程|步骤|清单|参数|配方|链接)的?[,， ]*(?:请|先)?(?:在)?评论区(?:扣|打|回复|留言))/u;
const messageGatedResource = /^(?:请|先)?(?:私信|私聊)(?:我|账号)?[^。！？\n]{0,12}(?:领|获取|解锁)[^。！？\n]{0,8}(?:提示词|模板|工作流|资料|教程|步骤|清单|参数|配方|链接)/u;
// Narrow, whole-cell placeholders. “没识别出文字” is a result; two identical real values can also be useful evidence.
const emptyCell = /^(?:使用前|使用后|处理前|处理后|优化前|优化后|原始状态|最终状态|对比前|对比后|之前|之后|优化效果|效果展示|结果展示|处理结果|优化结果|输入示例|输出示例|示例内容|具体内容|前后对比|效果更好|效果很好|非常方便|提升效率|效率提升|操作完成|步骤[一二三123])$/u;
const onlyPlaceholder = (text: string): boolean => emptyCell.test(key(text));
// A scoped allowance can be legitimate (e.g. "免费版可导出 3 次").
// Match conspicuous unqualified opening promises only, and defer truth to evidence review.
const blanketLead = /^(?:(?:这[个款]工具)?(?:所有(?:文件|照片|图片|设备|格式)(?:都)?支持|(?:一键|轻松)(?:搞定|解决)所有|(?:永久|完全|绝对|全程)免费(?:[！!。。，,\s]|$)|(?:百分之百|100%)准确|再也不会(?:出错|认错|丢字)|(?:保证|确保)(?:涨粉|赚钱|提分)))/u;
const transition = /^(首先|其次|再次|与此同时|值得注意的是|换句话说|由此可见|总而言之)[，、：:\s]/u;
// Whole instructions only: mentioning a picture, or "看视频" as the viewer's
// actual task, is not a dependency. A self-contained body can still refer to a demo.
const pointerOnly = /^(?:(?:具体|详细|完整)?(?:操作)?(?:方法|步骤|教程|做法|过程|说明)(?:都|全)?(?:在|请看|见)(?:视频(?:里|中)?|图[一二三四五12345]?|上图|下图|图片(?:里|中)?)|(?:请|直接)?(?:看视频|看图|见图|看上图|看下图)(?:即可|就行|操作)?|(?:照着|按)(?:视频|图片|上图|下图)(?:里|中)?(?:的)?(?:步骤|方法)?(?:操作|做)(?:即可|就行)?)$/u;

// Reject editorial scaffolding without treating ordinary instructions ("核对识别结果") as a test report.
const sourceProcess = /(?:有(?:网友|人)在(?:论坛|社区|Reddit|Linux\s?DO|X|V2EX)(?:上|里)?(?:发帖|留言)?(?:吐槽|反馈|说自己|分享自己|提到自己)|原帖(?:作者|中|里|提到|说|报告)|发帖者(?:遇到|说|表示|报告|试了|发现|建议)|作者(?:遇到|踩到|踩了|反馈|自述|试了|发现)|帖子(?:里(?:报告|说|提到)|中(?:报告|提到))|(?:选题)?线索来自|(?:独立|本次|我们|样本|本地|现场)复现|复现(?:步骤|过程|结果|得到|时)|(?:本次|这次)(?:实测|验证|测试)|实测(?:结果|对照|样本)|测试(?:回执|样本)|(?:用|拿)[^。！？\n]{0,18}样本(?:验证|复现|实测))/iu;
const firstPersonExperience = /(?:我(?:们)?(?:刚|最近|亲测|实测|实操|自己试|测试|复现|也遇到|也踩|踩过|之前也|以前|用过|试了|试过|用了|学会|学到|发现)|我(?:们)?(?:把|拿|用|一开始|后来)[^。！？\n]{0,28}(?:踩坑|测了|试了|试过|复现|发现|才知道)|亲测(?:有效|可用)|本人实测)/u;
// Cut-fluff & single-payoff advisory lints (derived from xiaohongshu-skills script-writing / short-video-production).
const fillerThroatClearing = /(?:接下来(?:我们|大家)?(?:来看|聊聊|说说|讲讲|介绍)|下面(?:给大家|来|我们)?(?:介绍|演示|看看|说说)一下|大家可以看到|需要注意的是|值得一提的是|简单来说就是|说白了就是|众所周知|其实很简单|话不多说|总而言之)/u;
const multiPayoffBloat = /(?:不仅能[^。！？\n]{1,18}还能[^。！？\n]{1,18}(?:甚至|还)(?:能|可以)|顺便还能|除此之外还支持|另外它还支持|同时还具备(?:多种|以下)?|一站式解决所有|全能(?:AI)?神器)/u;
// Douyin compliance, AI-taste & pacing advisory lints (derived from douyin-prohibited-word, huashu-douyin-script & douyin-publisher).
const complianceRisk = /(?:\d+\s*(?:秒|分钟|小时|天|周|个月)(?:内)?(?:缓解|见效|根治|治愈|淡斑|美白|祛痘|涨粉|变现|学会全部|彻底解决)|(?:全网最低|吊打所有|百分之百准确|100%准确|永久免费|保证涨粉|稳赚不赔|包教包会|零风险|绝对有效|唯一能))/u;
const aiTastePhrasing = /(?:在当今时代|随着AI(?:的)?发展|不是[^。！？\n]{1,16}而是[^。！？\n]{1,16}不是|不仅[^。！？\n]{1,16}而且[^。！？\n]{1,16}甚至|显著提升|充分利用|极大改善|具体取决于实际情况|综上所述)/u;

/** A local lint, not a writing score or a verifier for claims, tone, or originality. */
export function reviewLifeWriting(draft: LifeEditorial): { issues: WritingIssue[] } {
  const issues: WritingIssue[] = [];
  const add = (path: string, code: WritingIssue['code'], level: WritingIssue['level'], fix: string) => issues.push({ path, code, level, fix });
  const inspectLead = (path: string, value: string) => {
    if (emptyAttentionLead(value)) add(path, 'formulaic_hook', 'error', '删掉空悬念或营销口号，直接写观众正在比较的对象和一处可验证的冲突。');
    if (blanketLead.test(value.trim().normalize('NFKC'))) {
      add(path, 'blanket_opening_claim', 'suggestion', '检查这条全称承诺有没有证据，或改写成具体设备、输入、费用条件或需要核对的例外。程序不判定真假。');
    }
  };
  const inspectPublic = (path: string, value?: string) => {
    if (!value) return;
    if (segments(value.normalize('NFKC')).some(line => withheldAnswer.test(line) || commentGatedResource.test(line) || messageGatedResource.test(line))) {
      add(path, 'withheld_answer', 'error', '不要用互动换取答案或资料。把完整办法、已有提示词或清单及适用条件放在本期；有延伸问题也不扣住这一步。');
    }
    if (firstPersonExperience.test(value)) {
      add(path, 'firstperson_experience', 'error', '不要写成创作者亲历，改成观众可以直接使用的方法。');
    } else if (sourceProcess.test(value)) {
      add(path, 'source_process', 'error', '省略作者经历和核验过程，直接说怎么做、何时适用；出处与回执单独留档。');
    }
    if (complianceRisk.test(value.normalize('NFKC'))) {
      add(path, 'compliance_risk', 'suggestion', '检测到抖音高危合规表述（绝对化用语、时间+功效承诺或绝对保证）。改写成具体前提下的可核对变化，不得丢掉适用边界。');
    }
    if (aiTastePhrasing.test(value.normalize('NFKC'))) {
      add(path, 'ai_taste_phrasing', 'suggestion', '检测到明显 AI 腔或空泛套话。拆成口语短句，直说具体对象、操作动作与分流条件。');
    }
  };
  inspectPublic('topic', draft.topic);
  for (const [i, scene] of draft.scenes.entries()) {
    inspectPublic(`scenes[${i}].narration`, scene.narration);
    inspectPublic(`scenes[${i}].headline`, scene.headline);
    inspectPublic(`scenes[${i}].detail`, scene.detail);
    const spoken = segments(scene.narration);
    if (spoken.some(line => Array.from(key(line)).length > 72)) {
      add(`scenes[${i}].narration`, 'dense_narration', 'suggestion',
        '这句包含超过 72 个正文字符。回读一次，按动作或条件拆句；保留必要前提，不机械截断产品名或缩短事实。此提示不估算配音时长，也不阻断制作。');
    }
    // Headline payoff and captions may deliberately reinforce a short phrase.
    // Surface only a repeated full detail sentence, not common nouns or facts.
    const repeatedDetail = segments(scene.detail ?? '').map(key).some(line =>
      Array.from(line).length >= 16 && spoken.some(sentence => key(sentence) === line));
    if (repeatedDetail) {
      add(`scenes[${i}].detail`, 'duplicated_screen_message', 'suggestion',
        '说明区和口播复读了一整句。把说明改成要指认的入口、差异或短标签，口播保留原因和做法；无声观看仍要看懂。');
    }
    if (scene.visual?.canvas) canvasText(scene.visual.canvas).forEach((text,j) => inspectPublic(`scenes[${i}].visual.canvas.text[${j}]`,text));
    scene.visual?.labels?.forEach((label, j) => inspectPublic(`scenes[${i}].visual.labels[${j}]`, label));
    if (scene.beat === 'example' && scene.visual?.layout === 'compare') {
      // Only reject an explicitly empty side. Equal results under two named conditions
      // are valid, and other layouts can teach the comparison across successive states.
      const visual = scene.visual;
      if (visual.panels) {
        visual.panels.forEach((panel, j) => {
          const words = [panel.title, ...panel.lines, visual.labels?.[j] ?? ''].filter(Boolean);
          // A verified local crop can itself be the evidence; its pixels are not text lint's job.
          const hasCrop = 'image_sha256' in panel && typeof panel.image_sha256 === 'string' && /^[a-f0-9]{64}$/u.test(panel.image_sha256);
          if (!hasCrop && words.every(onlyPlaceholder)) add(`scenes[${i}].visual.panels[${j}]`, 'empty_example', 'error',
            '对照的一侧只有“处理前／结果展示”一类占位字；放进能核对的一行内容、一个条件或一个值。');
        });
      } else if (visual.labels?.every(onlyPlaceholder)) {
        add(`scenes[${i}].visual.labels`, 'empty_example', 'error',
          '例子两侧仅有前后标签，画面没说在比什么。把双方标签换成实际值或条件，或在面板里展示对应内容。');
      }
    }
    if (fillerThroatClearing.test(scene.narration)) {
      add(`scenes[${i}].narration`, 'filler_throat_clearing', 'suggestion',
        '检测到报幕或过渡废话（如「接下来/下面介绍/需要注意的是」）。直接删掉垫词，用动作、对象或结果开口。');
    }
    if (multiPayoffBloat.test(scene.narration)) {
      add(`scenes[${i}].narration`, 'multi_payoff_bloat', 'suggestion',
        '一期兑现一个具体收益。删无关功能，保留完成任务必要的分岔、条件、费用和失败处理。');
    }
    scene.visual?.panels?.forEach((panel, j) => {
      inspectPublic(`scenes[${i}].visual.panels[${j}].title`, panel.title);
      panel.lines.forEach((line, k) => inspectPublic(`scenes[${i}].visual.panels[${j}].lines[${k}]`, line));
    });
  }
  draft.xhs_cards?.forEach((card, i) => {
    inspectPublic(`xhs_cards[${i}].headline`, card.headline);
    inspectPublic(`xhs_cards[${i}].detail`, card.detail);
    card.items.forEach((item, j) => {
      if ((card.role === 'compare' || card.role === 'example') && onlyPlaceholder(item.label) && onlyPlaceholder(item.text)) {
        add(`xhs_cards[${i}].items[${j}]`, 'empty_example', 'error',
          '标签和说明都是占位字。写出这个选项的具体条件、动作或结果，让这一页能独立使用。');
      }
      inspectPublic(`xhs_cards[${i}].items[${j}].label`, item.label);
      inspectPublic(`xhs_cards[${i}].items[${j}].text`, item.text);
    });
  });
  inspectLead('scenes[0].narration', draft.scenes[0]!.narration);
  inspectLead('scenes[0].headline', draft.scenes[0]!.headline);
  if (Array.from(key(audienceFirstLine(draft.scenes[0]!.narration))).length > 26) {
    add('scenes[0].narration', 'opening_too_slow', 'suggestion',
      '首镜第一句超过本项目 26 个正文字符的提醒值。优先压成 12–24 字，交代对象与用途或症状；实际时长以正式音频为准，不能从字数推断留存。');
  }
  if (Array.from(key(draft.scenes[0]!.headline)).length > 14) {
    add('scenes[0].headline', 'cover_headline_too_long', 'suggestion',
      '抖音首屏/封面主标超过本项目 14 字提醒值。优先压到 6–12 字，再看实际缩略图中对象、用途与文字是否清楚。');
  }
  if (draft.xhs_cards?.[0]) {
    inspectLead('xhs_cards[0].headline', draft.xhs_cards[0].headline);
    if (Array.from(key(draft.xhs_cards[0].headline)).length > 14) {
      add('xhs_cards[0].headline', 'cover_headline_too_long', 'suggestion',
        '小红书首图主标超过 14 个正文字符。建议压到 6–12 字极短强钩子，把细节留给发布标题和第 2 页。');
    }
    if (key(draft.xhs_cards[0].headline) === key(draft.copy.xhs.title)) {
      add('copy.xhs.title', 'title_cover_duplicate', 'suggestion',
        '小红书发布标题与首图主标完全相同。建议首图打极短视觉冲击，标题补全场景与自然检索词，形成互补。');
    }
  }
  const copyBodies = [draft.copy.douyin.body, draft.copy.xhs.body].map(key);
  if (nearDuplicate(draft.copy.douyin.body, draft.copy.xhs.body)) {
    add('copy.xhs.body', 'copy_near_duplicate', 'error', '两端正文近似复用。保留相同事实与必要背景，分享按工具→痛点→用法，踩坑按问题→办法；抖音精简说明，小红书另写可照做的步骤和验证条件，不为去重删掉前提。');
  } else {
    // Shared names, individual facts and board search terms are expected. Two copied
    // sentences followed by different material are still a recycled introduction.
    const intro = (body: string) => segments(body).slice(0, 2).map(key);
    const dy = intro(draft.copy.douyin.body), xhs = intro(draft.copy.xhs.body);
    if (dy.length === 2 && xhs.length === 2 && dy[0] === xhs[0] && dy[1] === xhs[1]
      && Array.from(dy.join('')).length >= 26) {
      add('copy.xhs.body', 'copy_intro_echo', 'error', '两端连续照搬了同两句开场。共享工具名和事实没问题；抖音写眼前的症状或操作，小红书写可回查的入口、条件或检查点。');
    }
  }
  for (const [index, platform] of (['douyin', 'xhs'] as const).entries()) {
    const { title, body, topics } = draft.copy[platform];
    const base = `copy.${platform}`;
    inspectPublic(`${base}.title`, title);
    inspectPublic(`${base}.body`, body);
    topics.forEach((tag, i) => inspectPublic(`${base}.topics[${i}]`, tag));
    inspectLead(`${base}.title`, title);
    inspectLead(`${base}.body`, body);
    const bodySegments = segments(body.normalize('NFKC'));
    if (bodySegments.length && bodySegments.every(line => pointerOnly.test(key(line)))) {
      add(`${base}.body`, 'pointer_only_body', 'error',
        '正文只有“看视频／按图操作”。补上工具或症状、第一步和关键条件，让读者不看配图也能知道怎么开始；可保留演示指引，但不能拿它替代说明。');
    }
    const last = segments(body).at(-1) ?? '';
    if (emptyAsk.test(last)) add(`${base}.body`, 'engagement_bait', 'suggestion', '去掉与内容无关的互动口令；有必要时，改问观众真的会遇到的选择。');
    const titleKey = key(title);
    if (Array.from(titleKey).length >= 8 && key(audienceFirstLine(body)) === titleKey) {
      add(`${base}.body`, 'repeat_title', 'suggestion', '正文第一句不再念标题，直接补标题没有交代的场景、尺度或例外。');
    }
    const bodyKey = copyBodies[index]!;
    if (fillerThroatClearing.test(body)) {
      add(`${base}.body`, 'filler_throat_clearing', 'suggestion',
        '正文包含报幕或过渡废话。直接删掉垫词，第一行就给场景、动作或结论。');
    }
    if (multiPayoffBloat.test(body)) {
      add(`${base}.body`, 'multi_payoff_bloat', 'suggestion',
        '正文出现多卖点堆砌。聚焦同一具体收益，删无关功能，保留必要条件和失败处理。');
    }
    if (Array.from(bodyKey).length >= 28 && draft.scenes.some(scene => key(scene.narration).includes(bodyKey))) {
      add(`${base}.body`, 'pasted_narration', 'error', '正文整段取自旁白。用这个平台的阅读任务重新组织，不是原样搬字幕。');
    }
    if (platform === 'douyin' && topics.length > 5) {
      add(`${base}.topics`, 'douyin_topic_cap', 'suggestion', '话题超过本项目 5 个的精简上限。只保留相关且不重复的工具、任务或场景词；这是项目约定，发布时仍按实际页面限制。');
    }
    const seenTopics = new Set<string>();
    for (const [ti, tag] of topics.entries()) {
      const tk = key(tag);
      if (tk && seenTopics.has(tk)) {
        add(`${base}.topics[${ti}]`, 'topic_duplicate', 'suggestion', `话题「${tag}」重复，替换成更精准的搜索长尾词或直接删除。`);
      }
      seenTopics.add(tk);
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
