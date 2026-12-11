/** Read-only catalog. Access and freshness are decided at collection time, not presumed. */
import { LIFE_TOPIC_BOARD_VERSION } from './selection.ts';
import { COMMUNITY_PLATFORMS } from './community.ts';
import { PRACTICE_CATEGORIES, PRACTICE_ROUTES } from './practice.ts';

export const LIFE_TOPIC_SOURCES = {
  board_version: LIFE_TOPIC_BOARD_VERSION,
  positioning: '普通人的 AI 实操：从近期公开原帖提炼 AI 工具、Skill 和开源项目的实用方法，先解决问题，再介绍产品。',
  scope: '只从公开社交平台和技术论坛找题；不读取个人经历、私有素材、账号或聊天记录。先查近 14 日公开原帖。',
  order: PRACTICE_ROUTES,
  categories: PRACTICE_CATEGORIES,
  community: {
    platforms: COMMUNITY_PLATFORMS,
    window_days: 14,
    search_passes: [
      { kind: 'discovery', queries: ['任务名 + new / release / now supports', '日常输入或成品 + 新工具 / 开源 / Skill'],
        extract: ['谁原来要做什么', '新能力具体省掉哪一步', '是否比已有免费或自带办法更合适'] },
      { kind: 'technique', queries: ['任务名 + workflow / shortcut / tip', '输入到输出 + 技巧 / 批量 / 模板'],
        extract: ['一个能直接照做的动作', '结果是否能一眼看懂', '同一方法在哪种条件下不值得用'] },
      { kind: 'pitfall', queries: ['任务名 + not working / wrong / workaround', '工具名 + 当前版本 + 失败 / 格式乱 / 解决'],
        extract: ['预期和实际差在哪', '触发条件而非泛泛抱怨', '修正步骤或诚实的替代办法'] },
    ],
    sampling: '先用任务词扫合适切口，再打开候选原文；不强制三个切口或每个平台都有结果。一条可读近期原帖即可入围，已有多个候选则先比较可用回报与展示条件，不拿补充链接数量代替选题质量。',
    source_cautions: ['列表、榜单只用来发现原帖，不能把最后回复日期当原发日期',
      '作者自荐可提供新工具线索，不自动算独立用户验证；把自荐关系和未知项记在内部',
      '评论中的追问可帮助解释边界，不凭点赞或单条回复声称普遍需求',
      '同工具可做不同任务；同原帖同任务同判断条件不能仅换标题重复出片'],
    ideas: ['新工具或更新解决了原本费事的任务', '现有工具有一招好用的具体技巧', '已有软件存在意外踩坑，需要判断、修正或替代'],
    research: '默认搜近 14 日公开原帖；打开原文记录作者、条件、报告结果和时间。一条可读原帖即可作为选题依据，不要求本机复现、独立中文需求或第二条同题内容。区分原帖报告、官方说明与可选本机测试；未测试不称亲测。',
    feeds: [
      { platform:'x', entry:'https://help.x.com/en/using-x/x-advanced-search', query:'site:x.com 任务名 + "I tried" / "not working" / "workaround"，再按实际日期和原帖核对' },
      { platform:'reddit', entry:'https://support.reddithelp.com/hc/en-us/articles/19696541895316-Available-search-features', query:'在贴合任务的 subreddit 搜 "I tried"、"expected"、"how I fixed"，按 New/日期筛选，定位 r/…/comments/…' },
      { platform:'github', entry:'https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests', query:'官方仓库 Issues / Discussions，created 或 updated 筛线索（updated 不刷新原发日期），核 Reproduction 与版本' },
      { platform:'hacker-news', entry:'https://news.ycombinator.com/', query:'按任务搜有原作者实测的 Ask HN / Show HN，再开 item?id= 原帖' },
      { platform:'v2ex', entry:'https://www.v2ex.com/', query:'任务词 + 踩坑 / 失败 / 实测 / 解决，核 /t/ 原帖' },
      { platform:'linux-do', entry:'https://linux.do/', query:'任务词 + 配置 / 版本 / 踩坑，限公开可读的 /t/ 原帖' },
    ],
  },
  routes: [
    { role: 'audience_case', market: 'zh', sources: ['抖音、小红书公开原问；B站、知乎的原问题'],
      use: '这是可选的补充信号，可记录时间、任务与代价；自己的帖子、转载和产品宣传不得冒充独立来源，也不作为入围必需证据。' },
    { role: 'reported_case', market: 'zh', sources: ['署名记者的原创直接采访，或可定位的独立访谈'],
      use: '这是可选的补充信号，原文可查时才记录；不把 AI 产品荐文当亲历，也不要求它作为入围条件。' },
    { role: 'audience_intent', market: 'zh', sources: ['抖音、小红书、百度实际检索记录'],
      use: '这是可选的排序线索，记时间、语种、自然任务词和具体结果；不填写工具网站估计的绝对流量，也不作为入围条件。' },
    { role: 'fact_only', market: 'global', sources: ['项目 Releases/说明、LICENSE、官方 Skill 兼容入口、费用与隐私原页', 'https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests'],
      use: '核对版本、系统、授权、费用、登录与数据去向；官方说明用于确认适用条件，不把原帖报告升级为本机实测。' },
    { role: 'discovery', market: 'global', sources: ['公开同行原作，如 B 站视频与公开帖子', 'https://www.douyin.com/hot', 'https://creator.xiaohongshu.com/', 'https://github.com/trending'],
      use: '仅无可用社区原帖时才走备用路线；一条近 14 日可读的公开同行原作即可作为依据，热榜或第二个独立需求来源不是必需条件。保留原页和观察时间；不虚构热度、不代登录、不照搬表达或素材。' },
  ],
} as const;
