/** Read-only catalog. Access and freshness are decided at collection time, not presumed. */
import { LIFE_TOPIC_BOARD_VERSION } from './selection.ts';
import { COMMUNITY_PLATFORMS } from './community.ts';
import { PRACTICE_CATEGORIES, PRACTICE_ROUTES } from './practice.ts';

export const LIFE_TOPIC_SOURCES = {
  board_version: LIFE_TOPIC_BOARD_VERSION,
  positioning: '普通人的 AI 实操：分享实测 AI 工具、Skill 和开源项目，先解决问题，再介绍产品。',
  inbox: '当前用户提供的素材及 input/life/inbox/ 的经授权记录；不扫描全盘、不读取未授权聊天和账号。可用但不是前提。默认同时搜索近 14 日公开技术社区的原发新发现和踩坑。',
  order: PRACTICE_ROUTES,
  categories: PRACTICE_CATEGORIES,
  community: {
    platforms: COMMUNITY_PLATFORMS,
    window_days: 14,
    research: '默认搜公开原帖；按具体场景找原作者的实操条件、预期与实际，再用安全样本复现。搜索索引只作入口，须打开原文。英文原帖不代替国内需求；搜索不到或不能复现就记缺口。',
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
    { role: 'audience_case', market: 'zh', sources: ['抖音、小红书公开原问；B站、知乎的原问题；已授权自有评论'],
      use: '只取能定位的原问，保留时间、任务、代价；自己的帖子、转载和产品宣传不当独立需求。' },
    { role: 'reported_case', market: 'zh', sources: ['署名记者的原创直接采访，或可定位的独立访谈'],
      use: '仅在受众任务相同、原文可查时计作需求，不把 AI 产品荐文当亲历。' },
    { role: 'audience_intent', market: 'zh', sources: ['抖音、小红书、百度实际检索记录或已授权自有搜索数据'],
      use: '记时间、语种、自然任务词和具体结果；不填写工具网站估计的绝对流量。' },
    { role: 'fact_only', market: 'global', sources: ['项目 Releases/说明、LICENSE、官方 Skill 兼容入口、费用与隐私原页', 'https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests'],
      use: '核对版本、系统、授权、费用、登录、数据去向；用公开样例或合成输入自己做对照。Issue 是具体问题，不自动代表大众。' },
    { role: 'discovery', market: 'global', sources: ['https://www.douyin.com/hot', 'https://creator.xiaohongshu.com/', 'https://github.com/trending', 'https://trends.google.com/trends/'],
      use: '仅无合格亲历与社区复现题时用于找种子，结合可核验同业原作；GitHub Trending 不等同中文大众需求；不可访问记缺口，不虚构热度、不代登录。' },
  ],
} as const;
