import test from 'node:test';
import assert from 'node:assert/strict';
import { caseCoverUrl, dispatch } from '../api.ts';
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
test('caseCoverUrl 浏览器媒体桥接仅传已入库caseId，不暴露本地路径', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: {},
    configurable: true
  });
  try {
    assert.equal(await caseCoverUrl('a/b?x=1&path=secret'), '/api/workbench/media?caseId=a%2Fb%3Fx%3D1%26path%3Dsecret');
    assert.equal(await caseCoverUrl('example', 0), '/api/workbench/media?caseId=example&frame=0');
    assert.equal(await caseCoverUrl('example', 2), '/api/workbench/media?caseId=example&frame=2');
    await assert.rejects(caseCoverUrl('example', 3), /帧/);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);else Reflect.deleteProperty(globalThis, 'window');
  }
});
