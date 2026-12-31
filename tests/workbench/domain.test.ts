import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScriptInput, Topic, Seed, RadarCandidate } from '../../packages/schema/src/index.ts';
import { qualityGate, parseMetricsCsv, analyzeTranscript, scoreCandidate, creatorTier } from '../../packages/workbench-core/src/domain.ts';
import { JsonlDecoder } from '../../packages/workbench-core/src/pi-bridge.ts';
import { splitAtOpeningBoundary } from '../../scripts/workbench/asr-worker.ts';

const topic: Topic = { id: 'topic-1', title: '整理清单', singlePayoff: '把清单变成可执行步骤', evidenceUrl: 'https://example.com/source', sourceViralId: null, contentFormat: 'dual', status: 'packaging', priority: 2, scheduledDate: null, targetPlatforms: ['douyin', 'xiaohongshu'], createdAt: new Date().toISOString() };
const draft: ScriptInput = { topicId: topic.id, hookVariants: ['清单总是做不完', '把清单拆成三步', '先找下一步动作', '别再堆待办事项', '每次只做一件事'], chosenHook: '清单总是做不完', firstFrameSpec: '指向待办清单中的下一步动作', coverSpec: { headline: '清单拆成三步走', subtitle: '先锁定一个结果', theme: 'blue' }, dyTitle: '清单怎么拆成下一步', xhsTitle: '把清单拆成可执行步骤', rawBody: '先写清目标，再把所有任务列出来。然后核对先后顺序。接着找出今天能动手的第一步。最后删掉无关的部分，只保留能核对的动作。', trimmedBody: '先写清目标。列出任务。找出第一步。删掉无关部分。' };

test('quality: 引号、括号、零宽符和分隔标点都不能绕过废话开场门禁', () => {
  assert.equal(qualityGate(draft, topic).passed, true);
  for (const chosenHook of ['大家好', '“大家好，今天聊聊清单”', '（哈喽）先看这里', '……众所周知', '\u200B今天聊聊清单', '大，家，好']) {
    const result = qualityGate({ ...draft, chosenHook }, topic);
    assert.equal(result.passed, false, chosenHook);
    assert(result.issues.some(issue => issue.code === 'filler_opening'));
  }
  assert.equal(qualityGate({ ...draft, chosenHook: '清单为什么总是做不完呢到底要怎么做' }, topic).passed, false);
  assert.equal(qualityGate({ ...draft, firstFrameSpec: '' }, topic).passed, false);
});
test('五版开场赛马不把空位、重复和仅首尾空格不同的句子算入', () => {
  const report = qualityGate({ ...draft, hookVariants: ['清单总是做不完', ' 清单总是做不完 ', '', '  ', '清单总是做不完'] }, topic);
  assert.equal(report.passed, true);
  assert.ok(report.issues.some(issue => issue.code === 'hook_variants' && issue.severity === 'warning'));
  assert.ok(!qualityGate(draft, topic).issues.some(issue => issue.code === 'hook_variants'));
});

test('封面：标点也占字位，超出三行模板不能通过门禁', () => {
  const check = (headline: string) => qualityGate({ ...draft, coverSpec: { ...draft.coverSpec, headline } }, topic);
  assert.ok(check('清单太乱？先分组，再排序！').passed);
  assert.ok(check('清单太乱？先分组，再排序！！！？').issues.some(issue => issue.code === 'cover_length' && issue.severity === 'error'));
});
test('metrics CSV: 引号转义、真实换行、百分比与失败输入', () => {
  const header = 'publishJobId,checkpoint,views,ctr,likes,comments,collects,shares,newFollowers';
  const rows = parseMetricsCsv(`${header}\r\n"job""1",24h,100,5%,2,1,4,0,1\r\n`);
  assert.equal(rows[0].publishJobId, 'job"1'); assert.equal(rows[0].ctr, 0.05);
  for (const csv of [`${header}\nj,24h,-1,5%,2,1,4,0,1`, `${header}\nj,24h,100,101%,2,1,4,0,1`, `${header}\n"j,24h,100,5%,2,1,4,0,1`, `${header},views\nj,24h,1,1%,1,1,1,1,1,1`]) assert.throws(() => parseMetricsCsv(csv));
});
test('ASR: 首3秒只采用完整实测音频区间，不给跨界段伪造逐字时间', () => {
  const before = new Float32Array(16_000 * 4); before[0] = 0.5; before[before.length - 1] = -0.5;
  const parts = splitAtOpeningBoundary(16_000, before);
  assert.deepEqual(parts.map(part => [part.start, part.samples.length]), [[16_000, 32_000], [48_000, 32_000]]);
  assert.equal(parts[0].samples[0], 0.5); assert.equal(parts[1].samples.at(-1), -0.5);
  assert.equal(parts[0].samples.buffer, before.buffer);
  const report = analyzeTranscript([{ startMs: 1000, endMs: 3000, text: '先看这张清单', timing: 'segment' }, { startMs: 3000, endMs: 5000, text: '再核对下一步', timing: 'segment' }]);
  assert.equal(report.first3sText, '先看这张清单');
  assert.equal(analyzeTranscript([{ startMs: 1000, endMs: 5000, text: '整段没有字级对齐', timing: 'segment' }]).first3sText, '');
});
test('Pi RPC: 仅按LF切帧，分块CRLF与JSON内Unicode分隔符保留', () => {
  const decoder = new JsonlDecoder();
  const first = JSON.stringify({ type: 'message_update', text: '第一行\u2028第二行\u2029第三行' });
  assert.deepEqual(decoder.feed(first.slice(0, 15)), []);
  assert.deepEqual(decoder.feed(first.slice(15) + '\r\n{"type":"agent_settled"}\n'), [{ type: 'message_update', text: '第一行\u2028第二行\u2029第三行' }, { type: 'agent_settled' }]);
  assert.throws(() => new JsonlDecoder().feed('not-json\n'));
});
test('radar: 门槛、近7日、黑名单、真实创作者分层', () => {
  const seed: Seed = { id: 's', name: '清单', keywords: ['清单', '待办', '步骤'], excludeKeywords: ['博彩'], dyMinLikes: 5000, xhsMinInteract: 1000, dyMinRatio: 0.3, xhsMinRatio: 0.5, dyCreatorMinFans: 100000, xhsCreatorMinFans: 30000, maxAgeDays: 7, topN: 5, cronExpr: '0 9 * * *', enabled: true };
  const now = Date.now();
  const candidate: RadarCandidate = { platform: 'douyin', platformItemId: '1', url: 'https://example.com/post', title: '清单整理方法', publishedAt: new Date(now - 86_400_000).toISOString(), likes: 6000, collects: 100, comments: 10, shares: 2, creator: { platformUid: 'u', nickname: '整理者', profileUrl: 'https://example.com/u', followers: 120000, totalLikes: 100000, recentInteractions: [1000, 2000], recentViralCount: 2, activeWithin30Days: true } };
  assert.equal(typeof scoreCandidate(candidate, seed, now), 'number');
  assert.equal(scoreCandidate({ ...candidate, title: '博彩清单' }, seed, now), null);
  assert.equal(scoreCandidate({ ...candidate, publishedAt: new Date(now - 8 * 86_400_000).toISOString() }, seed, now), null);
  assert.equal(creatorTier(candidate, seed), 'S_top');
  assert.equal(creatorTier({ ...candidate, creator: { ...candidate.creator, followers: 1000 } }, seed), 'A_rising');
});
