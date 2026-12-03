/** 固定提交 → README 原文 → 分段中文翻译 → 审阅计划 → 真实安装与输出截图。 */
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { arch, platform, release } from 'node:os';
import { at, ensureDir, pathExists, readJson, toRelative, writeJson, writeText } from '../lib/fsx.ts';
import { manifestHash, sha256File, sha256Text } from '../lib/hash.ts';
import { loadPipelineConfig } from '../lib/config.ts';
import { launchChromium } from '../lib/browser.ts';
import { assertContract, assertPublic, contract, escapeHtml, inside } from '../lib/workflow-io.ts';
import { assertDeploymentExecutable, execute, findGit } from '../lib/deployment-process.ts';
import { sharedHome, scratchRoot, scratchEnv } from '../lib/scratch.ts';
import type { InstallPlan, Installation, RepositoryRecord, Selection, Translation } from '../lib/workflow.ts';
import { copyDiscovery } from './discovery.ts';
import type { RunContext } from '../lib/run.ts';

export async function checkoutRepository(work: string, url: string, commit: string, home: string, temp?: string): Promise<void> {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('必须固定完整 40 位提交，不接受分支/latest');
  const git = findGit();
  const gitRun = async (args: string[], attempts = 1): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      const result = await execute(git,['-c','credential.helper=','-c','core.hooksPath=/dev/null',...args],work,180000,{home,temp});
      if (result.code === 0) return;
      if (attempt >= attempts) throw new Error(`Git 获取固定提交失败（exit=${result.code}），未将输出写入公开产物`);
      // 受限网络下代理会中途断开；已取到的包会在下一次尝试里继续，所以只重试联网步骤。
      await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
    }
  };
  await gitRun(['init','repo']);
  await gitRun(['-C','repo','remote','add','origin',url]);
  // 不用 --filter=blob:none：那种稀疏获取会在 checkout 时按对象再向服务器取 blob，
  // 受限网络下这些逐对象请求会失败（本机实测 Promisor 取 blob 直接断开，
  // 而整包按提交获取稳定）。整包获取后 checkout 不再联网。
  await gitRun(['-C','repo','fetch','--depth=1','origin',commit], 3);
  await gitRun(['-C','repo','checkout','--detach',commit], 3);
}

/** README 默认取仓库根目录；显式指定（人工核验过的路径）时只接受仓库内相对 Markdown 路径，不自动猜文件。 */
export function pickReadme(files: string[], requested?: string): string {
  if (requested !== undefined) {
    // 逐段校验：拒绝空段、`.`、`..`、反斜杠与绝对路径段，只接受仓库内相对 Markdown 文件。
    if (!/\.md$/i.test(requested) || requested.split('/').some(segment => !/^[A-Za-z0-9_.-]+$/.test(segment) || segment === '.' || segment === '..')) throw new Error('--readme 必须是仓库内相对 Markdown 路径');
    return requested;
  }
  const found = files.find(f => /^readme\.md$/i.test(f));
  if (!found) throw new Error('项目根没有 README.md；请人工核验，不猜测文件');
  return found;
}

/** README 链接要保留子目录层级：整段 encodeURIComponent 会把 docs/README.md 变成不存在的 docs%2FREADME.md。 */
export const readmeUrl = (repository: string, commit: string, readme: string): string =>
  `https://github.com/${repository}/blob/${commit}/${readme.split('/').map(encodeURIComponent).join('/')}`;

export async function repositoryStage(ctx: RunContext, commit: string, options: { retry?: boolean; readme?: string } = {}): Promise<void> {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('必须固定完整 40 位提交，不接受分支/latest');
  // README 位置在克隆前就做格式预检，不浪费一次源码获取。
  if (options.readme !== undefined) pickReadme([], options.readme);
  const selection = await contract<Selection>(ctx.dir,'selection');
  if (!selection.chosen_repository) throw new Error('没有入选项目');
  const { verifySelection } = await import('./discovery.ts');
  await verifySelection(ctx.abs('discovery'));
  const workspace = `workspaces/${ctx.contentId}/${ctx.runId}`;
  const work = at(workspace);
  if (await ctx.exists('repository.json')) throw new Error('本 run 已固定提交；要换提交请新建 run，不覆盖已记录的证据');
  // 上次获取中断留下的 repo/ 可以只清掉重取；同一 run 里其它现场（安装目录等）不动。
  if (await pathExists(join(work,'repo'))) {
    if (!options.retry) throw new Error('工作区已存在；新建 run，不覆盖安装现场（要在这个 run 重取源码加 --retry）');
    await rm(join(work,'repo'),{recursive:true,force:true});
  }
  await ctx.runStage({name:'repository',executor:'src/stages/deployment.ts',executorVersion:'1.0.0',inputs:['selection.json']},async () => {
    await ensureDir(work);
    const repository = selection.chosen_repository!;
    await checkoutRepository(work,`https://github.com/${repository}.git`,commit,sharedHome(),scratchEnv(scratchRoot(ctx.contentId,ctx.runId)).TEMP);
    const repo = join(work,'repo');
    const files = await readdir(repo);
    const readme = pickReadme(files, options.readme);
    const source = await inside(repo,readme);
    const original = await readFile(source,'utf8');
    await assertPublic(original);
    await writeText(ctx.abs('readme/original.md'),original);
    const record: RepositoryRecord = {schema_version:'1.0.0',content_id:ctx.contentId,repository,commit,workspace,
      readme_path:`repo/${readme}`,readme_sha256:await sha256File(source),
      readme_url:readmeUrl(repository,commit,readme),captured_at:new Date().toISOString()};
    await assertContract('repository',record);
    await ctx.writeJson('repository.json',record);
    ctx.noteOutputs(['repository.json','readme/original.md']);
  });
}

export async function validateTranslation(ctx: RunContext): Promise<string> {
  const repository = await contract<RepositoryRecord>(ctx.dir,'repository');
  const translation = await contract<Translation>(ctx.dir,'translation');
  const original = await readFile(await inside(ctx.dir,'readme/original.md'),'utf8');
  if (translation.content_id !== ctx.contentId || translation.source_sha256 !== repository.readme_sha256 || sha256Text(original) !== repository.readme_sha256) throw new Error('README/翻译未绑定相同原文');
  // 原文按段连续完整覆盖，杜绝只翻译摘要却声称翻译整个 README。
  if (translation.sections.map(s => s.source).join('') !== original) throw new Error('翻译 sections.source 必须逐字完整覆盖 README（含空白）');
  for (const section of translation.sections) {
    if (!/[\u3400-\u9fff]/u.test(section.zh)) throw new Error('译文缺少中文');
    const code = [...section.source.matchAll(/```[^\n]*\n[\s\S]*?```/g)].map(m=>m[0]);
    if (code.some(block => !section.zh.includes(block))) throw new Error('译文必须原样保留命令代码块');
  }
  const translated = translation.sections.map(s=>s.zh).join('\n\n');
  for (const block of original.matchAll(/```[^\n]*\n[\s\S]*?```/g)) if (!translated.includes(block[0])) throw new Error('译文缺失完整原始代码块');
  for (const link of original.matchAll(/\]\(([^)]+)\)/g)) if (!translated.includes(`](${link[1]})`)) throw new Error('译文必须保留 README 原始链接');
  const text = `# README 中文译文\n\n> 原文：[${repository.repository}](${repository.readme_url}) · 提交 ${repository.commit}\n> 原文声明不等于本地验证；以下为中文译文。\n\n${translation.sections.map(s=>s.zh).join('\n\n')}\n`;
  await assertPublic(text);
  return text;
}

export async function translationStage(ctx: RunContext): Promise<void> {
  await writeText(ctx.abs('readme/README.zh-CN.md'),await validateTranslation(ctx));
}

/** 批准与执行绑定的是「会被执行的命令」：步骤、args、cwd、一键脚本哈希。
 *  前提、限制、风险说明这类散文改一次不该让人重装一遍，所以单独算哈希。 */
export const planCommandsHash = (plan: InstallPlan): string => manifestHash({
  steps: plan.steps.map(step => ({ id: step.id, kind: step.kind, executable: step.executable, args: step.args, cwd: step.cwd, timeout_ms: step.timeout_ms, expected_exit: step.expected_exit, expected_output: step.expected_output, resolves: step.resolves })),
  one_click: { path: plan.one_click.path, sha256: plan.one_click.sha256, step_id: plan.one_click.step_id },
  artifacts: plan.artifacts ?? [],
});


/** 本次运行的构件缓存：按哈希寻址供重试复用，交付后随 scratch 删除。 */
export const artifactCacheDir = (ctx: RunContext): string => join(scratchRoot(ctx.contentId, ctx.runId), 'artifact-cache');

const fileMatches = async (path: string, artifact: { sha256: string; bytes: number }): Promise<boolean> => {
  try {
    const info = await stat(path);
    if (info.size !== artifact.bytes) return false;
    return (await sha256File(path)) === artifact.sha256;
  } catch {
    return false;
  }
};

const downloadArtifact = async (
  fetchImpl: typeof fetch,
  artifact: { id: string; url: string; sha256: string; bytes: number },
  destination: string,
  timeoutMs: number,
): Promise<void> => {
  await ensureDir(dirname(destination));
  const partial = `${destination}.partial`;
  let partialSize = 0;
  const refreshPartial = async (): Promise<void> => {
    partialSize = (await stat(partial).catch(() => ({ size: 0 }))).size;
    if (partialSize > artifact.bytes) { await rm(partial, { force: true }); partialSize = 0; }
  };
  const finishIfComplete = async (): Promise<boolean> => {
    if (partialSize !== artifact.bytes) return false;
    const hash = await sha256File(partial);
    if (hash !== artifact.sha256) {
      await rm(partial, { force: true });
      throw new Error(`构件哈希不符（${artifact.id}）：实际 ${hash}`);
    }
    await rename(partial, destination);
    return true;
  };
  await refreshPartial();
  if (await finishIfComplete()) return;
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const headers: Record<string, string> = partialSize > 0 ? { range: `bytes=${partialSize}-` } : {};
      const response = await fetchImpl(artifact.url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (response.status !== 200 && response.status !== 206) throw new Error(`不支持的下载状态 HTTP ${response.status}`);
      if (response.status === 206) {
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
        if (!range || Number(range[1]) !== partialSize || Number(range[3]) !== artifact.bytes ||
            Number(range[2]) < partialSize || Number(range[2]) >= artifact.bytes) {
          await response.body?.cancel();
          throw new Error('续传响应的 Content-Range 不匹配');
        }
      }
      if (!response.body) throw new Error('下载响应没有正文');
      const file = await open(partial, response.status === 206 ? 'a' : 'w');
      if (response.status === 200) partialSize = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (partialSize + value.byteLength > artifact.bytes) throw new Error('下载内容超过声明大小');
          await file.writeFile(value);
          partialSize += value.byteLength;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        await file.close();
      }
      if (await finishIfComplete()) return;
      lastError = `文件不完整：${partialSize}/${artifact.bytes} 字节`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (lastError.startsWith('构件哈希不符')) throw error;
      await refreshPartial();
      if (await finishIfComplete()) return;
    }
  }
  throw new Error(`构件下载失败（${artifact.id}）：${lastError || `${partialSize}/${artifact.bytes} 字节`}`);
};

/**
 * 按哈希预取计划声明的构件到本次 run 的 ARTIFACT_DIR，缓存仅供本次运行重试复用。
 * 缓存只是省流量：每个文件都按计划里的 SHA-256 校验，内容与重新下载一致。
 */
export async function ensureArtifacts(
  ctx: RunContext,
  artifacts: NonNullable<InstallPlan['artifacts']>,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; cacheDir?: string } = {},
): Promise<{ dir: string; paths: Record<string, string> }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 900000;
  const cacheDir = options.cacheDir ?? artifactCacheDir(ctx);
  const dir = join(scratchRoot(ctx.contentId, ctx.runId), 'artifacts');
  await ensureDir(dir);
  const paths: Record<string, string> = {};
  for (const artifact of artifacts) {
    const cached = join(cacheDir, artifact.sha256, artifact.id);
    const target = join(dir, artifact.id);
    if (!(await fileMatches(cached, artifact))) {
      await rm(cached, { force: true });
      await downloadArtifact(fetchImpl, artifact, cached, timeoutMs);
    }
    await copyFile(cached, target);
    paths[artifact.id] = target;
  }
  return { dir, paths };
}

/** 安装计划的全部静态问题；lint 与真正执行用的是同一份规则。 */
export async function planProblems(ctx: RunContext, plan: InstallPlan, repository: RepositoryRecord, work: string): Promise<string[]> {
  const problems: string[] = [];
  const check = async (run: () => Promise<void> | void): Promise<void> => {
    try { await run(); } catch (error) { problems.push((error as Error).message); }
  };
  await check(async () => { await assertPublic(JSON.stringify(plan)); });
  await check(() => {
    if (plan.content_id !== ctx.contentId || repository.content_id !== ctx.contentId || plan.commit !== repository.commit) {
      throw new Error('安装计划与项目/提交不一致');
    }
  });
  await check(() => {
    if (repository.workspace !== `workspaces/${ctx.contentId}/${ctx.runId}`) throw new Error('工作区不属于当前 run');
  });
  await check(async () => {
    if (await sha256File(await inside(work, repository.readme_path)) !== repository.readme_sha256) throw new Error('工作区 README 已变动');
  });
  await check(() => {
    const artifacts = plan.artifacts ?? [];
    const seen = new Set<string>();
    for (const artifact of artifacts) {
      if (seen.has(artifact.id)) throw new Error(`构件 id 重复：${artifact.id}`);
      seen.add(artifact.id);
      if (!/^https:\/\//.test(artifact.url)) throw new Error(`构件 ${artifact.id}：url 必须是 https://`);
      if (!/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new Error(`构件 ${artifact.id}：sha256 必须是 64 位小写十六进制`);
      if (!Number.isInteger(artifact.bytes) || artifact.bytes < 1) throw new Error(`构件 ${artifact.id}：bytes 必须是正整数`);
    }
  });
  const ids = plan.steps.map(s => s.id);
  await check(() => {
    const documented = plan.verification_scope === 'documented';
    if (!documented && (plan.documented_sources ?? []).length > 0) throw new Error('非 documented 范围不应声明官方依据');
    if (documented && !plan.limitations.some(item => item.includes('未在本机'))) throw new Error('documented 范围必须在 limitations 里写明未在本机验证');
  });
  // documented 范围下未执行的步骤只靠这些官方依据，逐条校哈希与摘录，避免把官方说明写成自测结果。
  await check(async () => {
    const seen = new Set<string>();
    for (const source of plan.documented_sources ?? []) {
      if (seen.has(source.doc_id)) throw new Error(`官方依据 id 重复：${source.doc_id}`);
      seen.add(source.doc_id);
      if (!/^https?:\/\//.test(source.url)) throw new Error(`官方依据 ${source.doc_id}：url 必须是 http(s)://`);
      if (!/^[a-f0-9]{64}$/.test(source.sha256)) throw new Error(`官方依据 ${source.doc_id}：sha256 必须是 64 位小写十六进制`);
      if (!Number.isFinite(Date.parse(source.retrieved_at))) throw new Error(`官方依据 ${source.doc_id}：获取时间无效`);
      const path = await inside(ctx.dir, source.path);
      if (await sha256File(path) !== source.sha256) throw new Error(`官方依据 ${source.doc_id} 哈希不符`);
      const text = await readFile(path, 'utf8');
      await assertPublic(text);
      if (!text.includes(source.excerpt)) throw new Error(`官方依据 ${source.doc_id} 摘录不在原文中`);
    }
  });
  await check(() => {
    if (new Set(ids).size !== ids.length || plan.steps.filter(s => s.kind === 'one_click').length !== 1 ||
        !plan.steps.some(s => s.kind === 'install') || !plan.steps.some(s => s.kind === 'verify')) {
      throw new Error('计划必须含唯一步骤 id、安装与功能验证');
    }
  });
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i]!;
    await check(() => {
      if (!isAbsolute(step.executable) || /\.(?:cmd|bat)$/i.test(step.executable)) {
        throw new Error(`步骤 ${step.id}：提供真实 exe 绝对路径；npm.cmd 请改为 node.exe + npm-cli.js，不启用 shell`);
      }
    });
    await check(() => {
      // 执行时同样的白名单；提前跑一遍，免得计划里的大小写/路径问题等到真跑才发现。
      assertDeploymentExecutable(step.executable, join(work, step.cwd === '.' ? '' : step.cwd));
    });
    await check(async () => {
      let cwd: string;
      try {
        cwd = await inside(work, step.cwd);
      } catch {
        throw new Error(`步骤 ${step.id}：cwd 必须是工作区内的具体子目录（现在是 ${JSON.stringify(step.cwd)}）`);
      }
      if (cwd === work) throw new Error(`步骤 ${step.id}：cwd 不能是工作区根目录，必须写具体子目录`);
    });
    await check(() => {
      if (step.timeout_ms < 1000) throw new Error(`步骤 ${step.id}：timeout_ms 至少 1000`);
    });
    await check(() => {
      if (step.resolves.some(id => !ids.slice(0, i).includes(id))) throw new Error(`步骤 ${step.id}：fix.resolves 只能引用更早步骤`);
    });
  }
  const one = plan.steps.find(s => s.id === plan.one_click.step_id);
  let launcher: string | null = null;
  await check(async () => {
    if (!/\.(?:ps1|sh|py|mjs|cjs|js)$/i.test(plan.one_click.path)) throw new Error('一键交付必须是可审阅的文本脚本');
    launcher = await inside(work, plan.one_click.path);
    await assertPublic(await readFile(launcher, 'utf8'));
    if (await sha256File(launcher) !== plan.one_click.sha256 || one?.kind !== 'one_click' || one.expected_exit !== 0) {
      throw new Error('一键脚本哈希/验证步骤无效');
    }
  });
  await check(async () => {
    if (!one) throw new Error('one_click.step_id 指向的步骤不存在');
    const cwd = await inside(work, one.cwd);
    const referenced = one.args.some(a => relative(resolve(cwd, a), launcher ?? '') === '');
    if (!referenced && relative(one.executable, launcher ?? '') !== '') throw new Error('one_click 步骤没有执行交付脚本');
    const oneIndex = plan.steps.indexOf(one);
    if (!plan.steps.slice(oneIndex + 1).some(s => s.kind === 'verify' && s.expected_exit === 0)) {
      throw new Error('一键脚本执行后还须实际功能验证');
    }
  });
  return problems;
}

export async function validateInstallPlan(ctx: RunContext): Promise<{plan: InstallPlan; repository: RepositoryRecord; work: string}> {
  const repository = await contract<RepositoryRecord>(ctx.dir,'repository');
  const plan = await contract<InstallPlan>(ctx.dir,'install_plan');
  const expectedWork = `workspaces/${ctx.contentId}/${ctx.runId}`;
  const work = await inside(at(),expectedWork);
  const problems = await planProblems(ctx, plan, repository, work);
  if (problems.length > 0) throw new Error(problems.join('；'));
  return {plan,repository,work};
}

/** 计划体检：只读，不执行任何步骤；把所有问题一次列出来，避免一个个撞。 */
export async function lintInstallPlan(ctx: RunContext): Promise<{ problems: string[]; work: string }> {
  const repository = await contract<RepositoryRecord>(ctx.dir,'repository');
  const plan = await contract<InstallPlan>(ctx.dir,'install_plan');
  const work = await inside(at(),`workspaces/${ctx.contentId}/${ctx.runId}`);
  return { problems: await planProblems(ctx, plan, repository, work), work };
}

/** 浏览器截图只展示真实命令输出，明确标为“输出记录截图”，不伪造终端或应用 UI。 */
async function outputScreenshot(html: string, path: string, scratch: string): Promise<void> {
  const config = await loadPipelineConfig();
  const browser = await launchChromium(config.capture, scratch);
  try {
    const page = await browser.newPage({viewport:{width:1280,height:900}});
    await page.route('**/*', route => route.abort());
    await page.setContent(`<html><meta charset="utf-8"><style>body{background:#101827;color:#eef2ff;padding:28px;font:18px sans-serif}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:16px monospace}</style>${html}</html>`);
    await page.screenshot({path,fullPage:true});
  } finally {await browser.close();}
}

/** 同一 run 里只新增证据、不覆盖旧日志：重试的步骤用 -r2、-r3 编号。 */
async function uniqueStepPaths(ctx: RunContext, stepId: string): Promise<{ log: string; screenshot: string }> {
  const free = async (base: string): Promise<boolean> =>
    !(await pathExists(ctx.abs(`${base}.txt`))) && !(await pathExists(ctx.abs(`${base}.png`)));
  if (await free(`installation/${stepId}`)) return { log: `installation/${stepId}.txt`, screenshot: `installation/${stepId}.png` };
  for (let n = 2; n < 50; n++) {
    const base = `installation/${stepId}-r${n}`;
    if (await free(base)) return { log: `${base}.txt`, screenshot: `${base}.png` };
  }
  throw new Error(`步骤 ${stepId} 的重试日志已经用尽编号，请新建 run`);
}

/**
 * 执行已批准的计划。
 * 默认一个 run 只跑一次；--retry 时只重跑没有成功（或计划已改动）的步骤，
 * 成功的步骤沿用原记录，旧日志一律不改名覆盖。
 */
/** 冷启动预演：在不设 ARTIFACT_DIR 的前提下真跑一次 install 步骤。
 *  只测缓存分支是不够的——本次的真实事故就藏在脚本自己的下载分支里，而执行器每次都会先放好构件。
 *  预演在 .scratch 里进行，跑完即删，不动工作区，也不产生安装记录。 */
export interface SmokeResult {
  step_id: string;
  executable: string;
  exit_code: number;
  matched: boolean;
  output_tail: string;
  ok: boolean;
  note: string;
}

export async function smokeInstallPlan(ctx: RunContext): Promise<SmokeResult> {
  const { plan } = await validateInstallPlan(ctx);
  const step = plan.steps.find(entry => entry.kind === 'install') ?? plan.steps.find(entry => entry.kind === 'one_click');
  if (!step) throw new Error('计划里没有 install/one_click 步骤，无法预演');
  const scratch = scratchRoot(ctx.contentId, ctx.runId);
  const smokeDir = join(scratch, 'smoke');
  await rm(smokeDir, { recursive: true, force: true });
  await mkdir(smokeDir, { recursive: true });
  let result: Awaited<ReturnType<typeof execute>>;
  try {
    // 不传 ARTIFACT_DIR：强制走脚本自己的下载/校验路径。
    result = await execute(step.executable, step.args, smokeDir, step.timeout_ms, { home: sharedHome(), temp: scratchEnv(scratch).TEMP });
  } finally {
    await rm(smokeDir, { recursive: true, force: true }).catch(() => undefined);
  }
  const output = result.output.replace(/[[0-9;]*[A-Za-z]/g, '');
  const matched = !result.timedOut && result.code === step.expected_exit && output.includes(step.expected_output);
  const note = result.timedOut
    ? '超时'
    : matched ? '无缓存冷启动通过' : '退出码或预期输出不符；先改脚本再批准';
  return { step_id: step.id, executable: step.executable, exit_code: result.code, matched, output_tail: output.slice(-4000), ok: matched, note };
}

/** 把本次真实安装登记进 input/<content>/input.json 的 test_records（幂等）。
 *  每个 run 都要有人手抄一条记录，抄错时间就等于伪造证据；这里按 installation.json 自动登记。 */
export async function registerTestRecord(ctx: RunContext, installation: Installation): Promise<boolean> {
  const inputPath = at('input', ctx.contentId, 'input.json');
  if (!(await pathExists(inputPath))) return false;
  const input = await readJson<Record<string, unknown> & { test_records?: Record<string, unknown>[] }>(inputPath);
  const records = Array.isArray(input.test_records) ? input.test_records : [];
  if (records.some(record => record.test_record_id === installation.test_record_id)) return false;
  const matched = installation.attempts.filter(attempt => attempt.matched && attempt.exit_code === 0).map(attempt => attempt.step_id);
  records.push({
    test_record_id: installation.test_record_id,
    what: `在 ${installation.environment.platform} 上按已审阅计划真实安装（固定提交 ${installation.commit}），并完成一键安装与功能复验`,
    when: installation.started_at,
    result: `${matched.length}/${installation.attempts.length} 步匹配，状态 ${installation.status}`,
    asset_path: toRelative(at(), ctx.abs('installation.json')),
  });
  await writeJson(inputPath, { ...input, test_records: records });
  await assertContract('input', { ...input, test_records: records });
  return true;
}

export async function installStage(ctx: RunContext, approvedHash: string, options: { retry?: boolean; registerTestRecord?: boolean } = {}): Promise<Installation> {
  const {plan,repository,work} = await validateInstallPlan(ctx);
  const planHash = await sha256File(ctx.abs('install_plan.json'));
  const commandsHash = planCommandsHash(plan);
  const launcherPath = resolve(work, plan.one_click.path);
  const stepHashes = Object.fromEntries(plan.steps.map(step => {
    const cwd = resolve(work, step.cwd);
    const usesLauncher = relative(resolve(step.executable), launcherPath) === '' ||
      step.args.some(arg => relative(resolve(cwd, arg), launcherPath) === '');
    return [step.id, manifestHash({step: {id:step.id,kind:step.kind,executable:step.executable,args:step.args,cwd:step.cwd,
      timeout_ms:step.timeout_ms,expected_exit:step.expected_exit,expected_output:step.expected_output,resolves:step.resolves},
      artifacts:plan.artifacts ?? [],launcher:usesLauncher ? plan.one_click.sha256 : null})];
  }));
  if (approvedHash !== commandsHash && approvedHash !== planHash) {
    throw new Error(`先审阅完整 install_plan.json，再用 --approved-plan ${commandsHash} 批准这一版命令（整份文件哈希 ${planHash} 也接受）；改命令或启动脚本须重新批准`);
  }
  const previous = (await ctx.exists('installation.json')) ? await contract<Installation>(ctx.dir,'installation') : null;
  const evidenceExists = previous !== null || await ctx.exists('installation');
  if (previous && previous.status === 'passed') throw new Error('安装已经通过，不再重跑；要重装请新建 run');
  if (evidenceExists && !options.retry) throw new Error('安装已运行/中断：保留现场并新建 run；确要在这个 run 只重跑未成功步骤，加 --retry');
  await translationStage(ctx);
  return ctx.runStage({name:'installation',executor:'src/stages/deployment.ts',executorVersion:'1.0.0',inputs:['install_plan.json','repository.json','translation.json']},async()=>{
    const oneStep = plan.steps.find(s => s.id === plan.one_click.step_id);
    if (!oneStep) throw new Error('one_click.step_id 指向的步骤不存在');
    const scratch = scratchRoot(ctx.contentId,ctx.runId);
    await mkdir(ctx.abs('installation'),{recursive:true});

    // 可原样沿用的记录：同一命令、同一 cwd、上次匹配退出码，且日志与截图都还在。
    const reusable = new Map<string, Installation['attempts'][number]>();
    for (const step of plan.steps) {
      const prior = previous?.attempts.find(a => a.step_id === step.id);
      if (!prior || !prior.matched || prior.exit_code !== 0) continue;
      if (prior.kind !== step.kind || prior.command !== step.executable || prior.cwd !== step.cwd) continue;
      if (JSON.stringify(prior.args) !== JSON.stringify(step.args)) continue;
      if (previous?.step_hashes ? previous.step_hashes[step.id] !== stepHashes[step.id] : previous?.commands_hash !== commandsHash) continue;
      if (!(await pathExists(ctx.abs(prior.log_path))) || !(await pathExists(ctx.abs(prior.screenshot_path)))) continue;
      if (await sha256File(ctx.abs(prior.log_path)) !== prior.log_sha256 || await sha256File(ctx.abs(prior.screenshot_path)) !== prior.screenshot_sha256) throw new Error(`重试依据已变化：${step.id}`);
      reusable.set(step.id, prior);
    }

    // 一键步骤必须在空目录里验证：中断留下的半成品先清掉，并记下清了什么。
    const clearedPaths: string[] = [];
    if (!reusable.has(oneStep.id)) {
      const cleanRoom = await inside(work, oneStep.cwd);
      for (const entry of await readdir(cleanRoom)) {
        await rm(join(cleanRoom, entry), { recursive: true, force: true });
        clearedPaths.push(entry);
      }
    }

    const declared = plan.artifacts ?? [];
    let artifactDir: string | null = null;
    if (declared.length > 0) {
      try {
        artifactDir = (await ensureArtifacts(ctx, declared)).dir;
      } catch (error) {
        ctx.blocked('installation', [`构件预取失败：${(error as Error).message}`, '网络恢复后可用 --retry 只重跑未完成的步骤']);
      }
    }
    const started_at = new Date().toISOString();
    const attempts: Installation['attempts'] = [];
    let fatal = false;
    for (const step of plan.steps) {
      const reused = reusable.get(step.id);
      if (reused) { attempts.push(reused); continue; }
      const cwd = await inside(work,step.cwd);
      if (step.kind==='one_click') {
        if ((await readdir(cwd)).length!==0) throw new Error('一键步骤执行前目录不为空，拒绝复用安装环境');
        if (await sha256File(await inside(work,plan.one_click.path))!==plan.one_click.sha256) throw new Error('已批准的一键脚本被前序步骤改动，拒绝执行');
      }
      const start = new Date().toISOString();
      const result = await execute(step.executable,step.args,cwd,step.timeout_ms,
        {home:sharedHome(),temp:scratchEnv(scratch).TEMP,...(artifactDir ? {env:{ARTIFACT_DIR:artifactDir}} : {})});
      await assertPublic(result.output); // 命中凭证即停，不把凭证写入日志/截图。
      const { log: logPath, screenshot } = await uniqueStepPaths(ctx, step.id);
      const output = result.output.replace(/\x1b\[[0-9;]*[A-Za-z]/g,'');
      const matched = !result.timedOut && result.code===step.expected_exit && output.includes(step.expected_output);
      const log = `真实命令输出记录（非终端原屏截图）\n${JSON.stringify({step:step.id,command:step.executable,args:step.args,cwd,exit_code:result.code,timed_out:result.timedOut})}\n--- OUTPUT ---\n${output}`;
      await assertPublic(log);
      await writeText(ctx.abs(logPath),log);
      // 长日志保留全文；截图明示仅展示尾部，避免生成无限高图片。
      await outputScreenshot(`<h1>真实命令输出记录</h1><p>非终端原屏；步骤 ${escapeHtml(step.id)} · exit ${result.code}</p><p>长输出截图只显示最后 12000 字；完整记录见同名 txt。</p><pre>${escapeHtml(log.slice(-12000))}</pre>`,ctx.abs(screenshot),scratch);
      attempts.push({step_id:step.id,kind:step.kind,command:step.executable,args:step.args,cwd:step.cwd,
        started_at:start,finished_at:new Date().toISOString(),exit_code:result.code,matched,timed_out:result.timedOut,
        log_path:logPath,log_sha256:await sha256File(ctx.abs(logPath)),screenshot_path:screenshot,screenshot_sha256:await sha256File(ctx.abs(screenshot))});
      // 非预期失败仅在后续计划明确有解决步骤时继续，否则立刻阻断。
      if (!matched && !plan.steps.slice(attempts.length).some(s=>s.resolves.includes(step.id))) {fatal=true;break;}
    }
    const unresolved = attempts.filter(a=>a.exit_code!==0 || !a.matched).filter(a=>!plan.steps.some(s=>s.resolves.includes(a.step_id) && attempts.some(b=>b.step_id===s.id && b.matched && b.exit_code===0)));
    const status = !fatal && unresolved.length===0 && attempts.length===plan.steps.length && attempts.filter(a=>a.kind==='one_click'||a.kind==='verify').every(a=>a.matched && a.exit_code===0) ? 'passed':'blocked';
    const result: Installation = {schema_version:'1.0.0',content_id:ctx.contentId,test_record_id:`install-${ctx.runId}`,plan_hash:planHash,commands_hash:commandsHash,commit:repository.commit,
      started_at,finished_at:new Date().toISOString(),environment:{platform:platform(),release:release(),arch:arch(),node:process.version},step_hashes:stepHashes,attempts,status};
    if (evidenceExists) {
      result.retry = {
        attempt: (previous?.retry?.attempt ?? 1) + 1,
        reused_steps: plan.steps.filter(step => reusable.has(step.id)).map(step => step.id),
        cleared_paths: clearedPaths,
        history: [...(previous?.retry?.history ?? []), ...(previous?.attempts.filter(a => a.exit_code !== 0 || !a.matched) ?? [])],
        history_complete: previous !== null && (!previous.retry || previous.retry.history_complete === true),
      };
    }
    await assertContract('installation',result);
    await ctx.writeJson('installation.json',result);
    ctx.noteOutputs(['installation.json',...attempts.flatMap(a=>[a.log_path,a.screenshot_path])]);
    if (status!=='passed') ctx.blocked('installation',['安装/功能验证未通过，保留日志与截图；不得交付成功教程']);
    if (options.registerTestRecord === true) {
      const added = await registerTestRecord(ctx, result);
      process.stdout.write(added
        ? `✓ 已把本次安装登记到 input/${ctx.contentId}/input.json 的 test_records\n`
        : '· test_records 已有本条记录，未重复登记\n');
    }
    return result;
  });
}

/** 带入完整选题审计依赖；不复制未引用的研究资料，不改扫描原件。 */
export async function inheritDiscovery(ctx: RunContext, scanId: string): Promise<void> {
  const selection = await copyDiscovery(at('scan', scanId), ctx.abs('discovery'));
  await writeJson(ctx.abs('selection.json'), selection);
}
