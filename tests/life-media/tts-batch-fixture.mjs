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
if (process.env.LIFE_TEST_WRONG_RECEIPT === '1') {
  writeFileSync(join(dirname(jobFile), 'tts_result.json'), JSON.stringify({
    engine: {name: 'cosyvoice3', model: 'fixture', speed: 1.05}, device_used: 'cuda', sample_rate: 24000,
    segments: job.segments.map(({id, output}) => ({id, out_path: output})).reverse(), failures: [],
    acoustic: {backend:'pytorch'}, decoder: {backend:'eager'}, synthesis: {backend:'upstream'},
    load_s: 1, peak_vram_mib: 2, peak_vram_reserved_mib: 3,
  }));
}
for (const segment of job.segments) {
  if (process.env.LIFE_TEST_MISSING === '1') break;
  const textFile = `${segment.output}.txt`;
  writeFileSync(textFile, segment.text);
  const proc = spawnSync(process.execPath, [fileURLToPath(new URL('./tts-fixture.mjs', import.meta.url)), job.language, textFile, segment.output], { stdio: 'inherit' });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) process.exit(proc.status ?? 2);
}
