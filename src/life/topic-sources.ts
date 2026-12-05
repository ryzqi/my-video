/** Read-only catalog. Access and freshness are decided at collection time, not presumed. */
import { LIFE_TOPIC_BOARD_VERSION } from './selection.ts';
import { PRACTICE_CATEGORIES, PRACTICE_ROUTES } from './practice.ts';

export const LIFE_TOPIC_SOURCES = {
  board_version: LIFE_TOPIC_BOARD_VERSION,
  positioning: '普通人的 AI 实操：分享实测 AI 工具、Skill 和开源项目，先解决问题，再介绍产品。',
  inbox: '当前用户提供的素材及 input/life/inbox/ 的经授权记录；不扫描全盘、不读取未授权聊天和账号。先看最近 14 日新学和踩坑。',
  order: PRACTICE_ROUTES,
  categories: PRACTICE_CATEGORIES,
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
      use: '仅无合格亲历题时用于找种子，结合可核验同业原作；GitHub Trending 不等同中文大众需求；不可访问记缺口，不虚构热度、不代登录。' },
  ],
} as const;
