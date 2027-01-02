import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { practiceModel, runPracticeAgent } from '../../packages/workbench-core/src/practice.ts';

// 只让真实 Pi 在工程目录运行；采集缓存和模型配置均属于本次临时工作区。
const project = resolve(import.meta.dirname, '../..');
const queries = ['录音自动分说话人', '照片变表格', '旧照片修复'];
const replies = [{ action: 'search', queries }, { action: 'keep', ids: [1] }];
const requests: { model: string; reasoning_effort?: string; tools?: unknown[]; messages: { role: string; content: unknown }[] }[] = [];
const server = createServer(async (req, res) => {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  requests.push(JSON.parse(body));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta: object, finish_reason: string | null) => res.write('data: ' + JSON.stringify({
    id: 'chatcmpl-practice', object: 'chat.completion.chunk', created: 1, model: 'loopback', choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  emit({ role: 'assistant', content: JSON.stringify(replies[requests.length - 1] ?? {}) }, null);
  emit({}, 'stop');
  res.end('data: [DONE]\n\n');
});

const fixture = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'practice-check-'));
try {
  const root = localDirectory(fixture, 'workspace');
  const fixtureProfile = localDirectory(fixture, 'profile');
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const model = { baseUrl: `http://127.0.0.1:${addr.port}/v1`, api: 'openai-completions', apiKey: 'offline-fixture', models: [{ id: 'auto/deepseek-v4.1-flash', reasoning: true, thinkingLevelMap: { max: 'max' }, contextWindow: 256000, input: ['text'] }] };
  const modelsPath = join(fixtureProfile, 'models.json');
  writeFileSync(modelsPath, JSON.stringify({ providers: { magpie: model } }));
  writeFileSync(join(fixtureProfile, 'settings.json'), JSON.stringify({ defaultProvider: 'unused', defaultModel: 'unavailable-global-model' }));
  const privateMarker = randomUUID();
  writeFileSync(join(fixtureProfile, 'AGENTS.md'), privateMarker);
  writeFileSync(join(fixtureProfile, 'APPEND_SYSTEM.md'), privateMarker);
  const ad = { url: 'https://www.douyin.com/video/1234567890123456789', title: '会议录音课程', excerpt: '报名优惠' };
  const tip = { url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567', title: '表格识别', excerpt: '拍照后导出表格' };
  const { feed, cached } = await runPracticeAgent(root, async () => ({
    ...await practiceModel(fixtureProfile),
    async search(words) {
      assert.equal(requests.length, 1);
      assert.deepEqual(words, queries);
      const pages = [[ad], [], [], [{ ...tip, url: tip.url + '?from=' + privateMarker }], [], []];
      return { pages: pages.map(rows => ({ rows, capturedAt: new Date().toISOString() })), finish: 'closed' };
    },
  }));
  assert.equal(cached, false);
  assert.equal(feed.outcome, 'complete');
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.model, 'auto/deepseek-v4.1-flash');
    assert.equal(request.reasoning_effort, 'max');
    assert.deepEqual(request.tools ?? [], []);
    assert.deepEqual(request.messages.map(m => m.role), ['system', 'user']);
    const payload = JSON.stringify(request);
    assert(!payload.includes(privateMarker), '附加提示不得进入请求');
    assert(!payload.includes(JSON.stringify(project).slice(1, -1)) && !payload.includes(project.replaceAll('\\', '/')), '请求泄露项目路径');
    assert(!/working directory|当前工作目录/i.test(payload));
    assert(!/https?:\/\/|workbench\.sqlite|life-video-pipeline|AGENTS\.md/i.test(payload));
  }
  const prompts = requests.map(({ messages }) => {
    const content = messages[1].content;
    if (typeof content === 'string') return content;
    assert(Array.isArray(content) && content.length === 1 && content[0].type === 'text');
    return content[0].text;
  });
  assert.match(prompts[0], /"action":"search"/);
  const review = prompts[1];
  assert.match(review, /"action":"keep"/);
  for (const row of [ad, tip]) assert(review.includes(row.title) && review.includes(row.excerpt));
  assert.deepEqual(feed.queries, queries);
  assert(feed.items[0].capturedAt >= feed.attemptedAt);
  assert.deepEqual(feed.items, [{ ...tip, platform: 'xiaohongshu', query: queries[1], capturedAt: feed.items[0].capturedAt }]);
  assert.deepEqual(readdirSync(root), ['.workbench']);
  assert.deepEqual(readdirSync(join(root, '.workbench')), ['practice-feed.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.workbench/practice-feed.json'), 'utf8')), feed);
  for (const invalid of [{ providers: { other: model } }, { providers: { magpie: { ...model, models: [{ id: 'loopback' }] } } }]) {
    writeFileSync(modelsPath, JSON.stringify(invalid));
    await assert.rejects(practiceModel(fixtureProfile), /工作台模型/);
    assert.equal(requests.length, 2);
  }
  writeFileSync(modelsPath, JSON.stringify({ providers: { magpie: { ...model, models: [{ ...model.models[0], thinkingLevelMap: { max: null } }] } } }));
  await assert.rejects(practiceModel(fixtureProfile), /不支持.*max/);
  assert.equal(requests.length, 2);
  console.log('PASS: 工作台精确选择 auto/deepseek-v4.1-flash / max，全局默认不影响请求；两次回环完成扩词与筛选，无工具或私有上下文。');
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(fixture, { recursive: true, force: true });
}
