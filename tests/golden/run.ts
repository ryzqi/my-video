/**
 * 金标准测试集运行器。
 *
 * 它只做结构性校验与覆盖度报告：**期望值必须由人填写**，运行器绝不生成期望值
 * （自己出题自己判卷没有意义）。真实案例落在 tests/golden/cases/<content_id>.json。
 *
 * 运行：node tests/golden/run.ts
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { at } from '../../src/lib/fsx.ts';

interface GoldenCase {
  schema_version?: string;
  content_id?: string;
  tool?: { name?: string; official_site?: string };
  provided_by?: string;
  provided_at?: string;
  hard_case?: boolean;
  hard_case_kind?: string;
  expected?: {
    core_purpose?: string;
    features?: { text?: string; release_state?: string; source_url?: string; evidence_excerpt?: string }[];
    price?: { price_text?: string; billing_basis?: string; evidence_excerpt?: string };
    free_limits?: string[];
    availability?: { countries_regions_text?: string; verdict_on_china_mainland?: string };
    account_requirements?: string[];
  };
  must_not_say?: string[];
}

const REQUIRED_BASIS = ['annual_equivalent_monthly', 'monthly', 'annual_only', 'free', 'free_tier_only', 'one_time', 'tiered', 'enterprise_only', 'unconfirmed'];

const problems: string[] = [];

const inspect = (file: string, data: GoldenCase): string[] => {
  const issues: string[] = [];
  if (!data.content_id) issues.push('缺少 content_id');
  if (!data.tool?.name) issues.push('缺少 tool.name');
  if (!data.tool?.official_site) issues.push('缺少 tool.official_site');
  if (!data.provided_by || data.provided_by.trim().length < 2) issues.push('缺少真实核对人 provided_by');
  if (!data.provided_at) issues.push('缺少 provided_at（带时区）');
  const expected = data.expected;
  if (!expected) return [...issues, '缺少 expected'];
  if (!expected.core_purpose) issues.push('缺少 expected.core_purpose');
  if (!expected.features || expected.features.length === 0) issues.push('缺少 expected.features');
  for (const [index, feature] of (expected.features ?? []).entries()) {
    if (!feature.text) issues.push(`features[${index}] 缺少 text`);
    if (!feature.release_state) issues.push(`features[${index}] 缺少 release_state（已上线/预告要分清）`);
    if (!feature.source_url) issues.push(`features[${index}] 缺少 source_url`);
    if (!feature.evidence_excerpt) issues.push(`features[${index}] 缺少 evidence_excerpt（官方原句）`);
  }
  if (!expected.price?.price_text) issues.push('缺少 expected.price.price_text');
  if (!expected.price?.billing_basis) issues.push('缺少 expected.price.billing_basis');
  else if (!REQUIRED_BASIS.includes(expected.price.billing_basis)) {
    issues.push(`expected.price.billing_basis 取值非法：${expected.price.billing_basis}`);
  }
  if (!expected.availability?.countries_regions_text) issues.push('缺少 expected.availability.countries_regions_text');
  if (!['yes', 'no', 'unknown'].includes(expected.availability?.verdict_on_china_mainland ?? '')) {
    issues.push('expected.availability.verdict_on_china_mainland 必须是 yes/no/unknown');
  }
  if (!Array.isArray(expected.free_limits)) issues.push('缺少 expected.free_limits（数组，即使为空也要显式写）');
  if (!Array.isArray(data.must_not_say) || data.must_not_say.length === 0) issues.push('缺少 must_not_say（这份工具最容易被写错的说法）');
  void file;
  return issues;
};

const main = async (): Promise<number> => {
  const dir = at('tests', 'golden', 'cases');
  const files = (await readdir(dir)).filter((file) => file.endsWith('.json') && !file.startsWith('_'));
  process.stdout.write('金标准测试集校验\n\n');
  if (files.length === 0) {
    process.stdout.write('⚠ 尚未登记真实案例（cases/ 只有 _template.json）。\n');
    process.stdout.write('  这是需要人工提供工具的官方答案的部分；本项目不会自动生成期望值。\n');
    process.stdout.write('  登记方法见 tests/golden/README.md。\n');
    return 0;
  }
  const kinds = new Set<string>();
  for (const file of files) {
    let data: GoldenCase;
    try {
      data = JSON.parse(await readFile(join(dir, file), 'utf8')) as GoldenCase;
    } catch (err) {
      problems.push(`${file}: JSON 解析失败 ${(err as Error).message}`);
      continue;
    }
    const issues = inspect(file, data);
    if (issues.length > 0) {
      for (const issue of issues) problems.push(`${file}: ${issue}`);
    } else {
      if (data.hard_case) kinds.add(data.hard_case_kind ?? 'unspecified');
      process.stdout.write(`✓ ${file}（${data.tool?.name ?? '?'}，hard_case=${data.hard_case ? data.hard_case_kind : 'no'}）\n`);
    }
  }
  process.stdout.write(`\n已登记 ${files.length} 个案例，容易出错案例覆盖 ${kinds.size} 类：${[...kinds].join(', ') || '无'}\n`);
  if (kinds.size < 3) {
    problems.push(`容易出错的案例不足 3 类（当前 ${kinds.size} 类）：至少要有「年付折算价」「只是预告」「免费额度有文件大小限制」`);
  }
  if (problems.length > 0) {
    process.stdout.write('\n问题：\n');
    for (const problem of problems) process.stdout.write(`  ✗ ${problem}\n`);
    return 1;
  }
  process.stdout.write('\n结构与覆盖度检查通过。\n');
  return 0;
};

process.exitCode = await main();
