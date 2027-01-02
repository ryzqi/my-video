import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseWorkspaceSnapshot, readSnapshotPages } from '../../packages/schema/src/guards.ts';
import { inside, localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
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
function launch(closeDuringJob = false, agentJob = false, monitorJob = false) {
  // 标题在 React 校验过 Rust → Node → SQLite 资料后更新，不把单纯出现进程当作成功。
  const script = `
    $ErrorActionPreference='Stop'
    $ProgressPreference='SilentlyContinue'
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=Start-Process -FilePath '.\\本地 工作台\\创作者工作台.exe' -WindowStyle Hidden -PassThru
    try {
      ${closeDuringJob ? `
      $lock='.\\本地 工作台\\.workbench\\${agentJob ? 'agent-workflow' : 'external-job'}.lock'
      while (!(Test-Path -LiteralPath $lock)) {
        if ($p.HasExited -or $clock.ElapsedMilliseconds -gt ${monitorJob ? 95000 : 20000}) { throw '外部任务未获得项目锁' }
        Start-Sleep -Milliseconds 40
      }
      if (!$p.CloseMainWindow()) { throw '未能发起关闭请求' }
      do {
        Start-Sleep -Milliseconds 40
        $p.Refresh()
        if ($p.HasExited -or $clock.ElapsedMilliseconds -gt ${monitorJob ? 105000 : 24000}) { throw '关闭请求没有受到任务保护' }
      } until ($p.MainWindowTitle -like '*Agent 正在执行，请勿关闭软件*')
      ` : ''}
      do {
        Start-Sleep -Milliseconds 40
        $p.Refresh()
        if($p.HasExited) { throw "窗口提前退出 $($p.ExitCode)" }
        if($clock.ElapsedMilliseconds -gt ${closeDuringJob ? 150000 : 30000}) { throw "未收到 UI 已连接信号 $($p.MainWindowTitle)" }
      } until ($p.MainWindowTitle -eq '创作者工作台 · 本地资料已连接')
      $clock.Stop()
      Start-Sleep -Milliseconds 1000
      # 连接标题只说明首页已加载，还要确认并发读取的本地平台记录没有失败。
      Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
      $window=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
      $names=$window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }
      if ($names -notcontains '本地数据已连接') { throw '工作台未显示本地连接状态' }
      if ($names -contains '重读本地记录') { throw '首页加载时平台记录读取失败' }
      $processes=@(Get-CimInstance Win32_Process -Property Name,ProcessId,ParentProcessId,PrivatePageCount)
      $children=@($processes | Where-Object ParentProcessId -eq $p.Id)
      $tree=@($p.Id)
      $level=$children
      while ($level.Count) {
        $parents=@($level.ProcessId)
        $tree+=$parents
        $level=@($processes | Where-Object { $_.ParentProcessId -in $parents -and $_.ProcessId -notin $tree })
      }
      $private=($processes | Where-Object { $_.ProcessId -in $tree } | Measure-Object PrivatePageCount -Sum).Sum
      if ($children.Name -notcontains 'msedgewebview2.exe') { throw "没有 WebView2 子进程: $($children.Name)" }
      if (!$p.CloseMainWindow() -or !$p.WaitForExit(12000) -or $p.ExitCode -ne 0) { throw '原生窗口未正常退出' }
      @{ ms=$clock.ElapsedMilliseconds; privateMiB=[Math]::Round($private / 1MB, 1) } | ConvertTo-Json -Compress
    } finally {
      if (!$p.HasExited) { & "$env:SystemRoot\\System32\\taskkill.exe" /PID $p.Id /T /F | Out-Null }
      $p.Dispose()
    }`;
  const output = execute(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
  const result = JSON.parse(output);
  assert.ok(result.ms > 0 && result.privateMiB > 0);
  return result;
}
try {
  const args = ['/S', `/D=${app}`];
  execute(installer, args);
  for (const path of ['.workbench', '.scratch', 'output', '.git', 'config/workbench.local.json', '.tools/cargo']) {
    assert.equal(existsSync(join(app, path)), false, `不应包含 ${path}`);
  }
  assert.deepEqual(readFileSync(inside(app, '创作者工作台.exe')), readFileSync(inside(project, '创作者工作台.exe')));
  const shell = join(localChromium(app), '..');
  assert.equal(existsSync(join(shell, 'debug.log')), false);
  const locales = readdirSync(join(shell, 'locales')).filter(file => file.endsWith('.pak'));
  for (const language of ['zh-CN', 'zh-TW', 'en-US']) assert.ok(locales.includes(language + '.pak'));
  assert.ok(locales.every(file => /^(?:zh-CN|zh-TW|en-US)(?:_\w+)?\.pak$/u.test(file)));
  const firstLaunch = launch();
  assert.ok(readdirSync(inside(app, '.workbench/webview')).length > 0);
  const snapshot = () => parseWorkspaceSnapshot(request({ action: 'snapshot' }).data);
  const fresh = snapshot();
  assert.equal(fresh.settings.rootDir, app);
  assert.equal(fresh.settings.dailyDouyin, 1);
  assert.equal(fresh.settings.dailyXhs, 1);
  assert.equal(fresh.topics.length, 0);
  const studio = request({ action: 'studio' }).data;
  assert.deepEqual(studio.settings, fresh.settings);
  assert.equal(studio.items.length, 0);
  assert.equal(studio.autoDiscovery, false);
  assert.equal(studio.douyinDraftEnabled, false);
  assert.deepEqual(studio.daily.verified, []);
  assert.equal(existsSync(join(app, '.workbench/practice-feed.json')), false);
  const disabled = JSON.parse(execute(inside(app, '.tools/node/node.exe'), [...guard, inside(app, 'scripts/workbench/cli.ts'), '--agent-startup']));
  assert.equal(disabled.ok, true);
  assert.equal(disabled.data.enabled, false);
  assert.equal(disabled.data.workspace.run, null);
  const brief = JSON.parse(execute(inside(app, '.tools/node/node.exe'), [...guard, inside(app, 'scripts/workbench/cli.ts'), '--editorial-brief']));
  assert.equal(brief.ok, true);
  assert.equal(brief.data.runId, null);
  assert.deepEqual(brief.data.topics, []);
  assert.deepEqual(brief.data.reviews, []);
  assert.equal(existsSync(join(app, '.workbench/agent-workflow.json')), false);
  assert.ok(studio.missing.includes('生活视频工程'));
  assert.ok(studio.missing.includes('CosyVoice3 模型及参考音'));
  for (const name of ['Node', 'FFmpeg', 'FFprobe', 'Pi RPC', 'SenseVoice int8', 'Silero VAD', '封面 Chromium']) {
    assert.ok(fresh.settings.tools.some(tool => tool.name === name && tool.installed), `${name} 未随包提供`);
  }
  const node = inside(app, '.tools/node/node.exe');
  const platformArgs = [...guard, inside(app, 'scripts/workbench/cli.ts'), '--platform-data'];
  const platformRead = JSON.parse(execute(node, platformArgs, { action: 'read' }));
  assert.equal(platformRead.data.enabled, false);
  assert.deepEqual(platformRead.data.data.accounts, {});
  assert.equal(platformRead.data.data.search, null);
  for (const action of [{ action: 'sync' }, { action: 'search', query: '字幕' }]) {
    const denied = JSON.parse(execute(node, platformArgs, action, 2));
    assert.equal(denied.ok, false);
    assert.match(denied.error, /Blocked/);
  }
  assert.equal(existsSync(join(app, '.workbench/platform-data.json')), false);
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
  assert.equal(request({ action: 'studio' }).data.items[0].title, title);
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
  const secondLaunch = launch();
  assert.deepEqual(snapshot().topics.map(topic => topic.title), [title]);
  // 两次原样启动之后，仅在一次性解包副本内为首个快照插入一个真实外部任务，测试关闭保护。
  const entry = inside(app, 'scripts/workbench/cli.ts');
  const original = join(app, 'scripts/workbench/cli-original.ts');
  renameSync(entry, original);
  try {
    writeFileSync(entry, `
      import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
      import { resolve } from 'node:path';
      // 只向资料读取注入任务；启动时的独立平台记录查询不得争抢同一个锁。
      if (process.argv[2] === '--request') {
        const app = new WorkbenchRuntime(resolve(import.meta.dirname, '../..'));
        try { await app.execute(${JSON.stringify(process.argv[2]
        ? { action: 'transcribe', data: { path: '中文实测.mp4' } }
        : { action: 'initialize_asr', data: { profile: 'sensevoice' } })}); }
        finally { await app.close(); }
      }
      await import('./cli-original.ts');
    `, { flag: 'wx' });
    launch(true);
    assert.equal(existsSync(join(app, '.workbench/external-job.lock')), false);
  } finally { renameSync(original, entry); }
  // 在独占解包副本验证真正的启动入口；只等待本地计时，不调用模型或浏览器。
  renameSync(entry, original);
  try {
    writeFileSync(entry, "import { writeFileSync } from 'node:fs';\nimport { join, resolve } from 'node:path';\nimport { acquireJobLock } from '../../packages/workbench-core/src/job-lock.ts';\n"
      + "if (process.argv[2] === '--agent-startup') {\nconst root = resolve(import.meta.dirname, '../..'); const release = acquireJobLock(root, 'workflow');\n"
      + "const now = new Date().toISOString(); const workspace = {version:1,reviews:[],peers:[],topics:[],inputs:{platform:null,feed:null,evidence:[],inspectComplete:false},run:{id:'native-startup-test',date:new Date().toLocaleDateString('sv-SE'),status:'running',startedAt:now,updatedAt:now,message:'本地启动验收，请勿关闭软件。',productionStarted:false,productionReviewId:null,delivery:null,steps:['sync','review','discover','deconstruct','topics','production'].map(stage=>({stage,status:'pending',detail:''}))}};\n"
      + "try { writeFileSync(join(root,'.workbench/agent-workflow.json'),JSON.stringify(workspace)); await new Promise(ok=>setTimeout(ok,5000)); workspace.run.status='completed'; workspace.run.message='本地启动验收完成。'; workspace.run.steps.forEach(s=>s.status='skipped'); writeFileSync(join(root,'.workbench/agent-workflow.json'),JSON.stringify(workspace)); console.log(JSON.stringify({ok:true,data:{enabled:true,workspace}})); } finally {release();}\n"
      + "} else await import('./cli-original.ts');\n", { flag: 'wx' });
    launch(true, true);
    assert.equal(existsSync(join(app, '.workbench/agent-workflow.lock')), false);
  } finally { renameSync(original, entry); }
  // 真实原生定时器触发同一监控入口；来源与模型均为本地夹具，不访问网络或调用付费模型。
  const configPath = join(app, 'config/workbench.local.json');
  const savedConfig = existsSync(configPath) ? readFileSync(configPath, 'utf8') : undefined;
  renameSync(entry, original);
  let monitorLaunch;
  try {
    writeFileSync(configPath, JSON.stringify({ agentEnabled: true, trendMonitorEnabled: true, practiceAgentEnabled: true, browserEnabled: true, egoGuideVerified: true }));
    writeFileSync(join(app, '.workbench/trend-monitor.json'), JSON.stringify({ version: 1, attemptedAt: new Date().toISOString(), nextCheckAt: Date.now() - 1000, status: 'ready', sources: [], items: [], analysis: null }));
    writeFileSync(entry, [
      "import { resolve } from 'node:path';",
      "const root = resolve(import.meta.dirname, '../..');",
      "if (process.argv[2] === '--agent-startup') console.log(JSON.stringify({ok:true,data:{enabled:true}}));",
      "else if (process.argv[2] === '--trends-refresh') {",
      "const { runTrendMonitor } = await import('../../packages/workbench-core/src/trends.ts');",
      "await runTrendMonitor(root, {fetch:async()=>{await new Promise(done=>setTimeout(done,5000));return new Response(JSON.stringify({id:'zhihu',status:'success',updatedTime:Date.now(),items:[{title:'AI 录音整理',url:'https://www.zhihu.com/question/123456789'}]}));},ask:async()=>JSON.stringify({summary:'本地原生监控验收，不调用真实模型。',queries:[],decisions:[]})},{sources:[{id:'zhihu',name:'知乎热榜',kind:'newsnow',domain:'zhihu.com',url:'https://newsnow.busiyi.world/api/s?id=zhihu&latest'}]});",
      "console.log(JSON.stringify({ok:true,data:{enabled:true}}));",
      "} else await import('./cli-original.ts');",
    ].join('\n'), { flag: 'wx' });
    monitorLaunch = launch(true, false, true);
    const monitor = JSON.parse(readFileSync(inside(app, '.workbench/trend-monitor.json'), 'utf8'));
    assert.equal(monitor.status, 'ready'); assert.equal(monitor.items.length, 1);
    assert.equal(existsSync(join(app, '.workbench/external-job.lock')), false);
  } finally {
    renameSync(original, entry);
    if (savedConfig === undefined) rmSync(configPath); else writeFileSync(configPath, savedConfig);
  }
  // 只在独占副本填入大库夹具，原样启动已恢复的安装包；不能靠调高管道上限通过。
  const store = new WorkbenchStore(inside(app, '.workbench/workbench.sqlite'));
  const rawBody = '历史正文😀'.repeat(32_000);
  const hooks = Array.from({ length: 56 }, (_, i) => String(i) + '中文验证'.repeat(49_999));
  const singleRowBytes = Buffer.byteLength(JSON.stringify(hooks));
  assert.ok(singleRowBytes > 32_000_000);
  const payloadBytes = 65 * Buffer.byteLength(rawBody);
  assert.ok(payloadBytes > 32_000_000);
  let largeLaunch;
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
    largeLaunch = launch();
    const overview = request({ action: 'studio' }).data;
    assert.deepEqual(overview.settings, fresh.settings);
    assert.ok(Buffer.byteLength(JSON.stringify(overview)) < 100_000);
    // 首页只查来源索引；再单独走同一解包副本的分页入口，验证打开编辑区仍能拼回大正文和超大单行。
    const loaded = await readSnapshotPages(async data => request({ action: 'snapshot_page', data }).data);
    assert.equal(loaded.scripts.length, 67);
    assert.equal(loaded.scripts.find(s => s.id === 'fixture-66')?.rawBody, rawBody);
    assert.deepEqual(loaded.scripts.find(s => s.id === 'fixture-large')?.hookVariants, hooks);
    assert.equal(dataVersion(), before, '大库启动不得反复执行迁移');
  } finally { store.close(); }
  const artifact = mkdtempSync(join(localDirectory(project, '.workbench/verification'), 'windows-'));
  const report = { command: 'node tests/workbench/windows.e2e.ts', cwd: project, status: 'Verified passing', installer,
    firstLaunch, secondLaunch, largeLaunch, monitorLaunch, platformReadOnStartup: true, periodicMonitoringProtected: true, payloadBytes, singleRowBytes, pngMs, pi: pi.trim(), persistence: true, overwriteRefused: true,
    dependencyIsolation: true, pngCovers: 2, closeDuringJobProtected: true, startupAgentProtected: true, snapshotWithoutWrites: true, artifact };
  writeFileSync(join(artifact, 'report.json'), JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  rmSync(inside(project, scratch), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
