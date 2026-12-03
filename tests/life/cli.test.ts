import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], { cwd, encoding: 'utf8' });

test('fixture is rejected by production run before TTS or publishing is attempted', () => {
  const r = cli('run', '--board', 'tests/life/board.example.json', '--episode', 'tests/life-editorial/unit-price.json',
    '--config', 'nonexistent-production-config.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /测试需求板不能用于正式交付/);
});
test('provides no direct live publication command', () => {
  const r = cli('publish');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /未知 life 命令/);
});
