import { spawnSync } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { readFileSync } from 'node:fs';

const [language, textFile, output] = process.argv.slice(2);
if (language !== 'en-US' || !textFile || !output || !readFileSync(textFile, 'utf8').trim()) process.exit(2);
const input = process.env.LIFE_TEST_SILENCE === '1'
  ? 'anullsrc=d=1:r=16000:cl=mono'
  : `flite=textfile=${basename(textFile)}:voice=slt`;
const proc = spawnSync(process.env.FFMPEG ?? 'ffmpeg', [
  '-v', 'error', '-y', '-f', 'lavfi', '-i', input, '-c:a', 'pcm_s16le', output,
], { stdio: 'inherit', cwd: dirname(textFile) });
if (proc.error) throw proc.error;
process.exit(proc.status ?? 2);
