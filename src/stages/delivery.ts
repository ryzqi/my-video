/** 教程与视频联合验收、交付组包及哈希复核。 */
import { cp, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { RunContext } from '../lib/run.ts';
import { at, ensureDir, pathExists, readJson, toRelative, writeText } from '../lib/fsx.ts';
import { sha256File, sha256Text } from '../lib/hash.ts';
import { bindingsEqual, computeBindings } from '../lib/bindings.ts';
import { assertContract, assertPublic, contract, inside } from '../lib/workflow-io.ts';
import { probeHttpUrl } from '../lib/netdoctor.ts';
import type { ArtifactProbe, InstallPlan, Installation, RepositoryRecord, Selection, Tutorial } from '../lib/workflow.ts';
import type { Facts, Qa, Script, ToolInput } from '../lib/artifacts.ts';
import { verifySelection } from './discovery.ts';
import { planCommandsHash, validateTranslation, validateInstallPlan } from './deployment.ts';
import { renderTutorialPdf } from './tutorial-pdf.ts';
import { loadSiteCheck, type SiteCheck } from './site-check.ts';
import { TITLE_FILES, TITLE_PLATFORMS, renderTitleFile } from './titles.ts';
import { checkTutorialText } from './checks.ts';
import { verifyProductionMedia } from './media-check.ts';
import { renderIsCurrent } from './render.ts';

const SOURCE_FILES = ['selection.json','discovery/trending.json','repository.json','readme/original.md','translation.json','install_plan.json','installation.json','tutorial.json','qa.json'] as const;
const sourceFiles = (selection: Selection, plan: InstallPlan): string[] => [...new Set<string>([...SOURCE_FILES,
  ...(selection.screening_hash ? ['discovery/screening.json'] : []),
  ...(plan.documented_sources ?? []).map(source => source.path)])];

/** 稳定摘要：去掉顶层 generated_at 再序列化。
 *  qa.json 每次重跑都会变时间戳；把整文件哈希入账，会让「重跑一次检查」变成「永远不能再交付」。
 *  断言与总体结论仍然在摘要里，真正的内容变化照样会被拦住。 */
export const stableJsonDigest = async (path: string): Promise<string> => {
  const value = await readJson<Record<string, unknown>>(path);
  const { generated_at: _ignored, ...rest } = value;
  return sha256Text(JSON.stringify(rest));
};

/** 回源探测计划里声明的构件：本地缓存命中不能证明读者明天还下载得到。 */
export async function probePlanArtifacts(plan: InstallPlan, options: { timeoutMs?: number } = {}): Promise<ArtifactProbe[]> {
  const probeOne = async (artifact: NonNullable<InstallPlan['artifacts']>[number]): Promise<ArtifactProbe> => {
    const result = await probeHttpUrl(artifact.url, options.timeoutMs ?? 20000);
    const lengthOk = result.contentLength === null || result.contentLength === artifact.bytes;
    const reachable = (result.status === 200 || result.status === 206) && lengthOk;
    return {
      id: artifact.id, url: artifact.url, sha256: artifact.sha256, bytes: artifact.bytes,
      status: result.status, content_length: result.contentLength, reachable, checked_at: new Date().toISOString(),
    };
  };
  const out: ArtifactProbe[] = [];
  for (const artifact of plan.artifacts ?? []) out.push(await probeOne(artifact));
  return out;
}

/** 构件拿不到时的判定：rolling 发布页的 URL 会在下一次构建后失效，不能只靠缓存交付。 */
export function assertArtifactsReachable(plan: InstallPlan, probes: ArtifactProbe[], allowDead: boolean): void {
  const dead = probes.filter((item) => !item.reachable);
  if (dead.length === 0) return;
  const detail = dead.map((item) => {
    const artifact = (plan.artifacts ?? []).find((entry) => entry.id === item.id);
    const stability = artifact?.stability ?? '未标注';
    const why = item.status === 0 ? '请求失败' : `HTTP ${item.status}`;
    const size = item.content_length === null ? '未返回长度' : `${item.content_length} 字节`;
    return `${item.id}（${why}，${size}，stability=${stability}）`;
  }).join('；');
  const message = `构件 URL 现在取不到：${detail}`;
  if (allowDead) { process.stderr.write(`⚠ ${message}\n  · 已用 --allow-dead-artifact 降级；读者可能下载不到，必须写进教程限制并尽快换稳定地址\n`); return; }
  throw new Error(`${message}。读者拿不到构件就不能交付：改用带版本 tag 的发布构件（stability=tagged/stable），或用 --allow-dead-artifact 显式降级并写进教程限制`);
}

export type VerificationBundle =
  | { kind: 'repo'; tutorial: Tutorial | null; installation: Installation; repository: RepositoryRecord; plan: InstallPlan; work: string }
  | { kind: 'site'; tutorial: Tutorial | null; siteCheck: SiteCheck };
export type TutorialBundle = VerificationBundle & { tutorial: Tutorial };

/** 主体必须来自当前候选板的正式入选记录，缺失时不猜仓库。 */
export async function runSubject(ctx: RunContext): Promise<NonNullable<ToolInput['subject']>> {
  const selection = await contract<Selection>(ctx.dir, 'selection');
  if (!selection.chosen_subject) throw new Error('没有当前入选主体');
  const inputPath = at('input', ctx.contentId, 'input.json');
  if (await pathExists(inputPath)) {
    const input = await readJson<ToolInput>(inputPath);
    if (input.subject && input.subject.subject_id !== selection.chosen_subject.subject_id) throw new Error('输入主体与当前入选主体不符');
  }
  return selection.chosen_subject;
}

export async function validateVerification(ctx: RunContext): Promise<VerificationBundle> {
  const subject = await runSubject(ctx);
  if (subject.kind !== 'repo') return validateSiteVerification(ctx, subject);
  return { kind: 'repo', ...(await validateRepoVerification(ctx)) };
}

/** 只有主动生成教程预览时才要求完整教程。已有可选材料仍须校验。 */
export async function validateTutorial(ctx: RunContext): Promise<TutorialBundle> {
  const bundle = await validateVerification(ctx);
  if (!bundle.tutorial) throw new Error('教程为按需材料；预览教程前请先编写 tutorial.json');
  return { ...bundle, tutorial: bundle.tutorial };
}

/** 页面核验始终复核；按需教程存在时再核对页面覆盖、限制与排错。 */
async function validateSiteVerification(ctx: RunContext, subject: NonNullable<ToolInput['subject']>): Promise<VerificationBundle> {
  if (subject.kind === 'repo') throw new Error('仓库主体走安装链路');
  const selected = await verifySelection(ctx.abs('discovery'));
  const selection = await contract<Selection>(ctx.dir, 'selection');
  if (JSON.stringify(selected) !== JSON.stringify(selection)) throw new Error('run 选题与原始扫描不一致');
  const chosen = selection.chosen_subject;
  if (!chosen || chosen.subject_id !== subject.subject_id || chosen.kind !== subject.kind) {
    throw new Error('run 主体与入选主体不一致');
  }
  const siteCheck = await loadSiteCheck(ctx);
  if (siteCheck.subject.subject_id !== subject.subject_id || siteCheck.subject.kind !== subject.kind) {
    throw new Error('页面核验记录不是本次入选主体');
  }
  if (siteCheck.status !== 'passed') throw new Error('页面核验未通过：存在打开失败的页面');
  const tutorial = await ctx.exists('tutorial.json') ? await contract<Tutorial>(ctx.dir, 'tutorial') : null;
  if (tutorial) {
    if (tutorial.content_id !== ctx.contentId) throw new Error('教程不属于本次内容');
    const pageIds = siteCheck.pages.map((page) => page.page_id);
    if (new Set(tutorial.steps.map((step) => step.step_id)).size !== tutorial.steps.length) throw new Error('教程步骤 id 重复');
    const unknown = tutorial.steps.filter((step) => !pageIds.includes(step.step_id)).map((step) => step.step_id);
    if (unknown.length > 0) throw new Error(`教程写了本次没有打开的页面：${unknown.join(', ')}`);
    const missing = pageIds.filter((id) => !tutorial.steps.some((step) => step.step_id === id));
    if (missing.length > 0) throw new Error(`教程没有覆盖本次打开的页面：${missing.join(', ')}`);
    if (tutorial.troubleshooting.length > 0) {
      throw new Error('站点/App 核验没有命令执行记录，不能写排错条目；本次未发生报错就留空');
    }
    for (const limitation of siteCheck.limitations) {
      if (!tutorial.limitations.includes(limitation)) throw new Error(`教程限制必须逐条包含页面核验的实际限制：${limitation}`);
    }
  }
  if (await ctx.exists('facts.json')) {
    const facts = await contract<Facts>(ctx.dir, 'facts');
    if (facts.content_id !== ctx.contentId) throw new Error('视频事实不属于本次内容');
    if (facts.claims.some((claim) => claim.claim_type === 'observed_result')) {
      throw new Error('站点/App 主体没有本机安装记录，不能写实测 claim');
    }
  }
  await assertPublic(JSON.stringify({ tutorial, siteCheck }));
  return { kind: 'site', tutorial, siteCheck };
}

/** 站点/App 交付包里的依据：没有仓库与安装计划，换成页面核验记录、人工输入与视频链路的实际产物。 */
export const siteSourceFiles = (selection: Selection): string[] => [...new Set<string>([
  'selection.json',
  'tutorial.json',
  'site_check.json',
  'qa.json',
  'input/' + 'input.json',
  'facts.json',
  'script.json',
  'storyboard.json',
  'assets.json',
  'captions.json',
  'voice_index.json',
  ...(selection.candidates_hash ? ['discovery/candidates.json'] : []),
  ...(selection.screening_hash ? ['discovery/screening.json'] : []),
])];

/** 页面截图与正文按页面 id 放进 evidence/，与教程里的引用一一对应。 */
export async function copySiteEvidence(ctx: RunContext, siteCheck: SiteCheck, destination: string): Promise<void> {
  const evidenceDir = join(destination, 'evidence');
  await ensureDir(evidenceDir);
  for (const page of siteCheck.pages) {
    await cp(await inside(ctx.dir, page.text_path), join(evidenceDir, `${page.page_id}.txt`));
    await cp(await inside(ctx.dir, page.screenshot_path), join(evidenceDir, `${page.page_id}.png`));
  }
}

export function renderSiteTutorialMarkdown(tutorial: Tutorial, siteCheck: SiteCheck, video: string): string {
  const lines = [
    `# ${tutorial.title}`, '', tutorial.introduction, '',
    `> 选题：${siteCheck.subject.subject_id}`, '>',
    `> 已核验页面：${siteCheck.pages.map((page) => page.final_url).join('；')}`, '>',
    `> 主体商店/入口地址（本次未逐页打开）：${siteCheck.subject.url}`, '>',
    `> 核验时间：${siteCheck.checked_at}`, '>',
    `> 核验环境：${siteCheck.environment.engine}；${siteCheck.environment.viewport}；${siteCheck.environment.platform}`, '>',
    `> 介绍视频：../${video.split('/').at(-1)}`,
    '', '## 先准备什么', '', ...tutorial.prerequisites.map((item) => `- ${item}`),
    '', '## 跟着操作', '', '### 1. 准备工作', '', tutorial.reader_guide.preparation,
    '', '### 2. 打开官方页面', '', tutorial.reader_guide.launch,
    '', '### 3. 确认页面是否可用', '', tutorial.reader_guide.verification,
    '', '### 4. 接下来怎么使用', '', tutorial.reader_guide.next_steps,
    '', '## 本次页面核验记录', '',
    '下面的记录来自本次真实打开的页面；正文与截图各存一份，哈希写进 `site_check.json`。',
  ];
  for (const page of siteCheck.pages) {
    const step = tutorial.steps.find((item) => item.step_id === page.page_id);
    lines.push(
      '', `### ${page.page_id}`, '', step?.explanation ?? '', '',
      `地址：${page.final_url}${page.final_url !== page.url ? `（原始地址 ${page.url}）` : ''}`,
      `HTTP 状态：${page.http_status}；页面标题：${page.title || '（无标题）'}`,
      '', ...page.observations.map((item) => `- ${item}`),
      '', `![页面截图（真实渲染）](evidence/${page.page_id}.png)`, `[页面正文](evidence/${page.page_id}.txt)`,
    );
  }
  lines.push('', '## 实际报错与解决', '', '本次未发生报错（只打开公开页面，没有执行任何命令）。');
  lines.push('', '## 限制与退出方式', '', ...tutorial.limitations.map((item) => `- ${item}`), '');
  return lines.join('\n');
}

async function validateRepoVerification(ctx: RunContext): Promise<{tutorial: Tutorial | null; installation: Installation; repository: RepositoryRecord; plan: InstallPlan; work: string}> {
  const selected = await verifySelection(ctx.abs('discovery'));
  const selection = await contract<Selection>(ctx.dir,'selection');
  if (JSON.stringify(selected)!==JSON.stringify(selection) || !selection.chosen_repository) throw new Error('run 选题与原始扫描不一致');
  const {plan,repository,work} = await validateInstallPlan(ctx);
  if (repository.repository!==selection.chosen_repository) throw new Error('安装仓库不是入选仓库');
  if (await ctx.exists('translation.json') || await ctx.exists('readme/README.zh-CN.md')) {
    const expectedTranslation = await validateTranslation(ctx);
    if (await readFile(await inside(ctx.dir,'readme/README.zh-CN.md'),'utf8')!==expectedTranslation) throw new Error('生成译文与已校验 translation.json 不一致');
  }
  const installation = await contract<Installation>(ctx.dir,'installation');
  const tutorial = await ctx.exists('tutorial.json') ? await contract<Tutorial>(ctx.dir,'tutorial') : null;
  if (tutorial) {
    // documented 范围的教程仍须逐条绑定官方依据。
    const planScope = plan.verification_scope ?? 'executed';
    const tutorialScope = tutorial.verification_scope ?? 'executed';
    if (tutorialScope !== planScope) throw new Error('教程与安装计划的验证范围不一致');
    if (planScope === 'documented') {
      const sources = new Map((plan.documented_sources ?? []).map(source => [source.doc_id, source]));
      const documentedSteps = tutorial.documented_steps ?? [];
      if (documentedSteps.length === 0) throw new Error('documented 范围的教程须给出读者侧官方步骤');
      if (new Set(documentedSteps.map(step => step.step_id)).size !== documentedSteps.length) throw new Error('教程官方步骤 id 重复');
      for (const step of documentedSteps) if (!sources.has(step.doc_id)) throw new Error(`教程步骤 ${step.step_id} 引用了未登记的依据 ${step.doc_id}`);
      const unused = [...sources.keys()].filter(id => !documentedSteps.some(step => step.doc_id === id));
      if (unused.length > 0) throw new Error(`官方依据未被教程引用：${unused.join(', ')}`);
      if (!tutorial.limitations.some(item => item.includes('未在本机'))) throw new Error('documented 范围的教程必须在限制里写明未在本机验证');
    }
  }
  if (await ctx.exists('facts.json')) {
    const facts=await contract<Facts>(ctx.dir,'facts');
    if (facts.content_id!==ctx.contentId) throw new Error('视频事实不属于本次内容');
    const observed=facts.claims.filter(c=>c.claim_type==='observed_result' && c.status==='verified');
    if (observed.length) {
      const input=await readJson<ToolInput>(at('input',ctx.contentId,'input.json'));
      const path=toRelative(at(),ctx.abs('installation.json'));
      if (observed.some(c=>c.test_record_id!==installation.test_record_id) || !input.test_records?.some(r=>r.test_record_id===installation.test_record_id && r.asset_path===path)) throw new Error('视频实测 claim 没有绑定本次真实安装与 input 测试记录');
    }
  }
  await assertPublic(JSON.stringify({tutorial,installation}));
  const planCommands = planCommandsHash(plan);
  const planMatches = installation.commands_hash
    ? installation.commands_hash === planCommands
    : installation.plan_hash === await sha256File(ctx.abs('install_plan.json'));
  if (installation.content_id!==ctx.contentId || (tutorial && tutorial.content_id!==ctx.contentId) || installation.commit!==repository.commit ||
      !planMatches || installation.status!=='passed' || installation.attempts.length!==plan.steps.length) throw new Error('安装未通过或计划/项目已变动');
  for (let i=0;i<plan.steps.length;i++) {
    const step=plan.steps[i]!, a=installation.attempts[i]!;
    if (a.step_id!==step.id || a.kind!==step.kind || a.command!==step.executable || a.cwd!==step.cwd || JSON.stringify(a.args)!==JSON.stringify(step.args) || a.timed_out) throw new Error('安装记录与审阅计划不符');
    const log = await inside(ctx.dir,a.log_path), screenshot = await inside(ctx.dir,a.screenshot_path);
    if (await sha256File(log)!==a.log_sha256 || await sha256File(screenshot)!==a.screenshot_sha256) throw new Error('安装日志/截图哈希不符');
    const bytes = await readFile(screenshot);
    if (!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('安装截图不是 PNG');
    const logText = await readFile(log,'utf8'); await assertPublic(logText);
    const prefix=`真实命令输出记录（非终端原屏截图）\n${JSON.stringify({step:step.id,command:step.executable,args:step.args,cwd:await inside(work,step.cwd),exit_code:a.exit_code,timed_out:a.timed_out})}\n--- OUTPUT ---\n`;
    if (!logText.startsWith(prefix)) throw new Error('日志元数据与真实执行索引不一致');
    const matched = a.exit_code===step.expected_exit && logText.slice(prefix.length).includes(step.expected_output);
    if (a.matched!==matched) throw new Error('安装匹配结论不自洽');
    if ((a.exit_code!==0 || !matched) && !plan.steps.some(s=>s.resolves.includes(a.step_id) && installation.attempts.some(b=>b.step_id===s.id && b.matched && b.exit_code===0))) throw new Error('存在未解决安装错误');
    if ((step.kind==='one_click'||step.kind==='verify') && (!matched || a.exit_code!==0)) throw new Error('一键启动/功能验证失败');
  }
  const stepIds=plan.steps.map(s=>s.id);
  if (tutorial && (tutorial.steps.length!==plan.steps.length || new Set(tutorial.steps.map(s=>s.step_id)).size!==plan.steps.length || tutorial.steps.some(s=>!stepIds.includes(s.step_id)))) throw new Error('教程须覆盖全部实际命令且无额外虚构步骤');
  const retryHistory = installation.retry?.history ?? [];
  if (installation.retry && installation.retry.history_complete !== true) throw new Error('重试历史不完整，无法确认实际错误；保留现场并人工核验旧日志');
  if (new Set(retryHistory.map(a => a.log_path)).size !== retryHistory.length ||
      retryHistory.some(a => a.exit_code === 0 && a.matched)) throw new Error('重试历史含重复或非失败记录');
  for (const a of retryHistory) {
    const log = await inside(ctx.dir,a.log_path), screenshot = await inside(ctx.dir,a.screenshot_path);
    if (await sha256File(log)!==a.log_sha256 || await sha256File(screenshot)!==a.screenshot_sha256) throw new Error('重试日志/截图哈希不符');
    const bytes = await readFile(screenshot);
    if (!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('重试截图不是 PNG');
    const logText = await readFile(log,'utf8'); await assertPublic(logText);
    const prefix=`真实命令输出记录（非终端原屏截图）\n${JSON.stringify({step:a.step_id,command:a.command,args:a.args,cwd:await inside(work,a.cwd),exit_code:a.exit_code,timed_out:a.timed_out})}\n--- OUTPUT ---\n`;
    if (!logText.startsWith(prefix)) throw new Error('重试日志元数据与记录不一致');
  }
  if (tutorial) {
    const failures=installation.attempts.filter(a=>a.exit_code!==0 || !a.matched);
    const issues = tutorial.troubleshooting;
    const issueKeys = issues.map(t => t.failed_log_path ?? `current:${t.failed_step_id}`);
    if (new Set(issueKeys).size!==issueKeys.length || issues.length!==failures.length+retryHistory.length) throw new Error('排错条目必须与实际失败一一对应；无报错写无报错');
    for (const issue of issues) {
      const historical = issue.failed_log_path ? retryHistory.find(a => a.log_path === issue.failed_log_path && a.step_id === issue.failed_step_id) : undefined;
      const current = !issue.failed_log_path && failures.some(a => a.step_id === issue.failed_step_id);
      const fixed = issue.fix_step_ids.every(id => installation.attempts.some(a => a.step_id===id && a.matched && a.exit_code===0) &&
        ((historical && id === issue.failed_step_id) || plan.steps.some(s=>s.id===id && s.resolves.includes(issue.failed_step_id))));
      if ((!historical && !current) || !fixed) throw new Error('排错解决步骤没有通过的执行记录');
    }
    if (!tutorial.inherit_plan_notes && (!plan.prerequisites.every(s=>tutorial.prerequisites.includes(s)) || !plan.limitations.every(s=>tutorial.limitations.includes(s)))) throw new Error('教程遗漏安装计划的前提/限制（或在 tutorial.json 里设 inherit_plan_notes=true 让教程自动继承）');
    const tutorialProblems = checkTutorialText(tutorial, plan, installation).filter(finding => finding.status === 'blocked' || finding.status === 'fail');
    if (tutorialProblems.length > 0) throw new Error(`教程文本不合格：${tutorialProblems.map(finding => `${finding.code} ${finding.actual}`).join('；')}`);
  }
  // 实际跑过的启动器不能安装后换脚本。
  if (await sha256File(await inside(work,plan.one_click.path))!==plan.one_click.sha256) throw new Error('一键脚本在验证后发生变动');
  return {tutorial,installation,repository,plan,work};
}

const uniqueNotes = (items: string[]): string[] => [...new Set(items)];

/** 教程可以直接继承计划里的前提与限制，避免两处抄写后不同步。 */
export const tutorialNotes = (tutorial: Tutorial, plan: InstallPlan): { prerequisites: string[]; limitations: string[] } => {
  if (!tutorial.inherit_plan_notes) return { prerequisites: tutorial.prerequisites, limitations: tutorial.limitations };
  return {
    prerequisites: uniqueNotes([...plan.prerequisites, ...tutorial.prerequisites]),
    limitations: uniqueNotes([...plan.limitations, ...tutorial.limitations]),
  };
};

export function renderTutorialMarkdown(tutorial: Tutorial, installation: Installation, repository: RepositoryRecord, plan: InstallPlan, video: string, includeTranslation = true): string {
  const notes = tutorialNotes(tutorial, plan);
  const lines=[`# ${tutorial.title}`,'',tutorial.introduction,'',
    `> 仓库：https://github.com/${repository.repository}`,'>',`> 固定提交：${repository.commit}`,'>',
    `> 测试时间：${installation.finished_at}`,'>',
    `> 测试环境：${JSON.stringify(installation.environment)}`,'>',
    `> 介绍视频：../${video.split('/').at(-1)}`,
    '','## 先准备什么','',...notes.prerequisites.map(s=>`- ${s}`),
    '','## 跟着操作','','### 1. 准备工作','',tutorial.reader_guide.preparation,
    '','### 2. 运行一键脚本','',`交付脚本：\`launcher/${plan.one_click.path.split('/').at(-1)}\`。`,'',tutorial.reader_guide.launch,
    '','### 3. 确认是否成功','',tutorial.reader_guide.verification,
    '','### 4. 接下来怎么使用或退出','',tutorial.reader_guide.next_steps,
    ...(includeTranslation ? ['', '## README 中文译文', '', '[查看完整中文译文](../readme/README.zh-CN.md)'] : []),
    '','## 本次验证记录','','以下记录使用测试机路径；读者操作见“跟着操作”。'];
  for (const section of tutorial.steps) {
    const step=plan.steps.find(s=>s.id===section.step_id)!;
    const a=installation.attempts.find(a=>a.step_id===step.id)!;
    lines.push('',`### ${step.id}`,'',section.explanation,'',`工作目录（相对独立工作区）：\`${step.cwd}\``,'','```json',JSON.stringify({executable:step.executable,args:step.args},null,2),'```','',`退出码：${a.exit_code}；预期输出片段：${step.expected_output}`,'',`![真实命令输出记录（非终端原屏）](evidence/${step.id}.png)`,`[完整命令输出](evidence/${step.id}.txt)`);
  }
  lines.push('','## 实际报错与解决','');
  if (!tutorial.troubleshooting.length) lines.push('本次安装未发生报错。');
  for (const issue of tutorial.troubleshooting) {
    lines.push(`### ${issue.failed_step_id}`,'',`原因判断：${issue.cause}`,`解决步骤：${issue.fix_step_ids.join(' → ')}`,`复验结果：${issue.resolution}`,'');
    if (issue.failed_log_path) {
      const index = (installation.retry?.history ?? []).findIndex(a => a.log_path === issue.failed_log_path);
      if (index < 0) throw new Error('排错条目缺少重试历史');
      const name = `retry-${index + 1}`;
      lines.push(`![失败步骤输出记录（非终端原屏）](evidence/${name}.png)`,`[完整失败输出](evidence/${name}.txt)`,'');
    }
  }
  // documented 范围的读者侧步骤放在本机执行记录之后：两段不混在一起，也不把官方说明写成自测结果。
  if (plan.verification_scope === 'documented') {
    const sources = new Map((plan.documented_sources ?? []).map(source => [source.doc_id, source]));
    lines.push('','## 读者侧步骤（依据官方说明，未在本机验证）','',
      '这一步需要本机没有的设备或系统，本次没有执行；下面的步骤逐条对应当前仓库提交上的官方资料，不是本次自测结果。');
    for (const step of tutorial.documented_steps ?? []) {
      const source = sources.get(step.doc_id);
      if (!source) continue;
      const quote = source.excerpt.split('\n').map((line) => (line.startsWith('>') ? line : `> ${line}`)).join('\n');
      lines.push('', `### ${step.step_id}`, '', step.explanation, '', `官方依据：${source.url}（获取于 ${source.retrieved_at}）`, '', quote);
    }
  }
  lines.push('','## 限制与退出方式','',...notes.limitations.map(s=>`- ${s}`),'');
  return lines.join('\n');
}

async function validateVideoQa(ctx: RunContext): Promise<void> {
  await verifyProductionMedia(ctx);
  if (!await renderIsCurrent(ctx)) throw new Error('渲染或模板已过期，请重新 render');
  const qa = await contract<Qa>(ctx.dir, 'qa');
  if (qa.content_id !== ctx.contentId || qa.summary.total !== qa.assertions.length ||
      qa.assertions.some(a => (a.severity ?? 'blocker') === 'blocker' && a.status !== 'pass' && a.status !== 'skipped') ||
      qa.summary.overall !== 'pass' || !qa.hash_bindings || !bindingsEqual(qa.hash_bindings, await computeBindings(ctx))) {
    throw new Error('视频 QA 未通过或生产依据哈希已变化');
  }
}

/**
 * 把本次安装的真实证据（各步骤日志与截图，以及重试历史）复制到目标目录的 evidence/ 里。
 * 教程 Markdown 用 `evidence/<步骤>.png` 引用它们，PDF 渲染器按同一个目录读图；
 * 交付组包和交付预演必须走同一个函数，否则预演出来的 PDF 会因为缺图直接报 ENOENT。
 */
export async function copyInstallationEvidence(ctx: RunContext, installation: Installation, destination: string): Promise<void> {
  const evidenceDir = join(destination, 'evidence');
  await ensureDir(evidenceDir);
  for (const attempt of installation.attempts) {
    await cp(await inside(ctx.dir, attempt.log_path), join(evidenceDir, `${attempt.step_id}.txt`));
    await cp(await inside(ctx.dir, attempt.screenshot_path), join(evidenceDir, `${attempt.step_id}.png`));
  }
  for (const [index, attempt] of (installation.retry?.history ?? []).entries()) {
    await cp(await inside(ctx.dir, attempt.log_path), join(evidenceDir, `retry-${index + 1}.txt`));
    await cp(await inside(ctx.dir, attempt.screenshot_path), join(evidenceDir, `retry-${index + 1}.png`));
  }
}

/**
 * 内部预览：核对真实核验资料，PDF 按需生成；预览随成功交付清理。
 * 交付是不可覆盖的，改一个字就只能新建 run；先把渲染结果读一遍，比事后返工便宜得多。
 */
export async function previewDelivery(ctx: RunContext, options: { pdf?: boolean } = {}): Promise<{ markdownPath: string; pdfPath: string | null }> {
  const bundle = await validateTutorial(ctx);
  await validateVideoQa(ctx);
  const video = ctx.deliverableVideo();
  const markdown = bundle.kind === 'repo'
    ? renderTutorialMarkdown(bundle.tutorial, bundle.installation, bundle.repository, bundle.plan, video, await ctx.exists('readme/README.zh-CN.md'))
    : renderSiteTutorialMarkdown(bundle.tutorial, bundle.siteCheck, video);
  await assertPublic(markdown);
  const dir = ctx.abs('delivery-preview');
  await rm(dir, { recursive: true, force: true });
  await ensureDir(dir);
  const markdownPath = join(dir, '小白一键部署.md');
  await writeText(markdownPath, markdown);
  let pdfPath: string | null = null;
  if (options.pdf) {
    // PDF 里的证据图与交付包同源：预演也先按同一个函数把图片放好。
    if (bundle.kind === 'repo') await copyInstallationEvidence(ctx, bundle.installation, dir);
    else await copySiteEvidence(ctx, bundle.siteCheck, dir);
    pdfPath = join(dir, '小白一键部署.pdf');
    await renderTutorialPdf(ctx, markdown, dir, pdfPath);
  }
  return { markdownPath: toRelative(at(), markdownPath), pdfPath: pdfPath ? toRelative(at(), pdfPath) : null };
}

export interface DeliveryOptions {
  /** 构件 URL 回源失败时是否降级为警告（默认阻断：读者拿不到构件就不该交付）。 */
  allowDeadArtifact?: boolean;
}

/** 只有最终视频和两份标题进入 output；事实、安装和 QA 仍须完整通过。 */
async function finalSourceHashes(ctx: RunContext, bundle: VerificationBundle): Promise<Record<string, string>> {
  const selection = await contract<Selection>(ctx.dir, 'selection');
  const paths = bundle.kind === 'repo' ? sourceFiles(selection, bundle.plan) : siteSourceFiles(selection);
  const hashes: Record<string, string> = {};
  for (const path of paths) {
    if (['translation.json', 'tutorial.json'].includes(path) && !await ctx.exists(path)) continue;
    hashes[path] = path === 'qa.json' ? await stableJsonDigest(ctx.abs(path)) : await sha256File(ctx.abs(path));
  }
  return hashes;
}

export async function deliveryStage(ctx: RunContext, _options: DeliveryOptions = {}): Promise<string> {
  if (ctx.contentId.startsWith('selftest')) throw new Error('夹具不能交付');
  const { FINAL_FOOTER, titleDirectory, verifyFinalDelivery } = await import('../lib/final-delivery.ts');
  const destination = titleDirectory(ctx.deliverableVideo());
  // rename 后进程中断也能复核并继续清理，不覆盖最终文件。
  if (await pathExists(at(destination))) { await checkDelivery(ctx); return destination; }
  return ctx.runStage({ name: 'delivery', executor: 'src/stages/delivery.ts', executorVersion: '2.0.0',
    inputs: ['qa.json', 'tutorial.json', 'installation.json', 'site_check.json', 'selection.json', 'script.json'] }, async () => {
    const bundle = await validateVerification(ctx);
    await validateVideoQa(ctx);
    const script = await contract<Script>(ctx.dir, 'script');
    const selection = await contract<Selection>(ctx.dir, 'selection');
    const subjectId = (await runSubject(ctx))?.subject_id ?? selection.chosen_repository;
    if (!subjectId) throw new Error('交付缺少选题主体');
    const { planCleanup } = await import('./cleanup.ts');
    const cleanup = await planCleanup(ctx);
    const staging = ctx.abs('delivery-staging');
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging);
    const hashes: Record<string, string> = { [ctx.deliverableVideo()]: await sha256File(at(ctx.deliverableVideo())) };
    for (const platform of TITLE_PLATFORMS) {
      const text = renderTitleFile(platform, script);
      await assertPublic(text);
      await writeText(join(staging, platform.file), text);
      hashes[`${destination}/${platform.file}`] = sha256Text(text);
    }
    const record: import('../lib/final-delivery.ts').FinalDelivery = {
      schema_version: '2.0.0', verification: 'production', content_id: ctx.contentId, run_id: ctx.runId, subject_id: subjectId,
      generated_at: new Date().toISOString(), status: 'passed', artifacts: hashes,
      qa_hash: await stableJsonDigest(ctx.abs('qa.json')),
      sources_hash: sha256Text(JSON.stringify(await finalSourceHashes(ctx, bundle))), cleanup: cleanup.entries,
    };
    await assertContract('final_delivery', record);
    const titlePath = join(staging, TITLE_FILES[0]);
    await writeText(titlePath, (await readFile(titlePath, 'utf8')) + FINAL_FOOTER + JSON.stringify(record) + '\n');
    await ensureDir(dirname(at(destination)));
    if (await pathExists(at(destination))) throw new Error('交付目标已存在，拒绝覆盖');
    await rename(staging, at(destination));
    await verifyFinalDelivery(destination);
    await ctx.writeJson('final_delivery.json', record);
    ctx.noteOutputs(['final_delivery.json', destination]);
    return destination;
  });
}

export async function checkDelivery(ctx: RunContext, _options: DeliveryOptions = {}): Promise<void> {
  const { titleDirectory, verifyFinalDelivery } = await import('../lib/final-delivery.ts');
  const record = await verifyFinalDelivery(titleDirectory(ctx.deliverableVideo()));
  if (record.content_id !== ctx.contentId || record.run_id !== ctx.runId) throw new Error('交付记录不属于当前 run');
  const bundle = await validateVerification(ctx);
  await validateVideoQa(ctx);
  if (record.qa_hash !== await stableJsonDigest(ctx.abs('qa.json')) || record.sources_hash !== sha256Text(JSON.stringify(await finalSourceHashes(ctx, bundle)))) throw new Error('交付依据已变化');
  const script = await contract<Script>(ctx.dir, 'script');
  for (const platform of TITLE_PLATFORMS) {
    const expected = renderTitleFile(platform, script);
    if (record.artifacts[`${titleDirectory(ctx.deliverableVideo())}/${platform.file}`] !== sha256Text(expected)) throw new Error('标题与批准脚本不一致');
  }
}
