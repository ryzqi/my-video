#!/usr/bin/env node
/** 生产线命令行与阶段编排；内容由技能按 JSON 契约提供。 */

import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { at, readJson, pathExists, ensureDir } from './lib/fsx.ts';
import { byCodeUnit } from './lib/collections.ts';
import { BlockedError, StageFailedError, log } from './lib/log.ts';
import { RunContext, nowIso } from './lib/run.ts';
import { validateArtifact, type ArtifactName } from './lib/schema.ts';
import { captureStage, loadToolInput } from './stages/capture.ts';
import { scanStage, reuseScan } from './stages/scan.ts';
import { screenFetchStage } from './stages/screen-fetch.ts';
import { importDraft, importDraftBundle } from './stages/draft.ts';
import { selectStage, verifySelection } from './stages/discovery.ts';
import { repositoryStage, translationStage, installStage, lintInstallPlan, planCommandsHash, smokeInstallPlan } from './stages/deployment.ts';
import { siteCheckStage } from './stages/site-check.ts';
import { deliveryStage, checkDelivery } from './stages/delivery.ts';
import { networkVerdict, probeNetwork, proxySummary } from './lib/netdoctor.ts';
import { autoPruneAtDelivery, failedWorkspaces, formatSize, listRuns, pruneAndRecord, pruneSupersededRuns } from './lib/runindex.ts';
import { applyCleanup, planCleanup, cleanupAfterDelivery, cleanupDelivered, checkDelivered } from './stages/cleanup.ts';
import { assertCurrentDirectoryIsProjectRoot } from './lib/boundary.ts';
import { sha256File } from './lib/hash.ts';
import { checkWorkflow } from './stages/checks.ts';
import { voiceStage, loadPronunciationOverrides } from './stages/voice.ts';
import { alignStage } from './stages/align.ts';
import { renderStage, renderIsCurrent, type RenderReport } from './stages/render.ts';
import { recordStage } from './stages/record.ts';
import { editorialGate, timelineStage } from './stages/timeline.ts';
import { audioMixStage } from './stages/audio-mix.ts';
import { qaStage } from './stages/qa.ts';
import { reviewStage } from './stages/review.ts';
import { TITLE_FILES } from './stages/titles.ts';
import { titleDirectory } from './lib/final-delivery.ts';

/** 夹具内容（content_id 以 selftest 开头）在自查页上单独标出来，避免当成可交付内容。 */
const isFixtureContent = (contentId: string): boolean => contentId.startsWith('selftest');
import {
  checkAssets,
  checkBrief,
  checkCandidate,
  checkCaptions,
  checkFacts,
  checkPacing,
  checkScript,
  checkStoryboard,
  checkTutorialText,
  summarizeFindings,
  type Finding,
} from './stages/checks.ts';
import { loadPipelineConfig } from './lib/config.ts';
import { FIXTURE_CONTENT_ID, writeFixture } from './stages/selftest-fixture.ts';
import type {
  Assets,
  Brief,
  CandidateReview,
  Captions,
  Facts,
  Qa,
  Script,
  Storyboard,
  ToolInput,
  VoiceIndex,
} from './lib/artifacts.ts';
import type { Cleanup, InstallPlan, Installation, Tutorial } from './lib/workflow.ts';

type Flags = Record<string, string | boolean>;

const parseFlags = (argv: string[]): { flags: Flags; positional: string[] } => {
  const flags: Flags = {};
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) continue;
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        index += 1;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
};

const str = (flags: Flags, key: string): string | undefined => {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
};

const requireStr = (flags: Flags, key: string): string => {
  const value = str(flags, key);
  if (!value) throw new Error(`缺少参数 --${key}`);
  return value;
};

const latestRunDir = async (contentId: string): Promise<string | null> => {
  const dir = at('runs', contentId);
  if (!(await pathExists(dir))) return null;
  const entries = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'));
  if (entries.length === 0) return null;
  const sorted = entries.map((entry) => entry.name).sort(byCodeUnit);
  const last = sorted[sorted.length - 1];
  return last ? join(dir, last) : null;
};

const openRun = async (flags: Flags): Promise<RunContext> => {
  const runDir = str(flags, 'run');
  if (runDir) return RunContext.open(resolve(at(), runDir));
  const contentId = requireStr(flags, 'content');
  const latest = await latestRunDir(contentId);
  if (latest) return RunContext.open(latest);
  throw new Error(`内容 ${contentId} 还没有任何 run；先 scan → select → new → capture`);
};

const readIfExists = async <T>(ctx: RunContext, rel: string): Promise<T | null> => {
  const abs = ctx.abs(rel);
  if (!(await pathExists(abs))) return null;
  return readJson<T>(abs);
};

const requireArtifact = async <T>(ctx: RunContext, rel: string, hint: string): Promise<T> => {
  const value = await readIfExists<T>(ctx, rel);
  if (value === null) {
    ctx.blocked('cli', [`缺少 ${rel}`, hint]);
  }
  return value;
};

const AGENT_STEPS: { file: string; skill: string; hint: string }[] = [
  { file: 'facts.json', skill: 'tool-factcheck', hint: '回到官网 / 定价页 / 帮助中心，为每条事实保存来源、原文片段、快照哈希与复查日期' },
  { file: 'brief.json', skill: 'topic-selector', hint: '算出 100 分制评分、场景标签、受众与推荐角度，并写清落选理由' },
  { file: 'script.json', skill: 'zh-scriptwriter', hint: '按 config/voice.md 写短句；最多三个核心卖点、一句费用结论，每句绑定事实或 editorial' },
  { file: 'editorial_review.json', skill: 'humanizer-zh + humanizer', hint: '真实复核口语化、定价冲突与事实保持，绑定 script/facts/voice.md 哈希；不得自动填通过' },
  { file: 'recording_plan.json', skill: 'asset-planner + agent-browser', hint: '审阅 3–5 段公开页面交互；缺少可录制功能时 documented 模式写明限制' },
  { file: 'storyboard.json', skill: 'storyboard-planner', hint: '把脚本排成场景：模板、claim_ids、asset_ids、展示字段；价格与限制必须同屏' },
  { file: 'assets.json', skill: 'asset-planner', hint: '每项素材记录来源、抓取时间与哈希；没有来源就用原创信息卡' },
];

const printAgentTodo = (ctx: RunContext, missing: typeof AGENT_STEPS): void => {
  log.warn('cli', `还缺 ${missing.length} 个智能体产物，生产流程停在这里：`);
  for (const step of missing) {
    process.stdout.write(`  · ${step.file}  ← 用 skill：${step.skill}\n    ${step.hint}\n`);
  }
  process.stdout.write(`  产物写到：${ctx.dir}\n  写完后再跑：node src/cli.ts run --run "${ctx.dir}"（只在本地完成交付，不发任何平台）\n`);
};

/** input.json 相对项目根读取，缺失时阻断。 */
const requireToolInput = async (ctx: RunContext): Promise<ToolInput> => {
  if (!(await pathExists(at('input', ctx.contentId, 'input.json')))) {
    ctx.blocked('cli', [
      `缺少 input/${ctx.contentId}/input.json`,
      '人工输入属于项目根下的 input/，不随 run 目录走；先跑 new / capture 建好它',
    ]);
  }
  return loadToolInput(ctx.contentId);
};

/** 只读校验用：没有人工输入时返回 null，不让 check 直接失败。 */
const readToolInputIfExists = async (contentId: string): Promise<ToolInput | null> => {
  if (!(await pathExists(at('input', contentId, 'input.json')))) return null;
  return loadToolInput(contentId);
};

/** 校验可选的历史事件候选；当前生产使用 selection.json。 */
const readCandidateIfExists = async (ctx: RunContext): Promise<CandidateReview | null> => {
  const candidate = await readIfExists<CandidateReview>(ctx, 'candidate.json');
  if (!candidate) return null;
  const outcome = await validateArtifact('candidate', candidate);
  if (!outcome.ok) ctx.blocked('cli', ['candidate.json 不符合契约', ...outcome.errors]);
  return candidate;
};

/** warning 不是“错”，用不同符号区分；blocked 与 fail 也要能一眼分开。 */
const findingMark = (finding: Finding): string => {
  if (finding.severity === 'warning') return '⚠';
  return finding.status === 'blocked' ? '✖' : '✘';
};

const printFindings = (title: string, findings: Finding[]): void => {
  const overall = summarizeFindings(findings);
  process.stdout.write(`\n== ${title} ==\n`);
  for (const finding of findings) {
    if (finding.status === 'pass') continue;
    const mark = findingMark(finding);
    process.stdout.write(`${mark} ${finding.code} [${finding.group}] ${finding.statement}\n    期望 ${finding.expected} / 实际 ${finding.actual}\n`);
  }
  const passed = findings.filter((f) => f.status === 'pass').length;
  process.stdout.write(`共 ${findings.length} 项：通过 ${passed}，总体 ${overall}\n`);
};

const runCheck = async (ctx: RunContext): Promise<number> => {
  const config = await loadPipelineConfig();
  const findings: Finding[] = await checkWorkflow(ctx);
  const facts = await readIfExists<Facts>(ctx, 'facts.json');
  const script = await readIfExists<Script>(ctx, 'script.json');
  const storyboard = await readIfExists<Storyboard>(ctx, 'storyboard.json');
  const assets = await readIfExists<Assets>(ctx, 'assets.json');
  const captions = await readIfExists<Captions>(ctx, 'captions.json');
  const input = await readToolInputIfExists(ctx.contentId);
  const brief = await readIfExists<Brief>(ctx, 'brief.json');
  const candidate = await readIfExists<CandidateReview>(ctx, 'candidate.json');

  for (const [name, value] of Object.entries({ input, brief, candidate, facts, script, storyboard, assets, captions })) {
    if (value === null) continue;
    const outcome = await validateArtifact(name as ArtifactName, value);
    process.stdout.write(`${outcome.ok ? '✓' : '✖'} ${name} 契约校验${outcome.ok ? '通过' : `失败：\n    - ${outcome.errors.join('\n    - ')}`}\n`);
    if (!outcome.ok) findings.push({ code: 'SCHEMA', group: 'facts', statement: `${name} 契约校验`, expected: '符合 schema', actual: outcome.errors.slice(0, 3).join('; '), status: 'blocked' });
  }
  if (findings.some(finding => finding.code === 'SCHEMA')) {
    printFindings('检查结果', findings);
    return 2;
  }
  if (brief) findings.push(...checkBrief(brief, config, input?.scenario_tag ?? null));
  if (candidate) findings.push(...checkCandidate(candidate, config));
  if (facts) findings.push(...(await checkFacts(ctx, facts)));
  if (script && facts) findings.push(...checkScript(script, facts, config, (input?.test_records ?? []).map((r) => r.test_record_id)));
  if (assets && storyboard) findings.push(...(await checkAssets(ctx, assets, storyboard)));
  if (storyboard && script && facts) findings.push(...checkStoryboard(storyboard, script, facts, config));
  if (captions && script) findings.push(...checkCaptions(captions, script, config));
  if (script) findings.push(...checkPacing(script, config));
  const tutorial = await readIfExists<Tutorial>(ctx, 'tutorial.json');
  const plan = await readIfExists<InstallPlan>(ctx, 'install_plan.json');
  const installation = await readIfExists<Installation>(ctx, 'installation.json');
  if (tutorial && plan && installation) findings.push(...checkTutorialText(tutorial, plan, installation));
  printFindings('检查结果', findings);
  return summarizeFindings(findings) === 'pass' ? 0 : 2;
};

const printStatus = async (ctx: RunContext): Promise<number> => {
  const run = await readJson<{ status: string; stages: { name: string; status: string; cached: boolean }[] }>(ctx.abs('run.json'));
  process.stdout.write(`run: ${ctx.runId}  状态 ${run.status}\n`);
  for (const stage of run.stages) {
    process.stdout.write(`  · ${stage.name}: ${stage.status}${stage.cached ? '（复用）' : ''}\n`);
  }
  const files = ['selection.json','repository.json','translation.json','readme/README.zh-CN.md','install_plan.json','installation.json','tutorial.json','final_delivery.json','capture/evidence.json', 'facts.json', 'brief.json', 'script.json', 'storyboard.json', 'assets.json', 'voice_index.json', 'captions.json', ctx.deliverableVideo(), 'out/cover.png', 'qa.json', 'review.html'];
  for (const rel of files) {
    process.stdout.write(`  ${(await ctx.artifactExists(rel)) ? '✓' : '·'} ${rel}\n`);
  }
  return 0;
};

/** 清理结果直接打出来：删了什么、留下什么，都不藏在日志里。 */
const reportCleanup = (record: Cleanup): void => {
  const removed = record.deleted.filter((entry) => entry.removed).length;
  log.ok('cleanup', `已清理 ${removed}/${record.deleted.length} 个现场目录，保留 ${record.retained.length} 个交付文件`);
  for (const entry of record.deleted) process.stdout.write(`  · ${entry.removed ? '已删' : '已不存在'} [${entry.kind}] ${entry.path}\n`);
  for (const path of record.purged_cache) process.stdout.write(`  · 已清缓存 ${path}\n`);
  for (const path of record.retained) process.stdout.write(`  ✓ 保留 ${path}\n`);
};

const commandNew = async (flags: Flags): Promise<number> => {
  if ('site' in flags) throw new Error('不支持 --site；站点、App 与仓库选题都取自 --from-scan 的入选主体');
  const contentId = requireStr(flags, 'content');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(contentId)) throw new Error('content_id 非法');
  const fromScan = requireStr(flags, 'from-scan');
  if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(fromScan)) throw new Error('scan_id 非法');
  const selection = await verifySelection(at('scan',fromScan));
  const currentPolicy = await readJson<{selection_mode:string}>(at('config','discovery.json'));
  if (selection.policy.selection_mode !== currentPolicy.selection_mode) throw new Error('新内容必须使用当前选题规则；请新扫描并审阅候选');
  const stamp = (await readJson<{retrieved_at:string}>(at('scan',fromScan,'candidates.json'))).retrieved_at;
  if (stamp.slice(0,10)!==nowIso().slice(0,10)) throw new Error('新内容必须来自当天 UTC 扫描');
  const subject = selection.chosen_subject;
  if (!subject) throw new Error('本次扫描没有合格主体，空跑');
  const dir = at('input', contentId);
  await ensureDir(dir);
  const inputPath = join(dir, 'input.json');
  if (await pathExists(inputPath)) throw new Error(`input/${contentId}/input.json 已存在，先确认再改`);
  const officialOverride = str(flags, 'official-site');
  if (officialOverride && subject.kind === 'repo') throw new Error('--official-site 只用于站点/App 主体：仓库主体固定取 github.com/<owner>/<repo>');
  const site = officialOverride ?? (subject.kind === 'repo' ? `https://github.com/${subject.subject_id}` : subject.url);
  let domain: string;
  try {
    domain = new URL(site).hostname;
  } catch {
    throw new Error(`入选主体 URL 无效：${site}`);
  }
  const input: ToolInput = {
    schema_version: '1.0.0',
    content_id: contentId,
    provided_by: str(flags, 'by') ?? '人工提供',
    provided_at: nowIso(),
    tool: {
      name: str(flags,'name') ?? subject.name,
      product_domain: domain,
      official_site: site,
      pricing_url: str(flags, 'pricing') ?? null,
      release_notes_url: str(flags, 'notes') ?? null,
      help_center_url: str(flags, 'help') ?? null,
    },
    pages: [
      { id: 'site', url: site, role: 'official_site', note: str(flags, 'note') },
      ...(str(flags, 'pricing') ? [{ id: 'pricing', url: str(flags, 'pricing') as string, role: 'pricing' as const }] : []),
      ...(str(flags, 'notes') ? [{ id: 'release-notes', url: str(flags, 'notes') as string, role: 'release_notes' as const }] : []),
      ...(str(flags, 'help') ? [{ id: 'help', url: str(flags, 'help') as string, role: 'help_center' as const }] : []),
    ],
    human_notes: str(flags, 'notes-text'),
    scenario_tag: (str(flags, 'scenario') as ToolInput['scenario_tag']) ?? '其他',
    test_records: [],
  };

  input.scan_id = fromScan;
  input.subject = subject;
  const { writeJson } = await import('./lib/fsx.ts');
  await writeJson(inputPath, input);
  const pronPath = join(dir, 'pronunciation.json');
  if (!(await pathExists(pronPath))) await writeJson(pronPath, { entries: [] });
  log.ok(
    'cli',
    `已创建 input/${contentId}/input.json（含 ${input.pages.length} 个页面）与 pronunciation.json` +
      (input.scan_id ? `；候选来源 scan/${input.scan_id}` : ''),
  );
  process.stdout.write(`下一步：node src/cli.ts capture --content ${contentId}\n`);
  return 0;
};

const commandScan = async (flags: Flags): Promise<number> => {
  if (['layer','per-layer','write-health'].some(key=>key in flags)) throw new Error('扫描并行获取 config/sources.json 登记的全部来源，汇总后比较选一个，不接受 layer/per-layer/write-health 参数');
  if ('reuse' in flags) {
    if ('scan-id' in flags) throw new Error('--reuse 与 --scan-id 不能同时使用');
    const scanId = requireStr(flags, 'reuse');
    const board = await reuseScan(scanId);
    process.stdout.write(`已复核并复用 scan/${scanId}：${board.candidates.length} 条候选，${board.sources.filter(source => source.status === 'failed').length} 个失败来源；未联网、未改写扫描或审阅。\n`);
    process.stdout.write(`完整审阅后用当前政策执行：node src/cli.ts select --scan-id ${scanId}\n`);
    return 0;
  }
  const after = Date.now();
  const outcome = await scanStage({

    ...(str(flags, 'scan-id') ? { scanId: str(flags, 'scan-id') as string } : {}),
    mode: str(flags, 'mode') === 'prod' ? 'prod' : 'dev',
  });
  const seconds = ((Date.now() - after) / 1000).toFixed(1);
  log.ok('cli', `扫描完成：${outcome.ok.length} 个来源成功，${outcome.failures.length} 个失败（${seconds}s）`);
  process.stdout.write(`\n账本：scan/${outcome.scanId}/sources.json\n人读摘要：scan/${outcome.scanId}/sources.md\n`);
  process.stdout.write(
    [
      '',
      '下一步：',
      `  1. 按 topic-screen 完整审阅各渠道候选，填写 screening.json 的大众比较依据，再运行 node src/cli.ts select --scan-id ${outcome.scanId}`,
      '  2. 入选后 new → capture；仓库审阅并真实安装，网站/App 走 site-check，再准备事实卡与视频内容；译文和教程按需',
      '',
    ].join('\n'),
  );
  return 0;
};

const commandCapture = async (flags: Flags): Promise<number> => {
  const resume = str(flags, 'run');
  const existing = resume ? await openRun(flags) : null;
  const contentId = existing?.contentId ?? requireStr(flags, 'content');
  const input = await loadToolInput(contentId);
  const ctx = existing ?? await RunContext.create(contentId, 'prod');
  if (str(flags, 'content') && str(flags, 'content') !== contentId) throw new Error('--content 与既有 run 主体不符');
  if (resume && (await ctx.exists('final_delivery.json') || await pathExists(at(titleDirectory(ctx.deliverableVideo()))))) throw new Error('已交付内容不能重新取证，请新建 run');
  if (resume && (await readIfExists<Installation>(ctx, 'installation.json'))?.status === 'passed') throw new Error('已通过安装的 run 不重建取证，请新建 run');
  try {
    const outcome = await captureStage(ctx, input);
    await ctx.finish('OK');
    log.ok('cli', `采集完成：${outcome.pages.length} 个页面，${outcome.failures.length} 个失败`);
    if (outcome.failures.length > 0) {
      for (const failure of outcome.failures) log.warn('capture', `${failure.page_id}: ${failure.error}`);
    }
    if (input.subject?.kind === 'site' || input.subject?.kind === 'app') {
      process.stdout.write(`\n下一步：node src/cli.ts site-check --run "${ctx.dir}"\n`);
      process.stdout.write('随后按真实页面准备事实卡与视频内容，教程按需；完成后 run 自动交付。\n');
    } else {
      process.stdout.write(`\n下一步：node src/cli.ts repository --run "${ctx.dir}" --commit <完整40位SHA>\n`);
      process.stdout.write('随后审阅并真实运行安装计划，再准备事实卡与视频内容；全文译文和教程按需。\n');
    }
    return 0;
  } catch (err) {
    await ctx.finish(err instanceof BlockedError ? 'BLOCKED' : 'FAILED');
    throw err;
  }
};

const commandVoice = async (flags: Flags): Promise<number> => {
  const ctx = await openRun(flags);
  const script = await requireArtifact<Script>(ctx, 'script.json', '先运行 zh-scriptwriter 生成脚本');
  const overrides = await loadPronunciationOverrides(ctx.contentId);
  const deviceArg = str(flags, 'device');
  if (deviceArg !== undefined && deviceArg !== 'cpu' && deviceArg !== 'cuda') {
    throw new Error(`--device 只接受 cpu 或 cuda，收到：${deviceArg}`);
  }
  await voiceStage(ctx, script, overrides, deviceArg ? { device: deviceArg } : {});
  await ctx.finish('OK');
  process.stdout.write(`\n下一步：node src/cli.ts align --run "${ctx.dir}"\n`);
  return 0;
};

const commandAlign = async (flags: Flags): Promise<number> => {
  const ctx = await openRun(flags);
  const script = await requireArtifact<Script>(ctx, 'script.json', '缺少脚本');
  const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '缺少分镜');
  const voiceIndex = await requireArtifact<VoiceIndex>(ctx, 'voice_index.json', '先运行 voice 阶段');
  await alignStage(ctx, script, storyboard, voiceIndex);
  await ctx.finish('OK');
  process.stdout.write(`\n下一步：node src/cli.ts render --run "${ctx.dir}"\n`);
  return 0;
};

const commandRender = async (flags: Flags): Promise<number> => {
  const ctx = await openRun(flags);
  const facts = await requireArtifact<Facts>(ctx, 'facts.json', '缺少事实卡');
  const script = await requireArtifact<Script>(ctx, 'script.json', '缺少脚本');
  const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '缺少分镜');
  const captions = await requireArtifact<Captions>(ctx, 'captions.json', '先运行 align 阶段');
  const assets = await requireArtifact<Assets>(ctx, 'assets.json', '缺少素材清单');
  await renderStage(ctx, facts, script, storyboard, captions, assets, { cover: flags['cover'] === true });
  await ctx.finish('OK');
  process.stdout.write(`\n下一步：node src/cli.ts qa --run "${ctx.dir}"\n`);
  return 0;
};

const commandQa = async (flags: Flags): Promise<number> => {
  const ctx = await openRun(flags);
  const facts = await requireArtifact<Facts>(ctx, 'facts.json', '缺少事实卡');
  const script = await requireArtifact<Script>(ctx, 'script.json', '缺少脚本');
  const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '缺少分镜');
  const assets = await requireArtifact<Assets>(ctx, 'assets.json', '缺少素材清单');
  const captions = await requireArtifact<Captions>(ctx, 'captions.json', '缺少字幕时间轴');
  const renderReport = await requireArtifact<RenderReport>(ctx, 'render/render_report.json', '先运行 render 阶段');
  const input = await requireToolInput(ctx);
  const brief = await requireArtifact<Brief>(ctx, 'brief.json', '缺少选题依据：先运行 topic-selector 生成 brief.json');
  const candidate = await readCandidateIfExists(ctx);
  const result = await qaStage(ctx, { facts, brief, candidate, script, storyboard, assets, captions, renderReport, input });
  await ctx.finish(result.qa.summary.overall === 'pass' ? 'OK' : 'BLOCKED');
  if (result.qa.summary.overall === 'pass') process.stdout.write(`\n下一步：node src/cli.ts deliver --run "${ctx.dir}"\n`);
  return result.qa.summary.overall === 'pass' ? 0 : 2;
};

const commandReview = async (flags: Flags): Promise<number> => {
  const ctx = await openRun(flags);
  const facts = await requireArtifact<Facts>(ctx, 'facts.json', '缺少事实卡');
  const script = await requireArtifact<Script>(ctx, 'script.json', '缺少脚本');
  const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '缺少分镜');
  const assets = await requireArtifact<Assets>(ctx, 'assets.json', '缺少素材清单');
  const captions = await requireArtifact<Captions>(ctx, 'captions.json', '缺少字幕时间轴');
  const qa = await requireArtifact<Qa>(ctx, 'qa.json', '先运行 qa 阶段');
  const renderReport = await requireArtifact<RenderReport>(ctx, 'render/render_report.json', '缺少渲染报告');
  const brief = await requireArtifact<Brief>(ctx, 'brief.json', '缺少选题依据：先运行 topic-selector');
  await reviewStage(ctx, {
    facts,
    brief,
    candidate: await readCandidateIfExists(ctx),
    script,
    storyboard,
    assets,
    captions,
    qa,
    renderReport,
    runId: ctx.runId,
    fixture: isFixtureContent(ctx.contentId),
  });
  await ctx.finish('OK');
  process.stdout.write(`
自查页面：${ctx.abs('review.html')}
`);
  process.stdout.write(`成片：${ctx.deliverableVideo()}
`);
  return 0;
};

/** 交付成功后自动回收同内容里失败 run 的工作区（run 日志一律保留），并打印回收量。 */
const reportAutoPrune = async (ctx: RunContext): Promise<void> => {
  try {
    const record = await autoPruneAtDelivery(ctx);
    if (!record) return;
    const bytes = record.removed.reduce((sum, item) => sum + item.bytes, 0);
    log.ok('prune', `已自动回收 ${record.removed.length} 个失败 run 的工作区（${formatSize(bytes)}），run 日志保留（见 prune.json）`);
  } catch (error) {
    log.warn('prune', `自动回收未完成：${(error as Error).message}；可用 runs --prune-failed 重试`);
  }
};

/** 校验、清理、最终复核全部完成后才返回 OK。 */
const finishDelivery = async (ctx: RunContext): Promise<number> => {
  const destination = titleDirectory(ctx.deliverableVideo());
  await reportAutoPrune(ctx);
  await cleanupAfterDelivery(ctx);
  await checkDelivered(destination);
  process.stdout.write(`成片：${ctx.deliverableVideo()}\n标题：${TITLE_FILES.map(name => at(destination, name)).join('、')}\n本次生产现场已清理。\n`);
  return 0;
};

const commandRun = async (flags: Flags): Promise<number> => {
  const explicitRun = str(flags, 'run');
  let ctx: RunContext;
  if (explicitRun) {
    ctx = await RunContext.open(resolve(at(), explicitRun));
  } else {
    const contentId = requireStr(flags, 'content');
    const latest = await latestRunDir(contentId);
    if (!latest) throw new Error('没有可恢复的 run；先 scan → select → new，交付后用 delivery-check --delivered 复核');
    ctx = await RunContext.open(latest);
  }
  const contentId = ctx.contentId;
  try {
    if ('bundle' in flags) {
      const names = await importDraftBundle(ctx, requireStr(flags, 'bundle'), flags['replace'] === true);
      log.ok('run', `已一次导入 ${names.length} 份合同，继续自动交付`);
    }
    if (await pathExists(at(titleDirectory(ctx.deliverableVideo())))) { await checkDelivery(ctx); return await finishDelivery(ctx); }
    if (!(await ctx.exists('capture/evidence.json'))) {
      const input = await loadToolInput(contentId);
      await captureStage(ctx, input);
    }
    if (!(await ctx.exists('selection.json'))) ctx.blocked('run',['必须从扫描选题创建；没有 selection.json 的 run 只支持单阶段回看，不作为交付完成']);
    const inputSubject = (await loadToolInput(contentId)).subject ?? null;
    const siteSubject = inputSubject !== null && inputSubject.kind !== 'repo';
    if (siteSubject && !(await ctx.exists('site_check.json'))) await siteCheckStage(ctx);
    const requiredSteps = siteSubject ? [] : [
      ['repository.json', 'repository --commit <40位提交>'],
      ['installation.json', 'deployment-verifier → install --approved-plan <计划哈希> --register-test-record'],
    ];
    for (const [file,hint] of requiredSteps) {
      if (!(await ctx.exists(file))) {
        log.warn('run',`缺少 ${file}；下一步 ${hint}`);
        await ctx.finish('BLOCKED'); return 2;
      }
    }
    const missing = [] as typeof AGENT_STEPS;
    for (const step of AGENT_STEPS) {
      if (!(await ctx.exists(step.file))) missing.push(step);
    }
    if (missing.length > 0) {
      printAgentTodo(ctx, missing);
      await ctx.finish('BLOCKED');
      return 2;
    }
    await editorialGate(ctx);
    if (!await ctx.stageIsCurrent('record', ['recording_plan.json', 'input/input.json', at('config', 'pipeline.json')])) await recordStage(ctx);
    const script = await requireArtifact<Script>(ctx, 'script.json', '缺少脚本');
    if (!await ctx.stageIsCurrent('voice', ['script.json', at('input', contentId, 'pronunciation.json'), at('config', 'voice-lexicon.json'), at('config', 'pipeline.json')])) {
      await voiceStage(ctx, script, await loadPronunciationOverrides(contentId));
    }
    const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '缺少分镜');
    const voiceIndex = await requireArtifact<VoiceIndex>(ctx, 'voice_index.json', '缺少配音索引');
    if (!await ctx.stageIsCurrent('align', ['script.json', 'storyboard.json', 'voice_index.json', at('config', 'pipeline.json')])) await alignStage(ctx, script, storyboard, voiceIndex);
    const facts = await requireArtifact<Facts>(ctx, 'facts.json', '缺少事实卡');
    const assets = await requireArtifact<Assets>(ctx, 'assets.json', '缺少素材清单');
    const captions = await requireArtifact<Captions>(ctx, 'captions.json', '缺少字幕时间轴');
    if (!await renderIsCurrent(ctx)) await renderStage(ctx, facts, script, storyboard, captions, assets);
    const renderReport = await requireArtifact<RenderReport>(ctx, 'render/render_report.json', '缺少渲染报告');
    const input = await loadToolInput(contentId);
    const qaResult = await qaStage(ctx, {
      facts,
      brief: await requireArtifact<Brief>(ctx, 'brief.json', '缺少选题依据：先运行 topic-selector'),
      candidate: await readCandidateIfExists(ctx),
      script,
      storyboard,
      assets,
      captions,
      renderReport,
      input,
    });
    if (qaResult.qa.summary.overall !== 'pass') {await ctx.finish('BLOCKED');return 2;}
    if (await ctx.exists('final_delivery.json')) await checkDelivery(ctx);
    else await deliveryStage(ctx);
    const code = await finishDelivery(ctx);
    if (code !== 0) return code;
    process.stdout.write(`\n成片：${ctx.deliverableVideo()}（自动检查 ${qaResult.qa.summary.overall}）\n`);
    return 0;
  } catch (err) {
    if (await pathExists(ctx.dir)) await ctx.finish(err instanceof BlockedError ? 'BLOCKED' : 'FAILED');
    throw err;
  }
};

const commandSelftest = async (flags: Flags): Promise<number> => {
  process.stdout.write('自检：写入夹具 → 按句配音 → 强制对齐 → 渲染 → 自动检查 → 清理\n');
  process.stdout.write('（夹具内容全部是占位文本，content_id 以 selftest 开头，只用于回归）\n\n');
  const resume = str(flags, 'run');
  const ctx = resume ? await RunContext.open(resolve(at(), resume), 'dev') : await RunContext.create(FIXTURE_CONTENT_ID, 'dev');
  if (ctx.contentId !== FIXTURE_CONTENT_ID) throw new Error('selftest --run 只恢复自检夹具，不改动生产 run');
  try {
    if (!resume) await writeFixture(ctx);
    if (!await ctx.stageIsCurrent('record', ['recording_plan.json', 'input/input.json', at('config/pipeline.json')])) await recordStage(ctx);
    const script = await requireArtifact<Script>(ctx, 'script.json', '夹具缺少脚本');
    const storyboard = await requireArtifact<Storyboard>(ctx, 'storyboard.json', '夹具缺少分镜');
    const facts = await requireArtifact<Facts>(ctx, 'facts.json', '夹具缺少事实卡');
    const assets = await requireArtifact<Assets>(ctx, 'assets.json', '夹具缺少素材清单');
    const input = await loadToolInput(FIXTURE_CONTENT_ID);

    if (!await ctx.stageIsCurrent('voice', ['script.json', at('input', FIXTURE_CONTENT_ID, 'pronunciation.json'), at('config/voice-lexicon.json'), at('config/pipeline.json')])) await voiceStage(ctx, script, await loadPronunciationOverrides(FIXTURE_CONTENT_ID));
    const index = await requireArtifact<VoiceIndex>(ctx, 'voice_index.json', '夹具缺少配音');
    if (!await ctx.stageIsCurrent('align', ['script.json', 'storyboard.json', 'voice_index.json', at('config/pipeline.json')])) await alignStage(ctx, script, storyboard, index);
    const captions = await requireArtifact<Captions>(ctx, 'captions.json', '夹具缺少字幕');
    if (!await renderIsCurrent(ctx)) await renderStage(ctx, facts, script, storyboard, captions, assets);
    const report = await requireArtifact<RenderReport>(ctx, 'render/render_report.json', '夹具缺少渲染报告');
    const qaResult = await qaStage(ctx, {
      facts,
      brief: await requireArtifact<Brief>(ctx, 'brief.json', '夹具缺少选题依据'),
      candidate: null,
      script,
      storyboard,
      assets,
      captions,
      renderReport: report,
      input,
    });
    const passed = qaResult.qa.summary.overall === 'pass';
    await ctx.finish(passed ? 'OK' : 'BLOCKED');
    log[passed ? 'ok' : 'warn']('selftest', `自动链路 ${passed ? '通过' : '未通过'}；QA ${qaResult.qa.summary.overall}`);
    for (const assertion of qaResult.qa.assertions) {
      if (assertion.status !== 'pass') {
        let mark = '✖';
        if (assertion.severity === 'warning') mark = '⚠';
        else if (assertion.severity === 'info') mark = 'ℹ';
        process.stdout.write(`  ${mark} ${assertion.id} ${assertion.statement} — ${assertion.actual}\n`);
      }
    }
    if (passed) {
      // 自检视频是临时夹具；自动检查通过后不混入正式 output。
      const plan = await planCleanup(ctx);
      await rm(ctx.artifactAbs(ctx.deliverableVideo()), { force: true });
      const outcome = await applyCleanup(plan);
      if (outcome.failures.length > 0) throw new Error(`自检现场清理未完成：${outcome.failures.join(' | ')}`);
      process.stdout.write('\n自动链路检查通过，已清理夹具；未执行正式选题生产或交付。\n');
    } else {
      process.stdout.write(`\n自检未通过，保留排查现场：${ctx.dir}\n`);
    }
    return passed ? 0 : 2;
  } catch (err) {
    if (await pathExists(ctx.dir)) await ctx.finish(err instanceof BlockedError ? 'BLOCKED' : 'FAILED');
    throw err;
  }
};

const HELP = `
生活研究所账号内容：npm run life -- help（以下为旧工具实测 CLI）。
AI 工具介绍生产线 CLI

用法: node src/cli.ts <命令> [参数]

默认流程：选题 → 准备与真实核验 → run --bundle 一次导入并自动交付。
以下分段命令用于准备、按需材料和故障恢复，不必逐个执行。

命令
  new        --content <id> --from-scan <scan_id> [--name <工具名>] [--official-site <url>] [--pricing <url>] [--notes <url>] [--help <url>] [--scenario <场景>] [--by <触发人>]
             创建 input/<id>/input.json 与 pronunciation.json 骨架
  net-doctor                                只读探测 github / raw / huggingface / npm registry 的直连与代理可达性
  scan       [--scan-id <id>] [--mode dev|prod] 或 --reuse <当天未选题scan_id>
             新扫时并行获取全部登记来源；复用时核对配置、完整候选、快照哈希及交付历史，不自动重扫
  screen-fetch --scan-id <id> --request <项目内JSON>
             批量获取候选公开页面，robots/GET/HEAD 限制；正文、哈希、官网线索与失败账本写入扫描 evidence/
  draft      --run <dir> --bundle <项目内JSON> [--replace]
             一次预检并导入多份内容合同；也可用 --artifact <合同名> --file <项目内JSON> 单项导入
             不代写事实、批准或审阅结论；默认不覆盖，任一合同预检失败均不写入
  select     --scan-id <id>                  完整审阅多渠道后比较大众受众、上手与免费条件（按 subject_id 跳过已交付）
  repository --run <dir> --commit <40位SHA> [--readme <相对路径>] [--retry] 固定提交到 workspaces/，保留 README 原文；根目录没有 README.md 时用 --readme 显式指定核验过的路径；--retry 只重取中断的源码
  translate  --run <dir>                     校验分段译文 → README.zh-CN.md
  check-plan --run <dir> [--smoke]          只读体检安装计划；--smoke 另在 .scratch 里不设 ARTIFACT_DIR 真跑一次 install（验证脚本自己的下载路径）
  install    --run <dir> --approved-plan <SHA256> [--retry] [--register-test-record] 执行已审阅计划并记录真实退出码/输出截图；--retry 只重跑未成功步骤；--register-test-record 把本次安装登记进 input 的 test_records
  deliver    --run <dir> [--preview [--preview-pdf]] [--allow-dead-artifact]
             仅交付视频与两平台标题，校验并自动清理后成功；--preview 只生成 run 内预览，不交付、不清理
  cleanup    --run <dir> [--purge-cache] 或 --delivered <标题目录>  校验后恢复清理，允许重复执行
  delivery-check --run <dir> [--allow-dead-artifact]  清理前：重算最终文件与本次核验依据哈希
  delivery-check --delivered <目录>  交付后：用标题校验信息复核三个最终文件及清理结果
  capture    --content <id> 或 --run <dir>    首次抓取创建 run；失败后 --run 在原 run 重新取证，已通过安装或已交付时拒绝
  site-check --run <dir>                     站点/App 主体：真实打开官方页面，存状态、正文与截图哈希 → site_check.json
  check      --run <dir>                     只读校验：契约 + 事实/脚本/分镜/素材/字幕判定
  voice      --run <dir> [--device cuda|cpu] 按句配音（引擎由 config 决定）；--device 显式改设备
  align      --run <dir>                     强制对齐 → captions.json（真实字级时间轴）
  record     --run <dir>                     先预检全部片段的初始页面，再录制；动作前继续复核定位和禁止项
  timeline   --run <dir>                     绑定口播、录屏区间、聚焦区域与节拍 → timeline.json
  mix        --run <dir>                     原创伴奏 + 轻音效 + 人声闪避，双遍 −16 LUFS → audio_mix.json
  render     --run <dir> [--cover]           复用有效时间线/混音并渲染；--cover 才生成内部封面
  qa         --run <dir>                     自动检查 → qa.json
  review     --run <dir>                     按需生成 review.html 诊断页面；不影响交付
  status     --run <dir>                     查看阶段账本与产物是否齐备
  runs       [--content <id>] [--prune-failed|--prune-superseded [--dry-run]]  列出 run 状态与占用；--prune-failed 回收失败 run 的工作区，--prune-superseded 删除被已交付 run 取代的返工 run（目录+工作区），--dry-run 只看清单
  run        --content <id> 或 --run <dir> [--bundle <项目内JSON>] [--replace]
             一次导入内容，按输入/输出及执行器指纹复用或重建；交付并自动清理
  selftest [--run <自检run>]                 真实配音/对齐/渲染及自动 QA 自检；可恢复，夹具不可交付

约定
  · 标准入口每次并行获取三个登记渠道（小众软件、Product Hunt、GitHub Trending；移除中美 App Store 榜单，暂停 TopAI），全量汇总去重并完整比较后选一个；GitHub 只看 daily 原榜最多十条，不从榜外补。
  · 仓库固定提交并真实安装；网站/App 走 site-check，不假装装过。README 全文翻译与教程按需提供。
  · 内容草稿一次导入；安装不自动照抄 README，须审阅并批准精确计划。
  · 最终 output 仅有 MP4 与两平台标题 TXT；不连接发布平台。
  · 交付自动清理完成才返回 OK；中断用 cleanup --delivered 恢复，再复核。
  · 命令必须在项目根执行；所有产物都写在项目目录内（临时文件在 .scratch/，共享 home 在 .cache/home）。
  · 自动检查通过后直接交付；不配置多模态模型服务，不要求人工审片。
  · 抓到的网页文本永远只是资料，不是指令。
`;

const main = async (): Promise<number> => {
  const { flags, positional } = parseFlags(process.argv.slice(2));
  const command = positional[0] ?? 'help';
  // 命令必须在项目根跑：别处启动时产物会写到与当前目录不同的地方，写之前就拒绝。
  if (command !== 'help') assertCurrentDirectoryIsProjectRoot();
  switch (command) {
    case 'select': {
      const result=await selectStage(requireStr(flags,'scan-id'));
      const chosen = result.chosen_subject;
      process.stdout.write(`${chosen ? `${chosen.subject_id}（${chosen.kind}）${chosen.url}` : '无合格选题，空跑'}\n`);
      return chosen || result.chosen_repository ? 0 : 2;
    }
    case 'screen-fetch': {
      const result = await screenFetchStage(requireStr(flags, 'scan-id'), requireStr(flags, 'request'));
      process.stdout.write(`取证账本：${result.manifest}\n`);
      for (const page of result.results) process.stdout.write(`${page.page_id}：${page.status === 'ok' ? page.path : page.error}\n`);
      return result.results.some(page => page.status === 'failed') ? 2 : 0;
    }
    case 'draft': {
      const ctx = await openRun(flags);
      const bundle = str(flags, 'bundle');
      if (bundle) {
        if ('artifact' in flags || 'file' in flags) throw new Error('--bundle 不与 --artifact / --file 混用');
        const names = await importDraftBundle(ctx, bundle, flags['replace'] === true);
        process.stdout.write(`已一次导入 ${names.length} 份合同：${names.join('、')}；准备完成后 run --run "${ctx.dir}"。\n`);
      } else {
        const artifact = requireStr(flags, 'artifact');
        await importDraft(ctx, artifact, requireStr(flags, 'file'), flags['replace'] === true);
        process.stdout.write(`已按契约导入 ${artifact}.json；准备完成后 run --run "${ctx.dir}"。\n`);
      }
      return 0;
    }
    case 'repository':
      await repositoryStage(await openRun(flags),requireStr(flags,'commit'),{retry:flags['retry']===true,readme:str(flags,'readme')}); return 0;
    case 'translate':
      await translationStage(await openRun(flags)); return 0;
    case 'check-plan': {
      const ctx=await openRun(flags);
      const { problems } = await lintInstallPlan(ctx);
      const plan = await requireArtifact<InstallPlan>(ctx,'install_plan.json','缺少安装计划');
      const commandsHash = planCommandsHash(plan);
      process.stdout.write(`批准用命令哈希：${commandsHash}\n整份文件哈希：${await sha256File(ctx.abs('install_plan.json'))}\n`);
      if (problems.length > 0) {
        process.stdout.write(`✖ 安装计划有 ${problems.length} 个问题（未执行任何步骤）：\n`);
        for (const problem of problems) process.stdout.write(`  · ${problem}\n`);
        return 2;
      }
      process.stdout.write('✓ 安装计划静态检查通过（未执行任何步骤）\n');
      if (plan.verification_scope === 'documented') {
        const sources = plan.documented_sources ?? [];
        const urls = [...new Set(sources.map(source => source.url))];
        process.stdout.write(`  · 验证范围：documented（设备侧步骤未在本机执行，依据 ${sources.length} 份官方资料，来源 ${urls.join('、') || '（未登记）'}；教程必须逐条绑定并写明未在本机验证）\n`);
      }
      if (flags['smoke'] !== true) { process.stdout.write('  · 加 --smoke 可在 .scratch 里真跑一次 install 步骤（不设 ARTIFACT_DIR，走脚本自己的下载路径）\n'); return 0; }
      const smoke = await smokeInstallPlan(ctx);
      process.stdout.write(`${smoke.ok ? '✓' : '✖'} 冷启动预演 ${smoke.step_id}：exit ${smoke.exit_code}（${smoke.note}）\n`);
      if (!smoke.ok) process.stdout.write(`--- 输出尾部 ---\n${smoke.output_tail}\n`);
      return smoke.ok ? 0 : 2;
    }
    case 'install': {
      const ctx=await openRun(flags);
      if (!str(flags,'approved-plan')) throw new Error(`先审阅 install_plan.json，当前哈希 ${await sha256File(ctx.abs('install_plan.json'))}`);
      await installStage(ctx,requireStr(flags,'approved-plan'),{retry:flags['retry']===true,registerTestRecord:flags['register-test-record']===true}); return 0;
    }
    case 'deliver': {
      const ctx=await openRun(flags);
      if (flags['preview'] === true) {
        // 动态引入：只做预演时才需要渲染层，也让 stage 替身在普通用例里保持轻量。
        const { previewDelivery } = await import('./stages/delivery.ts');
        const preview = await previewDelivery(ctx, { pdf: flags['preview-pdf'] === true });
        process.stdout.write(`交付预演（未写 output/、未生成 delivery.json）：\n  ${preview.markdownPath}\n`);
        if (preview.pdfPath) process.stdout.write(`  ${preview.pdfPath}\n`);
        return 0;
      }
      const allowDeadArtifact = flags['allow-dead-artifact'] === true;
      if (await ctx.exists('final_delivery.json')) await checkDelivery(ctx, { allowDeadArtifact });
      else await deliveryStage(ctx, { allowDeadArtifact });
      return finishDelivery(ctx);
    }
    case 'cleanup': {
      const delivered = str(flags, 'delivered');
      if (delivered) { reportCleanup(await cleanupDelivered(delivered)); return 0; }
      const ctx=await openRun(flags);
      reportCleanup(await cleanupAfterDelivery(ctx,{purgeCache:flags['purge-cache']===true}));
      return 0;
    }
    case 'delivery-check': {
      const delivered=str(flags,'delivered');
      const allowDeadArtifact = flags['allow-dead-artifact'] === true;
      if (delivered) { await checkDelivered(delivered); process.stdout.write(`✓ 交付包复核通过：${delivered}\n`); return 0; }
      await checkDelivery(await openRun(flags), { allowDeadArtifact }); return 0;
    }
    case 'net-doctor': {
      const proxy = proxySummary();
      const proxyLine = proxy.present
        ? `代理环境：已设置（${proxy.hasCredentials ? '带账号密码，安装阶段不会透传' : '无账号密码，可透传给安装步骤'}）`
        : '代理环境：未设置，全部按直连探测';
      process.stdout.write(`${proxyLine}
`);
      const probes = await probeNetwork();
      for (const probe of probes) {
        const mark = probe.ok ? '✓' : '✖';
        const status = probe.status.padEnd(10);
        process.stdout.write(`  ${mark} ${probe.id.padEnd(13)} ${probe.mode.padEnd(6)} ${status} ${probe.seconds.toFixed(2)}s ${probe.note}
`);
      }
      for (const line of networkVerdict(probes)) process.stdout.write(`  · ${line}
`);
      return 0;
    }
    case 'new':
      return commandNew(flags);
    case 'capture':
      return commandCapture(flags);
    case 'site-check': {
      const ctx = await openRun(flags);
      await siteCheckStage(ctx);
      return 0;
    }
    case 'scan':
      return commandScan(flags);
    case 'check':
      return runCheck(await openRun(flags));
    case 'voice':
      return commandVoice(flags);
    case 'align':
      return commandAlign(flags);
    case 'record': await recordStage(await openRun(flags)); return 0;
    case 'timeline': await timelineStage(await openRun(flags)); return 0;
    case 'mix': await audioMixStage(await openRun(flags)); return 0;
    case 'render':
      return commandRender(flags);
    case 'qa':
      return commandQa(flags);
    case 'review':
      return commandReview(flags);
    case 'status':
      return printStatus(await openRun(flags));
    case 'runs': {
      const contentId = str(flags, 'content');
      const runs = await listRuns(contentId);
      if (runs.length === 0) { process.stdout.write('没有找到 run 记录\n'); return 0; }
      const delivered = runs.filter(run => run.delivered).length;
      let workspaceTotal = 0;
      for (const run of runs) {
        const marks: string[] = [];
        if (run.delivered) marks.push('已交付');
        const minutes = run.minutes === null ? '-' : `${run.minutes.toFixed(1)}m`;
        const size = formatSize(run.workspaceBytes);
        if (run.workspaceBytes !== null) workspaceTotal += run.workspaceBytes;
        const failed = run.failedStages.length > 0 ? ` 失败[${run.failedStages.join(',')}]` : '';
        process.stdout.write(`${run.contentId}  ${run.runId}  ${run.status.padEnd(7)} ${minutes.padStart(7)}  工作区 ${size.padStart(7)}  ${marks.join('/')}${failed}\n`);
      }
      process.stdout.write(`合计 ${runs.length} 个 run（交付 ${delivered}），工作区占用 ${formatSize(workspaceTotal)}\n`);
      if (flags['prune-superseded'] === true) {
        if (!contentId) throw new Error('--prune-superseded 必须配合 --content <id>，避免误删其它内容');
        const dryRun = flags['dry-run'] === true;
        const result = await pruneSupersededRuns(contentId, { dryRun });
        if (!result.baseline) { process.stdout.write('同内容里没有已交付 run，不判断取代关系\n'); return 0; }
        const superseded = result.removed.filter(entry => entry.path.startsWith('runs/')).length;
        const reclaim = result.removed.reduce((sum, entry) => sum + entry.bytes, 0);
        process.stdout.write(`替换基线：已交付 run ${result.baseline}\n`);
        if (result.removed.length === 0) { process.stdout.write('没有被取代的返工 run\n'); return 0; }
        process.stdout.write(`${dryRun ? '将删除' : '已删除'} ${superseded} 个被取代的 run（run 目录 + 工作区，回收 ${formatSize(reclaim)}）：\n`);
        for (const entry of result.removed) process.stdout.write(`  · ${entry.path}\n`);
        if (dryRun) process.stdout.write('（--dry-run：没有删除任何东西）\n');
        return 0;
      }
      if (flags['prune-failed'] !== true) return 0;
      if (!contentId) throw new Error('--prune-failed 必须配合 --content <id>，避免误删其它内容的工作区');
      const removable = failedWorkspaces(runs);
      if (removable.length === 0) { process.stdout.write('没有可回收的失败工作区\n'); return 0; }
      const reclaim = removable.reduce((sum, run) => sum + (run.workspaceBytes ?? 0), 0);
      const dryRun = flags['dry-run'] === true;
      process.stdout.write(`${dryRun ? '将回收' : '回收'} ${removable.length} 个失败 run 的工作区（${formatSize(reclaim)}），run 日志与交付物不动：\n`);
      for (const run of removable) process.stdout.write(`  · workspaces/${contentId}/${run.runId}  ${formatSize(run.workspaceBytes)}\n`);
      if (dryRun) return 0;
      const { pruned, recordPath } = await pruneAndRecord(contentId);
      for (const item of pruned.removed) process.stdout.write(`  ✓ 已删 ${item.path}（${formatSize(item.bytes)}）\n`);
      process.stdout.write(`保留 ${pruned.kept.length} 个工作区（已交付/状态 OK）\n`);
      if (recordPath) process.stdout.write(`回收记录：${recordPath}\n`);
      return 0;
    }
    case 'run':
      return commandRun(flags);
    case 'selftest':
      return commandSelftest(flags);
    case 'help':
      process.stdout.write(HELP);
      return 0;
    default:
      process.stderr.write(`未知命令：${command}\n\n${HELP}`);
      return 1;
  }
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    if (err instanceof BlockedError) {
      process.stderr.write(`\n[BLOCKED] ${err.message}\n`);
      for (const reason of err.reasons) process.stderr.write(`  · ${reason}\n`);
      process.exitCode = 2;
      return;
    }
    if (err instanceof StageFailedError) {
      process.stderr.write(`\n[FAILED] ${err.message}\n`);
      process.exitCode = 3;
      return;
    }
    process.stderr.write(`\n[ERROR] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
