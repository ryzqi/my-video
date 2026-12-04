/** Collection catalog used by the Pi entry point. Routes are roles, not access grants. */
export const LIFE_TOPIC_SOURCES = {
  order: ['audience_case', 'audience_intent', 'discovery', 'fact_only'],
  routes: [
    { role: 'audience_case', market: 'zh', sources: ['小红书公开问答或评论', '抖音原视频下的公开评论', 'B站/知乎/豆瓣/论坛的公开原帖'],
      use: '只记谁在什么场景遇到什么决定、已经试过什么、代价是什么；保留原发链接、日期，隐去身份。' },
    { role: 'audience_intent', market: 'zh', sources: ['小红书/抖音/百度可复现的长尾需求', '已经授权的自有搜索或评论导出'],
      use: '不是输入过什么词就有需求。记录可复现的真实联想、具体原问或带口径的自有数据；普通结果页和结果条数不算。' },
    { role: 'discovery', market: 'global', sources: ['抖音/微博热榜', 'Google Trends', '小红书创作灵感', '转载聚合'],
      use: '只发现词和对照样本，不能计入入围所需的两条真实需求。' },
    { role: 'fact_only', market: 'global', sources: ['监管机构/消保委公开典型案例', '正式条款和原始统计', '标准与原始研究'],
      use: '用来核实限制和机制、找对照场景；案例不代表总体频率，厂商文档不能冒充受众需求。具名个案不进入稿件。' },
  ],
} as const;
