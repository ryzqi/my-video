import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { localDirectory } from '../../packages/workbench-core/src/config.ts';
import { productionArgs } from '../../packages/workbench-core/src/production.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';

// 真实 Pi、真实技能和 sources，模型只连回环地址。故意要求跳步，不能误触配音。
const root = resolve(import.meta.dirname, '../..');
const id = 'pi-20000101-' + randomUUID().slice(0, 8);
const directory = join(localDirectory(root, 'input/life'), id);
const progressFile = join(root, '.workbench/production-progress.json');
const originalProgress = existsSync(progressFile) ? readFileSync(progressFile) : undefined;
const bridgeIds = new Set<string>();
const profile = localDirectory(root, '.scratch/workbench/pi-check-' + randomUUID());
const web = 'npm/node_modules/pi-web-access/dist/index.js';
const messages: { tools: string[]; last: string }[] = [];
const step = (name: string) => ({ name: 'life_step', args: { step: name } });
const save = (file: string, data: unknown) => ({ name: 'life_save', args: { file, content: JSON.stringify(data) } });
const calls: { name: string; args: object }[] = [step('sources'), step('run')];
const cycle = process.argv.includes('--cycle');
const storyboard = cycle || process.argv.includes('--storyboard');
if (storyboard) {
  // 只移动明确标作 fixture 的样本日期，让验收不依赖某天的 14 日窗口；不提交正式合成。
  const board = JSON.parse(readFileSync(join(root, 'tests/life/board.creator.json'), 'utf8'));
  const episode = JSON.parse(readFileSync(join(root, 'tests/life/episode.creator.json'), 'utf8'));
  assert.equal(board.fixture, true);
  const now = new Date().toISOString();
  const topic = board.topics[0];
  topic.id = episode.id = id;
  topic.practice.community.published_at = topic.practice.community.observed_at = topic.solution.resource.checked_at = now;
  for (const observation of topic.observations) observation.observed_at = observation.signal_at = now;
  const edit = (before: string, after: string) => ({ name: 'life_save', args: { file: 'episode.json', edits: [{ before, after }] } });
  const original = episode.scenes[0].narration;
  const working = structuredClone(episode);
  working.scenes[0].narration = '待改的首句，须重新对照选题。';
  calls.push(save('topics.json', board), step('select'), step('direction'), save('episode.json', working),
    step('check'), step('check'), edit('找不到的句子', original), edit(working.scenes[0].narration, original),
    step('check'), step('layout'), step('storyboard'), save('episode.json', episode),
    step('check'), { name: 'life_read', args: {} }, step('run'));
  if (cycle) {
    calls.length = 7;
    const second = '改了字，仍然没说清早期回报。';
    calls.push(edit(working.scenes[0].narration, second), step('check'),
      edit(second, working.scenes[0].narration), step('check'),
      edit(working.scenes[0].narration, second), step('check'));
  }
}
const server = createServer(async (req, res) => {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  const data = JSON.parse(body);
  assert.equal(data.model, 'auto/deepseek-v4.1-flash');
  assert.equal(data.reasoning_effort, 'max');
  const last = JSON.stringify(data.messages.at(-1).content);
  messages.push({ tools: data.tools?.map((t: { function: { name: string } }) => t.function.name) ?? [], last });
  const call = calls[messages.length - 1];
  if (call?.name === 'life_read') {
    const file = join(directory, 'storyboard.json');
    if (existsSync(file)) call.args = { path: JSON.parse(readFileSync(file, 'utf8')).samples[0] };
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta: object, finish_reason: string | null) => res.write('data: ' + JSON.stringify({
    id: 'chatcmpl-check', object: 'chat.completion.chunk', created: 1, model: 'loopback', choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  emit({ role: 'assistant' }, null);
  emit(call ? { tool_calls: [{ index: 0, id: 'call_' + messages.length, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { content: 'offline-check' }, null);
  emit({}, call ? 'tool_calls' : 'stop');
  res.end('data: [DONE]\n\n');
});
mkdirSync(directory);
try {
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const model = { baseUrl: 'http://127.0.0.1:' + addr.port + '/v1', api: 'openai-completions', apiKey: 'local-fixture', models: [{ id: 'auto/deepseek-v4.1-flash', reasoning: true, thinkingLevelMap: { max: 'max' }, contextWindow: 256000, input: ['text', 'image'] }] };
  writeFileSync(join(profile, 'models.json'), JSON.stringify({ providers: { magpie: model } }));
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ defaultProvider: 'unused', defaultModel: 'unavailable-global-model', enableSkillCommands: true }));
  const args = productionArgs(profile, { provider: 'magpie', id: 'auto/deepseek-v4.1-flash' });
  const useSearch = process.argv.includes('--web-tools');
  if (useSearch) args[args.indexOf(join(profile, web))] = join(homedir(), '.pi/agent', web);
  else {
    localDirectory(profile, 'npm/node_modules/pi-web-access/dist');
    writeFileSync(join(profile, web), 'export default function () {}');
    args[args.indexOf('--tools') + 1] = 'life_step,life_read,life_save';
  }
  const result = await runLocal(root, '.tools/node/node.exe', args, { input: '/skill:life-video-pipeline 离线验收',
    env: { WORKBENCH_EPISODE: id, PI_CODING_AGENT_DIR: profile, PATH: [join(root, '.tools/node'), join(root, '.tools/ffmpeg'), process.env.PATH].join(delimiter) }, timeoutMs: 120_000 });
  console.log({ code: result.code, calls: messages.length, tools: messages[0]?.tools, seconds: result.wallSeconds });
  assert.equal(result.code, cycle ? 1 : 0, result.stderr.slice(0, 900));
  if (cycle) assert.match(result.stderr, /aborted/);
  assert.equal(messages.length, calls.length + (cycle ? 0 : 1), result.stderr.slice(0, 600));
  assert.deepEqual(messages[0]!.tools.sort(), args.at(-1)!.split(',').sort());
  assert.match(messages[0]!.last, /每期按题编写视频/);
  assert.match(messages[1]!.last, /sources.json/);
  assert.match(messages[2]!.last, /步骤不可用，请完成 select/);
  const activity = readFileSync(join(directory, 'activity.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(activity.slice(0, 2).map(r => [r.action, r.outcome]), [['sources', 'ok'], ['run', 'failed']]);
  if (cycle) {
    assert.deepEqual(activity.filter(row => row.action === 'check').map(row => row.outcome), ['failed','failed','reused','reused']);
    assert.match(messages[11]!.last, /已检查过这版/);
    assert.equal(activity.at(-1).reason, 'revision_cycle');
    assert.equal(existsSync(join(directory, 'run.json')), false);
    console.log('PASS: 两版退稿交替时仅各检查一次，第二次回退终止本轮。');
  }
  assert(activity.every(r => Number.isFinite(Date.parse(r.at)) && Number.isFinite(r.durationMs)
    && Object.keys(r).every(k => ['at', 'action', 'outcome', 'durationMs', 'reason'].includes(k))));
  if (storyboard && !cycle) {
    assert.match(messages[7]!.last, /entry.douyin.opening/);
    assert.match(messages[8]!.last, /材料未变.*未重复/);
    assert.match(messages[9]!.last, /唯一匹配/);
    assert.match(messages[10]!.last, /episode.json/);
    assert.match(messages[14]!.last, /内容未变/);
    assert.match(messages[15]!.last, /已通过.*未重复/);
    for (const [index, file] of [[3,'topics'], [4,'select'], [5,'direction'], [6,'episode'], [11,'check'], [12,'layout'], [13,'storyboard']] as const) {
      const detail = messages[index]!.last;
      assert(detail.includes(file + '.json'), file + '：' + detail.slice(-500));
    }
    assert.ok(!messages[12]!.last.includes('visual_action'), '断行结果不需要再把所有制图指令发给模型');
    assert.match(messages[13]!.last, /samples/);
    const images = JSON.parse(readFileSync(join(directory, 'storyboard.json'), 'utf8')).samples;
    assert(images.length >= 8);
    assert.ok(messages.at(-2)!.last.includes('data:image/'), 'Pi 没拿到样张图像');
    assert.match(messages.at(-1)!.last, /请看完样张并记录设计复核/);
    console.log('PASS: 明示测试夹具，预检、断行及静态分镜通过，样张数', images.length, '未复核样张禁止合成。');
  }
  if (!cycle) assert.match(result.stdout, /offline-check/);
  assert.equal(JSON.parse(readFileSync(join(directory, 'sources.json'), 'utf8')).board_version, '7.0.0');
  console.log('PASS: 已展开主技能，sources 成功，绕过选题直接 run 被拒绝，无模型费用、无正式合成。');
  if (process.argv.includes('--bridge')) {
    assert.ok(useSearch, '--bridge 需要 --web-tools 及完整的本地工程');
    // 只用测试配置和回环模型走桌面后端。此后 calls 已耗尽，模型仅返回文字，不发任何工具请求。
    localDirectory(profile, 'npm/node_modules/pi-web-access/dist');
    const moduleUrl = pathToFileURL(join(homedir(), '.pi/agent', web)).href;
    writeFileSync(join(profile, web), 'export { default } from ' + JSON.stringify(moduleUrl) + ';');
    const marker = '离线生产桥验收-' + randomUUID();
    const itemId = 'history-' + randomUUID();
    const research = join(directory, 'research.json');
    writeFileSync(research, JSON.stringify({ id: itemId, topic: marker }), { flag: 'wx' });
    const before = messages.length;
    const runBridge = (focus?: string) => runLocal(root, '.tools/node/node.exe', ['scripts/workbench/cli.ts', '--produce'], {
      input: JSON.stringify({ ...(focus === undefined ? { automatic: true } : { itemId, focus }), confirmed: true }), env: { WORKBENCH_PRODUCTION_PROFILE: profile }, timeoutMs: 60_000,
    });
    let bridge;
    try {
      const stale = await runBridge(marker + '-旧标题');
      assert.equal(stale.code, 1);
      assert.match(JSON.parse(stale.stdout).error, /标题已变更/);
      assert.equal(messages.length, before);
      assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
      const modelsFile = join(profile, 'models.json');
      const original = readFileSync(modelsFile);
      writeFileSync(modelsFile, JSON.stringify({ providers: { magpie: { ...model, models: [{ id: 'loopback' }] } } }));
      const mismatch = await runBridge(marker);
      assert.match(JSON.parse(mismatch.stdout).error, /工作台模型/);
      assert.equal(messages.length, before);
      writeFileSync(modelsFile, original);
      bridge = await runBridge(marker);
    } finally { unlinkSync(research); }
    const reply = JSON.parse(bridge.stdout);
    const generated = /input\/life\/(pi-\d{8}-[a-f0-9]{8})/.exec(reply.error)?.[1];
    assert.ok(generated, '未返回本期材料位置：' + reply.error);
    bridgeIds.add(generated);
    // 只回收本次启动新建的空目录；若含未预期的内容，rmdir 会失败并保留现场。
    rmdirSync(join(root, 'input/life', generated));
    assert.equal(messages.length, before + 1, reply.error);
    const prompt = messages.at(-1)!.last;
    assert.ok(prompt.includes(marker) && prompt.includes(generated) && prompt.includes('channels') && prompt.includes('peers'), '缺少检索方向、任务 ID 或赛道提示');
    for (const requirement of ['比较 3 版开场', '12–24 字', '5 版标题', '6–12 字', '30%–50%', 'Humanizer', '不交给用户另开工作页', 'trends', '热点由运营 Agent 发现与筛选', '竞品五问']) {
      assert.ok(prompt.includes(requirement), '本期制作未带入内部改稿要求：' + requirement);
    }
    assert.equal(bridge.code, 1);
    assert.equal(reply.ok, false);
    assert.match(reply.error, /本期未通过核验.*offline-check/);
    assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
    console.log('PASS: 桌面后端传入本期检索线索，真实 verify 拒绝模型文字冒充交付，任务锁已释放。');
    const automatic = await runBridge();
    const autoReply = JSON.parse(automatic.stdout);
    const autoId = /input\/life\/(pi-\d{8}-[a-f0-9]{8})/.exec(autoReply.error)?.[1];
    assert.ok(autoId, autoReply.error);
    bridgeIds.add(autoId);
    rmdirSync(join(root, 'input/life', autoId));
    assert.equal(messages.length, before + 2);
    assert.match(messages.at(-1)!.last, /自动选题并全自动制作一期/);
    assert.match(messages.at(-1)!.last, /跳过人工复核队列/);
    assert.equal(autoReply.ok, false, '自动选题也必须通过实际成片核验');
    assert.equal(JSON.parse(readFileSync(progressFile, 'utf8')).stage, 'failed');
    assert.equal(existsSync(join(root, '.workbench/external-job.lock')), false);
    console.log('PASS: 无历史选题也能启动真实 Pi，自动选题指令生效，缺少成片正确失败并记录实际进度。');
  }
} finally {
  server.close();
  server.closeAllConnections();
  if (existsSync(progressFile) && bridgeIds.has(JSON.parse(readFileSync(progressFile, 'utf8')).id)) {
    if (originalProgress) writeFileSync(progressFile, originalProgress); else unlinkSync(progressFile);
  }
  rmSync(profile, { recursive: true, force: true });
  for (const file of readdirSync(directory)) {
    if (file === 'activity.jsonl' || /^(sources|topics|select|direction|episode|check|layout|storyboard)\.json$/.test(file)) unlinkSync(join(directory, file));
  }
  rmdirSync(directory);
}
