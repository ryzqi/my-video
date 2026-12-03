/**
 * robots 判定回归测试。
 *
 * 复现来源：`https://hnrss.org/robots.txt` 只有 `User-agent: *` 加一行空的 `Disallow:`。
 * 按 RFC 9309，空值的 `Disallow:` 表示「什么都没禁」，不能当成 path='' 的规则——
 * 那会把最长匹配长度当成 0，于是 **整个站被判定为禁止**（Hacker News 社区来源会全部跳过），
 * 而日志只写「robots Disallow （最长匹配，长度 0）」，看不出是解析错误。
 *
 * 运行：node tests/robots/run.ts
 */

import { crawlDelaySeconds, decideRobots } from '../../src/lib/robots.ts';
import { createFetchGate } from '../../src/lib/fetch-page.ts';
import { loadPipelineConfig } from '../../src/lib/config.ts';

const UA = 'G:/mmm ai-tool-intro-pipeline (local research; contact: project owner)';

interface CaseResult {
  id: string;
  scenario: string;
  expected: string;
  observed: string;
  ok: boolean;
}

const results: CaseResult[] = [];

const check = (id: string, scenario: string, robotsTxt: string, path: string, expected: boolean, ua = UA): void => {
  const decision = decideRobots(robotsTxt, ua, path);
  results.push({
    id,
    scenario,
    expected: expected ? '允许' : '禁止',
    observed: `${decision.allowed ? '允许' : '禁止'}（${decision.reason}）`,
    ok: decision.allowed === expected,
  });
};

const checkDelay = (id: string, scenario: string, robotsTxt: string, expected: number | null, ua = UA): void => {
  const observed = crawlDelaySeconds(robotsTxt, ua);
  results.push({
    id,
    scenario,
    expected: expected === null ? '无 Crawl-delay' : `Crawl-delay ${expected}s`,
    observed: observed === null ? '无 Crawl-delay' : `Crawl-delay ${observed}s`,
    ok: observed === expected,
  });
};

/** Hacker News 的真实 robots.txt（节选）：允许列表页，要求每次请求间隔 30 秒。 */
const HN_ROBOTS = [
  'User-Agent: *',
  'Crawl-delay: 30',
  'Disallow: /collapse?',
  'Disallow: /login',
  'Disallow: /vote?',
].join('\n');

// 1. 空 Disallow = 什么都没禁（hnrss.org 的真实写法）
check('RB-01', '空的 Disallow: 应视为允许', 'User-agent: *\nDisallow:\n', '/show', true);

// 2. 空 Allow 同样是空操作，不能把整个站放开
check('RB-02', '空 Disallow: 与具体 Disallow 混写时，只禁具体路径', 'User-agent: *\nDisallow:\nDisallow: /private\n', '/show', true);
check('RB-03', '具体 Disallow 仍然生效', 'User-agent: *\nDisallow:\nDisallow: /private\n', '/private/x', false);

// 3. 针对本 UA 的分组优先于通配分组
check(
  'RB-04',
  '命中本 UA 的分组优先于 * 分组',
  'User-agent: *\nDisallow: /\n\nUser-agent: ourbot\nDisallow: /admin\n',
  '/news',
  true,
  'ourbot/1.0',
);

// 4. 没有任何规则（空文件）→ 允许
check('RB-05', '空 robots.txt 视为无限制', '', '/anything', true);

// 5. Crawl-delay：HN 官方 /show 允许抓，但必须每 30s 一次
check('RB-06', 'Hacker News 的 /show 允许抓取', HN_ROBOTS, '/show', true);
check('RB-07', 'Hacker News 仍禁 /vote? 这类交互路径', HN_ROBOTS, '/vote?id=1', false);
checkDelay('RB-08', '读到 Hacker News 的 Crawl-delay: 30', HN_ROBOTS, 30);
checkDelay('RB-09', '未声明 Crawl-delay 时为 null', 'User-agent: *\nDisallow: /private\n', null);
checkDelay(
  'RB-10',
  '命中本 UA 的分组优先，不用 * 分组的 delay',
  'User-agent: *\nCrawl-delay: 30\nDisallow:\n\nUser-agent: ourbot\nCrawl-delay: 2\nDisallow: /admin\n',
  2,
  'ourbot/1.0',
);
checkDelay('RB-11', '非数字的 Crawl-delay 忽略', 'User-agent: *\nCrawl-delay: 不确定\nDisallow: /private\n', null);

// 并行来源使用同一抓取闸门：同域只查一次 robots，间隔排队不阻塞其他域。
const settings = (await loadPipelineConfig()).capture;
let robotsCalls = 0;
let releaseRobots!: () => void;
const robotsReady = new Promise<void>(resolve => { releaseRobots = resolve; });
const sharedGate = createFetchGate({
  settings, scope: 'robots-test',
  robotsFetcher: async () => { robotsCalls++; await robotsReady; return { status: 200, text: 'User-agent: *\nDisallow:\n' }; },
});
const admissions = [1, 2, 3].map(index => sharedGate.admit(new URL(`https://shared.example/${index}`)));
releaseRobots();
const decisions = await Promise.all(admissions);
results.push({ id: 'RB-12', scenario: '并行同域来源共用未完成的 robots 请求', expected: '只请求一次且全部允许', observed: `请求 ${robotsCalls} 次，允许 ${decisions.filter(item => item.allowed).length} 项`, ok: robotsCalls === 1 && decisions.every(item => item.allowed) });

const gate = createFetchGate({ settings: { ...settings, min_interval_between_requests_ms: 40 }, scope: 'robots-test', robotsFetcher: async () => ({ status: 404, text: '' }) });
const events: { host: string; at: number }[] = [];
await Promise.all(['same.example', 'same.example', 'same.example', 'other.example'].map(async host => {
  await gate.waitTurn(new URL(`https://${host}/`));
  events.push({ host, at: Date.now() });
}));
const same = events.filter(event => event.host === 'same.example');
const gaps = same.slice(1).map((event, index) => event.at - same[index]!.at);
results.push({ id: 'RB-13', scenario: '并行来源同域遵守间隔，不同域独立获取', expected: '同域间隔约 40ms，其他域先于第二次同域请求', observed: `同域间隔 ${gaps.join('/')}ms，顺序 ${events.map(event => event.host).join(' → ')}`, ok: gaps.every(gap => gap >= 35) && events[1]?.host === 'other.example' });

const failed = results.filter((result) => !result.ok);
for (const result of results) {
  process.stdout.write(`${result.ok ? '✓' : '✗'} ${result.id} ${result.scenario}\n    期望 ${result.expected}\n    实际 ${result.observed}\n`);
}
process.stdout.write(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}\n`);
process.exitCode = failed.length === 0 ? 0 : 1;
