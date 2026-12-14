import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { selectLifeTopics } from '../../src/life/selection.ts';

const fixture = JSON.parse(await readFile(new URL('./board.example.json', import.meta.url), 'utf8'));
const publicExample = fixture.topics[0];
const example = { ...publicExample, practice: { ...publicExample.practice, route: 'peer-trend', community: undefined,
  test: { ...publicExample.practice.test, by: 'agent' },
  peer: {
    url: publicExample.gap.references[0].url, source_title: '群里收到一张通知图怎么识字', hook: '模拟开头给出一张手上的原始截图',
    rhythm: '模拟随后拿出控制条件并给安装门槛', observed_metric: '仅夹具字段，没有真实平台数字',
    original_delta: '用自己生成的图做同一句原文的清晰度控制',
    trend_url: 'https://example.org/synthetic-trend', trend_term: '模拟观察到聊天图片里的字怎么复制',
    observed_at: '2026-12-03T12:00:00Z',
  },
}};
const [decision, query] = example.observations;
const now = '2026-12-03T13:00:00Z';
const select = (topics = [example], history: unknown[] = []) => selectLifeTopics({ ...fixture, topics, history }, now);

test('retains the story, gap, observed demand and deterministic community preference', () => {
  const r = selectLifeTopics(fixture, now);
  assert.equal(r.shortlist[0]?.id, example.id);
  assert.equal(r.shortlist[0]?.usable.length, 2);
  assert.deepEqual(r.shortlist[0]?.corroborated_by, ['fixture-query', 'fixture-question']);
  assert.deepEqual(r.shortlist[0]?.angle, example.angle);
  assert.deepEqual(r.shortlist[0]?.markets, ['zh']);
  assert.equal(r.shortlist[0]?.practice.route, 'community-original');
  assert.deepEqual(selectLifeTopics(fixture, now), r);
});
test('rank and observations cannot imply reach; popular awareness does not beat a concrete decision', () => {
  const better = { ...example, id: 'b-direct', premise_key: 'direct-need', topic: '比较包装后的具体决定', clarity: 3, visual: 3, decision: { ...example.decision, hinge: '包装上是否有对应的净含量信息，决定先换单位还是直接比较' } };
  const shallower = { ...example, id: 'a-curious', premise_key: 'thin-curiosity', topic: '只有一个真正的问题', clarity: 3, visual: 3,
    observations: [{ ...decision, kind: 'board', intent: 'curiosity', likes: 9_000_000 }, query] };
  assert.deepEqual(select([shallower, better]).shortlist.map(x => x.id), ['b-direct', 'a-curious']);
  const boards = [{ ...decision, kind: 'board' }, { ...query, kind: 'board' }];
  const withOnlyDiscovery = select([{ ...example, observations: boards }]);
  assert.equal(withOnlyDiscovery.shortlist.length, 1);
  assert.equal(withOnlyDiscovery.shortlist[0]?.score_parts.demand, 0);
});
test('does not count mirrors marked with the same origin, platform, copied quote or canonical linked page', () => {
  const base = { ...decision, url: 'https://www.xiaohongshu.com/explore/test-note?source=test' };
  for (const other of [
    { ...query, origin: base.origin },
    { ...query, platform: base.platform },
    { ...query, excerpt: base.excerpt + '！' },
    { ...query, url: 'https://www.xiaohongshu.com/discovery/item/test-note?utm_source=duplicate' },
  ]) {
    const r = select([{ ...example, observations: [base, other] }]).rows[0]!;
    assert.equal(r.independent, 1);
    assert.equal(r.eligible, true);
  }
});
test('re-opening an old thread cannot turn it into a fresh signal, and future dates are excluded', () => {
  const older = { ...decision, signal_at: '2026-09-01T13:00:00Z' };
  const future = { ...query, observed_at: '2026-12-04T13:00:00Z' };
  assert.equal(select([{ ...example, observations: [older, future] }]).rows[0]?.usable.length, 0);
  assert.throws(() => select([{ ...example, observations: [{ ...decision, signal_at: '2026-02-30T13:00:00Z' }] }]), /signal_at/);
  assert.throws(() => select([{ ...example, observations: [{ ...decision, signal_at: '2026-12-04T13:00:00Z' }] }]), /晚于/);
});
test('event evidence affects freshness scoring but does not gate selection', () => {
  const archive = { ...query, provenance: 'archive' };
  const stale = select([{ ...example, track: 'event', observations: [
    { ...decision, signal_at: '2026-11-29T13:00:00Z' }, { ...archive, signal_at: '2026-11-29T13:00:00Z' },
  ] }]);
  assert.equal(stale.shortlist.length, 1);
  assert.equal(stale.shortlist[0]?.score_parts.demand, 0);
  assert.equal(select([{ ...example, track: 'event', observations: [decision, query] }]).shortlist.length, 1);
});
test('requires an original angle and distinct story beats without a minimum comparison count', () => {
  const [a, b] = example.gap.references;
  const repeat = { ...example.angle, stakes: example.angle.mechanism + '。' };
  const sameAnswer = { ...example.gap, new_angle: example.gap.common_answer + '。' };
  const samePage = { ...example.gap, references: [a, { ...b, url: a.url + '?utm_source=mirror' }] };
  assert.equal(select([{ ...example, angle: repeat }]).shortlist.length, 0);
  assert.equal(select([{ ...example, gap: sameAnswer }]).shortlist.length, 0);
  assert.equal(select([{ ...example, gap: samePage }]).shortlist[0]?.id, example.id);
  assert.throws(() => select([{ ...example, angle: { ...example.angle, counterpoint: '无' } }]), /counterpoint/);
});
test('published premise survives aliases and duplicate history does not fill mix quotas', () => {
  const history = [
    { id: example.id, premise_key: example.premise_key, pillar: example.pillar, published_at: '2026-12-02T14:00:00Z' },
    { id: example.id, premise_key: example.premise_key, pillar: example.pillar, published_at: '2026-12-01T14:00:00Z' },
  ];
  const rest = ['wealth','children'].map((pillar, i) => ({ ...example, id: 'new-' + i, premise_key: 'other-' + i, pillar, depth: { ...example.depth, outcome: pillar === 'children' ? 'learning-autonomy' : 'net-income' }, topic: '新题' + i, decision: { ...example.decision, hinge: pillar === 'children' ? '通知是否给出明确的提交日期，决定先确认还是直接安排学习' : '通知是否写清退款的截止日期，决定立即申请还是联系商家' } }));
  const renamed = { ...example, id: 'renamed', topic: '换个标题问同一件事' };
  const result = select([example, renamed, ...rest], history);
  assert.deepEqual(result.shortlist.map(x => x.id), ['new-0', 'new-1']);
  assert.equal(result.rows.find(x => x.id === 'renamed')?.eligible, false);
});
test('same wording or premise is short-listed only once', () => {
  const r = select([example, { ...example, id: 'alternate', premise_key: 'alias', topic: example.topic.replace('？','?') },
    { ...example, id: 'second-alternate', premise_key: 'alias', topic: '标题不同，仍是同一个决策' }]);
  assert.equal(r.shortlist.length, 1);
  assert.equal(r.rows.filter(x => x.reasons.includes('本轮相同题目已占位')).length, 2);
});
test('bad IDs, example domains in production, private URLs and legacy score-only boards are rejected', () => {
  for (const topics of [[example, example], [{ ...example, id: '../unsafe' }], [
    { ...example, observations: [decision, { ...query, id: decision.id }] }
  ], ...['http://example.com', 'https://192.168.0.90/a', 'https://example.test/a', 'https://user:pw@example.net/a'].map(url => [
    { ...example, observations: [{ ...decision, url }] }
  ])]) assert.throws(() => select(topics));
  assert.throws(() => selectLifeTopics({ ...fixture, fixture: false }, now), /示例域名/);
  for (const schema_version of ['1.0.0','2.0.0','3.0.0','4.0.0','5.0.0','5.1.0','5.2.0','5.3.0','6.0.0','6.1.0','6.2.0']) assert.throws(() => selectLifeTopics({ ...fixture, schema_version }, now), /重新采集需求板/);
});

test('rejects the reported USB-C checklist even with two valid signals and a filled decision form', () => {
  const usb = { ...structuredClone(example), id: 'usb-c-no-video', premise_key: 'usb-c-no-video-troubleshooting',
    topic: 'USB-C 能充电却没画面，先查哪三处', format: 'checklist', lane: 'basic-troubleshooting' };
  for (const topic of [usb, { ...usb, lane: 'life-decision' }, { ...usb, topic: '外接显示器接口常见问题' }]) {
    const result = select([topic]);
    assert.equal(result.rows[0]?.independent, 2);
    assert.equal(result.shortlist.length, 0);
    assert.match(result.rows[0]!.reasons.join(), /基础排查/);
  }
});
test('demand evidence is optional while separate facts and a genuine A/B reversal remain required', () => {
  const noDemand = { ...publicExample, observations: [], decision: { ...publicExample.decision, case_id: undefined },
    practice: { ...publicExample.practice, test: undefined, reach: { ...publicExample.practice.reach, contexts: [] } } };
  assert.equal(select([noDemand]).shortlist[0]?.id, noDemand.id);
  const cases = [
    { row: { ...example, decision: {...example.decision, fact_basis: [{...example.decision.fact_basis[0],url:decision.url}]} }, failure: /事实依据/ },
    { row: { ...example, decision: {...example.decision, options: [example.decision.options[0], {...example.decision.options[1], action:example.decision.options[0].action}]} }, failure: /改变选择和结果/ },
  ];
  for (const { row, failure } of cases) {
    const result = select([row]);
    assert.equal(result.shortlist.length, 0);
    assert.match(result.rows[0]!.reasons.join(), failure);
  }
});
test('discovery signals do not add demand weight or block selection', () => {
  const clue = { ...query, id: 'large-trend', platform: 'douyin', kind: 'board', role: 'discovery', market: 'zh', origin: 'one-chart',
    url: 'https://example.org/trend-list', excerpt: '只在榜单看到热词，不知道观众为什么点开', likes: 100_000_000 };
  const same = select([{ ...example, observations: [clue, decision, query] }]);
  assert.deepEqual(same.shortlist[0]?.corroborated_by, ['fixture-query','fixture-question']);
  assert.equal(same.shortlist[0]?.score, select().shortlist[0]?.score);
  const oneAudienceSignal = select([{ ...example, observations: [clue, decision] }]);
  assert.equal(oneAudienceSignal.shortlist.length, 1);
  assert.deepEqual(oneAudienceSignal.shortlist[0]?.corroborated_by, ['fixture-question']);
});

test('reference pages do not count as audience cases but do not block a shortlist', () => {
  for (const url of ['https://www.dell.com/support/kbdoc/zh-cn/000217958/',
    'https://support.apple.com/zh-cn/118223',
    'https://trends.google.com/trends/explore?q=usb-c']) {
    const result = select([{ ...example, observations: [{ ...decision, url }, query] }]);
    assert.equal(result.rows[0]?.independent, 1);
    assert.equal(result.shortlist[0]?.id, example.id);
  }
  const a = {...decision, url:'https://global.v2ex.co/t/1261160'};
  const b = {...query, url:'https://www.v2ex.com/t/1261160?utm_source=copied'};
  assert.equal(select([{...example, observations:[a,b]}]).rows[0]?.independent, 1);
});

test('rejects product efficiency even with two valid signals and a completed-looking brief', () => {
  const robot = { ...example, topic: '扫地机器人省不省事，先算人还要忙多久',
    depth: { ...example.depth, scope: 'product-efficiency' } };
  for (const row of [robot, { ...robot, depth: example.depth },
    { ...robot, topic: '自动清洁还有多少人工任务' }]) {
    const result = select([row]);
    assert.equal(result.rows[0]?.independent, 2);
    assert.equal(result.shortlist.length, 0);
    assert.match(result.rows[0]!.reasons.join(), /设备效率/);
  }
  const unchanged = { ...example, depth: { ...example.depth, repeated_loss: example.depth.bearer + '。' } };
  assert.match(select([unchanged]).rows[0]!.reasons.join(), /代价承担者/);
  assert.throws(() => select([{ ...example, depth: { ...example.depth, outcome: 'physical-function' } }]), /须与栏目对应/);
});

test('accepts AI practices in any human context without pillar quotas', () => {
  const rows = [
    { ...example, id:'school', pillar:'children', premise_key:'school-autonomy', topic:'先让孩子记，还是家长直接转述？',
      depth: { ...example.depth, outcome:'learning-autonomy' } },
    { ...example, id:'night', pillar:'health', premise_key:'night-shift-recovery', topic:'下夜班后，家里的安静时间留给谁？',
      depth: { ...example.depth, outcome:'recovery-and-rest' } },
    { ...example, id:'care', pillar:'society', premise_key:'care-coordination', topic:'买了扫地机器人以后，家里谁还得负责提醒？',
      depth: { ...example.depth, outcome:'care-distribution' }, visual:3, clarity:3 },
    { ...example, pillar:'wealth', id:'income', premise_key:'net-hour-pay', topic:'流水涨了，为什么家里能留下的钱反而少了？', visual:2,
      depth: { ...example.depth, outcome:'net-income' } },
  ];
  // These four premises represent different decisions, not title-only aliases of the OCR fixture.
  for (const row of rows) row.decision = { ...row.decision, hinge: `${row.topic}关键在于通知的对应条件是否明确` };
  const r = select(rows);
  assert.deepEqual(r.shortlist.map(x=>x.id), ['care','night','school']);
  assert.equal(r.rows.find(x=>x.id==='care')?.eligible, true);
  assert.equal(select([rows[2]]).shortlist[0]?.id, 'care');
});
test('risk is separated from ready stories, including reused risk marker detection', () => {
  const manual = { ...example, review_flags:['unverified_sensitive_claim'] };
  const inferred = { ...example, topic:'怎么看个人体检报告' };
  for (const [row, flag] of [[manual, 'unverified_sensitive_claim'], [inferred, 'medical_advice']] as const) {
    const r = select([row]);
    assert.equal(r.shortlist.length, 0);
    assert.deepEqual(r.review_queue[0]?.review_flags, [flag]);
    assert.equal(r.rows[0]?.disposition, 'review');
  }
});

test('original interviews need direct locator and separate outlet only to count as independent signals', () => {
  const reported = (source: typeof decision, url: string) => ({ ...source, url,
    platform: 'reporting', kind: 'interview', provenance: 'original_reporting', role: 'reported_case',
    locator: '模拟署名记者，第二段首次记录到当事人的具体收支',
    consequence: '模拟受访者被固定租金锁住，在没单的时段也在付钱',
  });
  const a = reported(decision, 'https://example.com/report-a');
  const b = reported(query, 'https://example.net/report-b');
  assert.equal(select([{ ...example, observations: [a, b] }]).shortlist[0]?.independent, 2);
  for (const other of [{ ...b, url:'https://m.example.com/other-report' }, { ...b, locator:undefined },
    { ...b, provenance:'archive' }, { ...b, origin:a.origin }, { ...b, role:'audience_case', kind:'post' }]) {
    assert.equal(select([{ ...example, observations:[a, other] }]).rows[0]?.independent, 1);
  }
});

test('does not shortlist a grounded topic if packaging uses empty suspense or repeats the opener', () => {
  const entry = example.entry;
  for (const next of [
    { ...entry, douyin: { ...entry.douyin, opening: '看到最后你就懂为什么这包更好' } },
    { ...entry, douyin: { ...entry.douyin, early_payoff: entry.douyin.opening + '。' } },
    { ...entry, xhs: { ...entry.xhs, cover: entry.douyin.opening + '？' } },
    { ...entry, xhs: { ...entry.xhs, search_term: '秘诀' } },
  ]) {
    const r = select([{ ...example, entry: next }]);
    assert.equal(r.rows[0]?.independent, 2);
    assert.equal(r.shortlist.length, 0);
  }
  assert.deepEqual(select().shortlist[0]?.entry, entry);
});

test('rejects a polished topic that simply restates the symptom or cites no mechanism anchor', () => {
  const explanation = example.depth.explanation;
  const results = [
    { patch: { why: example.gap.common_answer }, reason: /不能重述常见解释/ },
    { patch: { lever: explanation.discriminator + '。' }, reason: /改变条件的人/ },
    { patch: { fact_url: 'https://example.org/extra-not-in-fact-basis' }, reason: /一手机制出处/ },
  ];
  for (const { patch, reason } of results) {
    const r = select([{ ...example, depth: { ...example.depth, explanation: { ...explanation, ...patch } } }]);
    assert.equal(r.rows[0]?.independent, 2);
    assert.equal(r.shortlist.length, 0);
    assert.match(r.rows[0]!.reasons.join(), reason);
  }
  assert.deepEqual(select().shortlist[0]?.depth.explanation, explanation);
});

test('requires practical actions and verified external recommendations, but not a tool for its own sake', () => {
  const base = example.solution;
  const practice = { ...example.practice, category: 'ai-workflow' };
  const missing = select([{ ...example, practice, solution: { ...base, kind: 'website', resource: undefined } }]);
  assert.match(missing.rows[0]!.reasons.join(), /官方原页/);
  assert.equal(missing.shortlist.length, 0);
  assert.match(select([{ ...example, solution: { ...base, first_step: '保持耐心多沟通' } }]).rows[0]!.reasons.join(), /不能只写口号/);
  assert.equal(select([{ ...example, solution: { ...base, first_step: base.fallback } }]).shortlist.length, 0);
  const resource = { official_url: 'https://example.org/fixture-resource', checked_at: '2026-12-03T09:00:00Z',
    access: '模拟官方公开下载入口，不是线上实测情况', cost: '软件免费，需要设备与安装时间', account: '不用登录，需安装其他语言包', privacy: '本地使用不需要上传用户文件' };
  const r = { ...example, solution: { ...base, kind: 'open-source', name: 'Tesseract', resource } };
  assert.match(select([r]).rows[0]!.reasons.join(), /开源许可证/);
  assert.equal(select([{ ...r, solution: { ...r.solution, resource: { ...resource, license: 'MPL-2.0' } } }]).shortlist.length, 1);
  assert.match(select([{ ...r, solution: { ...r.solution, resource: { ...resource,
    checked_at: '2026-08-01T09:00:00Z', license: 'MPL-2.0' } } }]).rows[0]!.reasons.join(), /近 30 天/);
  assert.equal(select([{ ...example, practice, solution: { ...base, kind:'method', resource: undefined } }]).shortlist[0]?.solution.kind, 'method');
});

test('a recent community original post takes precedence over a higher-scoring trend', () => {
  const source = { ...publicExample, observations: [decision], gap: { ...publicExample.gap, references: [publicExample.gap.references[0]] }};
  const trending = { ...example, id: 'trend-lane', premise_key: 'fallback-lane', topic: '另一个题：同事发来的通知小图怎么识字' };
  const r = select([trending, source]);
  assert.deepEqual(r.shortlist.map(x => x.id), [source.id]);
  assert.ok(r.rows[0]!.score < r.rows[1]!.score);
  assert.equal(select([trending, { ...source, observations: [] }]).shortlist[0]?.id, source.id);
});
test('fallback needs one recent peer post, not a second demand source or fresh local test', () => {
  const p = publicExample.practice;
  assert.match(select([{ ...example, practice: { ...example.practice, peer: undefined } }]).rows[0]!.reasons.join(), /备用路线/);
  const { trend_url: _trendUrl, trend_term: _trendTerm, ...singlePeer } = example.practice.peer!;
  const peerWithoutTest = { ...example, practice: { ...example.practice, test: undefined } };
  assert.equal(select([{ ...peerWithoutTest, practice: { ...peerWithoutTest.practice, peer: singlePeer } }]).shortlist[0]?.id, example.id);
  assert.equal(select([{ ...publicExample, practice: { ...p, test: { ...p.test, tested_at:'2026-11-03T12:00:00Z' } } }]).shortlist[0]?.id, publicExample.id);
  assert.equal(select([{ ...publicExample, practice: { ...p, reach: { ...p.reach, contexts:[] } } }]).shortlist[0]?.id, publicExample.id);
  assert.match(select([{ ...publicExample, practice: { ...p, test: { ...p.test, after: p.test.before } } }]).rows[0]!.reasons.join(), /实际结果/);
  const oneAudienceSignal = select([{ ...publicExample, observations: [{...decision, origin:'creator-self'}, query] }]);
  assert.equal(oneAudienceSignal.rows[0]?.independent, 1);
  assert.deepEqual(oneAudienceSignal.rows[0]?.corroborated_by, [query.id]);
  assert.equal(oneAudienceSignal.shortlist[0]?.id, publicExample.id);
});

const communityPost = {
  platform:'reddit', kind:'pitfall', url:'https://www.reddit.com/r/LocalLLaMA/comments/example/synthetic/',
  author:'test-only', origin:'synthetic-reddit-original', source_title:'测试夹具中的社区原帖标题',
  published_at:'2026-12-03T10:00:00Z', observed_at:'2026-12-03T11:30:00Z',
  condition:'模拟发帖者收到聊天通知的小图，需要抄一行日期',
  observation:'模拟发帖者说在缩略图识别时没有得到文字',
};
const communityExample = {
  ...publicExample, id:'community-example', premise_key:'community-example',
  practice:{ ...publicExample.practice, route:'community-original', community:communityPost, test:undefined },
};
test('accepts one readable recent public post without demand signals or local test', () => {
  const trend = {...example, id:'trend-fallback', premise_key:'trend-fallback', topic:'热点的另一种测试角度'};
  const row = {...communityExample, observations:[], gap:{...communityExample.gap, references:[communityExample.gap.references[0]]}};
  assert.deepEqual(select([trend, row]).shortlist.map(t => t.id), ['community-example']);
  assert.equal(select([row]).shortlist[0]?.practice.test, undefined);
  assert.equal(select([{ ...row, observations:[{...decision, url:'https://old.reddit.com/comments/example/?ref=mirror'}]}]).rows[0]?.independent, 0);
  assert.equal(select([{ ...row, observations:[{...decision, origin:communityPost.origin}] }]).rows[0]?.independent, 0);
  const sameAlsoFact = {...row, decision:{...row.decision, fact_basis:[...row.decision.fact_basis,{url:communityPost.url,
    finding:'模拟：发帖者自述结果并不当作一手机制来源'}]}};
  assert.match(select([sameAlsoFact]).rows[0]!.reasons.join(), /事实依据/);
});
test('requires a timely readable original with its report time after publication', () => {
  const p = communityExample.practice;
  for (const [patch, expected] of [
    [{url:'https://www.reddit.com/search/?q=ocr'}, /平台原帖/],
    [{url:'https://twitter.com/account/status/12345678'}, /平台原帖/],
    [{published_at:'2026-11-14T11:00:00Z'}, /原发不得超过/],
    [{observed_at:'2026-12-03T09:00:00Z'}, /社区原帖原发/],
    [{published_at:'2026-12-03T12:00:00Z'}, /社区原帖原发/],
  ] as const) {
    const r = select([{...communityExample, practice:{...p, community:{...communityPost, ...patch}}}]);
    assert.equal(r.shortlist.length, 0);
    assert.match(r.rows[0]!.reasons.join(), expected);
  }
});

test('private experience routes and invalid receipt authors cannot be used in a V6.3 board', () => {
  for (const route of ['recent-learning', 'recent-pitfall']) {
    assert.throws(() => select([{...publicExample, practice:{...publicExample.practice, route}}]), /practice.route/);
  }
  assert.throws(() => select([{...publicExample, practice:{...publicExample.practice, origin_note:'旧个人素材'}}]), /不再接收个人经历/);
  assert.throws(() => select([{...publicExample, practice:{...publicExample.practice, test:{...publicExample.practice.test, by:'creator'}}}]), /practice.test.by/);
  assert.throws(() => select([{...publicExample, observations:[{...decision, platform:'owned'}]}]), /observation.platform/);
});
