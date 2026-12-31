import { constants, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isRecord } from '../../packages/schema/src/guards.ts';
import { inside, localDirectory, loadRuntimeConfig, runtimeSettings } from '../../packages/workbench-core/src/config.ts';
import { runLocal } from '../../packages/workbench-core/src/process.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
function copyLocal(source: string, directory: string, name: string): string {
  const destination = join(localDirectory(root, directory), name);
  if (!existsSync(destination)) copyFileSync(source, destination, constants.COPYFILE_EXCL);
  return inside(root, destination);
}
async function base(): Promise<void> {
  const node = copyLocal(process.execPath, '.tools/node', 'node.exe');
  const production: unknown = JSON.parse(readFileSync(inside(root, 'config/production.json'), 'utf8'));
  if (!isRecord(production) || !isRecord(production.media)) throw new Error('既有 FFmpeg 配置无效。');
  for (const name of ['ffmpeg', 'ffprobe']) {
    const source = production.media[name];
    if (typeof source !== 'string' || !existsSync(source)) throw new Error(`未找到已有 ${name}，请将受信任的 Windows 二进制放入 G:/mmm/.tools/ffmpeg/。`);
    const installed = copyLocal(source, '.tools/ffmpeg', `${name}.exe`);
    const result = await runLocal(root, installed, ['-version'], { timeoutMs: 30_000 });
    if (result.code !== 0) throw new Error(`${name} 项目内验证失败。`);
  }
  for (const path of ['.workbench', '.workbench/pi', '.workbench/home', '.scratch/workbench/runtime', '.cache/workbench']) localDirectory(root, path);
  const status = await runLocal(root, node, ['--version'], { timeoutMs: 10_000 });
  if (status.code !== 0) throw new Error('项目内 Node 运行失败。');
  process.stdout.write(`项目内 Node / FFmpeg / FFprobe 已验证；未覆盖既有文件。\n`);
}
async function rust(): Promise<void> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('该便携 Rust 安装入口仅覆盖 Windows x64。');
  const bin = localDirectory(root, '.tools/cargo/bin');
  const rustup = join(bin, 'rustup.exe');
  const temp = localDirectory(root, `.scratch/workbench/rust-${randomUUID()}`);
  try {
    if (!existsSync(rustup)) {
      const url = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe';
      const checksumResponse = await fetch(url + '.sha256', { signal: AbortSignal.timeout(60_000) });
      if (!checksumResponse.ok) throw new Error('无法获取官方 Rustup 校验值。');
      const expected = (await checksumResponse.text()).trim().split(/\s+/u)[0];
      if (!/^[a-f0-9]{64}$/iu.test(expected)) throw new Error('官方 Rustup 校验格式无效。');
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok || !response.body) throw new Error('无法下载官方 Rustup。');
      const parts: Uint8Array[] = []; let bytes = 0;
      for await (const part of response.body) { bytes += part.length; if (bytes > 40_000_000) throw new Error('Rustup 下载超过 40 MB 上限。'); parts.push(part); }
      const buffer = Buffer.concat(parts);
      if (createHash('sha256').update(buffer).digest('hex') !== expected) throw new Error('Rustup 官方 SHA-256 不匹配；未执行。');
      const staging = join(temp, 'rustup.exe'); writeFileSync(staging, buffer, { flag: 'wx' });
      // 只以 rustup 命令身份运行，不执行 rustup-init 安装过程；避免注册表、PATH、卸载项写入。
      copyFileSync(staging, rustup, constants.COPYFILE_EXCL);
    }
    const environment = { CARGO_HOME: localDirectory(root, '.tools/cargo'), RUSTUP_HOME: localDirectory(root, '.tools/rustup'), RUSTUP_INIT_SKIP_PATH_CHECK: 'yes' };
    const install = await runLocal(root, rustup, ['toolchain', 'install', 'stable', '--profile', 'minimal', '--component', 'rustfmt'], { env: environment, timeoutMs: 900_000 });
    if (install.code !== 0) throw new Error('项目内 Rust 工具链下载失败；没有进行系统安装。');
    const selected = await runLocal(root, rustup, ['default', 'stable'], { env: environment, timeoutMs: 60_000 });
    if (selected.code !== 0) throw new Error('项目内 Rust 默认工具链选择失败。');
    for (const name of ['cargo.exe', 'rustc.exe', 'rustdoc.exe', 'rustfmt.exe', 'cargo-fmt.exe']) {
      const proxy = join(bin, name); if (!existsSync(proxy)) copyFileSync(rustup, proxy, constants.COPYFILE_EXCL);
    }
    const check = await runLocal(root, join(bin, 'cargo.exe'), ['--version'], { env: environment, timeoutMs: 30_000 });
    if (check.code !== 0) throw new Error('项目内 Cargo 验证失败。');
    process.stdout.write(check.stdout + 'Rust 已在项目内安装；MSVC / Windows SDK 仍须独立提供，未修改系统。\n');
  } finally { rmSync(inside(root, temp), { recursive: true, force: true }); }
}
const command = process.argv[2] ?? 'base';
if (command === 'base') await base();
else if (command === 'models') { const { installSenseVoice } = await import('./models.ts'); process.stdout.write(JSON.stringify(await installSenseVoice(root), null, 2) + '\n'); }
else if (command === 'rust') await rust();
else if (command === 'doctor') process.stdout.write(JSON.stringify(runtimeSettings(loadRuntimeConfig(root)), null, 2) + '\n');
else throw new Error('用法：npm run workbench:setup -- base | models | rust | doctor');
