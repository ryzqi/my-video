import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { DEFAULT_PI_SETTINGS, type PiModelSettings, type WorkbenchSettings } from '../../schema/src/index.ts';
import { isPiThinkingLevel, isRecord } from '../../schema/src/guards.ts';

export interface RuntimeConfig extends PiModelSettings {
  rootDir: string;
  agentEnabled: boolean;
  trendMonitorEnabled: boolean;
  trendMonitorIntervalMinutes: number;
  trendAnalysisIntervalMinutes: number;
  dailyDouyin: number;
  dailyXhs: number;
  browserEnabled: boolean;
  practiceAgentEnabled: boolean;
  douyinDraftEnabled: boolean;
  schedulerEnabled: boolean;
  egoExecutable: string;
  egoGuideVerified: boolean;
  ffmpeg: string;
  ffprobe: string;
  asrProfile: 'sensevoice' | 'paraformer' | 'whisper';
}
export const SENSEVOICE_DIRECTORY = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17';
function projectPath(base: string, path: string): string {
  // Tauri canonicalize 会返回带 \\?\ 的本地盘符路径；UNC、设备和盘符相对路径不进入文件系统。
  const local = process.platform === 'win32' ? path.replace(/^\\\\\?\\(?=[a-z]:\\)/iu, '') : path;
  if (/^[\\/]{2}|^[a-z]:(?![\\/])|^[a-z]+:\/\//iu.test(local) || local.includes('\0')) throw new Error('拒绝项目外的网络、设备或无效路径。');
  const target = resolve(base, local);
  const rel = relative(base, target);
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) throw new Error('拒绝项目外的依赖、数据或文件路径。请使用项目根目录（rootDir）内的路径。');
  return target;
}
export function inside(root: string, path: string): string {
  const base = realpathSync(root);
  const candidate = projectPath(base, path);
  return projectPath(base, realpathSync(candidate));
}
export function localDirectory(root: string, path: string): string {
  // 逐级建立并核验，避免在越界链接后面创建下级目录。
  const base = realpathSync(root); const target = projectPath(base, path); const rel = relative(base, target);
  let current = base;
  for (const part of rel.split(/[\\/]/u).filter(Boolean)) {
    current = join(current, part);
    if (!existsSync(current)) mkdirSync(current);
    inside(base, current);
    if (!statSync(current).isDirectory()) throw new Error('所需目录位置已被普通文件占用。');
  }
  return target;
}
export function loadRuntimeConfig(rootDir: string): RuntimeConfig {
  const root = realpathSync(rootDir);
  const file = join(root, 'config/workbench.local.json');
  const value: unknown = existsSync(file) ? JSON.parse(readFileSync(inside(root, file), 'utf8')) : {};
  if (!isRecord(value)) throw new Error('workbench.local.json 必须为对象。');
  const boolean = (key: string): boolean => { const entry = value[key] ?? false; if (typeof entry !== 'boolean') throw new Error(`设置 ${key} 必须为布尔值。`); return entry; };
  const path = (key: string, fallback: string): string => {
    const entry = value[key] ?? fallback;
    if (typeof entry !== 'string' || !entry.trim() || entry.includes('\0')) throw new Error(`工具路径 ${key} 无效。`);
    return projectPath(root, entry);
  };
  const text = (key: string, fallback: string): string => { const entry = value[key] ?? fallback; if (typeof entry !== 'string' || !entry.trim() || entry.length > 200) throw new Error(`设置 ${key} 无效。`); return entry; };
  const target = (key: string, fallback: number): number => {
    const entry = value[key];
    if (entry === undefined) return fallback;
    if (typeof entry !== 'number' || !Number.isSafeInteger(entry) || entry < 0) throw new Error(`更新目标 ${key} 必须为非负整数。`);
    return entry;
  };
  if ('weeklyXhs' in value) throw new Error('weeklyXhs 已移除，请使用每日目标 dailyXhs。');
  const dailyXhs = target('dailyXhs', 1);
  const agentEnabled = value.agentEnabled ?? true;
  if (typeof agentEnabled !== 'boolean') throw new Error('设置 agentEnabled 必须为布尔值。');
  const trendMonitorEnabled = value.trendMonitorEnabled ?? true;
  if (typeof trendMonitorEnabled !== 'boolean') throw new Error('设置 trendMonitorEnabled 必须为布尔值。');
  const trendInterval = (key: string, fallback: number, min: number) => {
    const entry = value[key] ?? fallback;
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < min || entry > 1440) throw new Error(`设置 ${key} 必须是 ${min}–1440 分钟的整数。`);
    return entry;
  };
  const trendMonitorIntervalMinutes = trendInterval('trendMonitorIntervalMinutes', 30, 15);
  const trendAnalysisIntervalMinutes = trendInterval('trendAnalysisIntervalMinutes', 180, 60);
  const asrProfile = value.asrProfile ?? 'sensevoice';
  if (asrProfile !== 'sensevoice' && asrProfile !== 'paraformer' && asrProfile !== 'whisper') throw new Error('ASR 配置名称无效。');
  const piThinkingLevel = value.piThinkingLevel === undefined ? DEFAULT_PI_SETTINGS.piThinkingLevel : value.piThinkingLevel;
  if (!isPiThinkingLevel(piThinkingLevel)) throw new Error('设置 piThinkingLevel 无效。');
  return { rootDir: root, agentEnabled, trendMonitorEnabled, trendMonitorIntervalMinutes, trendAnalysisIntervalMinutes, dailyDouyin: target('dailyDouyin', 1), dailyXhs, browserEnabled: boolean('browserEnabled'), practiceAgentEnabled: boolean('practiceAgentEnabled'), douyinDraftEnabled: boolean('douyinDraftEnabled'), schedulerEnabled: boolean('schedulerEnabled'), egoExecutable: path('egoExecutable', '.tools/ego/Application/0.6.6.32/ego-browser.exe'), egoGuideVerified: boolean('egoGuideVerified'), ffmpeg: path('ffmpeg', '.tools/ffmpeg/ffmpeg.exe'), ffprobe: path('ffprobe', '.tools/ffmpeg/ffprobe.exe'), piProvider: text('piProvider', DEFAULT_PI_SETTINGS.piProvider), piModel: text('piModel', DEFAULT_PI_SETTINGS.piModel), piThinkingLevel, asrProfile };
}
function chromiumFile(rootDir: string): string | undefined {
  const base = join(rootDir, 'node_modules/playwright-core/.local-browsers');
  let directories: string[];
  try {
    directories = readdirSync(inside(rootDir, base)).filter(name => name.startsWith('chromium_headless_shell-')).sort().reverse();
  } catch {
    // 可选组件缺失、损坏或不可读时，仅阻断封面导出。
    return;
  }
  for (const name of directories) {
    for (const suffix of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell']) {
      const candidate = join(base, name, suffix);
      try { const file = inside(rootDir, candidate); if (statSync(file).isFile()) return file; } catch { /* 仅查找本地受控浏览器；不回退系统浏览器。 */ }
    }
  }
}
export function localChromium(rootDir: string): string {
  const shell = chromiumFile(rootDir);
  if (shell) return shell;
  throw new Error('Blocked: 未安装项目内 Chromium 或其目录不可读；检查后运行 npm run pw:install 重试。');
}

export function platformEnabled(config: RuntimeConfig) {
  return config.browserEnabled && config.egoGuideVerified
    && config.egoExecutable === join(config.rootDir, '.tools/ego/Application/0.6.6.32/ego-browser.exe');
}

export function runtimeSettings(config: RuntimeConfig): WorkbenchSettings {
  const root = config.rootDir;
  const installed = (path: string): boolean => { try { return statSync(inside(root, path)).isFile(); } catch { return false; } };
  const configured = platformEnabled(config);
  const autoDiscovery = configured && config.practiceAgentEnabled;
  const douyinDraftEnabled = configured && config.douyinDraftEnabled;
  const tools = [
    { name: 'Node', path: join(root, '.tools/node/node.exe'), detail: '项目内短进程；不安装全局包' },
    { name: 'Pi RPC', path: join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'), detail: '按工作台模型配置启动；文字建议需单独授权，模型额度以实际调用为准' },
    { name: 'FFmpeg', path: config.ffmpeg, detail: '按需抽 16k 单声道与 0 / 1 / 2.5 秒帧' },
    { name: 'FFprobe', path: config.ffprobe, detail: '读取真实媒体元数据' },
    { name: 'SenseVoice int8', path: join(root, '.tools/models', SENSEVOICE_DIRECTORY, 'model.int8.onnx'), detail: 'ASR 模型按需加载；不冒充逐字对齐' },
    { name: 'Silero VAD', path: join(root, '.tools/models/silero_vad.onnx'), detail: '分段时间轴，不推断缺失的字级时间' },
    { name: 'ego-lite', path: config.egoExecutable, detail: '检测到程序不代表已连接。点击制作后准备两端预发布，登录验证与最终发布由操作者完成' },
  ].map(tool => ({ ...tool, installed: installed(tool.path) }));
  const shell = chromiumFile(root);
  const rustBin = join(root, '.tools/rustup/toolchains/stable-x86_64-pc-windows-msvc/bin');
  const cargo = join(root, '.tools/cargo/bin/cargo.exe');
  tools.push(
    { name: '封面 Chromium', path: shell ?? join(root, 'node_modules/playwright-core/.local-browsers'), installed: !!shell, detail: '仅用于离线 PNG 导出；缺失时运行 npm run pw:install' },
    { name: '项目内 Rust', path: cargo, installed: installed(cargo) && installed(join(rustBin, 'cargo.exe')) && installed(join(rustBin, 'rustc.exe')), detail: '仅构建时需要。使用桌面包无需安装 Rust、MSVC 或 SDK' },
  );
  // 配置意向不代表平台配方或定时器已实现。
  return { rootDir: root, dataDir: join(root, '.workbench'), dailyDouyin: config.dailyDouyin, dailyXhs: config.dailyXhs, tools, autoDiscovery, douyinDraftEnabled, browserEnabled: false, schedulerEnabled: false, asrProfile: config.asrProfile, piProvider: config.piProvider, piModel: config.piModel, piThinkingLevel: config.piThinkingLevel };
}
