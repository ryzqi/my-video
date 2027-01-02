import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { loadRuntimeConfig, localDirectory, runtimeSettings } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { parseWorkspaceSnapshot } from '../../packages/schema/src/guards.ts';

const project = resolve(import.meta.dirname, '../..');
function isolated(t: TestContext) {
  const directory = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'entry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cwd = localDirectory(directory, 'caller');
  const env = localEnvironment(directory, directory, { WORKBENCH_ROOT: directory, NODE_DISABLE_COMPILE_CACHE: '1' });
  return (code: string, entry: string, arg?: string) => spawnSync(join(project, '.tools/node/node.exe'), ['--input-type=module', '-e', code, entry, ...(arg ? [arg] : [])], { cwd, env, encoding: 'utf8', timeout: 20_000 });
}

test('首页和未启用的启动任务不加载 RSS 解析器，原生任务只回传开关', t => {
  const run = isolated(t);
  const code = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    import { Readable } from 'node:stream';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'jsdom') throw Error('本地读取不应加载 jsdom');
      return next(specifier, context);
    } });
    Object.defineProperty(process, 'stdin', { value: Readable.from([Buffer.from('{"action":"studio"}')]) });
    process.argv.push('--status-only');
    await import(pathToFileURL(process.argv[1]));
  `;
  const entry = join(project, 'scripts/workbench/cli.ts');
  const startup = run(code, entry, '--agent-startup');
  assert.equal(startup.status, 0, startup.stderr + startup.stdout);
  assert.deepEqual(JSON.parse(startup.stdout), { ok: true, data: { enabled: false } });
  const studio = run(code, entry, '--request');
  assert.equal(studio.status, 0, studio.stderr + studio.stdout);
  assert.equal(JSON.parse(studio.stdout).data.settings.tools.length > 0, true);
});

test('桌面 CLI：拆在中文及 emoji 中间的 UTF-8 字节按原样入库，按字节限额', t => {
  const run = isolated(t);
  const entry = join(project, 'scripts/workbench/cli.ts');
  const title = '清单😀分组';
  const input = { action: 'save_topic', data: { title, singlePayoff: '按步骤分组', evidenceUrl: 'https://example.org/source', sourceViralId: null, contentFormat: 'dy_video', status: 'idea', priority: 2, scheduledDate: null, targetPlatforms: ['douyin'] } };
  const request = (bytes: string) => run(`
    import { Readable } from 'node:stream';
    import { pathToFileURL } from 'node:url';
    const buffer = ${bytes};
    const index = buffer.indexOf('清') + 1;
    const next = buffer.indexOf('😀') + 2;
    Object.defineProperty(process, 'stdin', { value: Readable.from([buffer.subarray(0, index), buffer.subarray(index, next), buffer.subarray(next)]) });
    await import(pathToFileURL(process.argv[1]));
  `, entry, '--request');
  const result = request(`Buffer.from(${JSON.stringify(JSON.stringify(input))})`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const large = request(`Buffer.from('清😀' + '字'.repeat(840000))`);
  assert.equal(large.status, 1);
  assert.match(large.stdout, /2.5 MB/);
  const saved = run(`import { pathToFileURL } from 'node:url'; await import(pathToFileURL(process.argv[1]));`, entry, 'snapshot');
  assert.equal(saved.status, 0, saved.stderr);
  assert.deepEqual(parseWorkspaceSnapshot(JSON.parse(saved.stdout).data).topics.map(topic => topic.title), [title]);
});

test('路径：项目外文件、UNC 及设备路径在尝试解析或访问前即被拒绝，保留本地 Tauri 路径', t => {
  const run = isolated(t);
  const result = run(
    `import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { pathToFileURL } from 'node:url';
      import { join, resolve, toNamespacedPath } from 'node:path';
      import assert from 'node:assert/strict';
      const project = process.env.WORKBENCH_ROOT;
      const target = join(project, '本地文件.txt');
      fs.writeFileSync(target, 'test');
      const configUrl = pathToFileURL(process.argv[1]);
      const { inside } = await import(configUrl);
      const { WorkbenchService } = await import(new URL('./service.ts', configUrl));
      const service = new WorkbenchService({ rootDir: project, dbPath: ':memory:', external: async () => { throw new Error('不应启动外部工具'); } });
      const real = fs.realpathSync;
      const visited = [];
      fs.realpathSync = path => {
        if (path === project || path === target) return real(path);
        visited.push(path);
        throw new Error('不应查询目标');
      };
      syncBuiltinESMExports();
      try {
        for (const path of ['../outside.mp4', resolve(project, '../other/movie.mp4'), '//shared.invalid/media/movie.mp4', '//?/UNC/shared.invalid/media/movie', '//./pipe/test', 'Z:/outside/file.mp4']) {
          assert.throws(() => inside(project, path), /项目外/);
          await assert.rejects(service.execute({ action: 'transcribe', data: { path } }), /项目外/);
        }
        assert.deepEqual(visited, []);
        assert.equal(inside(project, '本地文件.txt'), target);
        assert.equal(inside(project, toNamespacedPath(target)), target);
      } finally { service.close(); }`, join(project, 'packages/workbench-core/src/config.ts'));
  assert.equal(result.status, 0, result.stderr);
});

test('更新目标仅接受非负整数；诊断按项目目录检测真实工具文件，不把配置开关当作可用配方', t => {
  const directory = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'settings-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(localDirectory(directory, 'config'), 'workbench.local.json');
  const settings = () => runtimeSettings(loadRuntimeConfig(directory));
  assert.equal(settings().dailyDouyin, 1);
  assert.equal(settings().dailyXhs, 1);
  writeFileSync(path, JSON.stringify({ weeklyXhs: 7 }));
  assert.throws(settings, /weeklyXhs 已移除/);
  writeFileSync(path, JSON.stringify({ weeklyXhs: 0 }));
  assert.throws(settings, /weeklyXhs 已移除/);
  for (const value of [-1, 0.5, null, '3', true, 1e23]) {
    for (const key of ['dailyDouyin', 'dailyXhs']) {
      writeFileSync(path, JSON.stringify({ [key]: value }));
      assert.throws(settings, /非负整数/);
    }
  }
  writeFileSync(path, JSON.stringify({ dailyDouyin: 0, dailyXhs: 2, browserEnabled: true, egoGuideVerified: true }));
  assert.equal(settings().dailyDouyin, 0);
  assert.equal(settings().dailyXhs, 2);
  assert.equal(settings().browserEnabled, false);
  assert.equal(settings().autoDiscovery, false);
  writeFileSync(join(localDirectory(directory, '.tools/ego/Application/0.6.6.32'), 'ego-browser.exe'), '只测配置，不运行');
  assert.equal(settings().autoDiscovery, false);
  writeFileSync(path, JSON.stringify({ browserEnabled: true, practiceAgentEnabled: true, egoGuideVerified: true }));
  assert.equal(settings().autoDiscovery, true);
  assert.equal(settings().browserEnabled, false, '公开检索不得解锁平台填表和回采');
  assert.equal(settings().douyinDraftEnabled, false, '采集授权不包含新片上传');
  const draft = { browserEnabled: true, egoGuideVerified: true, douyinDraftEnabled: true };
  for (const change of [{ browserEnabled: false }, { egoGuideVerified: false }, { egoExecutable: 'wrong.exe' }]) {
    writeFileSync(path, JSON.stringify({ ...draft, ...change }));
    assert.equal(settings().douyinDraftEnabled, false);
  }
  writeFileSync(path, JSON.stringify(draft));
  assert.equal(settings().douyinDraftEnabled, true);
  assert.equal(settings().autoDiscovery, false);
  assert.equal(settings().browserEnabled, false, '不得解锁通用队列');
  assert.equal(settings().tools.find(item => item.name === '封面 Chromium')?.installed, false);
  assert.equal(settings().tools.find(item => item.name === '项目内 Rust')?.installed, false);
  const wrong = join(localDirectory(directory, 'node_modules/playwright-core'), '.local-browsers');
  writeFileSync(wrong, '此处不是浏览器目录');
  assert.equal(settings().tools.find(item => item.name === '封面 Chromium')?.installed, false);
  rmSync(wrong);
  const shell = join(localDirectory(directory, 'node_modules/playwright-core/.local-browsers/chromium_headless_shell-123/chrome-headless-shell-win64'), 'chrome-headless-shell.exe');
  writeFileSync(shell, '仅检测文件，不执行');
  assert.equal(settings().tools.find(item => item.name === '封面 Chromium')?.path, shell);
  assert.equal(settings().tools.find(item => item.name === '封面 Chromium')?.installed, true);
});

test('工作台默认模型和 max 独立于全局设置，兼容空配置并校验思考档位', t => {
  const directory = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'pi-settings-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(localDirectory(directory, 'config'), 'workbench.local.json');
  const check = () => {
    const config = loadRuntimeConfig(directory);
    const settings = runtimeSettings(config);
    for (const value of [config, settings]) {
      assert.equal(value.piProvider, 'magpie');
      assert.equal(value.piModel, 'auto/deepseek-v4.1-flash');
      assert.equal(value.piThinkingLevel, 'max');
    }
  };
  check();
  writeFileSync(path, JSON.stringify({ piProvider: null, piModel: null }));
  check();
  writeFileSync(path, JSON.stringify({ piProvider: 'fixture', piModel: 'custom', piThinkingLevel: 'high' }));
  const configured = loadRuntimeConfig(directory);
  assert.equal(configured.piProvider, 'fixture');
  assert.equal(configured.piModel, 'custom');
  assert.equal(configured.piThinkingLevel, 'high');
  for (const piThinkingLevel of ['auto', '', 1, true, null]) {
    writeFileSync(path, JSON.stringify({ piThinkingLevel }));
    assert.throws(() => loadRuntimeConfig(directory), /piThinkingLevel/);
  }
});

test('模型直接入口：从其他目录启动，下载失败只在脚本所属项目暂存', t => {
  const root = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'model-entry-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = localDirectory(root, 'caller');
  const sandbox = localDirectory(root, 'project');
  for (const path of ['scripts/workbench/models.ts', 'scripts/workbench/download.ts', 'packages/workbench-core/src/config.ts', 'packages/workbench-core/src/process.ts', 'packages/schema/src/guards.ts', 'packages/schema/src/index.ts']) {
    localDirectory(sandbox, dirname(path));
    copyFileSync(join(project, path), join(sandbox, path));
  }
  const result = spawnSync(join(project, '.tools/node/node.exe'), ['--input-type=module', '-e', `
    import { pathToFileURL } from 'node:url';
    globalThis.fetch = async () => { throw new Error('离线中止下载'); };
    await import(pathToFileURL(process.argv[1]));
  `, join(sandbox, 'scripts/workbench/models.ts')], { cwd, env: localEnvironment(root, root), encoding: 'utf8', timeout: 15_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /离线中止下载|System32\/tar.exe/u);
  assert.deepEqual(readdirSync(cwd), []);
  assert.deepEqual(readdirSync(join(sandbox, '.tools/models')), []);
  assert.deepEqual(readdirSync(join(sandbox, '.scratch/workbench')), []);
});
