import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { delimiter, join } from 'node:path';
import { inside, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment, stopTree } from '../../packages/workbench-core/src/process.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mode = process.argv[2] ?? 'dev';
const node = inside(root, '.tools/node/node.exe');
const temp = localDirectory(root, '.scratch/workbench/runtime');
const env: NodeJS.ProcessEnv = { ...localEnvironment(root, temp), WORKBENCH_ROOT: root, CARGO_HOME: localDirectory(root, '.tools/cargo'), RUSTUP_HOME: localDirectory(root, '.tools/rustup'), CARGO_TARGET_DIR: localDirectory(root, '.cache/workbench/cargo-target') };
// Windows 环境变量不区分大小写，重复的 Path 可能让 Git 的 link.exe 抢先于 MSVC。
const systemPath = env.PATH ?? env.Path ?? '';
delete env.Path;
const bins = [join(root, '.tools/cargo/bin'), join(root, '.tools/node')];
let cli: string; let args: string[]; let cwd = root;
if (mode === 'dev' || mode === 'build') {
  cli = inside(root, 'node_modules/vite/bin/vite.js');
  args = [...(mode === 'build' ? ['build'] : []), '--config', join(root, 'apps/desktop/vite.config.ts')];
} else if (mode === 'desktop' || mode === 'bundle') {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('当前桌面打包入口仅支持 Windows x64。');
  const msvc = '.tools/msvc/bin/Hostx64/x64';
  const sdk = '.tools/winsdk';
  for (const file of ['.tools/cargo/bin/cargo.exe', `${msvc}/cl.exe`, `${msvc}/link.exe`, '.tools/msvc/lib/x64/msvcrt.lib', `${sdk}/bin/x64/rc.exe`, `${sdk}/Lib/um/x64/kernel32.lib`, `${sdk}/Lib/ucrt/x64/ucrt.lib`, ...(mode === 'bundle' ? ['.tools/nsis/makensis.exe'] : [])]) {
    if (!existsSync(join(root, file))) throw new Error(`Blocked: 缺少项目内构建工具 ${file}，见 docs/workbench.md。`);
    inside(root, file);
  }
  const paths = (items: string[]) => items.map(item => inside(root, item)).join(delimiter);
  bins.push(inside(root, msvc), inside(root, `${sdk}/bin/x64`));
  env.LIB = paths(['.tools/msvc/lib/x64', `${sdk}/Lib/um/x64`, `${sdk}/Lib/ucrt/x64`]);
  env.INCLUDE = paths(['.tools/msvc/include', ...['ucrt', 'shared', 'um', 'winrt'].map(dir => `${sdk}/Include/${dir}`)]);
  env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = inside(root, `${msvc}/link.exe`);
  env.CARGO_BUILD_JOBS = '4';
  env.VSCMD_SKIP_SENDTELEMETRY = '1';
  env.VCToolsInstallDir = inside(root, '.tools/msvc') + '\\';
  env.VSCMD_ARG_TGT_ARCH = 'x64';
  cli = inside(root, 'node_modules/@tauri-apps/cli/tauri.js');
  args = mode === 'desktop' ? ['dev'] : ['build', '--no-bundle', '--ci', '--', '--locked'];
  cwd = join(root, 'apps/desktop');
} else throw new Error('未知工作台运行方式。');
env.PATH = [...bins, systemPath].join(delimiter);
const child = spawn(node, [cli, ...args], { cwd, env, shell: false, stdio: 'inherit', windowsHide: mode !== 'desktop', detached: process.platform !== 'win32' });
const stop = () => stopTree(child);
process.once('exit', stop); process.once('SIGINT', stop); process.once('SIGTERM', stop);
child.once('error', error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
child.once('close', async code => {
  process.removeListener('exit', stop);
  process.exitCode = code ?? 1;
  if (code !== 0 || mode !== 'bundle') return;
  try {
    const { packageWindows } = await import('./package-windows.ts');
    await packageWindows(root);
  } catch (error) {
    console.error(error instanceof Error ? error.message : '桌面打包失败。');
    process.exitCode = 1;
  }
});
