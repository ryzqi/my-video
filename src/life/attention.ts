import type { LifeEditorial } from './editorial.ts';

export interface LifeEntryPlan {
  douyin: { opening: string; first_image: string; early_payoff: string };
  xhs: { search_term: string; cover: string; page2_payoff: string };
}

export const attentionKey = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const audienceFirstLine = (text: string): string => text.split(/[。！？!?；;\n]/u, 1)[0] ?? '';

export function emptyAttentionLead(value: string): boolean {
  const lead = value.trim().normalize('NFKC').replace(/^[\p{P}\p{Z}]+/u, '');
  // “还在后期逐字改字幕？” is specific; asking a question or naming an AI tool is not itself a defect.
  if (/^(?:(?:今天|这期)(?:给(?:你们?|大家)|来给大家)(?:分享|推荐|安利)(?:一[个款])?(?:宝藏|超强|超好用|超实用|超火|绝了的)(?:的)?(?:AI)?(?:工具|神器|软件|插件|网站)|(?:这个|这款)(?:AI)?(?:工具|神器|软件)(?:太强了|也太强了|真的绝了|直接封神|效率直接起飞)|(?:一个视频|这条视频)(?:彻底)?(?:颠覆|刷新)你(?:的)?认知)/iu.test(lead)) return true;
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

/** These IDs describe the job of a hook, not words to insert. Public copy is written
 * from checked facts; a recommendation alone is not evidence of a lens actually used. */
export const DOUYIN_HOOK_LENSES = ['tool-in-use', 'one-move', 'two-conditions', 'symptom-remedy', 'same-input', 'stop-rule'] as const;
export const XHS_HOOK_LENSES = ['pocket-steps', 'decision-table', 'result-check', 'repair-card', 'input-pair'] as const;
export type LifeHookPair = { douyin: typeof DOUYIN_HOOK_LENSES[number]; xhs: typeof XHS_HOOK_LENSES[number] };
type HookMode = 'share' | 'pitfall';
type HookTopic = {
  format: string;
  practice: { subject: string; community?: { kind: 'discovery' | 'pitfall' }; test?: {input: string; before: string; after: string} };
  entry: LifeEntryPlan;
  depth: { explanation: { proof_kind: string; discriminator: string } };
  angle: { moment: string; tension: string; reveal: string; first_frame: string };
  solution: { first_step: string; fit: string; limit: string; fallback: string };
  decision: { hinge: string; model: string; options: { when: string; action: string; outcome: string }[] };
};
type HookBrief<Id extends string> = {
  id: Id; ask: string; anchors: string[]; payoff: string; skill: string;
};
type Candidate<Id extends string> = HookBrief<Id> & { fit: number };

/** A handoff from the selected board, not generated public copy. Keeping the field
 * paths beside their values lets an editor distinguish a source fact from an
 * instruction, and stops an attractive hook becoming an unrelated feature tour. */
function writingBrief(topic: HookTopic, mode: HookMode) {
  const anchor = (field: string, text: string) => ({field, text});
  const {practice, angle, solution, depth, entry, decision} = topic;
  return {
    purpose: '围绕同一任务分别写口播、抖音正文、五页图文和小红书笔记。死磕前3秒与标题封面，一期只打一个爽点、狠删废话；用下面的材料核对事实，公开稿另写。',
    single_payoff: {
      rule: '一期只讲一个爽点：锁死「具体对象 + 痛点卡点 + 1 个立竿见影的爽点结果」。凡是不服务于这个爽点的第二个功能、背景故事或次要选项一律砍掉。',
      anchors: [anchor('practice.subject', practice.subject), anchor('angle.tension', angle.tension), anchor('angle.reveal', angle.reveal)],
    },
    first_3s_gate: {
      rule: '前3秒决定80%留存：首镜第一句控在 12–24 字（约 2–3.5 秒），必须做到「0.0s 视觉冲突/结果反差 + 0–3s 零铺垫痛点/反差首句」。写稿前先拟 3 版不同角度开头（痛点叫停 / 结果反差 / 动作直给）赛马，只留最狠 1 版。',
      references: [
        '.pi/reference-library/xiaohongshu-skills/skills/short-video-production/SKILL.md',
        '.pi/reference-library/xiaohongshu-skills/skills/script-writing/SKILL.md',
        '.pi/reference-library/douyin-skills/skills/douyin-hook-and-pacing/SKILL.md',
      ],
      anchors: [anchor('entry.douyin.opening', entry.douyin.opening), anchor('angle.first_frame', angle.first_frame), anchor('entry.douyin.early_payoff', entry.douyin.early_payoff)],
    },
    title_cover_gate: {
      rule: '标题占50%点击、封面占80%点击：先拟 5 个不同框架的候选标题（痛点叫停 / 具体结果 / 反差疑问 / 精准检索 / 数字步骤）赛马，小红书 ≤20 字且前 12 字露爽点；封面大字压到 6–12 字（建议 ≤14 字），与标题错位互补绝不复读，并在缩略图宽度下做 0.5 秒可读测试。',
      references: [
        '.pi/reference-library/xiaohongshu-skills/skills/title-writing/SKILL.md',
        '.pi/reference-library/xiaohongshu-skills/skills/cover-design/SKILL.md',
        '.pi/reference-library/xiaohongshu-skills/skills/graphic-content-creation/SKILL.md',
        '.pi/reference-library/xiaohongshu-skills/skills/copywriting-and-hashtags/SKILL.md',
      ],
      anchors: [anchor('entry.xhs.search_term', entry.xhs.search_term), anchor('entry.xhs.cover', entry.xhs.cover), anchor('entry.douyin.early_payoff', entry.douyin.early_payoff)],
    },
    promise: {
      subject: anchor('practice.subject', practice.subject),
      moment: anchor('angle.moment', angle.moment),
      friction: anchor('angle.tension', angle.tension),
      useful_change: anchor('angle.reveal', angle.reveal),
      fits: anchor('solution.fit', solution.fit),
      limit: anchor('solution.limit', solution.limit),
    },
    // These are questions about a single task, never generated example results.
    edit_pass: {
      opening: {
        job: '先写观众能认出来的那件东西。分享首句仍点名工具和白话用途；踩坑先亮症状，紧接动作。不认识工具也该能听懂。',
        anchors: [anchor('angle.moment', angle.moment), anchor('angle.first_frame', angle.first_frame),
          anchor('entry.douyin.early_payoff', entry.douyin.early_payoff)],
      },
      middle: {
        job: '沿用开场的那个对象。画面只突出会改变选择的那行，口播解释为什么；给操作后的核对点，不复读画面。',
        anchors: [anchor('decision.hinge', decision.hinge), anchor('depth.explanation.discriminator', depth.explanation.discriminator)],
      },
      save: {
        job: '小红书留下可回查的入口和一个容易做错的判断；第 4 页例子不要另换任务。两端都交付完整办法，不以收藏、评论解锁。',
        anchors: [anchor('solution.first_step', solution.first_step), anchor('solution.limit', solution.limit), anchor('solution.fallback', solution.fallback)],
      },
      humanizer: {
        references: ['.pi/reference-library/humanizer/SKILL.md', `.pi/reference-library/${humanizer}/SKILL.md`],
        job: '初稿写好后，分别读口播、抖音正文、五页图文和小红书笔记。删掉空铺垫、假对比和重复总结。拗口的段落按眼前的动作重讲，回读并对照原稿核准事实、条件和确定程度。',
      },
      cut_fluff: {
        references: [
          '.pi/reference-library/xiaohongshu-skills/skills/script-writing/SKILL.md',
          '.pi/reference-library/xiaohongshu-skills/skills/short-video-production/SKILL.md',
        ],
        job: '狠砍初稿 30%–50% 废话：删掉报幕垫词（接下来/下面介绍/需要注意的是）、空形容词、多卖点堆砌与音画复读；合并无增量镜头，默认收紧到 4–6 镜、总口播 160–280 字的高完播黄金节奏。',
      },
      xiaohongshu_skills: {
        references: [
          '.pi/reference-library/xiaohongshu-skills/SKILL.md',
          '.pi/reference-library/xiaohongshu-skills/skills/title-writing/SKILL.md',
          '.pi/reference-library/xiaohongshu-skills/skills/cover-design/SKILL.md',
          '.pi/reference-library/xiaohongshu-skills/skills/graphic-content-creation/SKILL.md',
          '.pi/reference-library/xiaohongshu-skills/skills/copywriting-and-hashtags/SKILL.md',
        ],
        job: '套用小红书高点击标题/封面/滑屏流/搜索标签分层结构，严格过滤上游假人设口头禅、扣答案互动口令和无依据承诺。',
      },
      douyin_skills: {
        references: [
          '.pi/reference-library/douyin-skills/SKILL.md',
          '.pi/reference-library/douyin-skills/skills/douyin-hook-and-pacing/SKILL.md',
          '.pi/reference-library/douyin-skills/skills/douyin-seo-and-hashtags/SKILL.md',
          '.pi/reference-library/douyin-skills/skills/douyin-publishing-checklist/SKILL.md',
        ],
        job: '按抖音完播率优先逻辑编排 0.0s 视觉钩子×12–24 字口播双钩、4–6 镜节奏（160–280 字）、看后搜埋词与话题硬上限 ≤5，严禁无关泛词或热点蹭流。',
      },
      compliance_gate: {
        references: [
          '.pi/reference-library/douyin-skills/skills/douyin-compliance-gate/SKILL.md',
        ],
        job: '排查绝对化用语、时间+功效高危承诺、跨界功效词与 6 大 AI 腔句式；英文敏感词须带单词边界避免误判，改写后不得丢失原有事实条件与确定程度。',
      },
    },
    speech: [
      {job: mode === 'share' ? '点名工具和白话用途' : '点名具体症状',
        anchors: [anchor('entry.douyin.opening', entry.douyin.opening)],
        visual_job: '给出句中那个对象，不再把整句旁白铺成大字。'},
      {job: '在前两镜兑现一个可用回报',
        anchors: [anchor('entry.douyin.early_payoff', entry.douyin.early_payoff), anchor('solution.first_step', solution.first_step)],
        visual_job: '让焦点落到操作对象或发生改变的位置；一个动作只配一个结果。'},
      {job: '回答为什么这样做，并用同一个任务解释',
        anchors: [anchor('decision.hinge', decision.hinge), anchor('depth.explanation.discriminator', depth.explanation.discriminator)],
        visual_job: '展示能核对的那一处，口播补判断理由；不用更多功能转移注意力。'},
      {job: '给出停止条件和下一步',
        anchors: [anchor('solution.limit', solution.limit), anchor('solution.fallback', solution.fallback)],
        visual_job: '保留一个检查点，不以关注口令、下集预告或重复总结收尾。'},
    ],
    platform_differentiation: {
      douyin: '9:16 竖屏 4–6 镜（160–280 字），完播率优先，描述 ≤100–200 字，话题硬上限 ≤5 个且强相关。',
      xhs: '5 张独立 3:4 图文逐页给增量，点击率+收藏率优先，封面 6–12 字与 ≤20 字标题互补，正文短段清单体自然埋检索词。',
    },
    douyin_post: {
      job: '短而自足：脱离视频，也知道工具或症状、第一步和关键限制；不是字幕摘录。话题控制在 3–5 个（硬上限 5）。',
      anchors: [anchor('practice.subject', practice.subject), anchor('angle.tension', angle.tension),
        anchor('solution.first_step', solution.first_step), anchor('solution.limit', solution.limit)],
    },
    xhs_note: {
      job: '按真实操作顺序写成可回查的说明；一段一个动作或条件，不为凑长度复述视频。',
      search_term: entry.xhs.search_term,
      page2_payoff: entry.xhs.page2_payoff,
      steps_start_at: anchor('solution.first_step', solution.first_step),
      branches: decision.options.map((option, i) => ({field: `decision.options[${i}]`, ...option})),
      result_check: anchor('depth.explanation.discriminator', depth.explanation.discriminator),
      fallback: anchor('solution.fallback', solution.fallback),
    },
    evidence_boundary: {
      proof_kind: depth.explanation.proof_kind,
      rule: '这些字段来自选题板，仍须对照原帖与官方条件；未本机测试不得称亲测，对照不自动证明因果。',
    },
  };
}
const studio = 'video-agent-skills/skills/studio-script';
const humanizer = 'humanizer-zh/skills/humanizer-zh';
const diagram = 'baoyu-skills/skills/baoyu-diagram';
const search = 'marketingskills/skills/content-strategy';
const byLens = <Id extends string>(id: Id, fit: number, ask: string, anchors: string[], payoff: string, skill: string): Candidate<Id> =>
  ({id, fit, ask, anchors, payoff, skill});

function rankLenses<Id extends string>(choices: Candidate<Id>[], previous: (string | undefined)[]): HookBrief<Id>[] {
  // Newest first. Stay inside the feasible pool: no comparison is invented for novelty.
  const score = ({id, fit}: Candidate<Id>) => fit - previous.slice(0, 3).reduce((penalty, item, i) =>
    penalty + (item === id ? [5, 2, 1][i]! : 0), 0);
  return [...choices].sort((a, b) => score(b) - score(a))
    .map(({id, ask, anchors, payoff, skill}) => ({id, ask, anchors, payoff, skill}));
}

/** Board → two distinct writing options per surface. No model, file reads or external
 * calls. These are questions and internal fact anchors, never ready-to-post claims. */
export function planLifeHooks(topic: HookTopic, recent: readonly {douyin?: string; xhs?: string}[] = [], peerMode?: HookMode) {
  const {angle: a, decision, depth: {explanation}, entry, format, practice, solution: s} = topic;
  // For a peer-derived item only, the editor may supply its actual intent. Do not
  // infer an original author's life story, or turn a share into a pitfall for variety.
  const mode: HookMode = practice.community ? (practice.community.kind === 'pitfall' ? 'pitfall' : 'share') :
    peerMode ?? (/认错|乱码|错位|报错|卡住|失效|打不开|丢字|漏掉|对不上|不一致/u.test(entry.douyin.opening) ? 'pitfall' : 'share');
  const compare = explanation.proof_kind === 'recorded-contrast';
  // A documented contrast between two different jobs does not imply a before/after
  // on the same input. A real paired sample can be reported in a public source; a
  // local test receipt is neither required nor sufficient for any causal claim.
  const heldInput = compare && (Boolean(practice.test?.input && practice.test.before && practice.test.after)
    || /(?:同一(?:份|张|行|条|段|组|个|页|批)|同样的|相同的)(?:[^。！？；]{0,12})(?:输入|样本|原图|原件|文字|通知|文件|文本|表格|照片|图片|记录|数据|字幕|录音|材料|视频|片段|任务)|同一输入/u
      .test(decision.model + '。' + explanation.discriminator));
  const dy: Candidate<LifeHookPair['douyin']>[] = [];
  const xhs: Candidate<LifeHookPair['xhs']>[] = [];
  if (mode === 'share') {
    dy.push(byLens('tool-in-use', format === 'scenario' ? 10 : 8, '工具把哪件东西变成了能直接用的什么？首句点名工具和产物，第二句说明少做哪件事。',
      [practice.subject, a.reveal, a.tension], entry.douyin.early_payoff, studio),
      byLens('one-move', format === 'demo' || format === 'checklist' ? 10 : 7, '哪一个动作最能说明工具的用途？工具名和用途先到，画面做一次动作，紧接给适用场景。',
        [practice.subject, s.first_step, a.moment], entry.douyin.early_payoff, studio));
    xhs.push(byLens('pocket-steps', ['demo', 'checklist'].includes(format) ? 10 : 8, '下次遇到这个任务，读者要查哪个入口？首图写工具和用途，第二页给能照做的入口与条件。',
      [entry.xhs.search_term, practice.subject, s.first_step], entry.xhs.page2_payoff, search));
  } else {
    dy.push(byLens('symptom-remedy', format === 'scenario' ? 10 : 9, '观众会在哪儿看见哪一个错？先说症状，下一句给第一步；只有证据支持才断言根因。',
      [a.moment, a.tension, s.first_step], entry.douyin.early_payoff, studio),
      byLens('stop-rule', explanation.proof_kind === 'documented-rule' ? 10 : 7, '出现什么症状就该停下、换一条路？先点坑，再说可核对的界限和替代动作。',
        [a.tension, s.limit, s.fallback], entry.douyin.early_payoff, humanizer));
    xhs.push(byLens('repair-card', 9, '图文能否当一次故障排查卡？首图写症状，第二页给第一步和修好后看哪里。',
      [entry.xhs.search_term, a.tension, s.first_step], entry.xhs.page2_payoff, search));
    if (heldInput) dy.push(byLens('same-input', 11, '同一份内容在哪个条件下出了错？让观众指出一个差别，紧接给可用办法。没有实测，不说亲测。',
      [a.tension, explanation.discriminator, s.first_step], entry.douyin.early_payoff, studio));
  }
  // Do not convert a hypothetical or an observed association to before/after proof.
  if (compare) xhs.push(byLens('input-pair', 11, '哪两项结果值得并排留存？第二页标出各自输入与条件；输入不同时只作对照，不冒充前后测试。',
    [entry.xhs.search_term, explanation.discriminator, a.reveal], entry.xhs.page2_payoff, diagram));
  if (decision.options.length === 2 && attentionKey(decision.options[0]!.action) !== attentionKey(decision.options[1]!.action)) {
    const options = decision.options.map(o => o.when + ' → ' + o.action);
    dy.push(byLens('two-conditions', ['calculation', 'diagram'].includes(format) ? 11 : 7,
      mode === 'share' ? '工具有哪两种正确用法？点清工具和任务，再用一个条件分流，两条路不混讲。' :
        '同一个症状什么条件下要换处理办法？先点坑，随即给两种条件各自的第一步。',
      [practice.subject, decision.hinge, ...options], entry.douyin.early_payoff, studio));
    xhs.push(byLens('decision-table', ['calculation', 'diagram'].includes(format) ? 12 : 7,
      '这张图截下来能做哪一次选择？标题用任务词，第二页并排列两种条件及对应动作，不做排名。',
      [entry.xhs.search_term, ...options], entry.xhs.page2_payoff, diagram));
  }
  xhs.push(byLens('result-check', 7, '读者操作后如何确认没弄错？首图交代本期用途或症状，第二页给一个具体检查点，再给不适用条件。',
    [entry.xhs.search_term, explanation.discriminator, s.limit], entry.xhs.page2_payoff, humanizer));
  const video = rankLenses(dy, recent.map(r => r.douyin)), note = rankLenses(xhs, recent.map(r => r.xhs));
  return {mode, writing_brief: writingBrief(topic, mode), douyin: video.slice(0, 2), xhs: note.slice(0, 2),
    eligible: {douyin: video.map(v => v.id), xhs: note.map(v => v.id)}};
}
