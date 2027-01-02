import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isRecord } from '../../packages/schema/src/guards.ts';
import { inside, localChromium, localDirectory, SENSEVOICE_DIRECTORY } from '../../packages/workbench-core/src/config.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';

const application = '创作者工作台.exe';
const setup = 'CreatorWorkbench-x64-setup.exe';

// 只取三个运行入口的依赖闭包。按 npm 实际提升位置复制，不能整棵搬运开发机的 node_modules。
function runtimePackages(root: string): Set<string> {
  const lock: unknown = JSON.parse(readFileSync(inside(root, 'package-lock.json'), 'utf8'));
  if (!isRecord(lock) || !isRecord(lock.packages)) throw new Error('缺少 npm 锁定清单。');
  const entries = lock.packages;
  const selected = new Set<string>();
  function visit(parent: string, name: string, optional = false): void {
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/u.test(name)) throw new Error(`无效的包名：${name}`);
    let base = parent;
    for (;;) {
      const key = `${base}node_modules/${name}`;
      const item = entries[key];
      if (isRecord(item) && existsSync(join(root, key, 'package.json'))) {
        if (selected.has(key)) return;
        const installed: unknown = JSON.parse(readFileSync(inside(root, `${key}/package.json`), 'utf8'));
        if (!isRecord(installed) || !item.version || installed.version !== item.version || item.link) throw new Error(`依赖未锁定或版本不符：${key}`);
        selected.add(key);
        const extras = isRecord(item.optionalDependencies) ? item.optionalDependencies : {};
        const peers = isRecord(item.peerDependenciesMeta) ? item.peerDependenciesMeta : {};
        for (const deps of [item.dependencies, extras, item.peerDependencies]) {
          if (!isRecord(deps)) continue;
          for (const child of Object.keys(deps)) {
            const peer = peers[child];
            visit(`${key}/`, child, Object.hasOwn(extras, child) || (isRecord(peer) && peer.optional === true));
          }
        }
        return;
      }
      if (!base) break;
      base = base.slice(0, base.lastIndexOf('node_modules/'));
    }
    if (!optional) throw new Error(`打包缺少运行依赖：${name}（${parent || '根目录'}）`);
  }
  for (const name of ['@earendil-works/pi-coding-agent', 'sherpa-onnx-node', 'sherpa-onnx-win-x64', 'playwright-core', 'jsdom']) visit('', name);
  return selected;
}

function assemble(root: string, payload: string): void {
  const shell = relative(root, dirname(localChromium(root)));
  if (!shell.startsWith(['node_modules', 'playwright-core', '.local-browsers', 'chromium_headless_shell-'].join(sep))) throw new Error('封面渲染器位置异常。');
  function copy(path: string, destination = path) {
    const source = inside(root, path);
    cpSync(source, join(payload, destination), {
      recursive: true, force: false, errorOnExist: true,
      filter: file => {
        const name = basename(file);
        // Pi 的 provider 数据会静态导入 .manifest.json；其余点文件（含 .env）不进入包。
        if (name === 'node_modules' || (name.startsWith('.') && name !== '.manifest.json') || name.endsWith('.map')) return false;
        if (lstatSync(file).isSymbolicLink()) throw new Error(`拒绝将链接打入桌面包：${file}`);
        // 封面只渲染项目内 SVG。保留简繁中文和英文回退，排除开发机浏览器日志。
        if (path === shell) {
          if (name === 'debug.log') return false;
          if (basename(dirname(file)) === 'locales' && name.endsWith('.pak')) return /^(?:zh-CN|zh-TW|en-US)(?:_\w+)?\.pak$/u.test(name);
        } else if (path.startsWith('node_modules/')) {
          if (/\.d\.[cm]?ts$/u.test(name) || /^changelog\.md$/iu.test(name)) return false;
          if (path === 'node_modules/@earendil-works/pi-coding-agent' &&
              ['examples', join('docs', 'images')].includes(relative(source, file))) return false;
        }
        return true;
      },
    });
  }
  copy('.cache/workbench/cargo-target/release/creator-workbench.exe', application);
  writeFileSync(join(payload, 'package.json'), '{"private":true,"type":"module"}\n', { flag: 'wx' });
  for (const file of [
    'config/workbench.example.json', 'src/life/community.ts', 'src/life/delivery.ts', 'packages/schema/src', 'packages/schema/migrations', 'packages/workbench-core/src',
    'scripts/workbench/cli.ts', 'scripts/workbench/asr-worker.ts', 'scripts/workbench/cover-worker.ts',
    '.tools/node/node.exe', '.tools/ffmpeg/ffmpeg.exe', '.tools/ffmpeg/ffprobe.exe', '.tools/models/silero_vad.onnx',
    ...['model.int8.onnx', 'tokens.txt', 'LICENSE'].map(name => `.tools/models/${SENSEVOICE_DIRECTORY}/${name}`),
    ...runtimePackages(root),
  ]) copy(file);
  copy(shell);
  localChromium(payload);
}

export async function packageWindows(root: string): Promise<void> {
  const dist = localDirectory(root, 'dist/workbench');
  const temp = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'bundle-'));
  try {
    const payload = localDirectory(temp, 'app');
    assemble(root, payload);
    const pi = await runLocal(temp, 'app/.tools/node/node.exe', ['--import', new URL('./package-guard.ts', import.meta.url).href, 'app/node_modules/@earendil-works/pi-coding-agent/dist/cli.js', '--version'], { timeoutMs: 30_000, env: { PI_OFFLINE: '1' } });
    if (pi.code !== 0 || !pi.stdout.trim()) throw new Error('Pi 运行依赖不完整：' + pi.stderr.slice(0, 800));
    const output = join(temp, setup);
    const result = await runLocal(root, '.tools/nsis/makensis.exe', [
      '/V2', '/INPUTCHARSET', 'UTF8', `/DOUTPUT=${output}`, `/DPAYLOAD=${payload}`,
      `/DICON=${inside(root, 'apps/desktop/src-tauri/icons/icon.ico')}`, inside(root, 'scripts/workbench/portable.nsi'),
    ], { timeoutMs: 900_000 });
    if (result.code !== 0 || !existsSync(output)) throw new Error(`NSIS 打包失败：${result.stdout.slice(-1200)} ${result.stderr.slice(-1200)}`);
    // 先在独占目录完整编译，再替换本项目的两个构建产物；不碰已解包工作区。
    renameSync(output, join(dist, setup));
    const entry = join(root, application);
    const retired = join(localDirectory(root, '.scratch/workbench'), 'retired-app-' + Date.now() + '.exe');
    if (existsSync(entry)) {
      if (!lstatSync(inside(root, entry)).isFile() || lstatSync(entry).isSymbolicLink()) throw new Error('本机入口不是项目内普通文件，未替换。');
      renameSync(entry, retired);
    }
    try { renameSync(join(payload, application), entry); }
    catch (error) { if (existsSync(retired) && !existsSync(entry)) renameSync(retired, entry); throw error; }
    if (existsSync(retired)) {
      try { rmSync(inside(root, retired)); }
      catch (error) {
        if (!(error instanceof Error) || !('code' in error) || !['EPERM', 'EBUSY', 'EACCES'].includes(String(error.code))) throw error;
        console.log('旧版进程仍在使用原程序，暂存至其退出：' + retired);
      }
    }
    console.log(`项目入口：${join(root, application)}\n离线包：${join(dist, setup)}`);
  } finally {
    rmSync(inside(root, temp), { recursive: true, force: true, maxRetries: 3 });
  }
}
