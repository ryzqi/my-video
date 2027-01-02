import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inside, localDirectory, platformEnabled, runtimeSettings, type RuntimeConfig } from './config.ts';
import { runLocal } from './process.ts';

export const SEARCH_MARKER = 'WORKBENCH_SEARCH:';
export const DRAFT_MARKER = 'WORKBENCH_DOUYIN:';
export const PREPUBLISH_MARKER = 'WORKBENCH_PREPUBLISH:';
export class EgoReceiptError extends Error {
  readonly reason: 'timeout' | 'receipt' | 'interrupted';
  constructor(reason: EgoReceiptError['reason']) {
    super(reason === 'timeout' ? 'ego lite 页面读取超时。' : reason === 'receipt' ? 'ego lite 未返回可读回执。' : 'ego lite 执行中断。');
    this.reason = reason;
  }
}
export function egoRunner(config: RuntimeConfig, operation: 'search' | 'draft' | 'platform' | 'prepublish') {
  const settings = runtimeSettings(config);
  const draft = operation === 'draft';
  const prepublish = operation === 'prepublish';
  const allowed = operation === 'platform' || prepublish ? platformEnabled(config) : draft ? settings.douyinDraftEnabled : settings.autoDiscovery;
  if (!allowed) throw new Error('Blocked: 当前工作区未授权这项浏览器操作。');
  const marker = prepublish ? PREPUBLISH_MARKER : draft ? DRAFT_MARKER : SEARCH_MARKER;
  const root = config.rootDir;
  const folder = '.tools/ego/Application/0.6.6.32';
  // 与 prepare-ego.ps1 已验签的此版程序一致，不接受从设置或网页指定命令。
  const hashes = [
    [`${folder}/ego-browser.exe`, 'a8e8d087eadcf461611aaf9193ce88016f0ff6d2b15f7328767094c333dc60d7'],
    ['.tools/ego/Application/ego.exe', '5ef658c7923f23849bc6a28616460118550aa5196c64eef386da21dec1d2cec9'],
    [`${folder}/ego-skills/ego-browser/SKILL.md`, 'c3e25d920beab22c8b80fdede163d6fd1a8ee513ec136240da3cf6d798dfa08d'],
  ];
  try {
    for (const [path, expected] of hashes) {
      if (createHash('sha256').update(readFileSync(inside(root, path))).digest('hex') !== expected) throw new Error();
    }
  } catch { throw new Error('Blocked: 请先核对项目内 ego lite 0.6.6.32 的程序与指南。'); }
  // 首次调用会拉起常驻浏览器。它持有的临时文件不能放在单轮 CLI 退出即删的目录里。
  const temp = localDirectory(root, '.scratch/workbench/ego');
  return async (input: string): Promise<unknown> => {
    const result = await runLocal(root, config.egoExecutable, ['nodejs'], {
      input, env: { TEMP: temp, TMP: temp, TMPDIR: temp },
      timeoutMs: prepublish ? 600_000 : draft || operation === 'platform' ? 300_000 : 60_000,
      maxOutputBytes: operation === 'platform' ? 1_000_000 : 128_000,
    });
    return readEgoReceipt(marker, result);
  };
}

export const DOUYIN_CONFIRMED = 'WORKBENCH_PREPUBLISH_DOUYIN_FILLED';
export function readEgoReceipt(marker: string, result: { code: number | null; stdout: string; stderr: string }): unknown {
  const output = result.stdout.split(/\r?\n/u);
  const lines = output.filter(s => s.startsWith(marker));
  // 第二页的权限提示可能终止整个进程。只能保留已回读的第一端，不能推断另一端上传成功。
  if (marker === PREPUBLISH_MARKER && (result.code !== 0 || lines.length === 0)
    && output.filter(line => line === DOUYIN_CONFIRMED).length === 1) {
    return { douyin: 'filled', xiaohongshu: 'interrupted' };
  }
  if (result.code !== 0) throw new EgoReceiptError(/(?:PageNavigation)?TimeoutError:/u.test(result.stderr) ? 'timeout' : 'interrupted');
  if (lines.length !== 1) throw new EgoReceiptError('receipt');
  try { return JSON.parse(lines[0].slice(marker.length)); }
  catch { throw new EgoReceiptError('receipt'); }
}
