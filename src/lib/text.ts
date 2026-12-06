/** 文本层面的判定标准。所有"这句话能不能这么说"的规则都落在这里，不靠模型自觉。 */

import type { ReadingRules, VoiceLexicon } from './config.ts';

export interface TermHit {
  term: string;
  index: number;
}

export interface PronunciationEntry {
  token: string;
  read_as: string;
  /** 这条读法从哪里来：人工词表/覆盖表，还是按 config 里的规则推出来的。 */
  source?: 'table' | 'derived' | 'confirmed';
}

export interface PronunciationIssue {
  token: string;
  kind: 'digit' | 'version';
  reason: string;
  /** 按 config/voice-lexicon.json 的 reading_rules 推出来的读法；推不出时为 null。 */
  derived_read_as: string | null;
  /** 推导所用规则 id，便于复核与追查；词表命中时为 `table`。 */
  rule_id: string;
  /**
   * true = 同一串在不同语境下读法不同、规则无法判定（如孤立的四位年份）。
   * 只有这类才要求人定，其余一律按规则推出并记进复核清单。
   */
  ambiguous: boolean;
  /** 该 token 出现的原句片段，供人一次性复核时看上下文。 */
  context: string;
}

export const findTerms = (text: string, terms: string[]): TermHit[] => {
  const hits: TermHit[] = [];
  for (const term of terms) {
    let from = 0;
    for (;;) {
      const index = text.indexOf(term, from);
      if (index < 0) break;
      hits.push({ term, index });
      from = index + term.length;
    }
  }
  return hits.sort((a, b) => a.index - b.index);
};

/**
 * 编译配置里传来的正则模式。
 *
 * 模式来自 `config/*.json` 的第一方配置，但它仍然是「外部输入」：这里做三道边界检查
 * （长度上限、拒绝反向引用、拒绝嵌套量词）后才编译，避免 ReDoS 把主线程卡住。
 * 校验不通过直接抛错，**不做“当成字面量转义”这种静默降级** —— 那会让检查规则悄悄失效。
 */
function safeRegex(source: string, flags = ''): RegExp {
  if (typeof source !== 'string' || source.length === 0 || source.length > 300) {
    throw new Error(`正则模式长度非法（${String(source).length} 字符）：${String(source).slice(0, 60)}`);
  }
  if (/\\[1-9]/.test(source)) {
    throw new Error(`正则模式包含反向引用，拒绝：${source}`);
  }
  if (/\)[+*?{]/.test(source)) {
    throw new Error(`正则模式在分组上再次量化（ReDoS 风险），拒绝：${source}`);
  }
  try {
    // 入参已在上方校验（长度上限 / 无反向引用 / 无嵌套量词），调用方是 config/*.json 的第一方模式。
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
    return new RegExp(source, flags);
  } catch (err) {
    throw new Error(`正则模式无法编译：${source}（${(err as Error).message}）`);
  }
}

/** 把一组配置模式编译成正则，供文本扫描使用。 */
export const configPatterns = (sources: string[]): RegExp[] => sources.map((source) => safeRegex(source, 'gi'));

export const findPatterns = (text: string, patterns: RegExp[]): TermHit[] => {
  const hits: TermHit[] = [];
  for (const pattern of patterns) {
    const re = safeRegex(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    for (const match of text.matchAll(re)) {
      hits.push({ term: match[0], index: match.index ?? 0 });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
};

/** 按中英文句末标点切句。用于分句配音——一句读错只重做那一句。 */
export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** 屏上文字长度：按码点计，中英文都算 1。混排时这是偏严的口径，故意偏严。 */
export const countChars = (text: string): number => [...text].length;

/** 不发音的字符：标点、空白与破折号只占屏幕时间，不占说话时间。 */
const SPEECH_PUNCT = new Set([...'，。！？；：、,.!?;:。（）()“”‘’《》〈〉—－-…·　 \t\n']);

/**
 * 朗读时真正要发音的字符数。语速（字/秒）必须按它算：
 * 拿含标点的总字数除以说话时长，长句会被算成“语速很快”。
 */
export const countSpeechChars = (text: string): number => [...text].filter((char) => !SPEECH_PUNCT.has(char)).length;

/** 语速 = 有效字数 ÷ 真实说话时长（speech_end_s - speech_start_s），不用音频总长。 */
export const speechRate = (text: string, speechStartS: number, speechEndS: number): number => {
  const seconds = speechEndS - speechStartS;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return countSpeechChars(text) / seconds;
};

export interface CharLimitViolation {
  field: string;
  text: string;
  chars: number;
  limit: number;
}

export const checkCharLimits = (
  fields: { field: string; text: string }[],
  maxCharsPerLine: number,
): CharLimitViolation[] => {
  const out: CharLimitViolation[] = [];
  for (const { field, text } of fields) {
    const chars = countChars(text);
    if (chars > maxCharsPerLine) out.push({ field, text, chars, limit: maxCharsPerLine });
  }
  return out;
};

const DIGIT_RE = /\d+(?:[.,]\d+)?%?/g;
const VERSION_RE = /\b[vV]?\d+(?:\.\d+)+\b/g;
/** 日期：2026-11-16 / 2026/11/16。先于单数字与版本号匹配，否则会被拆成三段。 */
const DATE_RE = /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g;

/** 中文数字读法的固定字表。写成常量而不是让模型现场发挥，才能逐字复现。 */
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const CN_UNITS = ['', '十', '百', '千'];
const CN_SECTIONS = ['', '万', '亿', '万亿'];

/** 按数值读一个非负整数（`2026` → 二千零二十六）。 */
export function readCardinal(raw: string): string {
  const digits = raw.replace(/[,\s]/g, '');
  if (!/^\d+$/.test(digits)) throw new Error(`不是整数：${raw}`);
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  if (/^0+$/.test(trimmed)) return '零';
  const groups: string[] = [];
  for (let end = trimmed.length; end > 0; end -= 4) groups.unshift(trimmed.slice(Math.max(0, end - 4), end));
  let out = '';
  groups.forEach((group, index) => {
    const sectionText = readSection(group);
    const sectionUnit = CN_SECTIONS[groups.length - 1 - index] ?? '';
    if (sectionText) {
      // 中间整节为零时要补「零」，但不能连写两个零。
      if (out && group.padStart(4, '0').startsWith('0') && !out.endsWith('零')) out += '零';
      out += sectionText + sectionUnit;
    } else if (out && !out.endsWith('零')) {
      out += '零';
    }
  });
  return simplifyLeadingOne(out.replace(/零+$/, '') || '零');
}

/** 中文习惯：开头的「一十」读作「十」（十二、十万），但 一百一十二 里的「一十二」保留。 */
function simplifyLeadingOne(text: string): string {
  return text.startsWith('一十') ? text.slice(1) : text;
}

/** 读四位以内的一节：`0010` → 一十（后面再补零）。 */
function readSection(group: string): string {
  const digits = group.padStart(4, '0').split('').map(Number);
  let out = '';
  let zeroPending = false;
  digits.forEach((digit, index) => {
    const unitIndex = 3 - index;
    if (digit === 0) {
      if (out) zeroPending = true;
      return;
    }
    if (zeroPending) {
      out += '零';
      zeroPending = false;
    }
    out += CN_DIGITS[digit] + CN_UNITS[unitIndex];
  });
  return out;
}

/** 逐位读（年份、电话号码、长编号）：`2026` → 二零二六。 */
export function readDigitByDigit(raw: string): string {
  const chars = raw.replace(/[,\s]/g, '');
  if (!/^\d+$/.test(chars)) throw new Error(`不是整数：${raw}`);
  return chars.split('').map((ch) => CN_DIGITS[Number(ch)]).join('');
}

/** 小数与版本号：整数部分按数值读，小数点后逐位读。`1.5.2` → 一点五点二。 */
export function readDecimal(raw: string): string {
  const parts = raw.replace(/^[vV]/, '').replace(/,/g, '').split('.');
  return parts
    .map((part, index) => (index === 0 ? readCardinal(part) : part.split('').map((ch) => CN_DIGITS[Number(ch)]).join('')))
    .join('点');
}

/** 数字后面紧跟这些字时，该数字是年份，逐位读（2026年）。 */
const YEAR_SUFFIX = ['年'];

interface ReadingResolution {
  readAs: string | null;
  ruleId: string;
  ambiguous: boolean;
}

/**
 * 按「能确定性推导就自动定」的原则判一串数字怎么念。
 *
 * 只有同一串在不同语境下读法不同、且当前语境无法区分时才标 ambiguous（例如孤立的四位数字，
 * 可能是年份也可能是数量）。歧义之外的情况全部给出确定读法，不再要求人逐个登记。
 */
export function deriveReading(token: string, followingText: string, rules: ReadingRules): ReadingResolution {
  const percent = token.includes('%') || followingText.startsWith('%');
  const bare = token.replace(/%/g, '');
  if (percent) return { readAs: `百分之${readDecimal(bare)}`, ruleId: 'percent', ambiguous: false };
  const compact = bare.replace(/,/g, '');
  if (/\./.test(compact)) {
    // v1.5.2 带上 v 前缀时是版本号，逐段读；纯小数按数值读整数部分；两种读法一致。
    return { readAs: readDecimal(compact), ruleId: /^[vV]/.test(bare) ? 'version' : 'decimal', ambiguous: false };
  }
  if (compact.length >= rules.long_digit_run_min && /^\d+$/.test(compact)) {
    return { readAs: readDigitByDigit(compact), ruleId: 'long_digit_run', ambiguous: false };
  }
  if (YEAR_SUFFIX.some((suffix) => followingText.trimStart().startsWith(suffix))) {
    return { readAs: readDigitByDigit(compact), ruleId: 'year', ambiguous: false };
  }
  // 孤立四位数字（1xxx–2xxx）可能当年份也可能当数量：这是唯一需要人定的情形。
  if (/^\d{4}$/.test(compact) && rules.flag_bare_four_digits) {
    return { readAs: null, ruleId: 'bare_four_digits', ambiguous: true };
  }
  return { readAs: readCardinal(compact), ruleId: 'cardinal', ambiguous: false };
}

/** 取 token 在原句里的上下文，供人一次性复核。 */
const contextOf = (text: string, index: number, length: number): string => {
  const start = Math.max(0, index - 12);
  const end = Math.min(text.length, index + length + 12);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
};

/**
 * 扫一遍朗读文本里的数字与版本号，给出读法判定。
 *
 * 拉丁字母串不在此列：已约定「视频里出现的英文按英文原样朗读」。
 * 词表与 input/<content_id>/pronunciation.json 里的条目作为显式覆盖优先于规则。
 * `ambiguous: true` 的条目就是需要人定的全部；其余条目按规则自动定读法并记入复核清单。
 */
export function scanPronunciation(
  text: string,
  lexicon: VoiceLexicon,
  overrides: PronunciationEntry[],
): PronunciationIssue[] {
  const known = new Map<string, string>([
    ...Object.entries(lexicon.shorthands).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...Object.entries(lexicon.products).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...Object.entries(lexicon.versions).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...overrides.map((o) => [o.token, o.read_as] as [string, string]),
  ]);
  const rules = lexicon.reading_rules;
  const issues: PronunciationIssue[] = [];
  // 先扫版本号与日期这类多段串，再扫单个数字；同一段文字只认更具体的那个判法。
  // 不是靠「去掉重复值」——那样会把不同位置、不同读法的同一串误当成一处。
  const claimed: [number, number][] = [];
  const overlaps = (start: number, end: number): boolean => claimed.some(([a, b]) => start < b && end > a);
  const push = (token: string, index: number, kind: 'digit' | 'version'): void => {
    const end = index + token.length;
    if (overlaps(index, end)) return;
    claimed.push([index, end]);
    const context = contextOf(text, index, token.length);
    const table = known.get(token);
    if (table) {
      issues.push({ token, kind, reason: '词表命中', derived_read_as: table, rule_id: 'table', ambiguous: false, context });
      return;
    }
    // 日期（2026-11-16 / 2026/11/16）：按年月日逐段读数值，不当成孤立的四位数字。
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(token)) {
      const [y, m, d] = token.split(/[-/]/);
      issues.push({
        token,
        kind,
        reason: '按规则 date 推定',
        derived_read_as: `${readDigitByDigit(y!)}年${readCardinal(m!)}月${readCardinal(d!)}日`,
        rule_id: 'date',
        ambiguous: false,
        context,
      });
      return;
    }
    const following = text.slice(end);
    const resolved = deriveReading(token, following, rules);
    issues.push({
      token,
      kind,
      reason: resolved.ambiguous ? '同一串在不同语境下读法不同，规则无法判定' : `按规则 ${resolved.ruleId} 推定`,
      derived_read_as: resolved.readAs,
      rule_id: resolved.ruleId,
      ambiguous: resolved.ambiguous,
      context,
    });
  };
  for (const match of text.matchAll(DATE_RE)) push(match[0], match.index ?? 0, 'digit');
  for (const match of text.matchAll(VERSION_RE)) push(match[0], match.index ?? 0, 'version');
  for (const match of text.matchAll(DIGIT_RE)) push(match[0], match.index ?? 0, 'digit');
  return issues;
}

/** 多音字注音标记的前后括号。引擎适配器拿它把注音渲染成该引擎自己的语法。 */
export const PINYIN_MARK_OPEN = '⟪';
export const PINYIN_MARK_CLOSE = '⟫';

/**
 * 把词表里的多音字注音写进朗读文本：`行长` → `行⟪hang2⟫长`。
 *
 * 为什么用标记而不是直接写引擎语法：引擎语法各不相同（CosyVoice3 要拆声母/带调韵母，IndexTTS 是 `<字|XING2>`），
 * 把它放在适配器里渲染、并把渲染后的文本回写成 `voice_index.speech_text`，才能保证「记录的文本＝真正送进 TTS 的文本」。
 * 适配器不支持注音时**直接报错**，不允许静默读错。
 */
function applyPolyphones(text: string, lexicon: VoiceLexicon): { text: string; applied: PronunciationEntry[] } {
  const table = lexicon.polyphones ?? Object.create(null);
  const applied: PronunciationEntry[] = [];
  let out = text;
  // 长词优先：`行长` 比 `行` 更准。
  const words = Object.keys(table).sort((a, b) => b.length - a.length);
  for (const word of words) {
    const entry = table[word];
    if (!entry || !out.includes(word)) continue;
    if (!entry.char || !word.includes(entry.char)) {
      throw new Error(`读音词表自相矛盾：polyphones["${word}"].char="${entry.char}" 不在该词里`);
    }
    if ([...word].filter((ch) => ch === entry.char).length > 1) {
      throw new Error(
        `读音词表有歧义："${word}" 里有多个 "${entry.char}"，无法判断给哪个字注音；请把条目拆成更短的词`,
      );
    }
    if (!/^[a-zü]+[1-5]$/.test(entry.pinyin)) {
      throw new Error(`读音词表的拼音写法不合规（应为带声调数字，如 hang2）："${word}" → "${entry.pinyin}"`);
    }
    const annotated = word.replace(entry.char, `${entry.char}${PINYIN_MARK_OPEN}${entry.pinyin}${PINYIN_MARK_CLOSE}`);
    out = out.split(word).join(annotated);
    applied.push({ token: word, read_as: `${entry.char}→${entry.pinyin}（注音）` });
  }
  return { text: out, applied };
}

/**
 * 生成朗读文本：先按词表给多音字注音，再把词表与人工读音表里的读法替换进去。
 * 批准文本（approved_text）保持原样，只用于字幕与屏上文字，不被替换污染。
 */
export function applyReadings(
  text: string,
  lexicon: VoiceLexicon,
  overrides: PronunciationEntry[],
): { speechText: string; applied: PronunciationEntry[] } {
  const table = new Map<string, string>([
    ...Object.entries(lexicon.shorthands).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...Object.entries(lexicon.products).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...Object.entries(lexicon.versions).map(([k, v]) => [k, v.read_as] as [string, string]),
    ...overrides.map((o) => [o.token, o.read_as] as [string, string]),
  ]);
  const applied: PronunciationEntry[] = [];
  const polyphones = applyPolyphones(text, lexicon);
  let out = polyphones.text;
  applied.push(...polyphones.applied);
  const tokens = [...table.keys()].sort((a, b) => b.length - a.length);
  for (const token of tokens) {
    if (!out.includes(token)) continue;
    const readAs = table.get(token);
    if (!readAs) continue;
    out = out.split(token).join(readAs);
    applied.push({ token, read_as: readAs, source: 'table' });
  }
  // 词表没盖住的数字与版本号按 reading_rules 自动定读法：不再要求读者逐个确认。
  // 先把多音字注音标记拿掉再扫：`⟪hang2⟫` 里的 2 不是正文数字，否则会被当成待读数字再替换一次。
  const placeholders: string[] = [];
  // 占位符本身不能含数字，否则又会被当成待读数字；用带编号的私用区字符区分。
  const marker = (index: number): string => String.fromCharCode(0xe000 + index);
  const shielded = out.replace(/⟪[^⟫]*⟫/g, (mark) => {
    placeholders.push(mark);
    return marker(placeholders.length - 1);
  });
  const scanned = scanPronunciation(shielded, lexicon, overrides);
  let restored = scanned.reduce((acc, issue) => {
    if (issue.ambiguous || !issue.derived_read_as || issue.rule_id === 'table') return acc;
    if (!acc.includes(issue.token)) return acc;
    applied.push({ token: issue.token, read_as: issue.derived_read_as, source: 'derived' });
    return acc.split(issue.token).join(issue.derived_read_as);
  }, shielded);
  restored = restored.replace(/[\ue000-\uf8ff]/g, (ch) => placeholders[ch.charCodeAt(0) - 0xe000] ?? ch);
  out = restored;
  return { speechText: out, applied };
}

/** 判断这段文本是否含第一人称体验表述（没有测试记录就不能说）。 */
export const hasFirstPersonExperience = (text: string, denylist: string[]): TermHit[] => findTerms(text, denylist);

/** 判断是否含广告法禁止的绝对化用语。 */
export const findAbsoluteWording = (text: string, denylist: string[]): TermHit[] => findTerms(text, denylist);
