import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [jobFile] = process.argv.slice(2);
const job = JSON.parse(readFileSync(jobFile, 'utf8'));
assert.equal(job.schema_version, '1.0.0');
assert.equal(job.language, 'zh-CN');
assert.equal(job.segments.length, 3);
assert.deepEqual(job.segments.map(s => s.id), ['s0-c0', 's0-c1', 's1-c0']);
// Exclusive marker catches accidentally invoking the batch model once per cue.
writeFileSync(join(dirname(jobFile), 'batch-called'), '', { flag: 'wx' });
for (const segment of job.segments) {
  if (process.env.LIFE_TEST_MISSING === '1') break;
  const textFile = `${segment.output}.txt`;
  writeFileSync(textFile, segment.text);
  const proc = spawnSync(process.execPath, [fileURLToPath(new URL('./tts-fixture.mjs', import.meta.url)), job.language, textFile, segment.output], { stdio: 'inherit' });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) process.exit(proc.status ?? 2);
}
