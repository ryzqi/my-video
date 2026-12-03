/**
 * 对齐器回归测试（`align_sentences.align_tokens`）。
 *
 * 复现来源：中英混排稿在 `align` 阶段可能出现多段 partial——
 * ASR 把 `Slides` / `GEMINI` / `SHEETS` 识别成**一个多字母 token**，
 * 把 `4.99` 的 `.` 单独成 token 且常常没有时间戳。映射要求「能映射的映射对」，
 * 不能用「一个 token 一个字符」的硬条件把整句判死。
 *
 * 用例锁两件事：能映射的要映射对（大小写、多字母、点），对不上的必须返回 None，
 * 仍然**不许**用按字数估算的时间轴冒充真实对齐。
 *
 * 运行：node tests/align/run.ts
 */

import { runPythonScript } from '../../src/lib/python.ts';

const outcome = await runPythonScript({
  scriptRel: 'tests/align/cases.py',
  args: [],
  cwd: process.cwd(),
});

process.stdout.write(outcome.stdout);
if (outcome.code !== 0 && outcome.stderr.trim().length > 0) {
  process.stderr.write(`${outcome.stderr}\n`);
}
process.exitCode = outcome.code;
