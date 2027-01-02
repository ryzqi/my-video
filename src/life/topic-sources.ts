/** Read-only catalog. Access and freshness are decided at collection time, not presumed. */
import { BOARD_GUIDE, LIFE_TOPIC_BOARD_VERSION } from './selection.ts';
import { COMMUNITY_PLATFORMS } from './community.ts';
import { PRACTICE_CATEGORIES, PRACTICE_ROUTES } from './practice.ts';

export const LIFE_TOPIC_SOURCES = {
  board_version: LIFE_TOPIC_BOARD_VERSION,
  fields: BOARD_GUIDE,
  positioning: '普通人的 AI 实操实验室。用具体任务判断 AI 能做什么，展示结果、条件、成本和替代办法。',
  commissioning: {
    trial_mix: {task:40, workflow:30, pitfall:20, discovery:10},
    evidence: {L0:'发现线索，暂缓制作',L1:'另有独立中文需求',L2:'另有已核官方条件和操作结果，优先制作'},
    competition: ['已有哪些做法','可见关注或收藏情况','用户还没解决什么','本期新增证据或做法','为什么保存或继续关注'],
    sample: 'tests/life/board.creator.json',
  },
  scope: '只从公开社交平台和技术论坛找题；不读取个人经历、私有素材、账号或聊天记录。先查近 14 日公开原帖。',
  order: PRACTICE_ROUTES,
  categories: PRACTICE_CATEGORIES,
  community: {
    platforms: COMMUNITY_PLATFORMS,
    window_days: 14,
    // Agent search directions only: these examples are neither collected posts nor demand measurements.
    task_radar: [
      { zh: '群通知截图 识字 日期错了', en: 'screenshot OCR wrong date', payoff: '从截图复制一条准确的通知', check: '哪一个数字要核原图' },
      { zh: '手机照片 重复 相似图误删', en: 'photo duplicates keep original', payoff: '找出值得保留的原片', check: '近似照片能否撤销或恢复' },
      { zh: '会议录音 转待办 人名对不上', en: 'meeting notes action items wrong speaker', payoff: '把讨论变成可核对的分工表', check: '没点名的事是否被擅自分配' },
      { zh: '复习课件 自动出题 页码不对', en: 'study flashcards cite source pages', payoff: '每道题能回到课件原页', check: '题目答案是否有原文依据' },
      { zh: '扫描件 转表格 错列', en: 'scanned table columns shifted', payoff: '保留原来的行列关系', check: '空格是否把后面的值挤错列' },
    ],
    search_lanes: [
      { platforms: ['x', 'hacker-news'], job: '找新用法：同一输入做出了什么成品？', caution: '展示和自荐不是独立用户需求。' },
      { platforms: ['reddit', 'github'], job: '找失败与修正：用户原本要做什么，在哪一步做错？', caution: '版本特例不要泛化；回原帖核条件。' },
      { platforms: ['linux-do', 'v2ex'], job: '查中文使用障碍：本地设备、文件格式或账号是否会卡住？', caution: '程序员的部署条件不能默认为人人具备。' },
    ],
    search_passes: [
      { kind: 'discovery', queries: ['任务名 + new / release / now supports', '日常输入或成品 + 新工具 / 开源 / Skill'],
        extract: ['谁原来要做什么', '新能力具体省掉哪一步', '是否比已有免费或自带办法更合适'] },
      { kind: 'technique', queries: ['任务名 + workflow / shortcut / tip', '输入到输出 + 技巧 / 批量 / 模板'],
        extract: ['一个能直接照做的动作', '结果是否能一眼看懂', '同一方法在哪种条件下不值得用'] },
      { kind: 'pitfall', queries: ['任务名 + not working / wrong / workaround', '工具名 + 当前版本 + 失败 / 格式乱 / 解决'],
        extract: ['预期和实际差在哪', '触发条件而非泛泛抱怨', '修正步骤或诚实的替代办法'] },
    ],
    sampling: '用中英文任务词跨社区找线索，指定题材时不扩题。一条可读近期原帖即可进入候选池。记下不可达与无结果，勿绕过登录或验证码。',
    comparison: '先看结果能否展示，再核上手门槛与真实适用情境。practice.reach.start 可填 ready（现有条件可开始）、guided（普通安装或注册）、specialist（需专业环境或额外付费）；未知省略。按主方案而非备选判定，保留官方依据。',
    source_cautions: ['列表、榜单只用来发现原帖，不能把最后回复日期当原发日期',
      '作者自荐可提供新工具线索，不自动算独立用户验证；把自荐关系和未知项记在内部',
      '评论中的追问可帮助解释边界，不凭点赞或单条回复声称普遍需求',
      '同工具可做不同任务；同原帖同任务同判断条件不能仅换标题重复出片'],
    ideas: ['新工具或更新解决了原本费事的任务', '现有工具有一招好用的具体技巧', '已有软件存在意外踩坑，需要判断、修正或替代'],
    research: '打开近 14 日公开原帖，分列作者报告、独立中文需求、竞品缺口与官方条件。仅制作通过核验的 L1/L2 入围题，本机测试可选，未测试不称亲测。',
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
    { role: 'audience_case', market: 'zh', sources: ['抖音、小红书公开原问', 'B 站原视频下的具体追问', '知乎问题、豆瓣公开小组、微博原帖'],
      queries: ['日常物件 + 怎么弄 / 总是错 / 哪里找', '任务 + 不想上传 / 不会安装 / 手机能做吗'],
      use: '看清原问、具体代价和日期。同行视频、作者自荐或搬运不能充当独立需求，同页不重复计数。' },
    { role: 'reported_case', market: 'zh', sources: ['署名记者的原创直接采访，或可定位的独立访谈'],
      use: '可定位的直接采访可以支持需求，产品荐文不算用户案例。' },
    { role: 'audience_intent', market: 'zh', sources: ['抖音、小红书、百度实际检索记录'],
      queries: ['只用文件名或任务词搜一次，再加失败条件，看普通人如何提问'],
      use: '记录后台可核对的自然任务词、时间、语种与实际结果。编辑自己输入的搜索词不能证明用户需求。' },
    { role: 'fact_only', market: 'global', sources: ['项目 Releases/说明、LICENSE、官方 Skill 兼容入口、费用与隐私原页', 'https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests'],
      use: '核对版本、系统、授权、费用、登录与数据去向；官方说明用于确认适用条件，不把原帖报告升级为本机实测。' },
    { role: 'discovery', market: 'global', sources: ['公开同行原作，如 B 站视频与公开帖子', 'https://www.douyin.com/hot', 'https://creator.xiaohongshu.com/', 'https://github.com/trending'],
      use: '无可用社区原帖才转同行原作。近 14 日一条可读原作进入候选，立项同样核独立中文需求。保留原页和观察时间，不虚构热度、不代登录、不照搬表达或素材。' },
  ],
} as const;
