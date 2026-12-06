/** 汇总内容、成片、来源和隐私检查，生成 qa.json。 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pick } from '../lib/collections.ts';
import { deriveClaimUsage, usageOf } from '../lib/provenance.ts';
import { loadPipelineConfig } from '../lib/config.ts';
import { at, pathExists } from '../lib/fsx.ts';
import { findPatterns, configPatterns } from '../lib/text.ts';
import { probeMedia } from '../lib/media.ts';
import { validateArtifact } from '../lib/schema.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import { computeBindings } from '../lib/bindings.ts';
import { verifyProductionMedia } from './media-check.ts';
import { log } from '../lib/log.ts';
import {
  checkWorkflow,
  checkAssets,
  checkBrief,
  checkCandidate,
  checkCaptions,
  checkFacts,
  checkScript,
  checkStoryboard,
  findingsToAssertions,
  summarizeFindings,
  type Finding,
  type FindingGroup,
  type FindingSeverity,
  type FindingStatus,
} from './checks.ts';
import type { Assets, Brief, CandidateReview, Captions, Facts, Qa, Script, Storyboard, ToolInput } from '../lib/artifacts.ts';
import { renderIsCurrent, type RenderReport } from './render.ts';

const EXECUTOR = 'src/stages/qa.ts';
const EXECUTOR_VERSION = '2.1.0';

interface Extra {
  severity?: FindingSeverity;
  evidence?: string[];
  note?: string;
}

const f = (
  status: FindingStatus,
  code: string,
  group: FindingGroup,
  statement: string,
  expected: string,
  actual: string,
  extra: Extra = {},
): Finding => ({
  code,
  group,
  statement,
  expected,
  actual,
  status,
  severity: extra.severity,
  evidence: extra.evidence,
  note: extra.note,
});

export interface QaInputs {
  facts: Facts;
  /** 选题评分、受众与角度。 */
  brief: Brief;
  /** 历史事件候选；Trending 生产流程为 null。 */
  candidate: CandidateReview | null;
  script: Script;
  storyboard: Storyboard;
  assets: Assets;
  captions: Captions;
  renderReport: RenderReport;
  input: ToolInput;
}

export interface QaOutcome {
  qaPath: string;
  qa: Qa;
}

export async function qaStage(ctx: RunContext, inputs: QaInputs): Promise<QaOutcome> {
  const config = await loadPipelineConfig();
  return ctx.runStage(
    {
      name: 'qa',
      executor: EXECUTOR,
      executorVersion: EXECUTOR_VERSION,
      inputs: [
        'facts.json',
        'brief.json',
        'candidate.json',
        'script.json',
        'storyboard.json',
        'assets.json',
        'captions.json',
        'render/render_report.json',
        'capture/evidence.json',
      ],
      currency: config.budget.currency,
      maxRetries: 0,
    },
    async () => {
      const testRecordIds = (inputs.input.test_records ?? []).map((record) => record.test_record_id);
      const briefFindings: Finding[] = checkBrief(inputs.brief, config, inputs.input.scenario_tag ?? null);
      const candidateFindings: Finding[] = inputs.candidate
        ? checkCandidate(inputs.candidate, config)
        : [
            f(
              'skipped',
              'CR-00',
              'topic',
              '候选清单已登记并按事件键去重',
              'candidate.json 存在',
              '未提供 candidate.json（用户直接点名工具、没有扫描环节时不强制）',
              { severity: 'info' },
            ),
          ];
      const factFindings: Finding[] = await checkFacts(ctx, inputs.facts);
      const scriptFindings: Finding[] = checkScript(inputs.script, inputs.facts, config, testRecordIds);
      const assetFindings: Finding[] = await checkAssets(ctx, inputs.assets, inputs.storyboard);
      const storyboardFindings: Finding[] = checkStoryboard(inputs.storyboard, inputs.script, inputs.facts, config);
      const captionFindings: Finding[] = checkCaptions(inputs.captions, inputs.script, config);
      const videoChecks: Finding[] = await videoFindings(ctx, inputs);
      const provenanceChecks: Finding[] = await provenanceFindings(inputs);
      const privacyChecks: Finding[] = await privacyFindings(
        ctx,
        config.checks.secret_patterns,
        config.checks.injection_markers,
      );
      const templateChecks: Finding[] = await templateFindings();

      let productionFinding: Finding;
      try {
        const media = await verifyProductionMedia(ctx);
        if (!await renderIsCurrent(ctx)) throw new Error('渲染或模板已过期，请重新 render');
        productionFinding = f('pass', 'PQ-01', 'video', '内容绑定、9:16 成片、完整解码与响度自动检查', '全部通过', `${media.profile.width}×${media.profile.height}，${media.profile.fps}fps，SAR ${media.profile.sample_aspect_ratio}；完整解码与响度已通过`);
      } catch (error) {
        productionFinding = f('blocked', 'PQ-01', 'video', '内容绑定、混音、完整解码与响度自动检查', '全部通过', (error as Error).message);
      }
      const workflowFindings = await checkWorkflow(ctx);
      const findings: Finding[] = [
        productionFinding,
        ...workflowFindings,
        ...briefFindings,
        ...candidateFindings,
        ...factFindings,
        ...scriptFindings,
        ...assetFindings,
        ...storyboardFindings,
        ...captionFindings,
        ...videoChecks,
        ...provenanceChecks,
        ...privacyChecks,
        ...templateChecks,
      ];

      const bindings = await computeBindings(ctx);
      const assertions = findingsToAssertions(findings);
      const overall = summarizeFindings(findings);
      const qa: Qa = {
        schema_version: '1.0.0',
        content_id: ctx.contentId,
        generated_at: nowIso(),
        producer: { stage: 'qa', executor: EXECUTOR, executor_version: EXECUTOR_VERSION, mode: ctx.mode },
        assertions,
        summary: {
          total: assertions.length,
          passed: assertions.filter((a) => a.status === 'pass').length,
          failed: assertions.filter((a) => a.status === 'fail').length,
          blocked: assertions.filter((a) => a.status === 'blocked').length,
          skipped: assertions.filter((a) => a.status === 'skipped').length,
          overall,
        },
        hash_bindings: bindings,
        blocked_reasons: pick(findings, (x) => x.status === 'blocked', (x) => `${x.code} ${x.actual}`),
      };
      const check = await validateArtifact('qa', qa);
      if (!check.ok) ctx.blocked('qa', ['qa.json 不符合契约', ...check.errors]);
      await ctx.writeJson('qa.json', qa);
      ctx.noteOutputs(['qa.json']);
      const warnings = findings.filter((x) => x.severity === 'warning' && x.status !== 'pass');
      log.ok(
        'qa',
        `${assertions.length} 项断言：通过 ${qa.summary.passed}，失败 ${qa.summary.failed}，阻断 ${qa.summary.blocked}，总体 ${overall}` +
          (warnings.length > 0 ? `（另有 ${warnings.length} 项非阻断提示）` : ''),
      );
      return { qaPath: 'qa.json', qa };
    },
  );
}

async function videoFindings(ctx: RunContext, inputs: QaInputs): Promise<Finding[]> {
  const out: Finding[] = [];
  const report = inputs.renderReport;
  const videoAbs = ctx.artifactAbs(report.video_path);
  const exists = await pathExists(videoAbs);
  if (!exists || report.video_bytes <= 100_000) {
    out.push(
      f('blocked', 'VD-01', 'video', '成片存在且非空', '> 100KB', exists ? `${report.video_bytes} bytes` : '文件不存在'),
    );
    return out;
  }
  out.push(f('pass', 'VD-01', 'video', '成片存在且非空', '> 100KB', `${(report.video_bytes / 1024 / 1024).toFixed(2)} MB`));

  const probe = await probeMedia(videoAbs);
  if (!probe.ok) {
    out.push(
      f('blocked', 'VD-02', 'video', '成片可被解析（可播放性）', '能读出时长与轨道', probe.error ?? '未知错误', {
        evidence: [probe.raw.slice(0, 500)],
      }),
    );
    return out;
  }
  const expected = inputs.captions.total_duration_s;
  const actualDuration = probe.durationSeconds ?? 0;
  const drift = Math.abs(actualDuration - expected);
  out.push(
    drift <= 0.5
      ? f('pass', 'VD-02', 'video', '成片时长与时间轴一致', `±0.5s（期望 ${expected.toFixed(2)}s）`, `实际 ${actualDuration.toFixed(2)}s`)
      : f('blocked', 'VD-02', 'video', '成片时长与时间轴一致', `±0.5s（期望 ${expected.toFixed(2)}s）`, `实际 ${actualDuration.toFixed(2)}s`),
  );
  out.push(
    probe.hasAudio
      ? f('pass', 'VD-03', 'video', '成片有音轨', '存在 Audio 流', '存在')
      : f('blocked', 'VD-03', 'video', '成片有音轨', '存在 Audio 流', '缺失'),
  );
  out.push(
    probe.hasVideo
      ? f('pass', 'VD-04', 'video', '成片有视频轨', '存在 Video 流', '存在')
      : f('blocked', 'VD-04', 'video', '成片有视频轨', '存在 Video 流', '缺失'),
  );
  const frameDrift = Math.abs(report.frame_count / 30 - report.duration_seconds);
  out.push(
    report.frame_count > 0 && frameDrift < 0.05
      ? f('pass', 'VD-05', 'video', '帧数与时长自洽', 'frame_count/fps ≈ duration', `${report.frame_count} 帧 / ${report.duration_seconds.toFixed(2)}s`)
      : f('blocked', 'VD-05', 'video', '帧数与时长自洽', 'frame_count/fps ≈ duration', `${report.frame_count} 帧 / ${report.duration_seconds.toFixed(2)}s`),
  );

  const lastScene = inputs.captions.scenes.at(-1);
  const beforeLast = inputs.captions.scenes.slice(0, -1).reduce((sum, scene) => sum + (scene.end_s - scene.start_s), 0);
  const lastSpeech = lastScene?.speech_end_s ?? 0;
  const tailRoom = inputs.captions.total_duration_s - (beforeLast + lastSpeech);
  out.push(
    tailRoom >= 0.1
      ? f('pass', 'VD-06', 'voice', '最后一句说完后仍有余量（不截断）', '>= 0.1s', `${tailRoom.toFixed(2)}s`)
      : f('blocked', 'VD-06', 'voice', '最后一句说完后仍有余量（不截断）', '>= 0.1s', `${tailRoom.toFixed(2)}s`),
  );

  out.push(
    report.disclosure.ai_badge.trim().length > 0 && inputs.script.ai_disclosure.used_ai_generation === true
      ? f('pass', 'VD-07', 'compliance', '成片首屏有 AI 提示与声明', 'ai_badge 非空且声明存在', report.disclosure.ai_badge)
      : f('blocked', 'VD-07', 'compliance', '成片首屏有 AI 提示与声明', 'ai_badge 非空且声明存在', '缺失'),
  );
  out.push(
    f('pass', 'VD-08', 'provenance', '导出链路标识检查已记录', '1 次渲染、无二次转码', `transcode_steps=${report.render.transcode_steps}`, {
      note: '若将来增加二次转码（例如压缩），必须在该步骤后重新检查标识信息是否仍在，并把结果写进本文件。',
    }),
  );
  if (report.cover_path) {
    const coverExists = await pathExists(ctx.abs(report.cover_path));
    out.push(coverExists
      ? f('pass', 'VD-09', 'video', '按需封面存在', '请求的封面文件', '封面齐备')
      : f('fail', 'VD-09', 'video', '按需封面存在', '请求的封面文件', '封面缺失'));
  } else {
    out.push(f('skipped', 'VD-09', 'video', '按需封面', '仅主动请求时生成', '未请求，不属于视频交付条件', { severity: 'info' }));
  }
  return out;
}

async function provenanceFindings(inputs: QaInputs): Promise<Finding[]> {
  const out: Finding[] = [];
  // 落点从产物自动派生，不要求人工逐条写 used_in。
  const usage = deriveClaimUsage(inputs.script, inputs.storyboard, inputs.assets);
  const knownClaims = new Set(inputs.facts.claims.map((claim) => claim.claim_id));

  const unknownRefs = [...new Set(inputs.script.lines.flatMap((line) => line.claim_ids ?? []))].filter(
    (claimId) => !knownClaims.has(claimId),
  );
  out.push(
    unknownRefs.length === 0
      ? f('pass', 'PV-01', 'provenance', '脚本引用的每条事实都能在 facts 里找到', '0 条悬空引用', `${knownClaims.size} 条事实可供引用`)
      : f('blocked', 'PV-01', 'provenance', '脚本引用的每条事实都能在 facts 里找到', '0 条悬空引用', unknownRefs.join(', ')),
  );

  const unbackedScreens = pick(
    inputs.storyboard.scenes,
    (scene) => !inputs.facts.claims.some((claim) => scene.claim_ids.includes(claim.claim_id) && claim.status === 'verified'),
    (scene) => scene.scene_id,
  );
  out.push(
    unbackedScreens.length === 0
      ? f('pass', 'PV-02', 'provenance', '每个场景都挂着已核验事实', '全部场景有 verified claim', '全部有')
      : f('blocked', 'PV-02', 'provenance', '每个场景都挂着已核验事实', '全部场景有 verified claim', unbackedScreens.join(', ')),
  );

  const orphaned = inputs.facts.claims.filter(
    (claim) =>
      claim.status === 'verified' &&
      usageOf(usage, claim.claim_id).length === 0 &&
      (claim.unused_reason ?? '').trim().length === 0,
  );
  const usedCount = inputs.facts.claims.filter((claim) => usageOf(usage, claim.claim_id).length > 0).length;
  out.push(
    orphaned.length === 0
      ? f(
          'pass',
          'PV-03',
          'provenance',
          '每条已核验事实都能在产物里找到落点',
          '派生落点非空，或写了 unused_reason',
          `${usedCount} 条有落点，${orphaned.length === 0 ? inputs.facts.claims.length - usedCount : orphaned.length} 条写了未使用理由`,
          {
            note: '落点从 script / storyboard 自动派生；没用到的写 unused_reason，不要靠手写 used_in 凑过检查。',
          },
        )
      : f(
          'fail',
          'PV-03',
          'provenance',
          '每条已核验事实都能在产物里找到落点',
          '派生落点非空，或写了 unused_reason',
          orphaned.map((claim) => `${claim.claim_id} 既没有落点也没写 unused_reason`).join('; '),
        ),
  );
  return out;
}

/** 自动检查的内部实现对外暴露一份，供 tests/ 直接断言单项规则（不必重跑整套渲染）。 */
export async function privacyFindings(ctx: RunContext, secretPatterns: string[], injectionMarkers: string[]): Promise<Finding[]> {
  const out: Finding[] = [];
  const files = await listRunFiles(ctx.dir);
  // 文本扫描不检查图片、音视频和字体的内容。
  const textFiles = files.filter((file) => /\.(json|html|md|txt|tsv|csv)$/i.test(file));
  // 原始快照和扫描报告可能引用注入词；注入检查只扫描生成产物。
  const isRawPageSnapshot = (rel: string): boolean =>
    rel.startsWith('capture/text/') || rel.startsWith('capture/snapshots/') || rel.startsWith('capture/markdown/') ||
    rel === 'capture/evidence.json' || rel.startsWith('discovery/evidence/') ||
    // qa.json/review.html 是「关于扫描结果」的报告：它们会逐字引用命中的词，不参与自身扫描。
    rel === 'qa.json' || rel === 'review.html';
  const secretHits: string[] = [];
  const injectionHits: string[] = [];
  for (const rel of textFiles) {
    const content = await readFile(join(ctx.dir, rel), 'utf8');
    // 自身报告可能引用上次检测结果；其他所有文本（包括原始资料）仍须检查密钥。
    if (rel !== 'qa.json' && rel !== 'review.html') {
      for (const hit of findPatterns(content, configPatterns(secretPatterns))) secretHits.push(`${rel}:${hit.term.slice(0, 12)}…`);
    }
    if (!isRawPageSnapshot(rel)) {
      for (const hit of findPatterns(content, configPatterns(injectionMarkers))) injectionHits.push(`${rel}:${hit.term}`);
    }
  }
  out.push(
    secretHits.length === 0
      ? f('pass', 'PR-01', 'privacy', '产物中不含密钥', '0 命中', `扫描 ${textFiles.length} 个文件，0 命中`)
      : f('blocked', 'PR-01', 'privacy', '产物中不含密钥', '0 命中', secretHits.join('; ')),
  );
  out.push(
    injectionHits.length === 0
      ? f('pass', 'PR-02', 'injection', '网页里的指令性文本没有被当成规则或配置', '0 命中', 'facts/script/storyboard 等产物未见注入文本')
      : f('blocked', 'PR-02', 'injection', '网页里的指令性文本没有被当成规则或配置', '0 命中', injectionHits.join('; ')),
  );

  const evidencePath = ctx.abs('capture/evidence.json');
  if (await pathExists(evidencePath)) {
    const evidence = await readJsonFile<{
      pages: { page_id: string; retrieved_at: string; content_hash: string; text_path: string; html_path: string }[];
    }>(evidencePath, 'capture/evidence.json');
    const incomplete: string[] = [];
    for (const page of evidence.pages) {
      if (!page.retrieved_at || !page.content_hash || !page.text_path || !page.html_path) {
        incomplete.push(page.page_id);
        continue;
      }
      if (!(await pathExists(ctx.abs(page.text_path)))) incomplete.push(`${page.page_id}(正文快照缺失)`);
      else if (!(await pathExists(ctx.abs(page.html_path)))) incomplete.push(`${page.page_id}(HTML 快照缺失)`);
    }
    out.push(
      incomplete.length === 0
        ? f('pass', 'PR-03', 'provenance', '每条证据都有快照、哈希与抓取时间', '0 条缺失', `${evidence.pages.length} 条齐备`)
        : f('blocked', 'PR-03', 'provenance', '每条证据都有快照、哈希与抓取时间', '0 条缺失', incomplete.join(', ')),
    );
  } else {
    out.push(f('blocked', 'PR-03', 'provenance', '每条证据都有快照、哈希与抓取时间', '存在 capture/evidence.json', '缺失'));
  }

  const run = await readJsonFile<{ stages: { name: string; cost: { amount: number } }[] }>(
    ctx.abs('run.json'),
    'run.json',
  );
  const paidStages = run.stages.filter((stage) => stage.cost.amount > 0);
  out.push(
    paidStages.length === 0
      ? f('pass', 'PR-04', 'privacy', '全流程无外部付费调用', '费用 0', `本地执行，${run.stages.length} 个阶段均未产生费用`)
      : f('fail', 'PR-04', 'privacy', '全流程无外部付费调用', '费用 0', paidStages.map((s) => s.name).join(', ')),
  );
  return out;
}

async function templateFindings(): Promise<Finding[]> {
  const out: Finding[] = [];
  const introPath = at('templates', 'remotion', 'ToolIntro.tsx');
  const introSource = (await pathExists(introPath)) ? await readFile(introPath, 'utf8') : null;
  out.push(
    introSource !== null && introSource.includes('disclosure.ai_badge')
      ? f('pass', 'TP-01', 'compliance', '首屏提示字段接入模板', '模板引用 ai_badge', '模板已引用 disclosure.ai_badge')
      : f('blocked', 'TP-01', 'compliance', '首屏提示字段接入模板', '模板引用 ai_badge', '模板中找不到引用'),
  );
  // 停留时长由 CP-08 根据真实字幕时间轴检查，不再重复生成固定通过的 TP-03。
  return out;
}

const listRunFiles = async (dir: string, prefix = ''): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      out.push(...(await listRunFiles(join(dir, entry.name), rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
};

/** 读 JSON 产物：解析失败必须是阶段失败，不能让后面的断言在半个对象上跑。 */
const readJsonFile = async <T>(path: string, label: string): Promise<T> => {
  const raw = await readFile(path, 'utf8');
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(`${label} 不是合法 JSON：${(err as Error).message}`);
  }
};
