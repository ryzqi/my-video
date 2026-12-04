// A portable non-speech PCM fixture to exercise timing and peak checks.
import { readFileSync, writeFileSync } from 'node:fs';
const [language, textFile, output] = process.argv.slice(2);
if (language !== 'zh-CN' || !textFile || !output || !readFileSync(textFile, 'utf8').trim()) process.exit(2);
const rate = 24000, samples = rate * 2;
const wave = Buffer.alloc(44 + samples * 2);
wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28);
wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
if (process.env.LIFE_TEST_SILENCE !== '1') {
  for (let i = 0; i < samples; i++) wave.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
}
writeFileSync(output, wave, { flag: 'wx' });
