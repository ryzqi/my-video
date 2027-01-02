// 仅使用本机回环页验证真实 ego lite 和宿主脚本，不访问平台账号或修改全局配置。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { loadRuntimeConfig, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { egoRunner, SEARCH_MARKER } from '../../packages/workbench-core/src/ego-runner.ts';
import { platformScript } from '../../packages/workbench-core/src/platform-browser.ts';

const root = resolve(import.meta.dirname, '../..');
const run = egoRunner(loadRuntimeConfig(root), 'platform');
const name = '本机检索与复盘联调 ' + randomUUID().slice(0, 8);
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (req.url?.startsWith('/search/')) {
    res.end('<a href="/video/1234567890123456789">00:15<br>1.2万<br>录音变清单<br>@本机测试</a>');
  } else {
    res.end('<table><tr><th>笔记基础信息</th><th>观看</th><th>封面点击率</th></tr>'
      + '<tr><td>录音笔记<br>发布于2026-12-30 12:00</td><td>100</td><td>12%</td></tr></table>');
  }
});
try {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); assert(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const search = platformScript(name, 'createTaskSpace', 'douyin', 'search', '录音 待办').replace('https://www.douyin.com', origin);
  const works = platformScript(name, 'useTaskSpace', 'xiaohongshu', 'works', '').replace('https://creator.xiaohongshu.com', origin);
  assert(!search.includes('https://') && !works.includes('https://'));
  assert.deepEqual(await run(search), [{ title: '录音变清单', author: '本机测试', likes: '1.2万', url: origin + '/video/1234567890123456789' }]);
  assert.deepEqual(await run(works), [{ title: '录音笔记', published: '2026-12-30 12:00',
    metrics: [{ label: '观看', value: '100' }, { label: '封面点击率', value: '12%' }] }]);
  assert.equal(await run('const task = await useTaskSpace(' + JSON.stringify(name) + ');\nawait task.finish({keep:[]});\nconsole.log('
    + JSON.stringify(SEARCH_MARKER) + ' + JSON.stringify("closed"));'), 'closed');
  const artifact = mkdtempSync(join(localDirectory(root, '.workbench/verification'), 'ego-local-'));
  writeFileSync(join(artifact, 'report.json'), JSON.stringify({ command: 'node tests/workbench/ego.e2e.ts', cwd: root,
    status: 'Verified passing', mode: 'ego lite CLI, loopback only', checks: ['search', 'works', 'finish'], artifact }, null, 2));
  console.log('Verified passing · ego lite 本机联调 ' + artifact);
} finally { server.close(); }
