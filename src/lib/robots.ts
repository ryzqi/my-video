/**
 * robots.txt 的最小实现：只做「我们该不该抓这个路径」的判断，并读 Crawl-delay。
 * 遵循两条硬规则：Disallow 优先于同长度 Allow；未声明则允许。
 * 空的 `Disallow:` 是「什么都没禁」（RFC 9309），不是「全站禁止」。
 * 拿不准的项目宁可跳过采集，也不绕。
 */

export interface RobotsDecision {
  allowed: boolean;
  reason: string;
  robotsUrl: string | null;
  /** 命中分组的 Crawl-delay（秒）；未声明时为 null。 */
  crawlDelaySeconds: number | null;
}

interface Rule {
  allow: boolean;
  path: string;
}

interface RobotsGroup {
  agents: string[];
  rules: Rule[];
  crawlDelaySeconds: number | null;
}

const parseGroups = (robotsTxt: string): RobotsGroup[] => {
  const lines = robotsTxt.split(/\r?\n/);
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of lines) {
    const line = raw.split('#')[0]?.trim() ?? '';
    if (!line) continue;
    const [rawKey, ...rest] = line.split(':');
    const key = rawKey?.trim().toLowerCase() ?? '';
    const value = rest.join(':').trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [], crawlDelaySeconds: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'disallow' || key === 'allow') {
      // 空的 Disallow: 按 RFC 9309 是「什么都没禁」（实测 hnrss.org 就是这么写的），
      // 当成 path='' 的规则会把整个站全部判成禁止。
      if (value.length === 0) continue;
      current.rules.push({ allow: key === 'allow', path: value });
    }
    if (key === 'crawl-delay') {
      const seconds = Number.parseFloat(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelaySeconds = seconds;
    }
  }
  return groups;
};

/** 精确匹配到本 UA 的分组优先，没有才退回 `*` 分组。 */
const chooseGroups = (groups: RobotsGroup[], uaToken: string): RobotsGroup[] => {
  const token = uaToken.toLowerCase();
  const exact = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)));
  const wildcard = groups.filter((g) => g.agents.includes('*'));
  return exact.length > 0 ? exact : wildcard;
};

/** Crawl-delay 不在路径规则里，所以单独取：命中分组里最大的那个值。 */
export function crawlDelaySeconds(robotsTxt: string, uaToken: string): number | null {
  const chosen = chooseGroups(parseGroups(robotsTxt), uaToken);
  const delays = chosen
    .map((group) => group.crawlDelaySeconds)
    .filter((value): value is number => value !== null);
  return delays.length > 0 ? Math.max(...delays) : null;
}

const matchLength = (rule: Rule, path: string): number => {
  if (rule.path === '') return 0;
  return path.startsWith(rule.path) ? rule.path.length : -1;
};

export function decideRobots(robotsTxt: string, uaToken: string, targetPath: string): RobotsDecision {
  const chosen = chooseGroups(parseGroups(robotsTxt), uaToken);
  const crawlDelay = crawlDelaySeconds(robotsTxt, uaToken);
  const rules = chosen.flatMap((group) => group.rules);
  const applicable = rules
    .map((rule) => ({ rule, length: matchLength(rule, targetPath) }))
    .filter((entry) => entry.length >= 0);
  if (applicable.length === 0) return { allowed: true, reason: 'robots 未声明该路径', robotsUrl: null, crawlDelaySeconds: crawlDelay };
  applicable.sort((a, b) => b.length - a.length || Number(a.rule.allow) - Number(b.rule.allow));
  const top = applicable[0];
  if (!top) return { allowed: true, reason: 'robots 未声明该路径', robotsUrl: null, crawlDelaySeconds: crawlDelay };
  return {
    allowed: top.rule.allow,
    reason: `robots ${top.rule.allow ? 'Allow' : 'Disallow'} ${top.rule.path}（最长匹配，长度 ${top.length}）`,
    robotsUrl: null,
    crawlDelaySeconds: crawlDelay,
  };
}

export interface RobotsFetchOutcome {
  robotsTxt: string | null;
  status: number | null;
  note: string;
}

/** 取 robots.txt 的方式。为什么可替换：本机对部分域名（如 news.ycombinator.com）DNS 被污染，
 * Node 的 fetch 又不读 http_proxy，只有浏览器能走系统代理；robots 与页面必须走同一条出口，
 * 否则会出现「页面抓得到、robots 拿不到」——那就只能按拿不准处理、全部跳过。 */
export interface RobotsTextFetcher {
  (url: string, timeoutMs: number): Promise<{ status: number | null; text: string }>;
}

const nodeFetchRobotsText: RobotsTextFetcher = async (url, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    return { status: response.status, text: await response.text() };
  } finally {
    clearTimeout(timer);
  }
};

export async function fetchRobots(
  origin: string,
  timeoutMs: number,
  fetcher: RobotsTextFetcher = nodeFetchRobotsText,
): Promise<RobotsFetchOutcome> {
  const url = `${origin}/robots.txt`;
  try {
    const { status, text } = await fetcher(url, timeoutMs);
    if (status === 404) return { robotsTxt: null, status: 404, note: '无 robots.txt，按允许处理' };
    if (status !== null && status >= 400) {
      return { robotsTxt: null, status, note: `robots 返回 ${status}，保守起见不抓取` };
    }
    if (text.trim().length === 0) return { robotsTxt: null, status: 404, note: 'robots.txt 为空，按无声明处理' };
    return { robotsTxt: text, status, note: 'ok' };
  } catch (err) {
    return { robotsTxt: null, status: null, note: `robots 获取失败：${(err as Error).message}` };
  }
}
