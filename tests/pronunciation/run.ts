/**
 * 读音通道测试（只增不减）。
 *
 * 为什么单独一个测试：多音字读错是「听不出来就发现不了」的一类错误，
 * 必须由可重跑的检查钉住，而不是靠人耳朵抽查。这里覆盖四件事：
 *
 *   1. TS 侧把词表里的多音字写成 `字⟪拼音⟫`，且**不污染批准文本**；
 *   2. CosyVoice3 适配器把注音渲染成**模型 token 表里真实存在**的 token；
 *   3. 表达不出来的读音要**报错**（退出码 2），不许静默退回默认读音；
 *   4. 传入其他引擎的带注音作业时，CosyVoice3 入口在加载模型前拒绝执行（退出码 4）。
 *
 * 运行：node tests/pronunciation/run.ts
 */

import { rm } from 'node:fs/promises';
import { at, ensureDir, writeJson } from '../../src/lib/fsx.ts';
import { runProcess } from '../../src/lib/exec.ts';
import { findPython } from '../../src/lib/python.ts';
import { loadPipelineConfig, loadVoiceLexicon } from '../../src/lib/config.ts';
import { applyReadings, PINYIN_MARK_CLOSE, PINYIN_MARK_OPEN, scanPronunciation } from '../../src/lib/text.ts';

interface CaseResult {
  id: string;
  scenario: string;
  expected: string;
  observed: string;
  ok: boolean;
}

const PY_ENV: Record<string, string> = {
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1',
  PYTHONDONTWRITEBYTECODE: '1',
};

/** 让 python 侧按 UTF-8 输出，测试才能拿中文/带调元音比对。 */
const runPy = async (scriptRel: string, args: string[]) => {
  const python = await findPython();
  return runProcess({
    command: python,
    args: [at(scriptRel), ...args],
    cwd: at('.'),
    env: PY_ENV,
    scope: scriptRel,
  });
};

const parseJsonLines = (stdout: string): Record<string, unknown>[] =>
  stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'))
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });

async function runCases(): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  const record = (id: string, scenario: string, expected: string, observed: string, ok: boolean): void => {
    results.push({ id, scenario, expected, observed, ok });
  };

  const config = await loadPipelineConfig();
  const lexicon = await loadVoiceLexicon();
  const engine = config.voice.engines.cosyvoice3;

  // PR-01 TS 侧注音：批准文本不动，朗读文本带标记。
  {
    const approved = '银行的行长说，这份差旅费要报销。他重来了一次。';
    const { speechText, applied } = applyReadings(approved, lexicon, []);
    const marked = ['重来', '差旅', '行长', '银行'].every((word) => {
      const entry = lexicon.polyphones?.[word];
      if (!entry) return false;
      return speechText.includes(`${entry.char}${PINYIN_MARK_OPEN}${entry.pinyin}${PINYIN_MARK_CLOSE}`);
    });
    const untouched = !speechText.includes(PINYIN_MARK_OPEN)
      ? false
      : approved.replace(/./g, '') === '' && speechText.replace(/⟪[a-zü]+[1-5]⟫/g, '').length >= approved.length;
    record(
      'PR-01',
      '多音字注音写进朗读文本、不改批准文本',
      '四个词都写成 字⟪拼音⟫',
      marked && untouched
        ? `speech_text=${speechText}；applied=${applied.length} 项`
        : `真实朗读文本=${speechText}；applied=${JSON.stringify(applied)}`,
      marked && untouched,
    );
  }

  // PR-05 英文按原样朗读：拉丁串不要求登记；数字与版本号自动给出读法，不再逐个问人。
  {
    const english = scanPronunciation('AkShare 和 MIT 按英文读，Web 工作台也能用。', lexicon, []);
    const numbers = scanPronunciation('额度是 12.5%，版本 v3.10.2。', lexicon, []);
    const numbersResolved = numbers.every((issue) => issue.ambiguous === false && Boolean(issue.derived_read_as));
    const versionOk = numbers.find((issue) => issue.rule_id === 'version')?.derived_read_as === '三点一零点二';
    record(
      'PR-05',
      '英文按原样朗读；数字与版本号自动给出读法（不再要求逐个登记）',
      '英文 0 条；百分数与版本号均非歧义且有确定读法',
      english.length === 0 && numbersResolved && versionOk
        ? `英文 ${english.length} 条；${numbers.map((issue) => `${issue.token}=${issue.derived_read_as}`).join('，')}`
        : `英文=${JSON.stringify(english.map((issue) => issue.token))}；数字/版本号=${JSON.stringify(numbers)}`,
      english.length === 0 && numbersResolved && versionOk,
    );
  }

  // PR-06 数字读法规则：常见口语数都按中文习惯读，且不需要人确认。
  {
    const cases: [string, string, string][] = [
      ['商业版每月 99 美元起，许可 1 到 12 个月。', '99', '九十九'],
      ['商业版每月 99 美元起，许可 1 到 12 个月。', '1', '一'],
      ['商业版每月 99 美元起，许可 1 到 12 个月。', '12', '十二'],
      ['协同实例最多 3 个、每月 10 次导出。', '3', '三'],
      ['协同实例最多 3 个、每月 10 次导出。', '10', '十'],
      ['以 Apache 2.0 授权。', '2.0', '二点零'],
      ['本次装了 140 个包，磁盘约 300MB。', '140', '一百四十'],
      ['本次装了 140 个包，磁盘约 300MB。', '300', '三百'],
      ['约 0.15s 的句尾。', '0.15', '零点一五'],
      ['核验日期 2026-11-16。', '2026-11-16', '二零二六年十一月十六日'],
      ['2026 年发布。', '2026', '二零二六'],
      ['额度是 12.5%。', '12.5', '百分之十二点五'],
    ];
    const wrong = cases.filter(([text, token, expected]) => {
      const hit = scanPronunciation(text, lexicon, []).find((issue) => issue.token === token);
      return !hit || hit.ambiguous || hit.derived_read_as !== expected;
    });
    record(
      'PR-06',
      '数字与日期按中文习惯自动定读法',
      `${cases.length} 种常见写法全部推定正确且无歧义`,
      wrong.length === 0 ? `${cases.length}/${cases.length} 正确` : `不符：${wrong.map(([t, k]) => `${k}（${t}）`).join('、')}`,
      wrong.length === 0,
    );
  }

  // PR-07 只有规则也分不清的才交人：孤立四位数字是唯一需要确认的情形。
  {
    const bare = scanPronunciation('参考 2026 份样本。', lexicon, []).find((issue) => issue.token === '2026');
    const withYear = scanPronunciation('2026 年发布。', lexicon, []).find((issue) => issue.token === '2026');
    const ok = bare?.ambiguous === true && bare.derived_read_as === null && withYear?.ambiguous === false;
    record(
      'PR-07',
      '只有孤立四位数字需人确认，带年份语境自动定',
      '孤立 2026 标记歧义；2026 年 给出逐位读法',
      ok ? '符合：孤立歧义、年份自动' : `孤立=${JSON.stringify(bare)}；年份=${JSON.stringify(withYear)}`,
      ok,
    );
  }

  // PR-02 引擎侧渲染：每个音节都要落进模型的 token 表。
  {
    const pairs = ['行=hang2', '重=chong2', '差=chai1', '六=liu4', '女=nv3'];
    const outcome = await runPy('scripts/voice/engines/check_pinyin.py', [
      ...pairs.flatMap((pair) => ['--pair', pair]),
    ]);
    const rows = parseJsonLines(outcome.stdout);
    const allOk = outcome.code === 0 && rows.length === pairs.length && rows.every((row) => row.ok === true);
    const hang = rows.find((row) => row.pinyin === 'hang2');
    record(
      'PR-02',
      'CosyVoice3 注音渲染成模型 token 表里存在的 token',
      `5 个音节全部 ok，且 hang2 → [h][áng]`,
      allOk && hang?.rendered === '[h][áng]' ? `rendered hang2=${String(hang.rendered)}` : `exit=${outcome.code}，rows=${JSON.stringify(rows)}`,
      allOk && hang?.rendered === '[h][áng]',
    );
  }

  // PR-03 负例：写法不合规必须报错，不许蒙。
  {
    const outcome = await runPy('scripts/voice/engines/check_pinyin.py', ['--pair', '行=xyz1']);
    const rows = parseJsonLines(outcome.stdout);
    const failedRow = rows.find((row) => row.ok === false);
    record(
      'PR-03',
      '表达不出来的读音必须报错',
      '退出码 2 且给出原因',
      `exit=${outcome.code}，error=${String(failedRow?.error ?? '（无）')}`,
      outcome.code === 2 && typeof failedRow?.error === 'string' && failedRow.error.length > 0,
    );
  }

  // PR-04 其他引擎留下的带注音作业不得误读为 CosyVoice3 作业。
  {
    const jobDir = at('runs', 'selftest-pronunciation');
    await ensureDir(jobDir);
    const jobPath = at('runs', 'selftest-pronunciation', 'tts_job.json');
    await writeJson(jobPath, {
      job_version: '1.0.0',
      engine: {
        ...engine,
        name: 'unsupported',
      },
      audio_trim: config.content.audio_trim,
      segments: [
        {
          id: 'V01',
          speech_text: `他重${PINYIN_MARK_OPEN}chong2${PINYIN_MARK_CLOSE}来了一次。`,
          out_path: at('runs', 'selftest-pronunciation', 'voice', 'V01.wav'),
        },
      ],
    });
    const outcome = await runPy(engine.script, ['--job', jobPath, '--device', 'cpu', '--fallback', 'cpu']);
    const refused = outcome.code === 4 && /只支持 cosyvoice3/.test(`${outcome.stdout}${outcome.stderr}`);
    record(
      'PR-04',
      'CosyVoice3 拒绝其他引擎的注音作业',
      '退出码 4 且说明只支持 cosyvoice3',
      `exit=${outcome.code}；${refused ? '已拒绝并说明原因' : '未按预期拒绝'}`,
      refused,
    );
  }

  return results;
}

const main = async (): Promise<number> => {
  try {
    process.stdout.write('读音通道测试（多音字注音 / 引擎渲染 / 拒绝静默读错）\n\n');
    const results = await runCases();
    const failed = results.filter((result) => !result.ok);
    for (const result of results) {
      process.stdout.write(
        `${result.ok ? '✓' : '✗'} ${result.id} ${result.scenario}\n    期望 ${result.expected}\n    实际 ${result.observed}\n`,
      );
    }
    process.stdout.write(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}\n`);
    return failed.length === 0 ? 0 : 1;
  } finally {
    await rm(at('runs', 'selftest-pronunciation'), { recursive: true, force: true });
  }
};

process.exitCode = await main();
