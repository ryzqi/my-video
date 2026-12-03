/** 只读校验产物，返回带编号、期望、实际和结论的 QA 断言。 */

import { readFile } from 'node:fs/promises';
import { pick } from '../lib/collections.ts';
import { type PipelineConfig } from '../lib/config.ts';
import { pathExists, resolveInside } from '../lib/fsx.ts';
import { auditRunContainment } from '../lib/boundary.ts';
import { containsNormalized, sha256File } from '../lib/hash.ts';
import { checkCharLimits, countChars, countSpeechChars, findAbsoluteWording, findTerms } from '../lib/text.ts';
import type {
  Assets,
  Brief,
  CandidateReview,
  Captions,
  Facts,
  Script,
  Storyboard,
  StoryboardScene,
} from '../lib/artifacts.ts';
import type { InstallPlan, Installation, Tutorial } from '../lib/workflow.ts';
import type { RecordingPlan } from '../lib/production.ts';
import { contract } from '../lib/workflow-io.ts';
import { resolveTone } from '../../templates/remotion/theme.ts';
import type { RunContext } from '../lib/run.ts';

export type FindingStatus = 'pass' | 'fail' | 'blocked' | 'skipped';
export type FindingGroup =
  | 'topic'
  | 'facts'
  | 'script'
  | 'assets'
  | 'voice'
  | 'captions'
  | 'video'
  | 'compliance'
  | 'privacy'
  | 'provenance'
  | 'injection';

export type FindingSeverity = 'blocker' | 'warning' | 'info';

export interface Finding {
  code: string;
  group: FindingGroup;
  statement: string;
  expected: string;
  actual: string;
  status: FindingStatus;
  severity?: FindingSeverity;
  evidence?: string[];
  note?: string;
}

const pass = (code: string, group: FindingGroup, statement: string, expected: string, actual: string, evidence?: string[]): Finding => ({
  code,
  group,
  statement,
  expected,
  actual,
  status: 'pass',
  evidence,
});

const bad = (
  status: Exclude<FindingStatus, 'pass' | 'skipped'>,
  code: string,
  group: FindingGroup,
  statement: string,
  expected: string,
  actual: string,
  evidence?: string[],
  severity: FindingSeverity = 'blocker',
  note?: string,
): Finding => ({ code, group, statement, expected, actual, status, severity, evidence, note });

const today = (): string => new Date().toISOString().slice(0, 10);

/** 小字声明（来源与范围）的字符上限。它不是正文，因此不适用「单行 16 字」那条规则。 */
export const SOURCE_LINE_MAX_CHARS = 48;

const availabilityEvidenceVerified = (facts: Facts): boolean => {
  const availability = facts.fact_card.availability;
  return availability.claim_ids.length > 0
    && availability.claim_ids.every((id) => {
      const claim = facts.claims.find((entry) => entry.claim_id === id);
      if (!claim || claim.status !== 'verified') return false;
      if (claim.claim_type === 'observed_result') {
        return claim.verification_method === 'hands_on_test' && Boolean(claim.test_record_id);
      }
      return claim.claim_type === 'official_statement'
        && (claim.evidence_level === 'official' || claim.evidence_level === 'help_center')
        && (claim.verification_method === 'document_review' || claim.verification_method === 'page_snapshot');
    });
};

const mainlandAvailabilityVerified = (facts: Facts): boolean =>
  facts.fact_card.availability.verdict_on_china_mainland === 'yes' && availabilityEvidenceVerified(facts);

/** 事实层：证据可追溯 + 复查有效期 + 未确认字段不被当成已知 */
export async function checkFacts(ctx: RunContext, facts: Facts): Promise<Finding[]> {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const claim of facts.claims) {
    if (seen.has(claim.claim_id)) duplicates.push(claim.claim_id);
    seen.add(claim.claim_id);
  }
  out.push(
    duplicates.length === 0
      ? pass('FC-01', 'facts', 'claim_id 唯一', '无重复', `共 ${facts.claims.length} 条，无重复`)
      : bad('fail', 'FC-01', 'facts', 'claim_id 唯一', '无重复', `重复: ${duplicates.join(', ')}`),
  );

  const missingEvidence: string[] = [];
  const hashMismatch: string[] = [];
  const excerptMissing: string[] = [];
  for (const claim of facts.claims) {
    if (claim.status !== 'verified') continue;
    if (!claim.snapshot_path || !claim.content_hash || !claim.evidence_excerpt) {
      missingEvidence.push(claim.claim_id);
      continue;
    }
    const snapshotAbs = resolveInside(ctx.dir, claim.snapshot_path);
    if (!(await pathExists(snapshotAbs))) {
      missingEvidence.push(`${claim.claim_id}(${claim.snapshot_path} 不存在)`);
      continue;
    }
    const actualHash = await sha256File(snapshotAbs);
    if (actualHash !== claim.content_hash) {
      hashMismatch.push(`${claim.claim_id}: 记录 ${claim.content_hash.slice(0, 12)} 实际 ${actualHash.slice(0, 12)}`);
      continue;
    }
    const text = await readFile(snapshotAbs, 'utf8');
    if (!containsNormalized(text, claim.evidence_excerpt)) {
      excerptMissing.push(`${claim.claim_id}: 片段未在 ${claim.snapshot_path} 中找到`);
    }
  }
  out.push(
    missingEvidence.length === 0
      ? pass('FC-02', 'facts', '每条已核验事实都有快照与哈希', '0 条缺失', `${verifiedCount(facts)} 条已核验，全部齐备`)
      : bad('blocked', 'FC-02', 'facts', '每条已核验事实都有快照与哈希', '0 条缺失', missingEvidence.join('; ')),
  );
  out.push(
    hashMismatch.length === 0
      ? pass('FC-03', 'facts', '快照内容哈希与登记一致', '全部一致', '全部一致（官网改版可被检测到）')
      : bad('blocked', 'FC-03', 'facts', '快照内容哈希与登记一致', '全部一致', hashMismatch.join('; ')),
  );
  out.push(
    excerptMissing.length === 0
      ? pass('FC-04', 'facts', '证据原文片段可在快照中逐字找到', '全部可找到', '全部可找到')
      : bad('blocked', 'FC-04', 'facts', '证据原文片段可在快照中逐字找到', '全部可找到', excerptMissing.join('; ')),
  );

  const dueSoon = pick(
    facts.claims,
    (c) => c.recheck_after !== null && c.recheck_after < today(),
    (c) => `${c.claim_id}(${c.recheck_after})`,
  );
  out.push(
    dueSoon.length === 0
      ? pass('FC-05', 'facts', '复查未过期', `到期日 >= ${today()}`, '全部在有效期内')
      : bad('fail', 'FC-05', 'facts', '复查未过期', `到期日 >= ${today()}`, `已过期: ${dueSoon.join(', ')}；未复查即视为未确认`),
  );

  const unconfirmedUsed = pick(
    facts.fact_card.features,
    (f) => facts.claims.find((c) => c.claim_id === f.claim_id)?.status !== 'verified',
    (f) => `${f.claim_id}(${f.text})`,
  );
  out.push(
    unconfirmedUsed.length === 0
      ? pass('FC-06', 'facts', '事实卡只引用已核验 claim', '全部 verified', '全部 verified')
      : bad('blocked', 'FC-06', 'facts', '事实卡只引用已核验 claim', '全部 verified', unconfirmedUsed.join('; ')),
  );

  const dangling = facts.fact_card.price.claim_ids.filter((id) => !facts.claims.some((c) => c.claim_id === id));
  out.push(
    dangling.length === 0
      ? pass('FC-07', 'facts', '价格引用的 claim 存在', '全部存在', '全部存在')
      : bad('fail', 'FC-07', 'facts', '价格引用的 claim 存在', '全部存在', `不存在: ${dangling.join(', ')}`),
  );

  const priceBasis = facts.fact_card.price.billing_basis;
  out.push(
    priceBasis === 'annual_equivalent_monthly'
      ? bad(
          'fail',
          'FC-08',
          'facts',
          '年付折算价不得当作月付价',
          '措辞必须写明年付口径，不得写成「每月」价格',
          '当前 billing_basis=annual_equivalent_monthly，脚本阶段将强制措辞检查',
        )
      : pass('FC-08', 'facts', '价格口径已明确', 'billing_basis 是具体口径', `billing_basis=${priceBasis}`),
  );

  out.push(
    (facts.fact_card.availability.verdict_on_china_mainland === 'unknown' && facts.fact_card.availability.claim_ids.length === 0) || availabilityEvidenceVerified(facts)
      ? pass('FC-09', 'facts', '地区状态如实记录，已知结论有依据', '允许 unknown；yes/no 引用已核验的官方资料或真实测试', `verdict=${facts.fact_card.availability.verdict_on_china_mainland}; claims=${facts.fact_card.availability.claim_ids.join(', ')}`)
      : bad('blocked', 'FC-09', 'facts', '地区状态如实记录，已知结论有依据', '允许 unknown；yes/no 引用已核验的官方资料或真实测试', `verdict=${facts.fact_card.availability.verdict_on_china_mainland}; claims=${facts.fact_card.availability.claim_ids.join(', ')}`),
  );

  // 社区讨论只能作为待核实线索。单条评论不得写成官方事实。
  const communityAsOfficial = pick(
    facts.claims,
    (claim) => claim.claim_type === 'official_statement' && (claim.evidence_level === 'community' || claim.verification_method === 'community_signal'),
    (claim) => `${claim.claim_id}(${claim.evidence_level}/${claim.verification_method})`,
  );
  out.push(
    communityAsOfficial.length === 0
      ? pass('FC-10', 'facts', '社区线索未被写成官方事实', '0 条', '0 条')
      : bad('blocked', 'FC-10', 'facts', '社区线索未被写成官方事实', '0 条', communityAsOfficial.join('; ')),
  );

  return out;
}

const verifiedCount = (facts: Facts): number => facts.claims.filter((c) => c.status === 'verified').length;

const usesFirstPersonWithoutTest = (text: string, claimIds: string[], facts: Facts, denylist: string[]): string[] => {
  const hits = findTerms(text, denylist);
  if (hits.length === 0) return [];
  const hasTest = claimIds.some((id) => {
    const claim = facts.claims.find((c) => c.claim_id === id);
    return claim?.claim_type === 'observed_result' && Boolean(claim.test_record_id);
  });
  return hasTest ? [] : hits.map((h) => h.term);
};

/** 脚本层：claim 挂钩、措辞合规、范围声明、AI 标识、价格口径 */
export function checkScript(script: Script, facts: Facts, config: PipelineConfig, inputTestRecords: string[]): Finding[] {
  const out: Finding[] = [];
  const claimIds = new Set(facts.claims.map((c) => c.claim_id));

  const unknownRefs = script.lines
    .flatMap((line) => line.claim_ids ?? [])
    .filter((id) => !claimIds.has(id));
  out.push(
    unknownRefs.length === 0
      ? pass('SC-01', 'script', '脚本引用的 claim 都存在', '全部存在', '全部存在')
      : bad('blocked', 'SC-01', 'script', '脚本引用的 claim 都存在', '全部存在', `不存在: ${[...new Set(unknownRefs)].join(', ')}`),
  );

  const unverified = (script.lines.flatMap((line) => line.claim_ids ?? []) as string[]).filter(
    (id) => facts.claims.find((c) => c.claim_id === id)?.status !== 'verified',
  );
  out.push(
    unverified.length === 0
      ? pass('SC-02', 'script', '脚本只引用已核验事实', '全部 verified', '全部 verified')
      : bad('blocked', 'SC-02', 'script', '脚本只引用已核验事实', '全部 verified', `未核验: ${[...new Set(unverified)].join(', ')}`),
  );

  const firstPersonViolations: string[] = [];
  for (const line of script.lines) {
    if (line.origin !== 'claim') continue;
    const hits = usesFirstPersonWithoutTest(line.text, line.claim_ids ?? [], facts, config.checks.first_person_claim_denylist);
    if (hits.length > 0) firstPersonViolations.push(`${line.line_id}: ${hits.join('/')}`);
  }
  const testRecordIds = new Set(inputTestRecords);
  const fakeTestRefs = pick(
    facts.claims,
    // keep 必须返回 boolean：pick 不用真值隐式转换，谓词要把意图写清楚（test_record_id 可能为 null）。
    (c) => Boolean(c.claim_type === 'observed_result' && c.test_record_id && !testRecordIds.has(c.test_record_id)),
    (c) => `${c.claim_id}→${c.test_record_id}`,
  );
  out.push(
    firstPersonViolations.length === 0
      ? pass('SC-03', 'script', '没有测试记录就不出现第一人称体验表述', '0 处', '0 处')
      : bad('blocked', 'SC-03', 'script', '没有测试记录就不出现第一人称体验表述', '0 处', firstPersonViolations.join('; ')),
  );
  out.push(
    fakeTestRefs.length === 0
      ? pass('SC-04', 'script', 'observed_result 的测试记录真实存在', '0 处悬空引用', '0 处')
      : bad('blocked', 'SC-04', 'script', 'observed_result 的测试记录真实存在', '0 处悬空引用', fakeTestRefs.join('; ')),
  );

  const absoluteHits: string[] = [];
  for (const line of script.lines) {
    for (const hit of findAbsoluteWording(line.text, config.checks.absolute_wording_denylist)) {
      absoluteHits.push(`${line.line_id}:${hit.term}`);
    }
  }
  for (const platform of ['douyin', 'xiaohongshu'] as const) {
    for (const titleHash of script.title_candidates[platform]) {
      for (const hit of findAbsoluteWording(titleHash, config.checks.absolute_wording_denylist)) {
        absoluteHits.push(`${platform} 标题:${hit.term}`);
      }
    }
  }
  out.push(
    absoluteHits.length === 0
      ? pass('SC-05', 'compliance', '标题与正文无广告法绝对化用语', '0 处', '0 处')
      : bad('blocked', 'SC-05', 'compliance', '标题与正文无广告法绝对化用语', '0 处', absoluteHits.join('; ')),
  );

  const priceClaimIds = new Set(facts.fact_card.price.claim_ids);
  const priceBasis = facts.fact_card.price.billing_basis;
  const annualWordingIssues: string[] = [];
  if (priceBasis === 'annual_equivalent_monthly') {
    for (const line of script.lines) {
      const touchesPrice = (line.claim_ids ?? []).some((id) => priceClaimIds.has(id));
      if (!touchesPrice) continue;
      const mentionsBasis = /年付|每年|年度|折算|按年/.test(line.text);
      if (!mentionsBasis) annualWordingIssues.push(`${line.line_id}: ${line.text}`);
    }
  }
  out.push(
    annualWordingIssues.length === 0
      ? pass('SC-06', 'script', '年付折算价没有写成月付价格', '提及价格的行写明按年口径', '无违反')
      : bad('blocked', 'SC-06', 'script', '年付折算价没有写成月付价格', '提及价格的行写明按年口径', annualWordingIssues.join('; ')),
  );

  const rangeExpected = '可用地区、账号、部署和费用以官方说明及本次核验为准。';
  const legacyVerifiedRange = script.range_disclaimer === '仅介绍已核验在中国大陆可用的工具；账号、部署和费用以官方说明及本次核验为准。' && mainlandAvailabilityVerified(facts);
  out.push(
    script.range_disclaimer === rangeExpected || legacyVerifiedRange
      ? pass('SC-07', 'compliance', '范围声明口径正确', rangeExpected, script.range_disclaimer)
      : bad('blocked', 'SC-07', 'compliance', '范围声明口径正确', rangeExpected, script.range_disclaimer),
  );

  const scopeVerified = mainlandAvailabilityVerified(facts);
  const hasScopeClaim = (ids: string[]): boolean => scopeVerified && ids.some((id) => facts.fact_card.availability.claim_ids.includes(id));
  const mentionsMainlandUse = (text: string): boolean => /(?:中国大陆|中国境内|大陆|境内|国内).{0,12}(?:可用|能用|可以用|使用|访问|部署)/.test(text);
  const scopeLeaks = pick(
    script.lines,
    (line) => mentionsMainlandUse(line.text) && (line.origin !== 'claim' || !hasScopeClaim(line.claim_ids ?? [])),
    (line) => `${line.line_id}: ${line.text}`,
  );
  const sharedScopeClaim = hasScopeClaim(script.claims_referenced ?? []);
  for (const [platform, titles] of Object.entries(script.title_candidates)) {
    for (const title of titles) {
      if (mentionsMainlandUse(title) && !sharedScopeClaim) scopeLeaks.push(`${platform} 标题: ${title}`);
    }
  }
  if (mentionsMainlandUse(script.description_short ?? '') && !sharedScopeClaim) scopeLeaks.push(`简介: ${script.description_short}`);
  out.push(
    scopeLeaks.length === 0
      ? pass('SC-08', 'compliance', '境内可用表述绑定核验依据', '正文逐行引用，标题与简介登记对应 claim', '无缺失')
      : bad('blocked', 'SC-08', 'compliance', '境内可用表述绑定核验依据', '正文逐行引用，标题与简介登记对应 claim', scopeLeaks.join('; ')),
  );

  out.push(
    script.ai_disclosure.used_ai_generation === true && script.ai_disclosure.statement.trim().length > 0
      ? pass('SC-09', 'compliance', '如实声明使用 AI 生成合成', '声明存在', script.ai_disclosure.statement)
      : bad('blocked', 'SC-09', 'compliance', '如实声明使用 AI 生成合成', '声明存在', '缺失或为空'),
  );

  const hasPricingLine = script.lines.some((line) => line.section === 'pricing');
  out.push(
    hasPricingLine
      ? pass('SC-10', 'script', '脚本包含费用与门槛段落', '至少 1 行', '已包含')
      : bad('fail', 'SC-10', 'script', '脚本包含费用与门槛段落', '至少 1 行', '缺失'),
  );

  const hook = script.lines[0];
  const hookOk = Boolean(hook) && hook.section === 'hook' && !/神器|逆天|必用/.test(hook.text);
  out.push(
    hookOk
      ? pass('SC-11', 'script', '开头是明确场景，不先喊神器', '首行 section=hook 且无夸张词', hook?.text ?? '')
      : bad('fail', 'SC-11', 'script', '开头是明确场景，不先喊神器', '首行 section=hook 且无夸张词', hook?.text ?? '缺失'),
  );

  const editorialOnly = pick(script.lines, (line) => line.origin === 'editorial', (line) => line.line_id);
  out.push(pass('SC-12', 'script', '原创判断已显式标注', '标为 origin=editorial', `${editorialOnly.length} 行标为原创判断`));

  // ---- 前 3 秒与标题结构（依据抖音／小红书爆款结构研究）----
  // 规则只读产物、只报结论：措辞与判定的知识在 zh-scriptwriter，判定在 config 的词表里。
  const hookLine = script.lines[0];
  const hookText = hookLine?.text ?? '';
  const introHits = findTerms(hookText, config.checks.hook_self_intro_denylist);
  const introActual = hookLine
    ? `${hookLine.line_id}: ${introHits.map((hit) => hit.term).join('/')}`
    : '缺少首行';
  out.push(
    hookLine && introHits.length === 0
      ? pass('SC-13', 'script', '首句不是问候或自我介绍', '0 处', '0 处')
      : bad(
          'blocked',
          'SC-13',
          'script',
          '首句不是问候或自我介绍',
          '0 处',
          introActual,
          undefined,
          'blocker',
          '前 3 秒决定去留：开头先问好或自我介绍，观众已经划走了。开头要直接给场景、痛点或结果；词表在 config/pipeline.json 的 checks.hook_self_intro_denylist。',
        ),
  );

  const sceneHits = findTerms(hookText, config.checks.hook_scene_terms);
  out.push(
    hookLine && sceneHits.length > 0
      ? pass('SC-14', 'script', '首句给出具体场景或任务', '命中具体场景词 ≥1', sceneHits.map((hit) => hit.term).join('/'))
      : bad(
          'blocked',
          'SC-14',
          'script',
          '首句给出具体场景或任务',
          '命中具体场景词 ≥1',
          hookText || '缺少首行',
          undefined,
          'blocker',
          '抽象地去讲「多厉害」不算场景：首句要出现具体任务或人群（如资料、接单、亲子、睡眠）。词表在 config/pipeline.json 的 checks.hook_scene_terms。',
        ),
  );

  // 标题公式：关键词（能被搜到）＋ 数字或利益点（值得点开）；纯情绪词不算标题。
  const titleProblems: string[] = [];
  const titleOkCount = { douyin: 0, xiaohongshu: 0 };
  for (const platform of ['douyin', 'xiaohongshu'] as const) {
    for (const title of script.title_candidates[platform]) {
      const emotionHits = findTerms(title, config.checks.title_pure_emotion_denylist);
      if (emotionHits.length > 0) {
        titleProblems.push(`${platform}: 纯情绪词(${emotionHits.map((hit) => hit.term).join('/')})「${title}」`);
      }
      const hasTopic =
        findTerms(title, config.checks.title_topic_terms).length > 0 ||
        (facts.tool.name.length >= 2 && title.includes(facts.tool.name));
      const hasValue = /\d/.test(title) || findTerms(title, config.checks.title_value_terms).length > 0;
      if (hasTopic && hasValue) {
        titleOkCount[platform] += 1;
        continue;
      }
      titleProblems.push(`${platform}: ${hasTopic ? '' : '缺任务关键词'}${hasValue ? '' : '缺数字或利益点'}「${title}」`);
    }
    if (titleOkCount[platform] < 2) {
      titleProblems.push(`${platform}: 只有 ${titleOkCount[platform]}/3 条满足「关键词＋数字或利益点」`);
    }
  }
  out.push(
    titleProblems.length === 0
      ? pass(
          'SC-15',
          'script',
          '标题候选含关键词与价值点',
          '每平台 ≥2/3 条满足，且无纯情绪词',
          `抖音 ${titleOkCount.douyin}/3、小红书 ${titleOkCount.xiaohongshu}/3`,
        )
      : bad(
          'fail',
          'SC-15',
          'script',
          '标题候选含关键词与价值点',
          '每平台 ≥2/3 条满足，且无纯情绪词',
          titleProblems.join('; '),
          undefined,
          'warning',
          '搜索流靠关键词、推荐流靠点击：标题要能被搜到，也要有具体收益或数字。纯情绪标题在搜索场景几乎零价值。词表在 config/pipeline.json 的 checks.title_*。',
        ),
  );

  const productionTerms = /回归测试|回归全过|本机实测|本次实测|亲测|实测|安装日志|测试记录|一键脚本装/;
  const productionLines = [
    ...script.lines.filter(line => productionTerms.test(line.text)).map(line => line.line_id),
    ...Object.entries(script.title_candidates).flatMap(([platform, titles]) => titles.filter(title => productionTerms.test(title)).map(() => `${platform} 标题`)),
    ...(script.description_short && productionTerms.test(script.description_short) ? ['简介'] : []),
  ];
  out.push(productionLines.length
    ? bad('blocked', 'SC-16', 'script', '项目介绍不讲生产验证过程', '口播与屏显脚本不包含实测或回归记录', productionLines.join(', '))
    : pass('SC-16', 'script', '项目介绍不讲生产验证过程', '口播与屏显脚本不包含实测或回归记录', '未发现验证过程用语'));

  return out;
}

/** 素材层：来源与哈希、示意图标注、场景引用一致性 */
export async function checkAssets(ctx: RunContext, assets: Assets, storyboard: Storyboard): Promise<Finding[]> {
  const out: Finding[] = [];
  const sceneIdsKnown = new Set(storyboard.scenes.map((scene) => scene.scene_id));

  const danglingScenes = storyboard.scenes
    .flatMap((scene) => scene.asset_ids.map((id) => ({ scene: scene.scene_id, id })))
    .filter((ref) => !assets.items.some((item) => item.asset_id === ref.id));
  out.push(
    danglingScenes.length === 0
      ? pass('AS-01', 'assets', '分镜引用的素材都存在', '全部存在', '全部存在')
      : bad('blocked', 'AS-01', 'assets', '分镜引用的素材都存在', '全部存在', danglingScenes.map((d) => `${d.scene}→${d.id}`).join('; ')),
  );

  const screenshotFactsMissing: string[] = [];
  const screenshotHashMismatch: string[] = [];
  for (const item of assets.items) {
    if (item.kind !== 'official_screenshot' && item.kind !== 'official_recording') continue;
    if (!item.source_url || !item.content_hash || !item.retrieved_at) {
      screenshotFactsMissing.push(item.asset_id);
      continue;
    }
    const abs = resolveInside(ctx.dir, item.file);
    if (!(await pathExists(abs))) {
      screenshotFactsMissing.push(`${item.asset_id}(${item.file} 不存在)`);
      continue;
    }
    const actual = await sha256File(abs);
    if (actual !== item.content_hash) screenshotHashMismatch.push(item.asset_id);
  }
  out.push(
    screenshotFactsMissing.length === 0
      ? pass('AS-02', 'assets', '官网截图带来源、抓取时间与哈希', '0 条缺失', '全部齐备')
      : bad('blocked', 'AS-02', 'assets', '官网截图带来源、抓取时间与哈希', '0 条缺失', screenshotFactsMissing.join('; ')),
  );
  out.push(
    screenshotHashMismatch.length === 0
      ? pass('AS-03', 'assets', '截图文件哈希与登记一致', '全部一致', '全部一致')
      : bad('blocked', 'AS-03', 'assets', '截图文件哈希与登记一致', '全部一致', screenshotHashMismatch.join('; ')),
  );

  // 示意素材必须在用到它的每个场景里都标「示意」，否则就等于把示意图当真实界面用。
  const illustrativeUnlabeled = pick(
    assets.items,
    (item) => {
      if (!item.is_illustrative) return false;
      const scenes = storyboard.scenes.filter((scene) => scene.asset_ids.includes(item.asset_id));
      return scenes.length > 0 && !scenes.every((scene) => scene.asset_kind === 'illustrative' && Boolean(scene.display.illustrative_label));
    },
    (item) => item.asset_id,
  );
  out.push(
    illustrativeUnlabeled.length === 0
      ? pass('AS-04', 'assets', '示意素材标为示意', '示意素材都带 illustrative_label', '全部已标')
      : bad('blocked', 'AS-04', 'assets', '示意素材标为示意', '示意素材都带 illustrative_label', illustrativeUnlabeled.join('; ')),
  );

  const orphanScenes = assets.items
    .flatMap((item) => item.scene_ids.map((sceneId) => ({ asset: item.asset_id, sceneId })))
    .filter((ref) => !sceneIdsKnown.has(ref.sceneId));
  out.push(
    orphanScenes.length === 0
      ? pass('AS-05', 'assets', '素材登记的 scene_id 都存在', '全部存在', '全部存在')
      : bad('fail', 'AS-05', 'assets', '素材登记的 scene_id 都存在', '全部存在', orphanScenes.map((o) => `${o.asset}→${o.sceneId}`).join('; ')),
  );

  return out;
}

/** 分镜层：画布参数、屏上文字长度、场景覆盖。截图入场和示意条目揭示由模板确定；本检查不判断观感，也不推断条目的流程或因果关系。 */
export function checkStoryboard(storyboard: Storyboard, script: Script, facts: Facts, config: PipelineConfig): Finding[] {
  const out: Finding[] = [];
  const claimIds = new Set(facts.claims.map((c) => c.claim_id));

  const unknownClaims = storyboard.scenes.flatMap((scene) => scene.claim_ids).filter((id) => !claimIds.has(id));
  out.push(
    unknownClaims.length === 0
      ? pass('SB-01', 'facts', '分镜引用的 claim 都存在', '全部存在', '全部存在')
      : bad('blocked', 'SB-01', 'facts', '分镜引用的 claim 都存在', '全部存在', [...new Set(unknownClaims)].join(', ')),
  );

  const canvas = storyboard.canvas;
  const canvasIssues: string[] = [];
  if (canvas.video.width !== config.content.video.width || canvas.video.height !== config.content.video.height) {
    canvasIssues.push('video 画布与 config 不一致');
  }
  if (canvas.card.width !== config.content.card.width || canvas.card.height !== config.content.card.height) {
    canvasIssues.push('card 画布与 config 不一致');
  }
  if (canvas.max_chars_per_line !== config.content.max_chars_per_line) canvasIssues.push('max_chars_per_line 与 config 不一致');
  if (canvas.safe_area_top_px !== config.content.safe_area_top_px || canvas.safe_area_bottom_px !== config.content.safe_area_bottom_px || canvas.safe_area_right_px !== config.content.safe_area_right_px) canvasIssues.push('平台安全区不一致');
  out.push(
    canvasIssues.length === 0
      ? pass('SB-02', 'captions', '画布与安全区参数与固定参数一致', '与 config/pipeline.json 相同', '一致')
      : bad('blocked', 'SB-02', 'captions', '画布与安全区参数与固定参数一致', '与 config/pipeline.json 相同', canvasIssues.join('; ')),
  );

  const longSourceLines: string[] = [];
  const overflow: string[] = [];
  const screenTotalIssues: string[] = [];
  for (const scene of storyboard.scenes) {
    const fields = sceneTextFields(scene);
    for (const violation of checkCharLimits(fields, canvas.max_chars_per_line)) {
      if (violation.field === 'source_line') continue;
      overflow.push(`${scene.scene_id}.${violation.field}=${violation.chars}字`);
    }
    // source_line 是小字声明（源与范围），不算正文：上限用 SOURCE_LINE_MAX_CHARS。
    if (scene.display.source_line && countChars(scene.display.source_line) > SOURCE_LINE_MAX_CHARS) {
      longSourceLines.push(`${scene.scene_id}=${countChars(scene.display.source_line)}字`);
    }
    // 「单屏不超过 3 行、60 字」指的是正文行（body_lines / 限制 / 适合与不适合），
    // 标题、副标题与价格是独立元素，各自受单行长度限制。
    const body = sceneBodyFields(scene);
    const total = body.reduce((sum, field) => sum + countChars(field.text), 0);
    if (total > canvas.max_chars_per_screen) screenTotalIssues.push(`${scene.scene_id} 正文=${total}字`);
    if (body.length > canvas.max_lines_per_screen) {
      screenTotalIssues.push(`${scene.scene_id} 正文行数=${body.length}`);
    }
  }
  out.push(
    overflow.length === 0
      ? pass('SB-03', 'captions', `每行不超过 ${canvas.max_chars_per_line} 字`, '0 处溢出', '0 处')
      : bad('blocked', 'SB-03', 'captions', `每行不超过 ${canvas.max_chars_per_line} 字`, '0 处溢出', overflow.join('; ')),
  );
  out.push(
    screenTotalIssues.length === 0
      ? pass('SB-04', 'captions', `单屏不超过 ${canvas.max_lines_per_screen} 行 / ${canvas.max_chars_per_screen} 字`, '0 处', '0 处')
      : bad('blocked', 'SB-04', 'captions', `单屏不超过 ${canvas.max_lines_per_screen} 行 / ${canvas.max_chars_per_screen} 字`, '0 处', screenTotalIssues.join('; ')),
  );

  out.push(
    longSourceLines.length === 0
      ? pass('SB-09', 'provenance', `来源/范围声明不超过 ${SOURCE_LINE_MAX_CHARS} 字`, '0 处超长', '0 处')
      : bad('blocked', 'SB-09', 'provenance', `来源/范围声明不超过 ${SOURCE_LINE_MAX_CHARS} 字`, '0 处超长', longSourceLines.join('; ')),
  );

  const hasPricingScene = storyboard.scenes.some((scene) => scene.template === 'pricing-card');
  out.push(
    hasPricingScene
      ? pass('SB-05', 'facts', '价格场景存在且与限制同屏', '存在 pricing-card', '存在')
      : bad('blocked', 'SB-05', 'facts', '价格场景存在且与限制同屏', '存在 pricing-card', '缺失'),
  );

  const hasSourceScene = storyboard.scenes.every((scene) => scene.claim_ids.length > 0);
  out.push(
    hasSourceScene
      ? pass('SB-06', 'provenance', '事实来源绑定到每场景', '场景 claim 可追溯', '已绑定')
      : bad('fail', 'SB-06', 'provenance', '事实来源绑定到每场景', '场景 claim 可追溯', '缺失'),
  );

  const scriptClaims = new Set(script.lines.flatMap((line) => line.claim_ids ?? []));
  const storyboardClaims = new Set(storyboard.scenes.flatMap((scene) => scene.claim_ids));
  const notOnScreen = [...scriptClaims].filter((id) => !storyboardClaims.has(id));
  out.push(
    notOnScreen.length === 0
      ? pass('SB-07', 'script', '脚本用到的事实都有对应画面', '全部有场景', '全部有场景')
      : bad('fail', 'SB-07', 'script', '脚本用到的事实都有对应画面', '全部有场景', `缺画面: ${notOnScreen.join(', ')}`),
  );

  const hookScene = storyboard.scenes[0];
  const hookOk = hookScene?.template === 'hook' && Boolean(hookScene.display.subtitle) && Boolean(hookScene.display.headline);
  out.push(
    hookOk
      ? pass('SB-08', 'facts', '首屏有工具名与场景句', '首场景 template=hook 且有 headline+subtitle', '符合')
      : bad('fail', 'SB-08', 'facts', '首屏有工具名与场景句', '首场景 template=hook 且有 headline+subtitle', '不符合'),
  );

  // SB-11 只衡量模板数量；视觉层级、动效质量和可读性仍须观看成片判断。
  const grammar = config.checks.video_grammar;
  const templateKinds = new Set(storyboard.scenes.map((scene) => scene.template));
  const sceneCount = storyboard.scenes.length;
  let varietyRequired = 0;
  if (sceneCount >= 7) {
    varietyRequired = Math.max(grammar.min_template_kinds_7_scenes, sceneCount >= 10 ? grammar.min_template_kinds_10_scenes : 0);
  } else if (sceneCount >= 5) {
    varietyRequired = grammar.min_template_kinds_5_scenes;
  }
  const varietyOk = templateKinds.size >= varietyRequired;
  const varietyExpected = varietyRequired ? `至少 ${varietyRequired} 种模板` : '少于 5 场时不设最低种类';
  const varietyActual = `${templateKinds.size} 种模板 / ${sceneCount} 场`;
  out.push(
    varietyOk
      ? pass('SB-11', 'captions', '分镜具有基础版式变化', varietyExpected, varietyActual)
      : bad('fail', 'SB-11', 'captions', '分镜具有基础版式变化', varietyExpected, varietyActual, undefined, 'blocker',
          '按内容角色轮换构图（statement/stat/steps/screenshot-focus/screenshot-grid/terminal/cta），不要只换文案；长片至少 5 种模板。'),
  );

  // SB-13：新模板的必备内容。Schema 已经约束；这里再判一次，避免绕过 schema 的旧产物空着画面上屏。
  const missingContent: string[] = [];
  for (const scene of storyboard.scenes) {
    const display = scene.display;
    if (scene.template === 'stat' && (!display.stat_value || !display.stat_label)) missingContent.push(`${scene.scene_id}=stat 缺 stat_value/stat_label`);
    if (scene.template === 'steps' && (!display.steps || display.steps.length < 2 || display.steps.length > 3)) missingContent.push(`${scene.scene_id}=steps 需 2–3 条`);
    if (scene.template === 'terminal' && (!display.code_lines || display.code_lines.length < 1 || display.code_lines.length > 4)) missingContent.push(`${scene.scene_id}=terminal 需 1–4 条 code_lines`);
    if (scene.template === 'screenshot-focus' && (scene.asset_ids ?? []).length < 1) missingContent.push(`${scene.scene_id}=screenshot-focus 缺截图`);
    if (scene.template === 'screenshot-grid' && (scene.asset_ids ?? []).length < 2) missingContent.push(`${scene.scene_id}=screenshot-grid 至少 2 张截图`);
    if (scene.template === 'cta' && !display.subtitle) missingContent.push(`${scene.scene_id}=cta 缺 subtitle`);
  }
  out.push(
    missingContent.length === 0
      ? pass('SB-13', 'captions', '新模板都有必填内容', '数字/步骤/终端/截图/结尾卡完整', '完整')
      : bad('blocked', 'SB-13', 'captions', '新模板都有必填内容', '数字/步骤/终端/截图/结尾卡完整', missingContent.join('; ')),
  );

  // SB-14：连续三场同一模板会让画面像 PPT 翻页。
  const sameTemplateRuns: string[] = [];
  let runStart = 0;
  for (let index = 1; index <= storyboard.scenes.length; index += 1) {
    const same = index < storyboard.scenes.length && storyboard.scenes[index]?.template === storyboard.scenes[runStart]?.template;
    if (same) continue;
    if (index - runStart >= grammar.max_consecutive_same_template + 1) {
      sameTemplateRuns.push(`${storyboard.scenes[runStart]?.scene_id}–${storyboard.scenes[index - 1]?.scene_id}=${storyboard.scenes[runStart]?.template}`);
    }
    runStart = index;
  }
  out.push(
    sameTemplateRuns.length === 0
      ? pass('SB-14', 'captions', '模板不连续重复', `同一模板最多连续 ${grammar.max_consecutive_same_template} 场`, '0 处')
      : bad('fail', 'SB-14', 'captions', '模板不连续重复', `同一模板最多连续 ${grammar.max_consecutive_same_template} 场`, sameTemplateRuns.join('; '), undefined, 'blocker',
          '相邻两场讲同一件事时，换构图而不是换同义词：一屏文字一屏截图，或数字卡接特写。'),
  );

  // SB-15：色调也是变化的一部分；全片一个底色时，模板再多也会显得平。
  const toneKinds = new Set(storyboard.scenes.map((scene, index) => resolveTone(scene.template, scene.tone, index)));
  const toneOk = sceneCount < 5 || toneKinds.size >= grammar.min_tone_kinds_5_scenes;
  out.push(
    toneOk
      ? pass('SB-15', 'captions', '画面色调有变化', `至少 ${grammar.min_tone_kinds_5_scenes} 种色调（暗色/纸面/强调色）`, `${toneKinds.size} 种`)
      : bad('fail', 'SB-15', 'captions', '画面色调有变化', `至少 ${grammar.min_tone_kinds_5_scenes} 种色调（暗色/纸面/强调色）`, `${toneKinds.size} 种`, undefined, 'blocker',
          '钩子/CTA 可用整屏强调色，数字/适配/示意图可用浅色纸面；不要全片一个深色底。'),
  );

  // SB-16：终端命令是画面内容，太长会折行或被截断。
  const longCodeLines = storyboard.scenes.flatMap((scene) =>
    (scene.display.code_lines ?? [])
      .filter((line) => countChars(line) > grammar.max_code_line_chars)
      .map((line) => `${scene.scene_id}=${countChars(line)}字符`),
  );
  out.push(
    longCodeLines.length === 0
      ? pass('SB-16', 'captions', '终端命令不超宽', `每条 ≤ ${grammar.max_code_line_chars} 字符`, '0 处')
      : bad('fail', 'SB-16', 'captions', '终端命令不超宽', `每条 ≤ ${grammar.max_code_line_chars} 字符`, longCodeLines.join('; '), undefined, 'warning',
          '长命令拆成两条（例如先 cd 再运行），或改用步骤卡讲要点；不要缩小字号硬塞。'),
  );

  const productionTerms = /回归测试|回归全过|本机实测|本次实测|亲测|实测|安装日志|测试记录|一键脚本装/;
  const productionScenes = storyboard.scenes.filter(scene => [...sceneTextFields(scene).map(field => field.text), scene.display.badge ?? '', scene.display.release_state_note ?? '', scene.display.illustrative_label ?? ''].some(text => productionTerms.test(text))).map(scene => scene.scene_id);
  out.push(productionScenes.length
    ? bad('blocked', 'SB-12', 'script', '画面不展示生产验证过程', '分镜文字只介绍项目', productionScenes.join(', '))
    : pass('SB-12', 'script', '画面不展示生产验证过程', '分镜文字只介绍项目', '未发现验证过程用语'));

  return out;
}

export const sceneTextFields = (scene: StoryboardScene): { field: string; text: string }[] => {
  const fields: { field: string; text: string }[] = [{ field: 'headline', text: scene.display.headline }];
  if (scene.display.subtitle) fields.push({ field: 'subtitle', text: scene.display.subtitle });
  for (const [index, line] of (scene.display.body_lines ?? []).entries()) {
    fields.push({ field: `body_lines[${index}]`, text: line });
  }
  if (scene.display.price_text) fields.push({ field: 'price_text', text: scene.display.price_text });
  if (scene.display.billing_note) fields.push({ field: 'billing_note', text: scene.display.billing_note });
  for (const [index, line] of (scene.display.limitations ?? []).entries()) {
    fields.push({ field: `limitations[${index}]`, text: line });
  }
  for (const [index, line] of (scene.display.fit_in ?? []).entries()) fields.push({ field: `fit_in[${index}]`, text: line });
  for (const [index, line] of (scene.display.fit_out ?? []).entries()) fields.push({ field: `fit_out[${index}]`, text: line });
  if (scene.display.source_line) fields.push({ field: 'source_line', text: scene.display.source_line });
  if (scene.display.stat_value) fields.push({ field: 'stat_value', text: scene.display.stat_value });
  if (scene.display.stat_label) fields.push({ field: 'stat_label', text: scene.display.stat_label });
  if (scene.display.stat_note) fields.push({ field: 'stat_note', text: scene.display.stat_note });
  for (const [index, line] of (scene.display.steps ?? []).entries()) fields.push({ field: `steps[${index}]`, text: line });
  return fields;
};

/** 真正要读的正文行：用于「单屏不超过 3 行、60 字」这条规则。 */
export const sceneBodyFields = (scene: StoryboardScene): { field: string; text: string }[] => {
  const fields: { field: string; text: string }[] = [];
  if (scene.display.subtitle) fields.push({ field: 'subtitle', text: scene.display.subtitle });
  for (const [index, line] of (scene.display.body_lines ?? []).entries()) {
    fields.push({ field: `body_lines[${index}]`, text: line });
  }
  for (const [index, line] of (scene.display.limitations ?? []).entries()) {
    fields.push({ field: `limitations[${index}]`, text: line });
  }
  for (const [index, line] of (scene.display.fit_in ?? []).entries()) fields.push({ field: `fit_in[${index}]`, text: line });
  for (const [index, line] of (scene.display.fit_out ?? []).entries()) fields.push({ field: `fit_out[${index}]`, text: line });
  if (scene.display.stat_label) fields.push({ field: 'stat_label', text: scene.display.stat_label });
  if (scene.display.stat_note) fields.push({ field: 'stat_note', text: scene.display.stat_note });
  for (const [index, line] of (scene.display.steps ?? []).entries()) fields.push({ field: `steps[${index}]`, text: line });
  return fields;
};

/** 字幕层：批准文本为准、覆盖完整、时间轴单调、句尾静音已处理 */
export function checkCaptions(captions: Captions, script: Script, config: PipelineConfig): Finding[] {
  const out: Finding[] = [];
  const voiceLines = pick(script.lines, (line) => (line.kind ?? 'voice') === 'voice', (line) => line.line_id);
  const coveredTexts = captions.scenes.map((scene) => scene.approved_text);

  const missing = voiceLines.filter((lineId) => {
    const line = script.lines.find((l) => l.line_id === lineId);
    if (!line) return true;
    const matched = captions.scenes.some((scene) => scene.approved_text.includes(line.text));
    return !matched;
  });
  out.push(
    missing.length === 0
      ? pass('CP-01', 'captions', '每句批准文本都有对应音频与字幕', '全部覆盖', `${voiceLines.length} 句全部覆盖`)
      : bad('blocked', 'CP-01', 'captions', '每句批准文本都有对应音频与字幕', '全部覆盖', `漏句: ${missing.join(', ')}`),
  );

  const duplicated = coveredTexts.filter((text, index) => coveredTexts.indexOf(text) !== index);
  out.push(
    duplicated.length === 0
      ? pass('CP-02', 'captions', '无重复句', '0 处', '0 处')
      : bad('blocked', 'CP-02', 'captions', '无重复句', '0 处', duplicated.join('; ')),
  );

  const monotonic = captions.scenes.every((scene, index) => {
    if (index === 0) return true;
    const prev = captions.scenes[index - 1];
    return prev !== undefined && scene.start_s >= prev.start_s;
  });
  out.push(
    monotonic
      ? pass('CP-03', 'captions', '时间轴单调递增', '单调', '单调')
      : bad('blocked', 'CP-03', 'captions', '时间轴单调递增', '单调', '存在时间倒流'),
  );

  const longSilence = pick(
    captions.scenes,
    (scene) => (scene.tail_silence_s ?? 0) > config.content.max_tail_silence_s,
    (scene) => `${scene.scene_id}=${(scene.tail_silence_s ?? 0).toFixed(2)}s`,
  );
  out.push(
    longSilence.length === 0
      ? pass('CP-04', 'captions', '句尾静音已处理', `<= ${config.content.max_tail_silence_s}s`, '全部在阈值内')
      : bad('blocked', 'CP-04', 'captions', '句尾静音已处理', `<= ${config.content.max_tail_silence_s}s`, longSilence.join('; ')),
  );

  const estimated = pick(captions.scenes, (scene) => scene.alignment_source === 'estimated_by_text_length', (s) => s.scene_id);
  out.push(
    estimated.length === 0
      ? pass('CP-05', 'captions', '时间轴来自强制对齐', 'forced_alignment', '全部来自强制对齐')
      : bad('blocked', 'CP-05', 'captions', '时间轴来自强制对齐', 'forced_alignment', `估算时间轴（不可发布）: ${estimated.join(', ')}`),
  );

  const uncovered = pick(captions.scenes, (scene) => scene.covered === false, (s) => s.scene_id);
  out.push(
  uncovered.length === 0
      ? pass('CP-06', 'voice', '音频完整覆盖各场景', '无截断', '无截断')
      : bad('blocked', 'CP-06', 'voice', '音频完整覆盖各场景', '无截断', uncovered.join(', ')),
  );

  const targets = config.content.duration_target_s;
  const lowerTarget = targets[0] ?? 30;
  const upperTarget = targets[1] ?? 45;
  // 上限放宽到目标上界的 1.5 倍：起步阶段宁可长一点，也不要因为凑不到时长而注水。
  const maxAllowed = Math.ceil(upperTarget * 1.5);
  const tooLong = captions.total_duration_s > maxAllowed;
  const tooShort = captions.total_duration_s < lowerTarget;
  out.push(
    !tooLong && !tooShort
      ? pass('CP-07', 'video', '成片时长在起步实验区间内', `${lowerTarget}—${maxAllowed}s`, `${captions.total_duration_s.toFixed(2)}s`)
      : bad(
          'fail',
          'CP-07',
          'video',
          '成片时长在起步实验区间内',
          `${lowerTarget}—${maxAllowed}s`,
          `${captions.total_duration_s.toFixed(2)}s${tooLong ? '（超上限）' : '（低于下限）'}`,
          undefined,
          tooLong ? 'blocker' : 'warning',
          tooShort ? '加快速语后片长会变短：低于下限时应该补脚本内容（多说一个场景/一条限制），不是把语速调慢或拉长静音。' : undefined,
        ),
  );

  // 屏上文字要读得完：单场景停留不短于 1.2 秒，且每 3 字至少 0.25 秒的宽松下限
  const tooFast = pick(
    captions.scenes,
    (scene) => scene.end_s - scene.start_s < config.content.min_screen_duration_s - 1e-6,
    (scene) => scene.scene_id,
  );
  out.push(
    tooFast.length === 0
      ? pass('CP-08', 'captions', `单屏停留不短于 ${config.content.min_screen_duration_s}s`, '0 处', '0 处')
      : bad('blocked', 'CP-08', 'captions', `单屏停留不短于 ${config.content.min_screen_duration_s}s`, '0 处', tooFast.join(', ')),
  );

  // 节奏：抖音每 5—8 秒一个新信息点，场景挂太久就留不住人（warning：节奏建议，不是对错）。
  const maxSceneD = config.content.max_scene_duration_s;
  const slowScenes = pick(
    captions.scenes,
    (scene) => scene.end_s - scene.start_s > maxSceneD + 1e-6,
    (scene) => `${scene.scene_id}=${(scene.end_s - scene.start_s).toFixed(2)}s`,
  );
  out.push(
    slowScenes.length === 0
      ? pass('SB-10', 'captions', `单场景不超过 ${maxSceneD}s`, '0 处', '0 处')
      : bad(
          'fail',
          'SB-10',
          'captions',
          `单场景不超过 ${maxSceneD}s`,
          '0 处',
          slowScenes.join(', '),
          undefined,
          'warning',
          '每 5—8 秒需要一个新信息点：把该场景拆成两张画面（同一段配音可以配两张图），或把这段讲短——不是把语速调快。',
        ),
  );

  // 语速：自己从批准文本与真实说话时长重算一遍，不直接相信产物里写好的值。
  const rateBounds = config.content.speech_rate_chars_per_s;
  const rateCode = 'CP-09';
  const rateStatement = '实测语速在设定区间内';
  const rateExpected = `${rateBounds.min}—${rateBounds.max} 字/秒（不含标点，按真实说话时长）`;
  const rateRows = captions.scenes.map((scene) => {
    const chars = countSpeechChars(scene.approved_text);
    const seconds = scene.speech_end_s === undefined ? 0 : scene.speech_end_s - (scene.speech_start_s ?? 0);
    return { scene, chars, seconds, rate: seconds > 0 ? chars / seconds : 0 };
  });
  const rateTotalChars = rateRows.reduce((sum, row) => sum + row.chars, 0);
  const rateTotalSeconds = rateRows.reduce((sum, row) => sum + Math.max(0, row.seconds), 0);
  const averageRate = rateTotalSeconds > 0 ? rateTotalChars / rateTotalSeconds : 0;
  const rateActual = `平均 ${averageRate.toFixed(2)} 字/秒（${rateRows.length} 个场景）`;
  const unmeasurable = pick(
    rateRows,
    (row) => row.chars === 0 || row.seconds <= 0,
    (row) => `${row.scene.scene_id}(字数${row.chars}/说话${row.seconds.toFixed(2)}s)`,
  );
  const overFast = pick(rateRows, (row) => row.seconds > 0 && row.rate > rateBounds.max, (row) => `${row.scene.scene_id}=${row.rate.toFixed(2)}`);
  const overSlow = pick(rateRows, (row) => row.seconds > 0 && row.rate < rateBounds.min, (row) => `${row.scene.scene_id}=${row.rate.toFixed(2)}`);
  if (unmeasurable.length > 0) {
    out.push(bad('blocked', rateCode, 'voice', rateStatement, rateExpected, `算不出语速: ${unmeasurable.join(', ')}`));
  } else if (overFast.length > 0) {
    out.push(
      bad('blocked', rateCode, 'voice', rateStatement, rateExpected, `${rateActual}；超出上限: ${overFast.join(', ')}`, undefined, 'blocker',
        '加速过头会听不清：要么降低 config voice.speed，要么把过长的句子改短，不要靠字幕跑得更快来掩盖。'),
    );
  } else if (overSlow.length > 0) {
    out.push(
      bad('fail', rateCode, 'voice', rateStatement, rateExpected, `${rateActual}；低于下限: ${overSlow.join(', ')}`, undefined, 'warning',
        '语速偏慢会拖垮完播率：先查 config voice.speed 是否被调回，再查句子是否被拆得太碎（每句都是独立配音段，句间会累积停顿）。'),
    );
  } else {
    out.push(pass(rateCode, 'voice', rateStatement, rateExpected, rateActual));
  }

  // CP-11：开头 3 秒决定去留。首场（钩子）别把慢铺垫拖进来。
  const hookMax = config.checks.video_grammar.hook_max_duration_s;
  const firstScene = captions.scenes[0];
  const hookDuration = firstScene ? firstScene.end_s - firstScene.start_s : 0;
  out.push(
    !firstScene || hookDuration <= hookMax + 1e-6
      ? pass('CP-11', 'captions', '首屏够短', `首场 ≤ ${hookMax}s`, firstScene ? `${hookDuration.toFixed(2)}s` : '无场景')
      : bad('fail', 'CP-11', 'captions', '首屏够短', `首场 ≤ ${hookMax}s`, `${firstScene.scene_id}=${hookDuration.toFixed(2)}s`, undefined, 'warning',
          '钩子只保留一句结论/一个问题，把背景介绍挪到第二场；首场越长，划走的人越多。'),
  );

  return out;
}

/** 一票否决清单的中文标签：断言与审核页共用同一份措辞，避免两处各写一套。 */
/**
 * 教程层：路径与命令必须完整可抄。
 * 本次真实事故：脚本里的反斜杠在生成过程中被吞掉，交付前没人读渲染结果，于是
 * 「node "<…>/launcher/launcher.mjs"」变成「node "<…>launcherlauncher.mjs"」一路进了 PDF。
 * 这类错误可以机器判定，不必靠人眼。
 */
export function checkTutorialText(
  tutorial: Tutorial,
  plan: InstallPlan,
  installation: Installation,
): Finding[] {
  const out: Finding[] = [];
  const guide = tutorial.reader_guide;
  const launcherName = plan.one_click.path.split('/').at(-1) ?? plan.one_click.path;
  const launch = `${guide.preparation}
${guide.launch}
${guide.verification}
${guide.next_steps}`;

  // TD-01：启动器命令里的脚本名必须就是计划里那一个，并且带分隔符。
  const launcherBroken: string[] = [];
  const occurrences: number[] = [];
  for (let i = launch.indexOf(launcherName); i >= 0; i = launch.indexOf(launcherName, i + 1)) occurrences.push(i);
  if (occurrences.length === 0) launcherBroken.push(`教程没有出现启动器文件名 ${launcherName}`);
  for (const index of occurrences) {
    const before = launch[index - 1] ?? '';
    // 只把「前面紧贴字母/数字」当成拼接事故；`node launcher.mjs` 这种当前目录写法是正常的。
    if (/[A-Za-z0-9_-]/.test(before)) {
      const context = launch.slice(Math.max(0, index - 14), index + launcherName.length);
      launcherBroken.push(`启动器路径缺少分隔符：「${context}」`);
    }
  }
  out.push(
    launcherBroken.length === 0
      ? pass('TD-01', 'provenance', '教程里的启动器命令完整可抄', `${launcherName} 带目录前缀`, '符合')
      : bad('blocked', 'TD-01', 'provenance', '教程里的启动器命令完整可抄', `${launcherName} 带目录前缀`, launcherBroken.join('; ')),
  );

  // TD-02：典型的「字符被吞」痕迹：盘符后直接跟名字、同一英文词紧邻重复。
  const swallowed: string[] = [];
  for (const [field, text] of [['preparation', guide.preparation], ['launch', guide.launch], ['verification', guide.verification], ['next_steps', guide.next_steps]] as const) {
    // 盘符前面不能紧邻字母/数字：否则 http://localhost:5391 这类 host:port 会被当成「t:5391」。
    for (const match of text.matchAll(/(?<![A-Za-z0-9_])[A-Za-z]:[A-Za-z0-9_-]+/g)) swallowed.push(`${field}: 盘符缺少分隔符「${match[0]}」`);
    for (const match of text.matchAll(/([A-Za-z]{3,})\1/g)) swallowed.push(`${field}: 紧邻重复「${match[0]}」`);
  }
  out.push(
    swallowed.length === 0
      ? pass('TD-02', 'provenance', '教程里没有字符被吞的路径', '0 处', '0 处')
      : bad('blocked', 'TD-02', 'provenance', '教程里没有字符被吞的路径', '0 处', swallowed.join('; ')),
  );

  // TD-03：读者要认的成功标志必须在教程里出现，否则读者不知道该看哪一行。
  const oneStep = plan.steps.find((step) => step.id === plan.one_click.step_id);
  const verifyStep = plan.steps.find((step) => step.kind === 'verify');
  const missingOutputs: string[] = [];
  if (oneStep && !guide.launch.includes(oneStep.expected_output)) missingOutputs.push(`launch 缺少 ${oneStep.expected_output}`);
  if (verifyStep && !guide.verification.includes(verifyStep.expected_output)) missingOutputs.push(`verification 缺少 ${verifyStep.expected_output}`);
  out.push(
    missingOutputs.length === 0
      ? pass('TD-03', 'provenance', '教程给出计划里的成功标志', '含 ONE_CLICK_OK / PLAYBACK_VERIFIED 等', '符合')
      : bad('blocked', 'TD-03', 'provenance', '教程给出计划里的成功标志', '含计划中的 expected_output', missingOutputs.join('; ')),
  );

  // TD-04：计划里每一步都要在教程里有对应解释，不能只写一部分。
  const stepIds = new Set(installation.attempts.map((attempt) => attempt.step_id));
  const explained = new Set(tutorial.steps.map((step) => step.step_id));
  const unexplained = plan.steps.map((step) => step.id).filter((id) => stepIds.has(id) && !explained.has(id));
  out.push(
    unexplained.length === 0
      ? pass('TD-04', 'provenance', '每个实际执行的步骤都有教程解释', '全部覆盖', '全部覆盖')
      : bad('fail', 'TD-04', 'provenance', '每个实际执行的步骤都有教程解释', '全部覆盖', `缺解释: ${unexplained.join(', ')}`),
  );

  // TD-05：documented 范围没有本机执行记录，教程必须逐条绑定已登记的官方依据，并写清未在本机验证。
  if ((plan.verification_scope ?? 'executed') === 'documented') {
    const sources = new Set((plan.documented_sources ?? []).map((source) => source.doc_id));
    const steps = tutorial.documented_steps ?? [];
    const problems: string[] = [];
    if (steps.length === 0) problems.push('缺读者侧官方步骤');
    for (const step of steps) if (!sources.has(step.doc_id)) problems.push(`${step.step_id} 引用了未登记的依据 ${step.doc_id}`);
    const unused = [...sources].filter((id) => !steps.some((step) => step.doc_id === id));
    if (unused.length > 0) problems.push(`依据未被引用: ${unused.join(', ')}`);
    if (!tutorial.limitations.some((item) => item.includes('未在本机'))) problems.push('限制里没有写明未在本机验证');
    out.push(
      problems.length === 0
        ? pass('TD-05', 'provenance', 'documented 范围的教程逐条绑定官方依据并写明未在本机验证', '依据全覆盖且写明限制', `官方步骤 ${steps.length} 条，依据 ${sources.size} 份`)
        : bad('blocked', 'TD-05', 'provenance', 'documented 范围的教程逐条绑定官方依据并写明未在本机验证', '依据全覆盖且写明限制', problems.join('; ')),
    );
  }

  return out;
}

/** 节奏层：在花时间配音之前先按字数估算，别等 TTS 跑完才发现太短或太长。
 *  用「最慢读法」判断必然过短、用「最快读法」判断必然过长：只有跨过边界才报，
 *  避免把正常长度的脚本也标黄。 */
export function checkPacing(script: Script, config: PipelineConfig): Finding[] {
  const rate = config.content.speech_rate_chars_per_s;
  const target = config.content.duration_target_s;
  const voiceLines = script.lines.filter((line) => (line.kind ?? 'voice') === 'voice');
  const estimate = (cps: number): number =>
    voiceLines.reduce((sum, line) => sum + Math.max(config.content.min_screen_duration_s, countSpeechChars(line.text) / cps), 0);
  const slowest = estimate(rate.min);
  const fastest = estimate(rate.max);
  const detail = `${voiceLines.length} 句：最慢读法约 ${slowest.toFixed(1)}s，最快读法约 ${fastest.toFixed(1)}s（目标 ${target[0]}–${target[1]}s）`;
  if (slowest < target[0]) {
    return [bad('fail', 'VS-01', 'video', '预估时长落在目标区间内', `${target[0]}–${target[1]}s`, `${detail}；最慢读法也低于下限，先加内容再配音`, undefined, 'warning', '配音前先按字数估算：每句约 4–7.5 字/秒，句子还有最短屏占比。')];
  }
  if (fastest > target[1]) {
    return [bad('fail', 'VS-01', 'video', '预估时长落在目标区间内', `${target[0]}–${target[1]}s`, `${detail}；最快读法也超过上限，先删内容再配音`, undefined, 'warning')];
  }
  return [pass('VS-01', 'video', '预估时长落在目标区间内', `${target[0]}–${target[1]}s`, detail)];
}

export const VETO_LABELS: Record<keyof Brief['veto_checks'], string> = {
  core_feature_has_official_support: '主要功能有官方支持',
  no_fabricated_experience_needed: '不需要虚构体验就有吸引力',
  scope_statement_available: '可用范围或范围声明说得清',
  ai_label_and_asset_plan_available: '有可执行的 AI 标识与素材方案',
  no_absolute_wording_in_plan: '计划里没有广告法禁止的绝对化用语',
  sufficient_legal_material: '合法素材足够（不必搬运他人成片）',
  concrete_use_case_stateable: '能说出具体用途，不是只有「很厉害」',
};

/** ISO 时间解析：时区偏移不同的时候不能拿字符串比大小，所以统一走 Date.parse。 */
const parseTime = (value: string): number | null => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

/** 校验 brief 的评分、否决清单、落选理由与场景。 */
export function checkBrief(brief: Brief, config: PipelineConfig, expectedScenario?: string | null): Finding[] {
  const out: Finding[] = [];
  const threshold = config.checks.min_topic_score;
  const total = brief.score.total;
  out.push(
    total >= threshold
      ? pass('BR-01', 'topic', '选题评分达到门槛', `>= ${threshold}`, `total=${total}`)
      : bad(
          'blocked',
          'BR-01',
          'topic',
          '选题评分达到门槛',
          `>= ${threshold}`,
          `total=${total}（低于门槛）`,
          undefined,
          'blocker',
          `当天没有 ${threshold} 分以上的候选可以空跑，不要凑内容；评分口径见 topic-selector。`,
        ),
  );

  const parts = [
    brief.score.scenario_need,
    brief.score.new_information,
    brief.score.scope_clarity,
    brief.score.material_sufficiency,
    brief.score.brand_fit,
  ];
  const sum = parts.reduce((acc, value) => acc + value, 0);
  out.push(
    sum === total
      ? pass('BR-02', 'topic', '总分与分项之和一致', '分项之和 = total', `${parts.join('+')}=${sum}，total=${total}`)
      : bad('fail', 'BR-02', 'topic', '总分与分项之和一致', '分项之和 = total', `分项之和 ${sum} ≠ total ${total}`),
  );

  const failed = (Object.keys(VETO_LABELS) as (keyof Brief['veto_checks'])[]).filter(
    (key) => brief.veto_checks[key] !== true,
  );
  out.push(
    failed.length === 0
      ? pass('BR-03', 'topic', '一票否决清单全部通过', `${Object.keys(VETO_LABELS).length} 项均为 true`, '全部通过')
      : bad(
          'blocked',
          'BR-03',
          'topic',
          '一票否决清单全部通过',
          `${Object.keys(VETO_LABELS).length} 项均为 true`,
          failed.map((key) => VETO_LABELS[key]).join('；'),
        ),
  );

  const emptyReasons = brief.rejected.filter((item) => item.reason.trim().length === 0).map((item) => item.candidate);
  out.push(
    emptyReasons.length === 0
      ? pass('BR-04', 'topic', '落选候选写清了理由', '每条都有非空 reason', `${brief.rejected.length} 条落选候选都有理由`)
      : bad('fail', 'BR-04', 'topic', '落选候选写清了理由', '每条都有非空 reason', `缺理由: ${emptyReasons.join(', ')}`, undefined, 'warning'),
  );

  out.push(
    expectedScenario === null || expectedScenario === undefined || expectedScenario === brief.scenario_tag
      ? pass('BR-05', 'topic', '场景标签与人工输入一致', `scenario_tag = ${expectedScenario ?? '（未提供）'}`, brief.scenario_tag)
      : bad('blocked', 'BR-05', 'topic', '场景标签与人工输入一致', `scenario_tag = ${expectedScenario}`, brief.scenario_tag),
  );

  return out;
}

/** 历史事件候选回归：去重、来源、数量、时间与初筛结论。 */
export function checkCandidate(candidate: CandidateReview, config: PipelineConfig): Finding[] {
  const out: Finding[] = [];

  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const item of candidate.items) {
    if (seen.has(item.event_key)) duplicates.push(item.event_key);
    seen.add(item.event_key);
  }
  out.push(
    duplicates.length === 0
      ? pass('CR-01', 'topic', '事件键唯一（同一事件的多条线索合并为一条）', '0 条重复', `${candidate.items.length} 条候选，无重复事件键`)
      : bad(
          'blocked',
          'CR-01',
          'topic',
          '事件键唯一（同一事件的多条线索合并为一条）',
          '0 条重复',
          `重复事件键: ${[...new Set(duplicates)].join(', ')}`,
          undefined,
          'blocker',
          '不按标题去重：同一功能在官方公告、通讯、社区、Product Hunt 各出现一次，是一条事件的不同线索。',
        ),
  );

  const sponsoredOnly = candidate.items
    .filter((item) => item.leads.length > 0 && item.leads.every((lead) => lead.sponsored === true))
    .map((item) => item.event_key);
  out.push(
    sponsoredOnly.length === 0
      ? pass('CR-02', 'topic', '赞助/推广线索不足以单独支撑候选', '每条候选至少 1 条非赞助线索', '全部有非赞助线索')
      : bad('blocked', 'CR-02', 'topic', '赞助/推广线索不足以单独支撑候选', '每条候选至少 1 条非赞助线索', sponsoredOnly.join(', ')),
  );

  const timeIssues: string[] = [];
  for (const item of candidate.items) {
    for (const lead of item.leads) {
      const triplet = lead.time_triplet;
      if (!triplet) continue;
      const fetched = parseTime(triplet.fetched_at);
      if (fetched === null) continue;
      for (const [label, value] of [
        ['发布时间', triplet.published_at],
        ['页面更新时间', triplet.page_updated_at],
      ] as const) {
        if (!value) continue;
        const parsed = parseTime(value);
        if (parsed !== null && parsed > fetched) timeIssues.push(`${item.event_key}: ${label} ${value} 晚于抓取时间 ${triplet.fetched_at}`);
      }
    }
  }
  out.push(
    timeIssues.length === 0
      ? pass('CR-03', 'topic', '时间三件套自洽', '发布时间/页面更新时间不晚于抓取时间', '全部自洽')
      : bad('fail', 'CR-03', 'topic', '时间三件套自洽', '发布时间/页面更新时间不晚于抓取时间', timeIssues.join('; ')),
  );

  const threshold = config.checks.min_candidates;
  out.push(
    candidate.items.length >= threshold
      ? pass('CR-04', 'topic', '候选池厚度达到门槛', `>= ${threshold} 条候选`, `${candidate.items.length} 条候选`)
      : bad(
          'blocked',
          'CR-04',
          'topic',
          '候选池厚度达到门槛',
          `>= ${threshold} 条候选`,
          `${candidate.items.length} 条候选`,
          undefined,
          'blocker',
          '把扫描出的整份候选原样带进 run（不要只抄入选那一条）。候选不足就该空跑，不硬发。',
        ),
  );

  const screen = candidate.screen;
  if (!screen) {
    out.push({
      code: 'CR-05',
      group: 'topic',
      statement: '初筛结论与候选清单一致',
      expected: 'candidate.json 带 screen 块（入选 1 条 + 每条落选的的理由）',
      actual: '未登记 screen 块（人工点名工具、没有扫描环节时不强制）',
      status: 'skipped',
      severity: 'info',
      note: '初筛由 topic-screen 写入：初筛只有淘汰权，没有通过权。',
    });
    return out;
  }

  const byKey = new Map(candidate.items.map((item) => [item.event_key, item]));
  const issues: string[] = [];
  const chosen = screen.chosen_event_key;
  const chosenItem = byKey.get(chosen);
  if (!chosenItem) issues.push(`入选事件 ${chosen} 不在候选清单里`);
  else if (chosenItem.status === 'rejected') issues.push(`入选事件 ${chosen} 自己的 status 是 rejected`);

  const rejectedKeys = new Set<string>();
  for (const rejected of screen.rejected) {
    rejectedKeys.add(rejected.event_key);
    if (!byKey.has(rejected.event_key)) issues.push(`落选项 ${rejected.event_key} 不在候选清单里`);
    if (rejected.reason.trim().length === 0) issues.push(`落选项 ${rejected.event_key} 没写理由`);
    if (rejected.event_key === chosen) issues.push(`入选事件 ${chosen} 同时出现在落选里`);
  }
  const silentRejections = candidate.items.flatMap((item) =>
    item.status === 'rejected' && !rejectedKeys.has(item.event_key) ? [item.event_key] : [],
  );
  if (silentRejections.length > 0) issues.push(`被淘汰却没写理由: ${silentRejections.join(', ')}`);

  out.push(
    issues.length === 0
      ? pass(
          'CR-05',
          'topic',
          '初筛结论与候选清单一致',
          '入选 1 条且在候选里；落选每条都写了理由',
          `入选 ${chosen}；落选 ${screen.rejected.length} 条均有理由`,
        )
      : bad(
          'blocked',
          'CR-05',
          'topic',
          '初筛结论与候选清单一致',
          '入选 1 条且在候选里；落选每条都写了理由',
          issues.join('; '),
          undefined,
          'blocker',
          '初筛口径见 topic-screen：不能选自己淘汰掉的那一条，也不能只淘汰不写理由；换下一条时把新理由补进 screen 块。',
        ),
  );

  return out;
}

/** 静态录制约束；页面定位与可见性由 record 的浏览器预检及动作前复核执行。 */
export function recordingPlanIssues(plan: RecordingPlan): string[] {
  const issues: string[] = [];
  if (new Set(plan.clips.map(clip => clip.clip_id)).size !== plan.clips.length) issues.push('clip_id 重复');
  if (plan.mode === 'interactive' && plan.clips.length < 3) issues.push('交互采集需要 3–5 个真实操作片段');
  if (plan.mode === 'documented' && (plan.clips.length || !plan.limitations.length)) issues.push('资料模式必须说明缺少动态界面的原因，且不伪造录屏');
  for (const clip of plan.clips) {
    if (clip.actions.reduce((sum, action) => sum + action.hold_ms, 0) > clip.max_seconds * 1000) issues.push(`${clip.clip_id}: 动作等待总时长超过 max_seconds`);
  }
  return issues;
}

/** 联合依据闸门；夹具或没有 selection.json 的 run 只能回归视频，不能据此宣称交付完成。 */
export async function checkWorkflow(ctx: RunContext): Promise<Finding[]> {
  if (!(await ctx.exists('selection.json'))) return [{code:'WF-00',group:'topic',statement:'多来源选题与教程依据',expected:'selection.json',actual:'夹具或没有 selection.json 的 run；不可据此交付',status:'skipped',severity:'info'}];
  const out: Finding[] = [];
  if (await ctx.exists('recording_plan.json')) {
    try {
      const plan = await contract<RecordingPlan>(ctx.dir, 'recording_plan');
      const issues = recordingPlanIssues(plan);
      if (plan.content_id !== ctx.contentId) issues.push('录制计划主体不符');
      out.push(issues.length
        ? bad('blocked', 'RP-01', 'provenance', '录制计划静态约束有效', '主体、片段数量、模式和动作总时长符合计划', issues.join('; '))
        : pass('RP-01', 'provenance', '录制计划静态约束有效', '主体、片段数量、模式和动作总时长符合计划', '静态约束通过；页面定位仍由 record 实际预检'));
    } catch (error) {
      out.push(bad('blocked', 'RP-01', 'provenance', '录制计划静态约束有效', '完整录制计划', error instanceof Error ? error.message : String(error)));
    }
  }
  try {
    const { validateVerification } = await import('./delivery.ts');
    await validateVerification(ctx);
    out.push(pass('WF-01','provenance','多来源选题与实际核验依据完整且未变化','全量比较；真实安装或页面核验；可选教程和翻译存在时须有效','联合依据通过（还需视频 QA 与 deliver）'));
  } catch (error) {
    out.push(bad('blocked','WF-01','provenance','多来源选题与实际核验依据完整且未变化','全量比较；真实安装或页面核验；可选教程和翻译存在时须有效',error instanceof Error ? error.message : String(error)));
  }
  // WF-02：审计运行记录中的路径边界。
  const containment = await auditRunContainment(ctx);
  out.push(
    containment.ok
      ? pass('WF-02','provenance','本次 run 记录、写出与待清理的路径都在项目目录内','全部路径位于项目根内','路径边界校验通过')
      : bad('blocked','WF-02','provenance','本次 run 记录、写出与待清理的路径都在项目目录内','全部路径位于项目根内',containment.issues.join('; ')),
  );
  return out;
}

export const findingsToAssertions = (findings: Finding[]): {
  id: string;
  group: FindingGroup;
  statement: string;
  expected: string;
  actual: string;
  status: FindingStatus;
  severity: FindingSeverity;
  evidence: string[];
  note?: string;
}[] =>
  findings.map((finding) => ({
    id: finding.code,
    group: finding.group,
    statement: finding.statement,
    expected: finding.expected,
    actual: finding.actual,
    status: finding.status,
    severity: finding.severity ?? 'blocker',
    evidence: finding.evidence ?? [],
    note: finding.note,
  }));

/** warning 级问题必须出现在审核页上，但不阻断自动检查——它需要人工判断（例如画面观感与语义兑现）。 */
export const summarizeFindings = (findings: Finding[]): 'pass' | 'fail' | 'blocked' => {
  const blocking = findings.filter((f) => (f.severity ?? 'blocker') === 'blocker');
  if (blocking.some((f) => f.status === 'blocked')) return 'blocked';
  if (blocking.some((f) => f.status === 'fail')) return 'fail';
  return 'pass';
};
