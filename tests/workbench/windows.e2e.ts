import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseWorkspaceSnapshot } from '../../packages/schema/src/guards.ts';
import { inside, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { WorkbenchStore } from '../../packages/workbench-core/src/store.ts';

// 用真正的安装包和窗口，不从源码启动开发服务器，不读写日常资料库。
if (process.platform !== 'win32') throw new Error('需要 Windows x64 和系统 WebView2。');
const project = resolve(import.meta.dirname, '../..');
const installer = inside(project, 'dist/workbench/CreatorWorkbench-x64-setup.exe');
const scratch = mkdtempSync(join(localDirectory(project, '.scratch/workbench'), 'windows-'));
const app = join(scratch, '本地 工作台');
const env = localEnvironment(scratch, scratch, { PI_OFFLINE: '1', NODE_DISABLE_COMPILE_CACHE: '1' });
function execute(exe: string, args: string[], input?: unknown, expected = 0) {
  // NSIS 要求 /D=... 是最后一个参数，含空格也不能带引号。
  const result = spawnSync(exe, args, { cwd: scratch, env, encoding: 'utf8', windowsHide: true,
    windowsVerbatimArguments: exe === installer,
    input: input === undefined ? undefined : JSON.stringify(input), timeout: 240_000, maxBuffer: 8_000_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, expected, `${exe}: ${result.stderr.slice(-800)} ${result.stdout.slice(0, 400)}`);
  return result.stdout;
}
const guard = ['--import', new URL('../../scripts/workbench/package-guard.ts', import.meta.url).href];
function request(input: unknown, expected = 0) {
  const reply = JSON.parse(execute(inside(app, '.tools/node/node.exe'), [...guard, inside(app, 'scripts/workbench/cli.ts'), '--request'], input, expected));
  assert.equal(reply.ok, expected === 0);
  return reply;
}
function launch(closeDuringJob = false) {
  // 标题在 React 校验过 Rust → Node → SQLite 快照之后更新，不把单纯出现进程当作成功。
  const script = `
    $ErrorActionPreference='Stop'
    $ProgressPreference='SilentlyContinue'
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=Start-Process -FilePath '.\\本地 工作台\\创作者工作台.exe' -PassThru
    try {
      ${closeDuringJob ? `
      $lock='.\\本地 工作台\\.workbench\\external-job.lock'
      while (!(Test-Path -LiteralPath $lock)) {
        if ($p.HasExited -or $clock.ElapsedMilliseconds -gt 20000) { throw '外部任务未获得项目锁' }
        Start-Sleep -Milliseconds 40
      }
      if (!$p.CloseMainWindow()) { throw '未能发起关闭请求' }
      do {
        Start-Sleep -Milliseconds 40
        $p.Refresh()
        if ($p.HasExited -or $clock.ElapsedMilliseconds -gt 24000) { throw '关闭请求没有受到任务保护' }
      } until ($p.MainWindowTitle -like '*本地任务处理中*')
      ` : ''}
      do {
        Start-Sleep -Milliseconds 40
        $p.Refresh()
        if($p.HasExited) { throw "窗口提前退出 $($p.ExitCode)" }
        if($clock.ElapsedMilliseconds -gt ${closeDuringJob ? 150000 : 30000}) { throw "未收到 UI 已连接信号 $($p.MainWindowTitle)" }
      } until ($p.MainWindowTitle -eq '创作者工作台 · 本地资料已连接')
      $clock.Stop()
      $children=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id)" -Property Name,ProcessId)
      if ($children.Name -notcontains 'msedgewebview2.exe') { throw "没有 WebView2 子进程: $($children.Name)" }
      if (!$p.CloseMainWindow() -or !$p.WaitForExit(12000) -or $p.ExitCode -ne 0) { throw '原生窗口未正常退出' }
      $clock.ElapsedMilliseconds
    } finally {
      if (!$p.HasExited) { & "$env:SystemRoot\\System32\\taskkill.exe" /PID $p.Id /T /F | Out-Null }
      $p.Dispose()
    }`;
  const output = execute(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
  assert.ok(Number(output) > 0);
  return Number(output);
}
try {
  const args = ['/S', `/D=${app}`];
  execute(installer, args);
  for (const path of ['.workbench', '.scratch', 'output', '.git', 'config/workbench.local.json', '.tools/cargo']) {
    assert.equal(existsSync(join(app, path)), false, `不应包含 ${path}`);
  }
  const firstMs = launch();
  assert.ok(readdirSync(inside(app, '.workbench/webview')).length > 0);
  const snapshot = () => parseWorkspaceSnapshot(request({ action: 'snapshot' }).data);
  const fresh = snapshot();
  assert.equal(fresh.settings.rootDir, app);
  assert.equal(fresh.topics.length, 0);
  for (const name of ['Node', 'FFmpeg', 'FFprobe', 'Pi RPC', 'SenseVoice int8', 'Silero VAD', '封面 Chromium']) {
    assert.ok(fresh.settings.tools.some(tool => tool.name === name && tool.installed), `${name} 未随包提供`);
  }
  const node = inside(app, '.tools/node/node.exe');
  const piArgs = [...guard, inside(app, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'), '--version'];
  const pi = execute(node, piArgs);
  assert.match(pi, /1\.12\.0/u);
  // 故意移走一个被 Pi 真正加载的依赖。上级源码目录虽然也有该包，隔离检查必须失败。
  const dependency = inside(app, 'node_modules/@earendil-works/pi-ai');
  const withheld = join(scratch, 'withheld');
  renameSync(dependency, withheld);
  try {
    const missing = spawnSync(node, piArgs, { cwd: scratch, env, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /安装包从外部解析了模块|ERR_MODULE_NOT_FOUND/u);
    assert.match(missing.stderr, /pi-ai/u);
  } finally { renameSync(withheld, dependency); }
  const title = '打包验收 · 中文😀';
  request({ action: 'save_topic', data: { title, singlePayoff: '查看一条清单', evidenceUrl: 'https://example.org/check', sourceViralId: null, contentFormat: 'dy_video', status: 'idea', priority: 2, scheduledDate: null, targetPlatforms: ['douyin'] } });
  const topicId = snapshot().topics[0].id;
  for (const status of ['payoff_locked', 'packaging']) request({ action: 'transition_topic', data: { id: topicId, status } });
  const script = request({ action: 'save_script', data: {
    topicId, hookVariants: ['清单又乱了？'], chosenHook: '清单又乱了？', firstFrameSpec: '首屏显示散落的清单',
    coverSpec: { headline: '清单整理只需三步', subtitle: '先统一字段再排序', theme: 'blue' },
    dyTitle: '用清单整理工具把步骤讲清楚', xhsTitle: '清单整理的三个步骤', rawBody: '', trimmedBody: '',
  } }).data;
  request({ action: 'transition_topic', data: { id: topicId, status: 'editing' } });
  const pngMs: number[] = [];
  for (const [platform, height] of [['douyin', 1920], ['xiaohongshu', 1440]] as const) {
    const started = performance.now();
    const output = request({ action: 'export_cover', data: { scriptId: script.id, platform } }).data;
    pngMs.push(Math.round(performance.now() - started));
    const bytes = readFileSync(inside(app, output.path));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), 1080);
    assert.equal(bytes.readUInt32BE(20), height);
    assert.equal(bytes.subarray(-8, -4).toString(), 'IEND');
  }
  const denied = request({ action: 'initialize_asr', data: { profile: 'whisper' } }, 2);
  assert.match(denied.error, /Blocked/u);
  request({ action: 'initialize_asr', data: { profile: 'sensevoice' } });
  if (process.argv[2]) {
    const source = inside(project, process.argv[2]);
    const clip = join(app, '中文实测.mp4');
    copyFileSync(source, clip);
    const { segments, frames, wallSeconds, durationSeconds } = request({ action: 'transcribe', data: { path: clip } }).data;
    assert.ok(segments.some((row: { text: string }) => /\p{Script=Han}/u.test(row.text)));
    assert.equal(frames.length, 3);
    for (const frame of frames) assert.equal(readFileSync(inside(app, frame)).toString('ascii', 8, 12), 'WEBP');
    console.log({ durationSeconds, wallSeconds, segments: segments.length, frames: frames.length });
  }
  execute(installer, args, undefined, 2);
  const secondMs = launch();
  assert.deepEqual(snapshot().topics.map(topic => topic.title), [title]);
  // 两次原样启动之后，仅在一次性解包副本内为首个快照插入一个真实外部任务，测试关闭保护。
  const entry = inside(app, 'scripts/workbench/cli.ts');
  const original = join(app, 'scripts/workbench/cli-original.ts');
  renameSync(entry, original);
  try {
    writeFileSync(entry, `
      import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
      import { resolve } from 'node:path';
      const app = new WorkbenchRuntime(resolve(import.meta.dirname, '../..'));
      try { await app.execute(${JSON.stringify(process.argv[2]
        ? { action: 'transcribe', data: { path: '中文实测.mp4' } }
        : { action: 'initialize_asr', data: { profile: 'sensevoice' } })}); }
      finally { await app.close(); }
      await import('./cli-original.ts');
    `, { flag: 'wx' });
    launch(true);
    assert.equal(existsSync(join(app, '.workbench/external-job.lock')), false);
  } finally { renameSync(original, entry); }
  // 只在独占副本填入大库夹具，原样启动已恢复的安装包；不能靠调高管道上限通过。
  const store = new WorkbenchStore(inside(app, '.workbench/workbench.sqlite'));
  const rawBody = '历史正文😀'.repeat(32_000);
  const hooks = Array.from({ length: 56 }, (_, i) => String(i) + '中文验证'.repeat(49_999));
  const singleRowBytes = Buffer.byteLength(JSON.stringify(hooks));
  assert.ok(singleRowBytes > 32_000_000);
  const payloadBytes = 65 * Buffer.byteLength(rawBody);
  assert.ok(payloadBytes > 32_000_000);
  let largeMs: number;
  try {
    const [initial] = store.all('scripts');
    store.transaction(() => {
      for (let version = 2; version <= 66; version++) {
        store.put('scripts', { ...initial, id: 'fixture-' + version, version, rawBody });
      }
      store.put('scripts', { ...initial, id: 'fixture-large', version: 67, hookVariants: hooks });
    });
    // 由同一个旁观连接核对解包程序分页加载前后没有提交任何数据库写入。
    const dataVersion = () => store.db.prepare('PRAGMA data_version').get()?.data_version;
    const before = dataVersion();
    largeMs = launch();
    assert.equal(dataVersion(), before, '大库启动不得反复执行迁移');
  } finally { store.close(); }
  console.log({ installer, firstMs, secondMs, largeMs, payloadBytes, singleRowBytes, pngMs, pi: pi.trim(), persistence: true, overwriteRefused: true,
    dependencyIsolation: true, pngCovers: 2, closeDuringJobProtected: true, snapshotWithoutWrites: true });
} finally {
  rmSync(inside(project, scratch), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
