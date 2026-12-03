/** 真实 Python 调用与小型 Qwen2 回归；不需要正式配音模型，不连接网络。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { at, ensureDir, pathExists, writeText } from '../../src/lib/fsx.ts';
import { runPythonScript } from '../../src/lib/python.ts';

const root = at('.scratch', 'selftest-voice', randomUUID());
let passed = false;
let probeCacheDir: string | undefined;
try {
  await ensureDir(root);
  const probe = join(root, 'probe.py');
  const helper = join(root, 'voice_probe_helper.py');
  await writeText(helper, 'value = 1\n');
  await writeText(probe, [
    'import json, sys',
    'import voice_probe_helper as helper',
    'print(json.dumps({"prefix": sys.pycache_prefix, "disabled": sys.dont_write_bytecode, "cache": helper.__cached__, "value": helper.value}))',
  ].join('\n'));
  const invoke = () => runPythonScript({
    scriptRel: relative(process.cwd(), probe), args: [], cwd: process.cwd(), scratch: root,
    // 调用者或宿主的 -B 环境不能让正式入口悄悄失去项目内缓存。
    extraEnv: { PYTHONDONTWRITEBYTECODE: '1' },
  });
  const first = await invoke();
  assert.equal(first.code, 0, first.stderr);
  const initial = JSON.parse(first.stdout);
  assert.equal(resolve(initial.prefix), at('.cache', 'python'));
  assert.equal(initial.disabled, false);
  assert.equal(initial.value, 1);
  assert.ok(resolve(initial.cache).startsWith(`${at('.cache', 'python')}${sep}`));
  assert.equal(basename(dirname(initial.cache)), basename(root));
  probeCacheDir = dirname(initial.cache);
  assert.equal(await pathExists(initial.cache), true);
  assert.equal(await pathExists(join(root, '__pycache__')), false);
  await writeText(helper, 'value = 12345\n');
  const second = await invoke();
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).value, 12345);
  console.log('✓ Python 字节码只写项目缓存，源码变更后重新加载');

  const decoder = await runPythonScript({
    scriptRel: 'tests/voice/cases.py', args: [], cwd: process.cwd(), scratch: root,
    extraEnv: { OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
  });
  assert.equal(decoder.code, 0, 'Qwen2 推理回归失败');
  passed = true;
} finally {
  if (passed) {
    await rm(root, { recursive: true, force: true });
    if (probeCacheDir) await rm(probeCacheDir, { recursive: true, force: true });
  } else console.error(`失败现场保留：${root}`);
}
