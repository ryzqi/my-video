import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePracticeFeed } from '../../packages/schema/src/guards.ts';
import type { PracticeLead } from '../../packages/schema/src/index.ts';
import { collectPractice, runPracticeAgent, searchLeads, parseSearchPlan, parseSelection, type PracticePorts } from '../../packages/workbench-core/src/practice.ts';
import { searchBoth, type SearchBatch } from '../../packages/workbench-core/src/practice-browser.ts';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { acquireJobLock } from '../../packages/workbench-core/src/job-lock.ts';
import { EgoReceiptError } from '../../packages/workbench-core/src/ego-runner.ts';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'practice-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'config'));
  const config = join(root, 'config/workbench.local.json');
  writeFileSync(config, JSON.stringify({ browserEnabled: true, egoGuideVerified: true, practiceAgentEnabled: true }));
  return { root, config, file: join(root, '.workbench/practice-feed.json') };
}
const now = Date.parse('2026-12-31T02:00:00.000Z');
const at = new Date(now).toISOString();
const queries = ['录音自动分说话人', '图片变表格', '旧照片修复'];
const dy = { url: 'https://www.douyin.com/video/1234567890123456789', title: ' 用 AI 做会议纪要 - 抖音 ', excerpt: '把录音分出说话人' };
const xhs = { url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567', title: '豆包怎么做表格 - 小红书', excerpt: '' };
const pages = (rows: unknown[][], capturedAt = at) => rows.map(page => ({ rows: page, capturedAt }));
const full: SearchBatch = { pages: pages([[dy], [xhs], [], [], [], []]), finish: 'closed' };
const noRun = async (): Promise<never> => assert.fail('不可调用模型或浏览器');
function ports(batch = full): PracticePorts {
  return {
    async ask(message) {
      assert(!message.includes('workbench.sqlite') && !message.includes('https://'));
      return JSON.stringify(message.includes('候选摘要') ? { action: 'keep', ids: batch.pages.length === 1 ? [0] : [1, 0] } : { action: 'search', queries });
    },
    async search(words) { assert.deepEqual(words, queries); return batch; },
  };
}

test('Agent 按三个不同的具体任务扩词，主题、站点指令、重复、超额任务和虚构编号被拒绝', () => {
  const plan = (words: string[]) => parseSearchPlan(JSON.stringify({ action: 'search', queries: words }));
  assert.deepEqual(plan(queries), queries);
  assert.deepEqual(plan(['AI 画图', '手机拍照 转Excel', '会议字幕 不准']), ['AI 画图', '手机拍照 转Excel', '会议字幕 不准']);
  for (const vague of ['普通人学AI', 'AI工具推荐', 'AI使用教程', '零基础 人工智能 入门', 'AI 教程合集', '普通人的ai实操 方法', '抖音 AI 视频']) {
    assert.throws(() => plan([vague, ...queries.slice(1)]), vague);
  }
  for (const words of [['普通人的 AI 实操', ...queries.slice(1)], ['site:evil.com', ...queries.slice(1)], ['AI 画图', 'ai画图', queries[0]], [...queries, '第 4 组词'], []]) assert.throws(() => plan(words));
  assert.throws(() => parseSelection('{"action":"keep","ids":[1]}', 1));
  assert.throws(() => parseSelection('{"action":"keep","ids":[0],"url":"https://example.org"}', 2));
});

test('只收指定平台的作品，去掉查询参数，按作品身份去重，不猜指标，不要求标题含 AI', () => {
  const results = searchLeads({ finish: 'closed', pages: pages([[
    { ...dy, url: dy.url + '?from=search#item' }, dy, { ...dy, url: dy.url.replace('/video/', '/note/') }, xhs,
    { ...dy, url: 'https://www.douyin.com.invalid/video/2234567890123456789' },
    { ...dy, url: 'https://guest@www.douyin.com/video/3234567890123456789' },
    { ...dy, url: 'https://www.douyin.com/user/4234567890123456789' },
  ], [xhs]]) }, queries);
  assert.deepEqual(results, [{ ...dy, title: '用 AI 做会议纪要', platform: 'douyin', capturedAt: at, query: queries[0] },
    { ...xhs, title: '豆包怎么做表格', platform: 'xiaohongshu', capturedAt: at, query: queries[0] }]);
  assert.throws(() => searchLeads({ finish: 'closed', pages: pages([[{ ...dy, title: 123 }]]) }, queries));
});

test('启动时两端检索、缓存 6 小时、失败保留旧条目与真实时间，不创建数据库、种子、选题或案例', async t => {
  const { root, file } = fixture(t);
  const first = await runPracticeAgent(root, ports(), now);
  assert.equal(first.cached, false);
  assert.equal(first.feed.items.length, 2);
  assert.equal(first.feed.outcome, 'complete');
  assert.deepEqual(parsePracticeFeed(JSON.parse(readFileSync(file, 'utf8'))), first.feed);
  const second = await runPracticeAgent(root, { ask: noRun, search: noRun }, now + 21_599_999);
  assert.equal(second.cached, true);
  const third = await runPracticeAgent(root, ports({ pages: pages([[dy]], new Date(now + 21_604_000).toISOString()), finish: 'handed_off' }), now + 21_600_000);
  assert.equal(third.feed.items.length, 2);
  assert.equal(third.feed.outcome, 'human');
  assert.equal(third.feed.items.find(i => i.platform === 'xiaohongshu')?.capturedAt, at);
  assert.equal(third.feed.items.find(i => i.platform === 'douyin')?.capturedAt, new Date(now + 21_604_000).toISOString());
  const last = await runPracticeAgent(root, ports({ pages: [], finish: 'interrupted' }), now + 43_200_000);
  assert.equal(last.feed.outcome, 'browser_failed');
  assert.deepEqual(last.feed.items, third.feed.items);
  assert.equal(existsSync(join(root, '.workbench/workbench.sqlite')), false);
  assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
  assert.throws(() => parsePracticeFeed({ ...first.feed, items: [{ ...first.feed.items[0], url: 'javascript:bad' }] }));
  assert.throws(() => parsePracticeFeed({ ...first.feed, attemptedAt: 'bad' }));
  for (const invalid of [{ pages: 5 }, { pages: 0, queries: [] }, { queries: [queries[0], queries[0], queries[2]] },
    { pages: 6, outcome: 'planning_failed' }, { pages: 6, outcome: 'human' }]) {
    assert.throws(() => parsePracticeFeed({ ...first.feed, ...invalid }));
  }
});

test('有效缓存先于浏览器和模型检查，授权关闭后不得读取', async t => {
  const { root, config } = fixture(t);
  const saved = await runPracticeAgent(root, ports());
  assert.deepEqual(await collectPractice(root, undefined), { feed: saved.feed, cached: true });
  writeFileSync(config, '{}');
  await assert.rejects(collectPractice(root, undefined), /Blocked/);
});

test('Agent 异常不接受文字伪造的采集结果，也不在短时间内再次花费额度', async t => {
  const { root } = fixture(t);
  const bad = await runPracticeAgent(root, { ask: async () => '完成', search: noRun }, now);
  assert.equal(bad.feed.outcome, 'planning_failed');
  assert.equal((await runPracticeAgent(root, { ask: noRun, search: noRun }, now + 90_000)).cached, true);
  const job = ports(); let count = 0;
  const result = await runPracticeAgent(root, { ...job, ask: msg => ++count === 1 ? job.ask(msg) : Promise.resolve(JSON.stringify([dy])) }, now + 21_600_000);
  assert.equal(result.feed.outcome, 'review_failed');
  assert.equal(result.feed.items.length, 0);
  assert.equal(result.feed.modelFailure, 'format');
  assert.equal(result.feed.pendingReview?.length, 2);
  assert.throws(() => parsePracticeFeed({ ...result.feed, pendingReview: [{ ...result.feed.pendingReview![0], query: '未使用的词' }] }));
  assert.throws(() => parsePracticeFeed({ ...result.feed, pendingReview: [{ ...result.feed.pendingReview![0], url: 'https://example.org/' }] }));
  assert.throws(() => parsePracticeFeed({ ...result.feed, outcome: 'complete' }));
  const again = await runPracticeAgent(root, { search: noRun, ask: async () => { throw new Error('PRIVATE_TEXT'); } }, now + 21_601_000, { resume: true });
  assert.equal(again.feed.modelFailure, 'request');
  assert(!JSON.stringify(again.feed).includes('PRIVATE_TEXT'));
  assert.deepEqual(again.feed.pendingReview, result.feed.pendingReview);
  const resumed = await runPracticeAgent(root, { search: noRun, ask: async input => {
    assert(input.includes('候选摘要')); return '{"action":"keep","ids":[1]}';
  } }, now + 21_602_000, { resume: true });
  assert.equal(resumed.feed.outcome, 'complete');
  assert.equal(resumed.feed.attemptedAt, result.feed.attemptedAt);
  assert.equal(resumed.feed.items[0].url, xhs.url);
  assert(!resumed.feed.pendingReview && !resumed.feed.modelFailure);
});

test('旧回执筛选失败未保存候选，继续时仍用同一批次的三个词，不再次请求规划', async t => {
  const { root, file } = fixture(t);
  mkdirSync(join(root, '.workbench'));
  writeFileSync(file, JSON.stringify({ attemptedAt: at, outcome: 'review_failed', pages: 6, queries, items: [], runId: 'repeat' }));
  const done = await runPracticeAgent(root, { search: async words => { assert.deepEqual(words, queries); return full; },
    ask: async input => { assert(input.includes('候选摘要')); return '{"action":"keep","ids":[0]}'; } }, now + 1, { resume: true, runId: 'repeat' });
  assert.equal(done.feed.outcome, 'complete');
  assert.deepEqual(done.feed.queries, queries);
});

test('未授权、路径不符、缺少 CLI、损坏缓存和占用锁时不启动检索；通用请求不能发起自动抓取', async t => {
  const { root, config, file } = fixture(t);
  await assert.rejects(collectPractice(root, undefined), /ego lite|Pi/);
  const unlock = acquireJobLock(root);
  try { await assert.rejects(runPracticeAgent(root, { ask: noRun, search: noRun }, now), /锁/); } finally { unlock(); }
  writeFileSync(file, '{');
  await assert.rejects(runPracticeAgent(root, { ask: noRun, search: noRun }, now), /缓存/);
  assert.equal(readFileSync(file, 'utf8'), '{');
  assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
  for (const invalid of [{}, { browserEnabled: true, egoGuideVerified: true }, { browserEnabled: true, practiceAgentEnabled: true, egoGuideVerified: true, egoExecutable: 'unexpected.exe' }]) {
    writeFileSync(config, JSON.stringify(invalid));
    await assert.rejects(collectPractice(root, undefined), /Blocked:/);
  }
  const app = new WorkbenchRuntime(root, { dbPath: ':memory:' });
  try { await assert.rejects(app.execute({ action: 'discover_practice' })); } finally { await app.close(); }
});

test('离线执行实际 ego 搜索脚本，区分直链、空结果、中转页和人工验证', async () => {
  for (const kind of ['links', 'empty', 'suggestions', 'unrelated', 'redirect', 'mixedRedirect', 'challenge', 'changed']) {
    let handOff = 0;
    const result = await searchBoth(queries, async script => {
      if (script.includes('const target =')) return script.includes('www.douyin.com/search/') ? 'unrecognized' : [];
      let reply = '';
      const location = new URL('https://cn.bing.com/');
      const document = {
        body: { innerText: kind === 'challenge' ? '请完成人机验证' : '搜索结果' },
        querySelector: (s: string) => kind === 'empty' && s === '#b_results .b_no' ? {} : null,
        querySelectorAll: (s: string) => {
          if (kind === 'suggestions') {
            if (s === '#b_results > li') return [{ classList: { contains: (name: string) => name === 'b_ans' }, innerText: '你可能喜欢的搜索\n豆包 图片生成' }];
            return [];
          }
          if (kind === 'empty' || kind === 'changed' || s !== 'li.b_algo h2 a') return [];
          const post = dy;
          const unrelated = Object.assign(new URL('https://www.doubao.com/'), { innerText: '豆包 - 字节跳动旗下 AI 智能助手' });
          if (kind === 'unrelated') return [unrelated];
          const redirect = Object.assign(new URL('https://cn.bing.com/ck/a?target=post'), { innerText: post.title });
          if (kind === 'mixedRedirect') return [unrelated, redirect];
          const url = kind === 'redirect' ? redirect.href : post.url + '?from=search';
          return [Object.assign(new URL(url), { innerText: post.title, closest: () => ({ querySelector: () => ({ innerText: post.excerpt }) }) })];
        },
      };
      const page = { snapshot() {}, goto(url: string) { location.href = url; }, evaluate: (fn: (input: string) => unknown, input: string) => fn(input) };
      const task = () => ({ page: () => page, finish() {}, handOff() { handOff++; } });
      await runInNewContext('(async () => {' + script + '})()', {
        createTaskSpace: task, useTaskSpace: task, URL, document, location, console: { log(s: string) { reply = s; } },
      });
      return JSON.parse(reply.slice('WORKBENCH_SEARCH:'.length));
    }, async () => {});
    const valid = kind === 'links' || kind === 'empty' || kind === 'suggestions' || kind === 'unrelated';
    assert.equal(result.finish, valid ? 'closed' : kind === 'challenge' ? 'handed_off' : 'interrupted', kind);
    assert.equal(result.pages.length, valid ? 6 : 0, kind);
    assert.equal(handOff, Number(kind === 'challenge'));
    if (kind === 'links') assert.deepEqual(result.pages[0].rows, [dy]);
    if (kind === 'unrelated') assert(result.pages.every(p => !p.rows.length), '搜索引擎忽略站点限定时不收录任何无关网站');
    if (kind === 'suggestions') assert.deepEqual(result.pages[1].rows, [], '不能把相关搜索计入作品');
  }
});

test('单个渠道未识别时记录缺口，保留其他组的有效作品，两个渠道均不可读仍中断', async t => {
  const { root } = fixture(t);
  const card = { title: 'AI 会议纪要', url: dy.url, author: '', likes: '8' };
  const replies = [[card], [], 'unrecognized', [{ ...dy }], [], [], 'unrecognized', [], 'closed'];
  const search = (words: string[]) => searchBoth(words, async () => replies.shift(), async () => {});
  const { feed } = await runPracticeAgent(root, { ...ports(), search, ask: async message =>
    JSON.stringify(message.includes('候选摘要') ? { action: 'keep', ids: [0] } : { action: 'search', queries }) }, now);
  assert.equal(feed.outcome, 'complete'); assert.equal(feed.pages, 6);
  assert.deepEqual(feed.items.map(i => i.url), [dy.url]);
  assert.deepEqual(feed.unreadPages, [3, 7]);
  assert.deepEqual(parsePracticeFeed(feed), feed);
  for (const unreadPages of [[-1], [9], [12], [1, 1], [0, 1], [2], ['1']]) assert.throws(() => parsePracticeFeed({ ...feed, unreadPages }));
  const both = await searchBoth(queries, async () => 'unrecognized', async () => {});
  assert.equal(both.finish, 'interrupted');
  assert.equal(both.pages.length, 0);
});

test('检索验证前后的来源缺口一起保存，恢复时不重复已完成的检索', async t => {
  const { root } = fixture(t);
  const replies = ['unrecognized', [], 'human', [], [], 'unrecognized', [], [], [], [], 'closed'];
  const p: PracticePorts = {
    ask: async () => JSON.stringify({ action: 'search', queries }),
    search: (words, checkpoint) => searchBoth(words, async () => replies.shift(), async () => {}, { checkpoint }),
  };
  const paused = await runPracticeAgent(root, p, now);
  assert.equal(paused.feed.outcome, 'human'); assert.deepEqual(paused.feed.unreadPages, [0]);
  assert.equal(paused.feed.checkpoint?.next, 2);
  const done = await runPracticeAgent(root, { ...p, ask: noRun }, now + 1, { resume: true });
  assert.equal(done.feed.outcome, 'complete'); assert.deepEqual(done.feed.unreadPages, [0, 4]);
  assert.deepEqual(replies, []);
});

test('公开搜索遇验证立即停，保留已读页；正常完成后另起一轮关闭空间', async () => {
  const calls: string[] = [];
  const mock = async (script: string) => { calls.push(script); return calls.length === 2 ? 'human' : [{ title: dy.title, url: dy.url, author: '', likes: '' }]; };
  const partial = await searchBoth(queries, mock, async () => {});
  assert.equal(partial.finish, 'handed_off');
  assert.equal(partial.pages.length, 1);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /createTaskSpace/);
  assert.match(calls[1], /useTaskSpace/);
  assert.ok(calls[0].includes('www.douyin.com/search/' + encodeURIComponent(queries[0])));
  assert.ok(calls[1].includes('www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(queries[0])));
  assert.ok(calls.every(code => code.includes('task.handOff()') && !code.includes('普通人的 AI 实操') && !code.includes('task.finish(')));
  let waits = 0;
  const ok = await searchBoth(queries, async code => { assert(!code.includes('bing.com')); return code.includes('task.finish(') ? 'closed' : code.includes('www.douyin.com/search/') ? [{ title: dy.title, url: dy.url, author: '', likes: '3' }] : []; }, async () => { waits++; });
  assert.equal(waits, 5);
  assert.equal(ok.finish, 'closed');
  assert.equal(ok.pages.length, 6);
});

test('热点进实际查询，两端站内线索一起筛选；人工接管后沿用原空间和进度', async t => {
  const { root } = fixture(t);
  const heat = 'AI 录音 待办';
  const scripts: string[] = [];
  let plans = 0, reviews = 0;
  const run = async (code: string) => {
    scripts.push(code);
    if (code.includes('task.finish(')) return 'closed';
    if (scripts.length === 2) return 'human';
    if (code.includes('creator-micro') || code.includes('const target =')) {
      return code.includes('www.douyin.com/search/') ? [
        ...Array.from({ length: 6 }, (_, i) => ({ title: '无关广告', url: dy.url.replace('1234', '888' + i), author: '不外传', likes: '20万' })),
        { title: '录音变清单', url: dy.url, author: '不外传', likes: '1200' },
      ] : [{ title: xhs.title, url: xhs.url, author: '不外传', likes: '18' }];
    }
    throw new Error('不应离开站内搜索');
  };
  const p: PracticePorts = {
    ask: async input => {
      if (input.includes('调用公开搜索')) { plans++; return JSON.stringify({ action: 'search', queries }); }
      reviews++;
      assert(!input.includes('不外传'));
      const rows = JSON.parse(input.split('候选摘要：').at(-1)!);
      assert(rows.some((v: PracticeLead) => v.title === '无关广告'));
      return JSON.stringify({ action: 'keep', ids: rows.filter((v: PracticeLead) => v.title !== '无关广告').map((v: { id: number }) => v.id) });
    },
    search: (words, checkpoint) => searchBoth(words, run, async () => {}, { checkpoint }),
  };
  const options = { trendQueries: [heat], runId: 'test-flow' };
  const first = await runPracticeAgent(root, p, now, options);
  assert.equal(first.feed.outcome, 'human');
  assert.equal(first.feed.queries[0], heat);
  assert.equal(first.feed.items.length, 0);
  const done = await runPracticeAgent(root, p, now + 1000, { ...options, resume: true });
  assert.equal(done.feed.outcome, 'complete');
  assert.equal(plans, 1); assert.equal(reviews, 1);
  assert.deepEqual(done.feed.items.map(i => i.url), [dy.url, xhs.url]);
  assert.equal(done.feed.items[0].searchLikes, 1200);
  assert.equal(done.feed.items[1].searchLikes, 18);
  assert.match(scripts[2], /takeOverTaskSpace/);
  assert(scripts[2].includes(scripts[0].split('"')[1]));
  assert.equal(scripts.filter(s => s.includes('createTaskSpace')).length, 1);
  assert.equal(scripts.filter(s => s.includes('www.douyin.com/search/')).length, 3);
  assert.equal(scripts.filter(s => s.includes('task.finish(')).length, 1);
  assert(!done.feed.checkpoint);
});

test('小红书未识别时保留检索进度，继续时用原词重读站内，不以索引充数', async t => {
  const { root } = fixture(t);
  const scripts: string[] = [];
  const replies = [[{ title: dy.title, url: dy.url, author: '', likes: '3' }], 'unrecognized', [], [], [], [], [], [], [], 'closed'];
  const p: PracticePorts = {
    ask: async () => JSON.stringify({ action: 'search', queries }),
    search: (words, checkpoint) => searchBoth(words, async code => {
      scripts.push(code);
      return replies.shift();
    }, async () => {}, { checkpoint }),
  };
  const first = await runPracticeAgent(root, p, now);
  assert.equal(first.feed.outcome, 'browser_failed');
  assert.equal(first.feed.checkpoint?.next, 2);
  assert.equal(scripts.length, 2);
  const done = await runPracticeAgent(root, { ...p, ask: async input => {
    assert(input.includes('候选摘要')); return '{"action":"keep","ids":[0]}';
  } }, now + 1, { resume: true });
  assert.equal(done.feed.outcome, 'complete');
  assert.equal(done.feed.items[0].url, dy.url);
  assert.match(scripts[2], /useTaskSpace/);
  assert(scripts[2].includes('xiaohongshu.com/search_result?keyword=' + encodeURIComponent(queries[0])));
  assert(!scripts.some(code => code.includes('site:www.xiaohongshu.com')));
  assert.deepEqual(replies, []);
});

test('已规划的本轮检索因浏览器中断，明确继续只执行原查询，不再请求规划', async t => {
  const { root, file } = fixture(t);
  mkdirSync(join(root, '.workbench'));
  writeFileSync(file, JSON.stringify({ attemptedAt: at, outcome: 'browser_failed', pages: 0, queries, items: [], runId: 'round' }));
  let searches = 0;
  const done = await runPracticeAgent(root, {
    ask: noRun,
    search: async words => {
      assert.deepEqual(words, queries);
      searches++;
      return { finish: 'closed', pages: pages([[], [], [], [], [], []]) };
    },
  }, now + 1, { resume: true, runId: 'round' });
  assert.equal(searches, 1);
  assert.equal(done.feed.outcome, 'complete');
  assert.equal(done.feed.attemptedAt, at);
});

test('搜索进程抛错也保留已读作品、步骤和原因；结束空间失败只需收尾', async t => {
  const { root, file } = fixture(t);
  const scripts: string[] = [];
  const card = { title: dy.title, url: dy.url, author: '', likes: '8' };
  let finishes = 0;
  const p: PracticePorts = {
    ...ports(),
    search: (words, checkpoint, onProgress) => searchBoth(words, async code => {
      scripts.push(code);
      if (scripts.length === 2) throw new EgoReceiptError('timeout');
      if (code.includes('task.finish(')) {
        if (!finishes++) throw new Error('原始错误不得传进回执');
        return 'closed';
      }
      return code.includes('www.douyin.com/search/') ? [card] : [];
    }, async () => {}, { checkpoint, onProgress }),
  };
  const first = await runPracticeAgent(root, p, now);
  assert.equal(first.feed.pages, 1);
  assert.equal(first.feed.checkpoint?.failure, 'timeout');
  assert.equal(first.feed.checkpoint?.candidates[0].url, dy.url);
  const resume = { ...p, ask: async (message: string) => {
    assert(message.includes('候选摘要')); return '{"action":"keep","ids":[0]}';
  } };
  const second = await runPracticeAgent(root, resume, now + 1, { resume: true });
  assert.equal(second.feed.pages, 6);
  assert.equal(second.feed.checkpoint?.failure, 'interrupted');
  assert(!readFileSync(file, 'utf8').includes('原始错误'));
  const done = await runPracticeAgent(root, resume, now + 2, { resume: true });
  assert.equal(done.feed.outcome, 'complete');
  assert.equal(done.feed.items[0].url, dy.url);
  assert.equal(scripts.length, 9);
  assert.equal(scripts.filter(s => s.includes('www.douyin.com/search/')).length, 3);
  assert(scripts.every(s => s.includes(first.feed.checkpoint!.space)));
});

test('每页提交前落盘，下页进程退出也能定位到原空间，旧的第四个索引位不被接收', async t => {
  const { root, file } = fixture(t);
  const seen: number[] = [];
  const p: PracticePorts = {
    ...ports(),
    search: (words, checkpoint, onProgress) => searchBoth(words, async code => {
      const current = parsePracticeFeed(JSON.parse(readFileSync(file, 'utf8')));
      seen.push(current.checkpoint?.next ?? -1);
      return code.includes('task.finish(') ? 'closed' : [];
    }, async () => {}, { checkpoint, onProgress }),
  };
  const { feed } = await runPracticeAgent(root, p, now);
  assert.equal(feed.outcome, 'complete');
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const checkpoint = { space: '工作台公开检索 1234abcd', next: 3, siteRead: false, candidates: [] };
  assert.throws(() => parsePracticeFeed({ ...feed, outcome: 'human', pages: 1, checkpoint }));
});
