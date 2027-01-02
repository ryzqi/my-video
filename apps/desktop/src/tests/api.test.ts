import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch, parseAgentState } from '../api.ts';
test('资料未变时复用已校验对象，任务开关仍更新，版本不符不能沿用旧资料', () => {
  const workspace = { version: 1, run: null, topics: [], peers: [], reviews: [], inputs: { platform: null, feed: null, evidence: [], inspectComplete: false } };
  const reply = { active: false, enabled: true, error: null, revision: '1', workspace };
  const first = parseAgentState(reply);
  const unchanged = { ...reply, workspace: null };
  assert.equal(parseAgentState(unchanged, first), first);
  const running = parseAgentState({ ...unchanged, active: true }, first);
  assert.equal(running.active, true);
  assert.equal(running.workspace, first.workspace);
  assert.throws(() => parseAgentState(unchanged));
  assert.throws(() => parseAgentState({ ...unchanged, revision: '2' }, first));
  assert.throws(() => parseAgentState({ ...reply, revision: '2', workspace: {} }, first));
});
test('dispatch 浏览器桥接使用真实 WorkRequest 并解包响应', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'window', {
    value: {},
    configurable: true
  });
  try {
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, '/api/workbench');
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), {
        action: 'snapshot'
      });
      return new Response(JSON.stringify({
        ok: true,
        data: {
          topics: []
        }
      }), {
        status: 200
      });
    };
    assert.deepEqual(await dispatch({
      action: 'snapshot'
    }), {
      topics: []
    });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('dispatch 不把工具错误、HTTP失败或畸形响应伪装为成功', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'window', {
    value: {},
    configurable: true
  });
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({
      ok: false,
      error: '未登录，请人工接管'
    }));
    await assert.rejects(dispatch({
      action: 'run_radar',
      data: {
        seedId: 'test'
      }
    }), /未登录，请人工接管/);
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: 'Blocked: 缺少项目内工具', code: 2 }), { status: 400 });
    await assert.rejects(dispatch({ action: 'snapshot' }), /Blocked: 缺少项目内工具/);
    globalThis.fetch = async () => new Response('{}', {
      status: 503
    });
    await assert.rejects(dispatch({
      action: 'snapshot'
    }), /503/);
    globalThis.fetch = async () => new Response(JSON.stringify({
      ok: 'true',
      data: []
    }));
    await assert.rejects(dispatch({
      action: 'snapshot'
    }), /无效响应/);
    globalThis.fetch = async () => new Response(JSON.stringify(null));
    await assert.rejects(dispatch({
      action: 'snapshot'
    }), /无效响应/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);else Reflect.deleteProperty(globalThis, 'window');
  }
});
