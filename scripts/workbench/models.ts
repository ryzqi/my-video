import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inside, localDirectory, SENSEVOICE_DIRECTORY } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment, stopTree } from '../../packages/workbench-core/src/process.ts';

import { downloadPinned } from './download.ts';

// k2-fsa/sherpa-onnx 的 asr-models 发布资产，固定官方 size 与 digest（288366523 / 271935959）。
const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';
const SENSEVOICE = { url: RELEASE + SENSEVOICE_DIRECTORY + '.tar.bz2', size: 163002883, sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e' };
const SILERO = { url: RELEASE + 'silero_vad.onnx', size: 643854, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' };
async function tar(root: string, temporary: string, args: string[]): Promise<string> {
  // 只使用操作系统随附的 bsdtar；不全局安装，也不从 PATH 搜索。
  const executable = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe');
  if (process.platform !== 'win32' || !existsSync(executable) || !statSync(executable).isFile()) throw new Error('Blocked: 缺少 Windows System32/tar.exe，未安装全局解包工具。');
  return await new Promise((resolveResult, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, cwd: temporary, env: localEnvironment(root, temporary), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let bytes = 0; let failure: Error | undefined;
    const stop = () => stopTree(child); process.once('exit', stop);
    const timer = setTimeout(() => { failure = new Error('模型解包超时。'); stop(); }, 180_000);
    const cleanup = () => { clearTimeout(timer); process.removeListener('exit', stop); };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    const collect = (kind: 'out' | 'err', chunk: string) => { bytes += Buffer.byteLength(chunk); if (bytes > 2_000_000) { failure ??= new Error('模型归档目录输出超限。'); stop(); } else if (kind === 'out') stdout += chunk; else stderr += chunk; };
    child.stdout.on('data', chunk => collect('out', chunk)); child.stderr.on('data', chunk => collect('err', chunk));
    child.once('error', error => { cleanup(); reject(error); });
    child.once('close', code => { cleanup(); if (failure) reject(failure); else if (code !== 0) reject(new Error(`模型解包失败：${stderr.slice(-1000)}`)); else resolveResult(stdout); });
  });
}
function installedFile(root: string, path: string): boolean {
  if (!existsSync(path)) return false;
  const target = inside(root, path);
  if (!statSync(target).isFile() || statSync(target).size === 0) throw new Error('已存在的模型路径不是有效的非空文件。');
  return true;
}
export async function installSenseVoice(rootDir: string): Promise<unknown> {
  const root = realpathSync(rootDir);
  const destination = localDirectory(root, '.tools/models');
  const modelDirectory = join(destination, SENSEVOICE_DIRECTORY);
  const vadDestination = join(destination, 'silero_vad.onnx');
  const modelReady = installedFile(root, join(modelDirectory, 'model.int8.onnx')) && installedFile(root, join(modelDirectory, 'tokens.txt'));
  const vadReady = installedFile(root, vadDestination);
  if (modelReady && vadReady) return { installed: true, downloaded: false, modelDirectory, vad: vadDestination };
  if (!modelReady && existsSync(modelDirectory)) throw new Error('Blocked: 已有不完整模型目录，请人工检查；安装器不会覆盖。');
  const lockPath = join(destination, '.sensevoice-install.lock');
  const lock = await open(lockPath, 'wx');
  let temporary: string | undefined; let publishedModel = false; let publishedVad = false; let success = false;
  try {
    temporary = localDirectory(root, `.scratch/workbench/models-${randomUUID()}`);
    if (!modelReady) {
      // 在下载大文件前核验系统工具存在。
      await tar(root, temporary, ['--version']);
      const archive = join(temporary, 'model.tar.bz2');
      await downloadPinned(SENSEVOICE, archive);
      const entries = (await tar(root, temporary, ['-tf', archive])).split(/\r?\n/u).filter(Boolean);
      const seen = new Set<string>();
      for (const entry of entries) {
        if (entry.includes('\\') || entry.includes(':') || entry.startsWith('/') || entry.split('/').includes('..') || /[\x00-\x20\x7f]/u.test(entry) || !entry.startsWith(`${SENSEVOICE_DIRECTORY}/`) || seen.has(entry)) throw new Error('拒绝路径越界、重复或异常归档成员。');
        seen.add(entry);
      }
      const required = [`${SENSEVOICE_DIRECTORY}/model.int8.onnx`, `${SENSEVOICE_DIRECTORY}/tokens.txt`];
      if (required.some(name => !seen.has(name))) throw new Error('官方归档缺少模型或 tokens。');
      const selected = [...required, ...entries.filter(name => new RegExp(`^${SENSEVOICE_DIRECTORY}/(?:LICENSE|COPYING|NOTICE)(?:[.A-Za-z0-9_-]*)$`, 'u').test(name))];
      const listing = (await tar(root, temporary, ['-tvf', archive, '--', ...selected])).split(/\r?\n/u).filter(Boolean);
      if (listing.length !== selected.length || listing.some(line => !line.startsWith('-'))) throw new Error('拒绝链接或非普通文件模型成员。');
      await tar(root, temporary, ['-xf', archive, '--no-same-owner', '--no-same-permissions', '-C', temporary, '--', ...selected]);
      for (const name of selected) if (!installedFile(root, join(temporary, ...posix.normalize(name).split('/')))) throw new Error('解包后模型文件缺失。');
      rmSync(inside(root, archive));
    }
    const vadTemporary = join(temporary, 'silero_vad.onnx');
    if (!vadReady) await downloadPinned(SILERO, vadTemporary);
    if (!modelReady) { renameSync(inside(root, join(temporary, SENSEVOICE_DIRECTORY)), modelDirectory); publishedModel = true; }
    if (!vadReady) { renameSync(inside(root, vadTemporary), vadDestination); publishedVad = true; }
    success = true;
    return { installed: true, downloaded: true, modelDirectory, vad: vadDestination, source: RELEASE, testAudioExtracted: false };
  } finally {
    if (!success && publishedModel) rmSync(inside(root, modelDirectory), { recursive: true, force: true });
    if (!success && publishedVad) rmSync(inside(root, vadDestination), { force: true });
    if (temporary) rmSync(inside(root, temporary), { recursive: true, force: true });
    await lock.close(); rmSync(inside(root, lockPath));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  installSenseVoice(fileURLToPath(new URL('../../', import.meta.url))).then(result => console.log(JSON.stringify(result))).catch((error: unknown) => { console.error(error instanceof Error ? error.message : '模型安装失败。'); process.exitCode = 1; });
}
