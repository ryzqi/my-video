/** Collection catalog used by the Pi entry point. Routes are roles, not access grants. */
export const LIFE_TOPIC_SOURCES = {
  order: ['audience_case', 'audience_intent', 'discovery', 'fact_only'],
  routes: [
    { role: 'audience_case', market: 'zh', sources: ['小红书公开问答或评论', '抖音原视频下的公开评论', 'B站/知乎/豆瓣/论坛的公开原帖'],
      use: '只记谁在什么场景遇到什么决定、已经试过什么、代价是什么；保留原发链接、日期，隐去身份。' },
    { role: 'audience_case', market: 'en', sources: ['YouTube 原视频公开评论', 'Reddit 原帖', '相关公益社区公开问答'],
      use: '独立核对英语市场同一生活决定；不拿海外帖子推断国内热度，或照搬规则、币种、术语。' },
    { role: 'audience_intent', market: 'zh', sources: ['小红书/抖音/百度可复现的长尾需求', '已经授权的自有搜索或评论导出'],
      use: '不是输入过什么词就有需求。记录可复现的真实联想、具体原问或带口径的自有数据；普通结果页和结果条数不算。' },
    { role: 'audience_intent', market: 'en', sources: ['YouTube 研究和搜索缺口（可用且授权时）', '可复现的公开长尾需求', '已授权的自有数据'],
      use: '记录地区、时间、观测口径；AI 灵感建议和预测分不能当真实观众问题。' },
    { role: 'discovery', market: 'both', sources: ['抖音/微博热榜', 'Google Trends', '小红书创作灵感', 'YouTube 热门作品', '转载聚合'],
      use: '只发现词和对照样本，不能计入入围所需的两条真实需求。' },
    { role: 'fact_only', market: 'both', sources: ['监管机构/消保委公开典型案例', '正式条款和原始统计', '标准与原始研究'],
      use: '用来核实限制和机制、找对照场景；案例不代表总体频率，厂商文档不能冒充受众需求。具名个案不进入稿件。' },
  ],
} as const;
