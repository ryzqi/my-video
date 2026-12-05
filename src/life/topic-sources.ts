/** Collection catalog used by Pi. Public reading only; no access grants or trend claims. */
import { LIFE_TOPIC_BOARD_VERSION, OUTCOMES } from './selection.ts';

export const LIFE_TOPIC_SOURCES = {
  board_version: LIFE_TOPIC_BOARD_VERSION,
  order: ['audience_case', 'reported_case', 'audience_intent', 'fact_only', 'discovery'],
  research: '默认每个核心栏目至少找一个真实处境；先从人遇到的冲突出发，再补独立个案、机制与同题对照。找不到就记录原因，不用配额造题。',
  desks: [
    { pillar: 'children', subject: '学习自主、机会与作息；家长帮助和替孩子做之间的界线', outcomes: OUTCOMES.children,
      queries: ['陪写作业 不在旁边 就停 家长', '课后服务 接不上班 家长 采访', '作业发群 家长批改 第一次'],
      cases: ['小红书/抖音家长原问与复盘', '地方媒体原创家校采访'],
      references: ['https://www.moe.gov.cn/', 'https://www.ccc.org.cn/', 'https://eric.ed.gov/'] },
    { pillar: 'wealth', subject: '工资、接单、就业与家庭现金流；算到手与风险由谁承担', outcomes: OUTCOMES.wealth,
      queries: ['网约车 流水 到手 空驶 记者', '兼职 接单 改稿 尾款 亲历', '固定班 轮班 工资 到手 通勤'],
      cases: ['中国新闻网民生调查局、地方媒体原创跟访', '行业社区的去标识收支复盘'],
      references: ['https://chinajob.mohrss.gov.cn/', 'https://channel.chinanews.com.cn/cns/cl/cj-msrd.shtml', 'https://www.stats.gov.cn/'] },
    { pillar: 'health', subject: '身体功能、恢复安排与就医可及性；不把生活处境写成诊断', outcomes: OUTCOMES.health,
      queries: ['夜班 回家 带娃 睡不够 亲历', '轮班 通勤 困 院方 采访', '工作日 复诊 请假 挂号 家人'],
      cases: ['小红书/抖音公开经历、医院原创去标识个案、地方记者本人访谈'],
      references: ['https://www.nhc.gov.cn/', 'https://wjw.beijing.gov.cn/', 'https://pubmed.ncbi.nlm.nih.gov/'] },
    { pillar: 'society', subject: '仅作补充：照护如何分配、门槛让谁承担代价', outcomes: OUTCOMES.society,
      queries: ['出院照护 谁请假 原创采访', '家务 分工 谁负责提醒 复盘'],
      cases: ['地方民生原创采访、独立公开复盘'],
      references: ['https://www.stats.gov.cn/', 'https://www.court.gov.cn/'] },
  ],
  routes: [
    { role: 'audience_case', market: 'zh', sources: ['小红书/抖音公开原问与评论', '公开社区原帖', '已授权自有评论'],
      use: '核对本人所述行为、代价和原发时间；隐去身份，技术论坛仅在受众匹配时使用。' },
    { role: 'reported_case', market: 'zh', sources: ['署名记者的原创直接采访或实地体验', '机构在原站发布的职业或家庭独立访谈'],
      use: '必须能定位记者、人物或实验情境和原文段落。记录实际经历日期、原发编辑部及文章地址。转载、二手引语、观点稿、泛统计或机构推介不算。' },
    { role: 'audience_intent', market: 'zh', sources: ['小红书/抖音/百度可复现的真实长尾', '授权自有搜索数据'],
      use: '只用于佐证需求，不能替代具体现实代价的个案；记录采样口径，输入词、泛结果页和结果数量一律不算。' },
    { role: 'fact_only', market: 'global', sources: ['主管部门现行规则、公开条款', '原始统计/研究、专业机构原创指南'],
      use: '核验机制与边界；记适用人群、地区、时点、样本及证据类型。国外研究可补机制，不能冒充中文需求。' },
    { role: 'discovery', market: 'global', sources: ['热榜/搜索指数/趋势看板', '商业榜单、转载和 AI 灵感'],
      use: '仅破冰找词或找同题内容，不计入需求和入围热度。' },
  ],
} as const;
