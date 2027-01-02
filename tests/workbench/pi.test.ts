import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PiBridge, JsonlDecoder } from '../../packages/workbench-core/src/pi-bridge.ts';
import { loadRuntimeConfig } from '../../packages/workbench-core/src/config.ts';

const root = resolve(import.meta.dirname, '../..');
const fixture = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const ledger = path.join(process.cwd(), 'events.jsonl');
const event = type => fs.appendFileSync(ledger, JSON.stringify({type, pid: process.pid, temporary: process.env.TEMP}) + '\n');
event('start');
process.on('exit', () => event('exit'));
process.stderr.write('PRIVATE_DIAGNOSTIC_TOKEN\n');
let eofDelay = 180, ignoreEOF = false, input = '';
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
let previous = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  input += chunk;
  let index;
  while ((index = input.indexOf('\n')) >= 0) {
    const command = JSON.parse(input.slice(0, index)); input = input.slice(index + 1);
    event(command.type);
    if (command.type === 'new_session') {
      const reply = {type:'response', command:'new_session', id:command.id, success:true, data:{cancelled:false}};
      send({...reply, id:'unrelated'});
      send({type:'agent_settled'});
      if (previous === 'cancel') reply.data.cancelled = true;
      if (previous === 'fail') reply.success = false;
      if (previous === 'missing') delete reply.data;
      setTimeout(() => { event('reset-ack'); send(reply); }, 50);
      continue;
    }
    const mode = previous = command.message;
    if (mode === 'early') { setTimeout(() => process.exit(0), 20); continue; }
    if (mode === 'handled') { send({type:'response', id:command.id, success:true, data:{disposition:'handled'}}); continue; }
    if (mode !== 'noack') send({type:'response', id:command.id, success:true, data:{disposition:'started'}});
    if (mode === 'hold') continue;
    if (mode === 'invalid') { process.stdout.write('not-json\n'); continue; }
    if (mode === 'oversize') { ignoreEOF = true; setInterval(() => {}, 1000); send({type:'message_update', assistantMessageEvent:{type:'text_delta', delta:'x'.repeat(200001)}}); continue; }
    send({type:'message_end', message:{role:'assistant', content:[{type:'text', text:'中文😀\u2028段\u2029尾'}]}});
    send({type:'agent_end'});
    setTimeout(() => { event('settled'); send({type:'agent_settled'}); if (mode === 'noack') setTimeout(() => process.exit(0), 30); }, mode === 'slow' ? 350 : 45);
  }
});
process.stdin.on('end', () => { event('eof'); if (!ignoreEOF) setTimeout(() => process.exit(0), eofDelay); });
`;
interface Event { type: string; pid: number; temporary: string }
async function sandbox(run: (bridge: PiBridge, directory: string, events: () => Event[]) => Promise<void>, idleMs = 300_000): Promise<void> {
  const base = join(root, '.scratch/workbench'); mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, 'pi-test-'));
  let bridge: PiBridge | undefined;
  try {
    const nodeDirectory = join(directory, '.tools/node'); mkdirSync(nodeDirectory, { recursive: true });
    linkSync(join(root, '.tools/node/node.exe'), join(nodeDirectory, 'node.exe'));
    const cliDirectory = join(directory, 'node_modules/@earendil-works/pi-coding-agent/dist'); mkdirSync(cliDirectory, { recursive: true });
    writeFileSync(join(cliDirectory, '../package.json'), '{"type":"commonjs"}');
    writeFileSync(join(cliDirectory, 'cli.js'), fixture);
    bridge = new PiBridge({ ...loadRuntimeConfig(directory), piProvider: 'fixture', piModel: 'fixture' }, idleMs);
    const events = (): Event[] => { try { return readFileSync(join(directory, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { return []; } };
    await run(bridge, directory, events);
  } finally {
    try { await bridge?.close(); } finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
async function until(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!predicate()) { assert.ok(Date.now() < deadline, '等待夹具事件超时'); await delay(10); }
}
function assertClean(directory: string): void { assert.deepEqual(readdirSync(join(directory, '.scratch/workbench')), []); }

test('PiBridge close 后立即重试：旧代退出、目录清理之后才启动新代，busy 同步排他', async () => {
  await sandbox(async (bridge, directory, events) => {
    assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
    const closing = bridge.close();
    const retry = bridge.prompt('slow');
    await assert.rejects(bridge.prompt('ok'), /正在运行/);
    assert.equal(await retry, '中文😀\u2028段\u2029尾');
    await closing;
    const records = events();
    const firstExit = records.findIndex(event => event.type === 'exit');
    const secondStart = records.findIndex((event, index) => index > 0 && event.type === 'start');
    assert.ok(firstExit >= 0 && secondStart > firstExit, '不得在旧代退出前启动新代');
    await bridge.close(); assertClean(directory);
  });
});

test('PiBridge 显式 close 幂等，活动 prompt 返回前确认退出和目录清理', async () => {
  await sandbox(async (bridge, directory, events) => {
    const pending = assert.rejects(bridge.prompt('hold'), /会话已关闭/);
    await until(() => events().some(event => event.type === 'prompt'));
    const first = bridge.close(); const second = bridge.close();
    assert.equal(first, second, '同一次关闭必须共享 Promise');
    await assert.rejects(bridge.prompt('ok'), /正在运行/);
    await pending;
    assert.ok(events().some(event => event.type === 'exit'));
    assertClean(directory);
    await Promise.all([first, second, bridge.close()]);
  });
});

test('PiBridge idle 回收后下一次 prompt 使用新代', async () => {
  await sandbox(async (bridge, directory, events) => {
    await bridge.prompt('ok');
    await until(() => events().some(event => event.type === 'eof'));
    assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
    assert.equal(events().filter(event => event.type === 'start').length, 2);
    await bridge.close(); assertClean(directory);
  }, 20);
});

for (const [mode, error] of [['early', /退出/], ['noack', /退出/], ['handled', /扩展处理/], ['invalid', /JSONL/]] as const) {
  test(`PiBridge ${mode} 错误返回前清理旧代，并可立即重试`, async () => {
    await sandbox(async (bridge, directory, events) => {
      await assert.rejects(bridge.prompt(mode), error);
      assert.ok(events().some(event => event.type === 'exit'));
      assertClean(directory);
      assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
    });
  });
}

test('PiBridge 超限走强杀路径，拒绝返回前确认 close 和目录清理', async () => {
  await sandbox(async (bridge, directory, events) => {
    await assert.rejects(bridge.prompt('oversize'), /过长/);
    const pid = events().find(event => event.type === 'start')!.pid;
    assert.throws(() => process.kill(pid, 0));
    assertClean(directory);
    assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
  });
});

test('PiBridge 等待 agent_settled，不把 agent_end 当最终结果', async () => {
  await sandbox(async (bridge, _directory, events) => {
    assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
    assert.ok(events().some(event => event.type === 'settled'));
    assert.equal(await bridge.prompt('ok'), '中文😀\u2028段\u2029尾');
    assert.equal(events().filter(event => event.type === 'start').length, 1);
    assert.deepEqual(events().map(event => event.type), ['start', 'prompt', 'settled', 'new_session', 'reset-ack', 'prompt', 'settled']);
  });
});

for (const mode of ['cancel', 'fail', 'missing']) {
  test(`PiBridge new_session ${mode} 不发送后续材料，清理后才可重试`, async () => {
    await sandbox(async (bridge, directory, events) => {
      await bridge.prompt(mode);
      await assert.rejects(bridge.prompt('second'), /新会话/);
      assert.equal(events().filter(event => event.type === 'prompt').length, 1);
      assertClean(directory);
      await bridge.prompt('retry');
      assert.equal(events().filter(event => event.type === 'start').length, 2);
    });
  });
}

test('JsonlDecoder 仅按 LF 分帧，接受 CRLF、分块与 Unicode 分隔符', () => {
  const decoder = new JsonlDecoder();
  assert.deepEqual(decoder.feed('{"text":"中\u2028'), []);
  assert.deepEqual(decoder.feed('文\u2029😀"}\r\n\n{"ok":true}\n'), [{text:'中\u2028文\u2029😀'}, {ok:true}]);
  assert.throws(() => decoder.feed('not-json\n'));
  assert.throws(() => new JsonlDecoder().feed('x'.repeat(4_000_001)), /过大/);
});

test('PiBridge 实际 Pi RPC 的两次本机模型请求不含历史、项目指令或工具', async () => {
  await sandbox(async (bridge, directory) => {
    const payloads: { model: string; reasoning_effort?: string; messages: { role: string; content: unknown }[]; tools?: unknown[] }[] = [];
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request.setEncoding('utf8')) body += chunk;
      payloads.push(JSON.parse(body));
      const chunk = { id: 'test', object: 'chat.completion.chunk', model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: `REPLY_${payloads.length}` }, finish_reason: 'stop' }] };
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    });
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address(); assert.ok(address && typeof address !== 'string');
      const origin = `http://127.0.0.1:${address.port}`;
      const agent = join(directory, '.workbench/pi'); mkdirSync(agent, { recursive: true });
      writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { fixture: {
        baseUrl: `${origin}/v1`, api: 'openai-completions', apiKey: randomUUID(), models: [{ id: 'fixture', reasoning: true, thinkingLevelMap: { max: 'max' } }],
      } } }));
      writeFileSync(join(directory, 'AGENTS.md'), 'DO_NOT_SEND_AGENTS');
      const cli = 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js';
      writeFileSync(join(directory, cli), `
        process.env.PI_OFFLINE = '1';
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (input, options) => {
          if (new URL(input.url ?? input).origin !== ${JSON.stringify(origin)}) throw new Error('仅允许本机模拟模型');
          return originalFetch(input, { ...options, redirect: 'error' });
        };
        import(${JSON.stringify(pathToFileURL(join(root, cli)).href)});
      `);
      assert.equal(await bridge.prompt('MATERIAL_ONE'), 'REPLY_1');
      assert.equal(await bridge.prompt('MATERIAL_TWO'), 'REPLY_2');
      await bridge.close();
      assert.equal(payloads.length, 2);
      for (const [index, payload] of payloads.entries()) {
        assert.equal(payload.model, 'fixture');
        assert.equal(payload.reasoning_effort, 'max');
        assert.equal(JSON.stringify(payload).includes('DO_NOT_SEND_AGENTS'), false);
        assert.deepEqual(payload.messages.map(item => item.role), ['system', 'user']);
        assert.match(String(payload.messages[0].content), /中文内容编辑/);
        assert.deepEqual(payload.messages[1].content, [{ type: 'text', text: ['MATERIAL_ONE', 'MATERIAL_TWO'][index] }]);
        assert.equal(payload.tools?.length ?? 0, 0);
      }
      assert.doesNotMatch(JSON.stringify(payloads[1]), /MATERIAL_ONE|REPLY_1/);
      assert.deepEqual(readdirSync(agent, { recursive: true }).filter(file => file.toString().endsWith('.jsonl')), []);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
