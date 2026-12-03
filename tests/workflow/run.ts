/** 离线研究夹具 + 真子进程 + 真浏览器截图；不代表任何真实工具安装成功。 */
import assert from 'node:assert/strict';
import { rm, readFile, rmdir, writeFile, cp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { cleanupTestRuns } from '../helpers/cleanup.ts';
import { RunContext, type RunFile } from '../../src/lib/run.ts';
import { at, ensureDir, writeJson, writeText, pathExists, readJson } from '../../src/lib/fsx.ts';
import { scratchRoot } from '../../src/lib/scratch.ts';
import { sha256File, sha256Text } from '../../src/lib/hash.ts';
import { contract, inside, assertPublic } from '../../src/lib/workflow-io.ts';
import { evaluateDiscovery, verifySelection } from '../../src/stages/discovery.ts';
import { checkoutRepository, ensureArtifacts, installStage, lintInstallPlan, planCommandsHash, pickReadme, readmeUrl, translationStage, validateInstallPlan } from '../../src/stages/deployment.ts';
import { validateVerification, validateTutorial, deliveryStage, copyInstallationEvidence, renderTutorialMarkdown, tutorialNotes, assertArtifactsReachable, stableJsonDigest } from '../../src/stages/delivery.ts';
import { checkPacing, checkTutorialText } from '../../src/stages/checks.ts';
import { loadPipelineConfig } from '../../src/lib/config.ts';
import { renderTutorialPdf } from '../../src/stages/tutorial-pdf.ts';
import { TITLE_FILES, TITLE_PLATFORMS, renderTitleFile } from '../../src/stages/titles.ts';
import { cleanupAfterDelivery, checkDelivered, planCleanup, applyCleanup } from '../../src/stages/cleanup.ts';
import { autoPruneAtDelivery, pruneFailedWorkspaces, supersededRuns } from '../../src/lib/runindex.ts';
import { networkVerdict, proxySummary } from '../../src/lib/netdoctor.ts';
import { auditRunContainment, assertCurrentDirectoryIsProjectRoot } from '../../src/lib/boundary.ts';
import { execute, deploymentEnv, assertDeploymentExecutable, findGit } from '../../src/lib/deployment-process.ts';
import type { DiscoveryPolicy, InstallPlan, RepositoryRecord, Tutorial } from '../../src/lib/workflow.ts';

const ctx=await RunContext.create('selftest-workflow','dev');
const workRel=`workspaces/${ctx.contentId}/${ctx.runId}`, work=at(workRel);
const contexts=[ctx], workRoots=[work], extraPaths:string[]=[];
const scan=ctx.abs('discovery');
let checks=0;
const passed=(name:string):void=>{checks++;console.log(`✓ WF-TEST ${name}`);};
try {
  // 嵌套阶段各自登记输出，缓存同时绑定输入、输出及执行器的本地依赖。
  const executor = ctx.abs('cache/step.ts'), helper = ctx.abs('cache/helper.ts');
  await writeText(executor, "import './helper';\nexport const version = 1;\n");
  await writeText(helper, 'export const helper = 1;\n');
  await ctx.writeJson('cache/input.json', { value: 1 });
  const cacheOptions = { executor, executorVersion: '1.0.0', inputs: ['cache/input.json'] };
  await ctx.runStage({ ...cacheOptions, name: 'cache-parent' }, async () => {
    await ctx.runStage({ ...cacheOptions, name: 'cache-child' }, async () => {
      await ctx.writeJson('cache/child.json', { value: 1 });
      ctx.noteOutputs(['cache/child.json']);
    });
    await ctx.writeJson('cache/parent.json', { value: 1 });
    ctx.noteOutputs(['cache/parent.json']);
  });
  const cachedRun = await readJson<RunFile>(ctx.abs('run.json'));
  assert.deepEqual(cachedRun.stages.find(stage => stage.name === 'cache-parent')?.output_files, ['cache/parent.json']);
  assert.deepEqual(cachedRun.stages.find(stage => stage.name === 'cache-child')?.output_files, ['cache/child.json']);
  assert.equal(await ctx.stageIsCurrent('cache-parent', cacheOptions.inputs), true);
  await writeText(helper, 'export const helper = 2;\n');
  assert.equal(await ctx.stageIsCurrent('cache-parent', cacheOptions.inputs), false);
  await writeText(helper, 'export const helper = 1;\n');
  await ctx.writeJson('cache/input.json', { value: 2 });
  assert.equal(await ctx.stageIsCurrent('cache-parent', cacheOptions.inputs), false);
  await ctx.writeJson('cache/input.json', { value: 1 });
  await ctx.writeJson('cache/parent.json', { value: 2 });
  assert.equal(await ctx.stageIsCurrent('cache-parent', cacheOptions.inputs), false);
  await ctx.writeJson('cache/parent.json', { value: 1 });
  assert.equal(await ctx.stageIsCurrent('cache-parent', cacheOptions.inputs), true);
  delete cachedRun.stages.find(stage => stage.name === 'cache-parent')!.implementation_hash;
  await ctx.writeJson('run.json', cachedRun);
  assert.equal(await (await RunContext.open(ctx.dir)).stageIsCurrent('cache-parent', cacheOptions.inputs), false);
  passed('嵌套账本归属正确；输入、输出、源码依赖变化及缺指纹的旧记录均拒绝缓存');

  await ensureDir(join(scan,'evidence'));await ensureDir(join(work,'repo'));await ensureDir(join(work,'clean'));
  const time=new Date().toISOString(), today=time.slice(0,10);
  const scanId='scan-'+today+'t120000z';
  const html='<article class="Box-row"><h2><a href="/test/tool0">test/tool0</a></h2><p>整理日常笔记</p><span>200 stars today</span></article>';
  const evidence='官方用途：整理日常笔记，免费开源。';
  await writeText(join(scan,'evidence/trending.html'),html);await writeText(join(scan,'evidence/tool.txt'),evidence);
  await writeJson(join(scan,'sources.json'),{schema_version:'1.0.0',scan_id:scanId,scanned_at:time,producer:{stage:'scan',executor:'tests/workflow',executor_version:'2.0.0',mode:'dev'},scope:{layers:['discovery'],source_ids:['github-trending-daily'],per_layer_limit:null},sources:[{source_id:'github-trending-daily',layer:'discovery',name:'离线夹具',url:'https://github.com/trending?since=daily',status:'ok',html_path:'evidence/trending.html',html_hash:sha256Text(html)}],failures:[],note:'离线夹具'});
  await writeJson(join(scan,'trending.json'),{schema_version:'1.0.0',scan_id:scanId,retrieved_at:time,source_url:'https://github.com/trending?since=daily',period:'daily',note:'离线夹具',repositories:[{rank:1,repository:'test/tool0',url:'https://github.com/test/tool0',description:'整理日常笔记',stars_today:200}]});
  await writeJson(join(scan,'candidates.json'),{schema_version:'1.1.0',scan_id:scanId,retrieved_at:time,merge:'round_robin',max_candidates:30,sources:[{source_id:'github-trending-daily',name:'GitHub Trending',url:'https://github.com/trending?since=daily',priority:1,status:'ok',items:1}],candidates:[{rank:1,subject_id:'test/tool0',kind:'repo',name:'Tool',url:'https://github.com/test/tool0',description:'整理日常笔记',source_id:'github-trending-daily',source_rank:1,rank_basis:'GitHub Trending 第 1 位'}],note:'离线夹具'});
  const screening={schema_version:'1.3.0',scan_id:scanId,note:'完整审阅夹具',items:[{subject_id:'test/tool0',kind:'repo',repository:'test/tool0',public_use:'yes',mainland_china:'yes',open_source:'yes',free_core:'yes',verifiable:'yes',reason:'日常整理笔记',conditions:'本地安装',comparison:{audience:'整理笔记的读者',everyday_task:'整理笔记',audience_breadth:3,ease_of_use:2,rationale:'官方用途和免费条件已记录'},evidence:[{path:'evidence/tool.txt',sha256:sha256Text(evidence),url:'https://github.com/test/tool0',retrieved_at:time,excerpt:evidence}]}]};
  await writeJson(join(scan,'screening.json'),screening);
  const policy:DiscoveryPolicy={schema_version:'1.1.0',selection_mode:'public_compare',require_mainland_china:true};
  const selected=await evaluateDiscovery(scan,policy);assert.equal(selected.chosen_repository,'test/tool0');
  await writeJson(join(scan,'selection.json'),selected);await ctx.writeJson('selection.json',selected);
  await verifySelection(scan);passed('完整候选板与官方证据绑定后选择大众工具');
  for(const mode of ['rank','rank_direct','rank_public','growth_gate']) {
    await assert.rejects(evaluateDiscovery(scan,{...policy,selection_mode:mode} as unknown as DiscoveryPolicy),/契约|selection_mode/);
    passed('拒绝废弃选题模式 '+mode);
  }
  await writeText(join(scan,'evidence/tool.txt'),'tampered');await assert.rejects(verifySelection(scan),/哈希/);
  await writeText(join(scan,'evidence/tool.txt'),evidence);passed('选题消费重算，证据变动阻断');
  const gitFixture=join(work,'git-fixture'),gitTarget=join(work,'git-target'),gitFail=join(work,'git-fail');
  await ensureDir(gitFixture);await ensureDir(gitTarget);await ensureDir(gitFail);
  const gitCommand=async(args:string[])=>{
    const result=await execute(findGit(),args,gitFixture,15000,{home:gitFixture,temp:gitFixture});
    assert.equal(result.code,0);return result.output.trim();
  };
  await gitCommand(['init']);
  await writeText(join(gitFixture,'README.md'),'first commit');
  await gitCommand(['add','README.md']);
  await gitCommand(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','first']);
  const firstCommit=await gitCommand(['rev-parse','HEAD']);
  await writeText(join(gitFixture,'README.md'),'second commit');
  await gitCommand(['add','README.md']);
  await gitCommand(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','second']);
  await checkoutRepository(gitTarget,gitFixture,firstCommit,gitFixture,gitFixture);
  assert.equal(await readFile(join(gitTarget,'repo','README.md'),'utf8'),'first commit');
  await assert.rejects(checkoutRepository(gitFail,gitFixture,'0'.repeat(40),gitFixture,gitFixture),/Git 获取固定提交失败/);
  passed('浅层获取检出指定历史提交；不存在的提交阻断');
  // README 位置：根目录自动识别，子目录需人工显式指定；链接必须保留子目录层级。
  assert.equal(pickReadme(['LICENSE','README.md']),'README.md');
  assert.equal(pickReadme(['LICENSE','docs'],'docs/README.md'),'docs/README.md');
  assert.throws(()=>pickReadme(['LICENSE']),/项目根没有 README\.md/);
  assert.throws(()=>pickReadme(['docs'],'../README.md'),/相对 Markdown 路径/);
  assert.throws(()=>pickReadme(['docs'],'/abs/README.md'),/相对 Markdown 路径/);
  assert.equal(readmeUrl('test/tool0','a'.repeat(40),'docs/README.md'),`https://github.com/test/tool0/blob/${'a'.repeat(40)}/docs/README.md`);
  passed('README 默认取根目录；子目录 README 需显式指定且链接保留层级');
  const readme='# Test\n\nA tool.\n\n```sh\necho test\n```\n';
  await writeText(join(work,'repo','README.md'),readme);await writeText(ctx.abs('readme/original.md'),readme);
  const repository:RepositoryRecord={schema_version:'1.0.0',content_id:ctx.contentId,repository:'test/tool0',commit:'a'.repeat(40),workspace:workRel,readme_path:'repo/README.md',readme_sha256:sha256Text(readme),readme_url:'https://github.com/test/tool0/blob/'+ 'a'.repeat(40)+'/README.md',captured_at:time};
  await ctx.writeJson('repository.json',repository);
  await ctx.writeJson('translation.json',{schema_version:'1.0.0',content_id:ctx.contentId,source_sha256:sha256Text(readme),sections:[{source:readme,zh:'# 测试工具\n\n工具说明。\n\n```sh\necho test\n```\n'}]});
  await translationStage(ctx);passed('完整 README 译文绑定原文并保留代码');
  const translation=await contract<Record<string,unknown>>(ctx.dir,'translation');
  await ctx.writeJson('translation.json',{...translation,sections:[{source:'A tool.',zh:'一个工具'}]});
  await assert.rejects(translationStage(ctx),/完整覆盖/);await ctx.writeJson('translation.json',translation);passed('拒绝以摘要冒充完整翻译');
  // 自动回收：交付成功后删掉同内容里失败 run 的工作区，run 日志、已交付 run 都保留。
  const pruneFailedCtx = await RunContext.create('wf-prune','dev'); contexts.push(pruneFailedCtx);
  const pruneDeliveredCtx = await RunContext.create('wf-prune','dev'); contexts.push(pruneDeliveredCtx);
  const failedWorkspace = `workspaces/wf-prune/${pruneFailedCtx.runId}`;
  const deliveredWorkspace = `workspaces/wf-prune/${pruneDeliveredCtx.runId}`;
  workRoots.push(at(failedWorkspace), at(deliveredWorkspace));
  await ensureDir(at(failedWorkspace,'repo')); await writeText(at(failedWorkspace,'repo','blob.bin'),'x'.repeat(2048));
  await ensureDir(at(deliveredWorkspace,'repo')); await writeText(at(deliveredWorkspace,'repo','blob.bin'),'y'.repeat(64));
  await pruneFailedCtx.finish('BLOCKED');
  await pruneDeliveredCtx.finish('OK');
  await pruneDeliveredCtx.writeJson('final_delivery.json',{schema_version:'1.0.0',content_id:'wf-prune',generated_at:time,status:'passed',artifacts:{'output/x.mp4':sha256Text('x'),'a/b.md':sha256Text('b'),'a/c.md':sha256Text('c'),'a/d.png':sha256Text('d')},sources:Object.fromEntries(Array.from({length:10},(_,i)=>[`s${i}.json`,sha256Text(`s${i}`)]))});
  const dryRun = await pruneFailedWorkspaces('wf-prune',{dryRun:true});
  assert.equal(dryRun.removed.length,1);
  assert.equal(await pathExists(at(failedWorkspace,'repo','blob.bin')),true);
  const prunedNow = await autoPruneAtDelivery(pruneDeliveredCtx);
  assert.ok(prunedNow && prunedNow.removed.length===1 && prunedNow.removed[0]!.run_id===pruneFailedCtx.runId);
  assert.equal(await pathExists(at(failedWorkspace)),false);
  assert.equal(await pathExists(pruneFailedCtx.abs('run.json')),true);
  assert.equal(await pathExists(at(deliveredWorkspace,'repo','blob.bin')),true);
  assert.ok(prunedNow!.kept.some((item: { run_id: string; reason: string }) => item.run_id===pruneDeliveredCtx.runId && item.reason==='已交付（本次）'));
  assert.equal(await pathExists(pruneDeliveredCtx.abs('prune.json')),true);
  passed('交付成功后自动回收失败 run 的工作区，日志与已交付现场保留');

  await writeText(join(work,'deploy.mjs'),"import{writeFileSync}from'node:fs';writeFileSync('ready.txt','ready');console.log('launcher ready');\n");
  const step=(id:string,kind:InstallPlan['steps'][number]['kind'],args:string[],expected_output:string,resolves:string[]=[],cwd='repo')=>({id,kind,executable:process.execPath,args,cwd,timeout_ms:15000,expected_exit:0,expected_output,explanation:'测试步骤',resolves});
  const plan:InstallPlan={schema_version:'1.0.0',content_id:ctx.contentId,commit:repository.commit,reviewed_by:'测试维护者',reviewed_at:time,risk_review:'仅执行本文件生成的本地夹具，不联网、不安装依赖',prerequisites:['Node 已安装'],limitations:['仅测试夹具，不代表真实项目'],steps:[
    step('install','install',['-e',"console.error('missing fixture dependency');process.exit(7)"],'installed'),
    step('fix','fix',['-e',"console.log('fixed')"],'fixed',['install']),
    step('launch','one_click',[join(work,'deploy.mjs')],'launcher ready',[],'clean'),
    step('verify','verify',['-e',"const fs=require('node:fs');if(fs.readFileSync('ready.txt','utf8')!=='ready')process.exit(1);console.log('verified')"],'verified',[],'clean')],
    one_click:{path:'deploy.mjs',sha256:await sha256File(join(work,'deploy.mjs')),step_id:'launch'}};
  await ctx.writeJson('install_plan.json',plan);await validateInstallPlan(ctx);
  await assert.rejects(installStage(ctx,'0'.repeat(64)),/批准/);assert.equal(await readFile(join(work,'deploy.mjs'),'utf8').then(()=>true),true);passed('未经精确计划哈希批准不运行');
  assert.equal(planCommandsHash(plan), planCommandsHash({...plan, prerequisites:['另一条前提'], limitations:['另一条限制'], risk_review:'改了散文'}));
  const result=await installStage(ctx,planCommandsHash(plan));
  assert.equal(result.status,'passed');assert.equal(result.attempts[0]!.exit_code,7);assert.equal(result.attempts.length,4);
  const image=await readFile(ctx.abs(result.attempts[0]!.screenshot_path));assert.ok(image.length>1000);passed('真实报错→解决→空目录一键脚本→功能复验，生成真实浏览器输出截图');

  // 计划体检：只读、零执行；路径/可执行文件/一键脚本的问题要一次列清。
  const healthy = await lintInstallPlan(ctx);
  assert.deepEqual(healthy.problems, []);
  const planSnapshot = await readFile(ctx.abs('install_plan.json'), 'utf8');
  await ctx.writeJson('install_plan.json', { ...plan, steps: plan.steps.map(item => item.id === 'verify' ? { ...item, cwd: '.' } : item) });
  const badCwd = await lintInstallPlan(ctx);
  assert.ok(badCwd.problems.some(problem => problem.includes('具体子目录')), JSON.stringify(badCwd.problems));
  await ctx.writeJson('install_plan.json', { ...plan, steps: plan.steps.map(item => item.id === 'install' ? { ...item, executable: 'C:/Windows/System32/cmd.exe' } : item) });
  const badExe = await lintInstallPlan(ctx);
  assert.ok(badExe.problems.some(problem => problem.includes('拒绝宿主任意程序')), JSON.stringify(badExe.problems));
  await writeText(ctx.abs('install_plan.json'), planSnapshot);
  assert.deepEqual((await lintInstallPlan(ctx)).problems, []);
  passed('计划体检在跑之前一次列出 cwd/可执行文件问题，且不执行任何步骤');

  // 构件：计划声明 url+sha256+bytes，执行器按哈希预取并复用缓存。
  const artifactBytes = Buffer.from('artifact-fixture-content');
  const artifactSha = sha256Text(artifactBytes.toString('utf8'));
  const artifactSpec = { id:'fixture.bin', url:'https://example.org/fixture.bin', sha256:artifactSha, bytes:artifactBytes.length };
  await ctx.writeJson('install_plan.json', { ...plan, artifacts:[{ ...artifactSpec, url:'http://example.org/fixture.bin' }] });
  await assert.rejects(lintInstallPlan(ctx), /url pattern|https:/);
  await ctx.writeJson('install_plan.json', { ...plan, artifacts:[artifactSpec] });
  assert.deepEqual((await lintInstallPlan(ctx)).problems, []);
  await writeText(ctx.abs('install_plan.json'), planSnapshot);
  let downloads = 0;
  const fakeFetch = async () => { downloads += 1; return new Response(artifactBytes, { status: 200 }); };
  const artifactCache = join(work,'artifact-cache-test');
  const firstArtifact = await ensureArtifacts(ctx, [artifactSpec], { fetchImpl: fakeFetch as typeof fetch, cacheDir: artifactCache });
  assert.equal(downloads, 1);
  assert.equal(await sha256File(firstArtifact.paths['fixture.bin']!), artifactSha);
  const secondArtifact = await ensureArtifacts(ctx, [artifactSpec], { fetchImpl: fakeFetch as typeof fetch, cacheDir: artifactCache });
  assert.equal(downloads, 1);
  assert.equal(await sha256File(secondArtifact.paths['fixture.bin']!), artifactSha);
  await assert.rejects(ensureArtifacts(ctx, [{ ...artifactSpec, sha256:'0'.repeat(64) }], { fetchImpl: fakeFetch as typeof fetch, cacheDir: join(work,'artifact-cache-bad') }), /哈希不符/);
  passed('构件按 URL+SHA-256 预取，命中缓存不再下载，哈希不符时拒绝');
  const beforeDefault = downloads;
  await ensureArtifacts(ctx, [artifactSpec], { fetchImpl: fakeFetch as typeof fetch });
  await ensureArtifacts(ctx, [artifactSpec], { fetchImpl: fakeFetch as typeof fetch });
  assert.equal(downloads, beforeDefault + 1);
  assert.equal(await sha256File(join(scratchRoot(ctx.contentId, ctx.runId), 'artifact-cache', artifactSha, artifactSpec.id)), artifactSha);
  passed('默认构件缓存只在本次 scratch，重试复用且随现场清理');

  const resumeRanges: (string | null)[] = [];
  const resumeFetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const range = new Headers(init?.headers).get('range'); resumeRanges.push(range);
    if (resumeRanges.length === 1) {
      let sent = false;
      return new Response(new ReadableStream<Uint8Array>({pull(controller) {
        if (!sent) { sent = true; controller.enqueue(artifactBytes.subarray(0, 8)); }
        else controller.error(new Error('连接中断'));
      }}));
    }
    return new Response(artifactBytes.subarray(8), {status:206,headers:{'Content-Range':`bytes 8-${artifactBytes.length-1}/${artifactBytes.length}`}});
  };
  const resumed = await ensureArtifacts(ctx, [artifactSpec], {fetchImpl:resumeFetch as typeof fetch,cacheDir:join(work,'artifact-resume-test')});
  assert.deepEqual(resumeRanges,[null,'bytes=8-']);
  assert.equal(await sha256File(resumed.paths['fixture.bin']!),artifactSha);
  const wrongRangeCache = join(work,'artifact-range-test',artifactSha);
  await ensureDir(wrongRangeCache); await writeFile(join(wrongRangeCache,'fixture.bin.partial'),artifactBytes.subarray(0,8));
  const wrongRange = async () => new Response(artifactBytes.subarray(8), {status:206,headers:{'Content-Range':`bytes 7-${artifactBytes.length-1}/${artifactBytes.length}`}});
  await assert.rejects(ensureArtifacts(ctx,[artifactSpec],{fetchImpl:wrongRange as typeof fetch,cacheDir:join(work,'artifact-range-test')}),/Content-Range/);
  assert.equal((await readFile(join(wrongRangeCache,'fixture.bin.partial'))).length,8);
  const restart = async () => new Response(artifactBytes,{status:200});
  const restarted = await ensureArtifacts(ctx,[artifactSpec],{fetchImpl:restart as typeof fetch,cacheDir:join(work,'artifact-range-test')});
  assert.equal(await sha256File(restarted.paths['fixture.bin']!),artifactSha);
  passed('构件中断后按位置续传；错误范围被拒绝，不支持续传时安全重下');

  // 同一 run 重试：只重跑没成功的步骤，旧日志留档，可复用的一键目录不清空。
  const retryCtx = await RunContext.create('wf-retry','dev'); contexts.push(retryCtx);
  const retryWorkRel = `workspaces/wf-retry/${retryCtx.runId}`, retryWork = at(retryWorkRel);
  workRoots.push(retryWork);
  await ensureDir(join(retryWork,'repo')); await ensureDir(join(retryWork,'clean'));
  await writeText(join(retryWork,'repo','README.md'), readme);
  await retryCtx.writeJson('repository.json', {...repository, content_id:'wf-retry', workspace:retryWorkRel});
  await retryCtx.writeJson('translation.json', {...translation, content_id:'wf-retry'});
  await writeText(retryCtx.abs('readme/original.md'), readme);
  await writeText(join(retryWork,'deploy-retry.mjs'), "import{writeFileSync}from'node:fs';writeFileSync('ready.txt','ready');console.log('launcher ready');\n");
  const retryPlan = async (verify: {args: string[]}): Promise<InstallPlan> => ({...plan, content_id:'wf-retry', steps:[
    {id:'install',kind:'install',executable:process.execPath,args:['-e',"console.log('installed')"],cwd:'repo',timeout_ms:15000,expected_exit:0,expected_output:'installed',explanation:'夹具步骤',resolves:[]},
    {id:'launch',kind:'one_click',executable:process.execPath,args:[join(retryWork,'deploy-retry.mjs')],cwd:'clean',timeout_ms:15000,expected_exit:0,expected_output:'launcher ready',explanation:'夹具步骤',resolves:[]},
    {id:'verify',kind:'verify',executable:process.execPath,args:verify.args,cwd:'clean',timeout_ms:15000,expected_exit:0,expected_output:'verified',explanation:'夹具步骤',resolves:[]},
  ], one_click:{path:'deploy-retry.mjs',sha256:await sha256File(join(retryWork,'deploy-retry.mjs')),step_id:'launch'}});
  await retryCtx.writeJson('install_plan.json', await retryPlan({args:['-e','process.exit(1)']}));
  await assert.rejects(installStage(retryCtx, await sha256File(retryCtx.abs('install_plan.json'))), /未通过/);
  await assert.rejects(installStage(retryCtx, await sha256File(retryCtx.abs('install_plan.json'))), /--retry/);
  await retryCtx.writeJson('install_plan.json', await retryPlan({args:['-e',"console.log('verified')"]}));
  const retried = await installStage(retryCtx, await sha256File(retryCtx.abs('install_plan.json')), {retry:true});
  assert.equal(retried.status, 'passed');
  assert.equal(retried.retry?.attempt, 2);
  assert.equal(retried.retry?.history_complete, true);
  assert.equal(retried.retry?.history?.length, 1);
  assert.equal(retried.retry?.history?.[0]?.step_id, 'verify');
  assert.deepEqual(retried.retry?.reused_steps, ['install','launch']);
  assert.equal(await pathExists(retryCtx.abs('installation/verify.txt')), true);
  assert.equal(await pathExists(retryCtx.abs('installation/verify-r2.txt')), true);
  assert.equal(await pathExists(join(retryWork,'clean','ready.txt')), true);
  const retryRun=await readJson<{status:string;blocked_reasons:string[];stages:{name:string;status:string}[]}>(retryCtx.abs('run.json'));
  assert.equal(retryRun.status,'OK');
  assert.deepEqual(retryRun.blocked_reasons,[]);
  assert.equal(retryRun.stages.filter(s=>s.name==='installation').length,2);
  assert.equal(retryRun.stages.filter(s=>s.name==='installation').at(-1)!.status,'OK');
  const reopened=await RunContext.open(retryCtx.dir);
  assert.equal(await reopened.exists('installation.json'),true);
  const reopenedRun=await readJson<{status:string;blocked_reasons:string[]}>(retryCtx.abs('run.json'));
  assert.equal(reopenedRun.status,'OK');assert.deepEqual(reopenedRun.blocked_reasons,[]);
  passed('重试成功后 run 状态按每个阶段的最新一次执行汇总，重开 run 不会又变成 BLOCKED');
  passed('同一 run 只重跑失败步骤，旧日志留档，可复用的一键目录不清空');
  await cp(ctx.abs('discovery'),retryCtx.abs('discovery'),{recursive:true});
  await retryCtx.writeJson('selection.json',await readJson(ctx.abs('selection.json')));
  const retriedPlan=await readJson<InstallPlan>(retryCtx.abs('install_plan.json'));
  const retryTutorial:Tutorial={schema_version:'1.0.0',content_id:'wf-retry',title:'重试记录',introduction:'真实测试记录',
    prerequisites:retriedPlan.prerequisites,limitations:retriedPlan.limitations,
    reader_guide:{
      preparation:'解压教程包，新建一个空目录',
      launch:`在空目录执行 node "教程包/launcher/${retriedPlan.one_click.path.split('/').at(-1)!}" one-click，看到 ${retriedPlan.steps.find(s=>s.id===retriedPlan.one_click.step_id)!.expected_output}`,
      verification:`再执行 node "教程包/launcher/${retriedPlan.one_click.path.split('/').at(-1)!}" verify，看到 ${retriedPlan.steps.find(s=>s.kind==='verify')!.expected_output}`,
      next_steps:'删除整个目录即可退出',
    },
    steps:retriedPlan.steps.map(s=>({step_id:s.id,explanation:'实际步骤'})),troubleshooting:[]};
  await retryCtx.writeJson('tutorial.json',retryTutorial);
  await assert.rejects(validateTutorial(retryCtx),/排错条目/);
  const priorFailure=retried.retry!.history![0]!;
  retryTutorial.troubleshooting=[{failed_step_id:'verify',failed_log_path:priorFailure.log_path,cause:'首次验证失败',fix_step_ids:['verify'],resolution:'重试验证通过'}];
  await retryCtx.writeJson('tutorial.json',retryTutorial);
  await validateTutorial(retryCtx);
  const retryMarkdown=renderTutorialMarkdown(retryTutorial,retried,{...repository,content_id:'wf-retry',workspace:retryWorkRel},retriedPlan,retryCtx.deliverableVideo());
  assert.ok(retryMarkdown.includes('evidence/retry-1.txt') && !retryMarkdown.includes('本次安装未发生报错'));
  const retryLog=await readFile(retryCtx.abs(priorFailure.log_path),'utf8');
  await writeText(retryCtx.abs(priorFailure.log_path),'tampered');
  await assert.rejects(validateTutorial(retryCtx),/重试日志\/截图哈希不符/);
  await writeText(retryCtx.abs(priorFailure.log_path),retryLog);
  await retryCtx.writeJson('installation.json',{...retried,retry:{...retried.retry,history_complete:false}});
  await assert.rejects(validateTutorial(retryCtx),/重试历史不完整/);
  await retryCtx.writeJson('installation.json',retried);
  passed('重试失败必须在教程中记录、绑定原始日志并复验；缺失历史或篡改均阻断');

  // documented 范围：本机没有设备的步骤只按已登记官方资料交付，教程须逐条绑定并写明未在本机验证。
  const documentedSource={doc_id:'readme-install',url:`https://github.com/test/tool0/blob/${'a'.repeat(40)}/README.md`,retrieved_at:time,path:'capture/text/readme-install.txt',sha256:sha256Text('官方安装步骤：连接设备后执行 sideload'),excerpt:'官方安装步骤：连接设备后执行 sideload'};
  await writeText(retryCtx.abs(documentedSource.path),'官方安装步骤：连接设备后执行 sideload');
  const documentedPlan:InstallPlan={...retriedPlan,verification_scope:'documented',documented_sources:[documentedSource],limitations:[...retriedPlan.limitations,'本机没有目标设备，设备侧步骤未在本机验证']};
  const documentedTutorial:Tutorial={...retryTutorial,limitations:[...retriedPlan.limitations,'本机没有目标设备，设备侧步骤未在本机验证'],verification_scope:'documented',documented_steps:[{step_id:'device-sideload',explanation:'连接设备后把安装包装到设备上',doc_id:'readme-install'}]};
  await retryCtx.writeJson('install_plan.json',documentedPlan);
  await retryCtx.writeJson('tutorial.json',documentedTutorial);
  const documented=await validateTutorial(retryCtx);
  if (documented.kind!=='repo') throw new Error('夹具应走仓库路径');
  const documentedMarkdown=renderTutorialMarkdown(documented.tutorial,documented.installation,documented.repository,documented.plan,retryCtx.deliverableVideo());
  assert.ok(documentedMarkdown.includes('未在本机验证') && documentedMarkdown.includes(documentedSource.url) && documentedMarkdown.includes(documentedSource.excerpt));
  await retryCtx.writeJson('install_plan.json',{...documentedPlan,verification_scope:'executed'});
  await assert.rejects(validateTutorial(retryCtx),/非 documented 范围/);
  await retryCtx.writeJson('install_plan.json',{...documentedPlan,documented_sources:[{...documentedSource,sha256:'0'.repeat(64)}]});
  await assert.rejects(validateTutorial(retryCtx),/哈希不符/);
  await retryCtx.writeJson('install_plan.json',{...documentedPlan,documented_sources:[{...documentedSource,excerpt:'官方不存在的步骤'}]});
  await assert.rejects(validateTutorial(retryCtx),/摘录不在原文中/);
  await retryCtx.writeJson('install_plan.json',{...documentedPlan,limitations:retriedPlan.limitations});
  await assert.rejects(validateTutorial(retryCtx),/未在本机验证/);
  await retryCtx.writeJson('install_plan.json',documentedPlan);
  await retryCtx.writeJson('tutorial.json',{...documentedTutorial,limitations:retriedPlan.limitations});
  await assert.rejects(validateTutorial(retryCtx),/未在本机验证/);
  await retryCtx.writeJson('tutorial.json',{...documentedTutorial,documented_steps:[{step_id:'device-sideload',explanation:'连接设备',doc_id:'missing-doc'}]});
  await assert.rejects(validateTutorial(retryCtx),/未登记的依据/);
  await retryCtx.writeJson('tutorial.json',documentedTutorial);
  await validateTutorial(retryCtx);
  await retryCtx.writeJson('tutorial.json',retryTutorial);
  await retryCtx.writeJson('install_plan.json',retriedPlan);
  passed('documented 验证范围只按登记的官方依据交付，未在本机验证必须写明，范围不一致即阻断');

  const changedCtx=await RunContext.create('wf-retry-script','dev'); contexts.push(changedCtx);
  const changedRel=`workspaces/wf-retry-script/${changedCtx.runId}`,changedWork=at(changedRel); workRoots.push(changedWork);
  await ensureDir(join(changedWork,'repo')); await ensureDir(join(changedWork,'clean'));
  await writeText(join(changedWork,'repo','README.md'),readme);
  await changedCtx.writeJson('repository.json',{...repository,content_id:'wf-retry-script',workspace:changedRel});
  await changedCtx.writeJson('translation.json',{...translation,content_id:'wf-retry-script'});
  await writeText(changedCtx.abs('readme/original.md'),readme);
  const changedLauncher=join(changedWork,'launch.mjs');
  await writeText(changedLauncher,"import{writeFileSync}from'node:fs';writeFileSync('ready.txt','ready');console.log('launcher ready');\n");
  const changedPlan:InstallPlan={...plan,content_id:'wf-retry-script',steps:[
    {id:'install',kind:'install',executable:process.execPath,args:['-e',"console.log('installed')"],cwd:'repo',timeout_ms:15000,expected_exit:0,expected_output:'installed',explanation:'夹具',resolves:[]},
    {id:'launch',kind:'one_click',executable:process.execPath,args:[changedLauncher],cwd:'clean',timeout_ms:15000,expected_exit:0,expected_output:'launcher ready',explanation:'夹具',resolves:[]},
    {id:'verify',kind:'verify',executable:process.execPath,args:['-e',"const fs=require('node:fs');if(!fs.existsSync('../repo/allow'))process.exit(1);console.log('verified')"],cwd:'clean',timeout_ms:15000,expected_exit:0,expected_output:'verified',explanation:'夹具',resolves:[]},
  ],one_click:{path:'launch.mjs',sha256:await sha256File(changedLauncher),step_id:'launch'}};
  await changedCtx.writeJson('install_plan.json',changedPlan);
  await assert.rejects(installStage(changedCtx,planCommandsHash(changedPlan)),/未通过/);
  await writeText(join(changedWork,'repo','allow'),'ok');
  await writeText(changedLauncher,"import{writeFileSync}from'node:fs';writeFileSync('ready.txt','changed');console.log('launcher ready');\n");
  changedPlan.one_click.sha256=await sha256File(changedLauncher);
  await changedCtx.writeJson('install_plan.json',changedPlan);
  const changedResult=await installStage(changedCtx,planCommandsHash(changedPlan),{retry:true});
  assert.deepEqual(changedResult.retry?.reused_steps,['install']);
  assert.equal(await readFile(join(changedWork,'clean','ready.txt'),'utf8'),'changed');
  passed('启动脚本改动后必须重新执行一键步骤，不能沿用旧成功记录');

  // 联网体检的判定是纯函数：直连/只有代理通/都不通要分开说。
  const savedHttpsProxy = process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY = 'http://127.0.0.1:7890';
  assert.deepEqual(proxySummary(), {present:true, hasCredentials:false, sanitized:true});
  process.env.HTTPS_PROXY = `http://user:${'pa'}${'ss'}@127.0.0.1:7890`;
  assert.equal(proxySummary().hasCredentials, true);
  if (savedHttpsProxy === undefined) delete process.env.HTTPS_PROXY; else process.env.HTTPS_PROXY = savedHttpsProxy;
  const probe = (id: string, mode: 'proxy'|'direct', ok: boolean) => ({id, url:'https://example.org', mode, ok, status: ok ? 'HTTP 200' : 'exit 28', seconds: 1, note:''});
  const directOk = networkVerdict([probe('github','direct',true), probe('huggingface','direct',false), probe('huggingface','proxy',true)]);
  assert.ok(directOk.some(line => line.includes('直连可用：github')), JSON.stringify(directOk));
  assert.ok(directOk.some(line => line.includes('只有代理通：huggingface')), JSON.stringify(directOk));
  const allDead = networkVerdict([probe('github','direct',false), probe('github','proxy',false)]);
  assert.ok(allDead.some(line => line.includes('本次都不通：github')), JSON.stringify(allDead));
  passed('联网体检分开报告直连、仅代理、都不通的站点');
  const translatedReadme = await readFile(ctx.abs('readme/README.zh-CN.md'), 'utf8');
  await rm(ctx.abs('translation.json'));
  await rm(ctx.abs('readme/README.zh-CN.md'));
  const verificationOnly = await validateVerification(ctx);
  assert.equal(verificationOnly.kind, 'repo');
  assert.equal(verificationOnly.tutorial, null);
  await assert.rejects(() => validateTutorial(ctx), /教程为按需材料/);
  await ctx.writeJson('translation.json', { ...translation, sections: [{ source: 'A tool.', zh: '摘要不能冒充全文' }] });
  await assert.rejects(() => validateVerification(ctx), /完整覆盖/);
  await ctx.writeJson('translation.json', translation);
  await writeText(ctx.abs('readme/README.zh-CN.md'), translatedReadme);
  passed('介绍视频无需翻译或教程仍核对真实安装；主动提供的无效译文照常阻断');
  const tutorial:Tutorial={schema_version:'1.0.0',content_id:ctx.contentId,inherit_plan_notes:true,title:'测试工具小白一键部署',introduction:'测试流程，不是实际选题',prerequisites:plan.prerequisites,reader_guide:{preparation:'准备空目录并打开终端。',launch:`运行 node "教程包/launcher/${plan.one_click.path.split('/').at(-1)!}" one-click，确认输出 ${plan.steps.find(s=>s.id===plan.one_click.step_id)!.expected_output}。`,verification:`再运行 node "教程包/launcher/${plan.one_click.path.split('/').at(-1)!}" verify，确认输出 verified。`,next_steps:'执行完成后退出终端。'},steps:plan.steps.map(s=>({step_id:s.id,explanation:'实际夹具步骤'})),troubleshooting:[{failed_step_id:'install',cause:'测试特意构造的错误',fix_step_ids:['fix'],resolution:'修复步骤退出 0'}],limitations:plan.limitations};
  await ctx.writeJson('tutorial.json',tutorial);await validateTutorial(ctx);passed('教程与报错/解决/验证一一绑定');
  await rm(ctx.abs('translation.json'));
  await rm(ctx.abs('readme/README.zh-CN.md'));
  await validateTutorial(ctx);
  assert.ok(!renderTutorialMarkdown(tutorial,result,repository,plan,ctx.deliverableVideo(),false).includes('README.zh-CN.md'));
  await ctx.writeJson('translation.json', translation);
  await writeText(ctx.abs('readme/README.zh-CN.md'), translatedReadme);
  passed('教程可单独提供，无译文时不生成无效的中文 README 链接');
  const editedPlan={...plan,prerequisites:[...plan.prerequisites,'改过的散文前提'],limitations:[...plan.limitations,'改过的散文限制'],reviewed_at:time};
  await ctx.writeJson('install_plan.json',editedPlan);
  await validateTutorial(ctx);passed('只改计划里的前提/限制等散文，不触发安装重跑与交付阻断');
  const inherited=tutorialNotes(tutorial,editedPlan);
  assert.equal(inherited.prerequisites.filter(item=>item==='改过的散文前提').length,1);
  assert.ok(renderTutorialMarkdown({...tutorial,prerequisites:[]},result,repository,editedPlan,ctx.deliverableVideo()).includes('改过的散文前提'));
  passed('教程直接继承计划前提，渲染时去重追加');
  await ctx.writeJson('install_plan.json',plan);await validateTutorial(ctx);
  const markdown=renderTutorialMarkdown(tutorial,result,repository,plan,ctx.deliverableVideo());
  assert.ok(markdown.includes('evidence/install.png') && markdown.includes('修复步骤退出 0') && markdown.includes('非终端原屏'));
  assert.ok(markdown.indexOf('跟着操作') < markdown.indexOf('本次验证记录') && markdown.includes('确认输出 verified。'));
  assert.ok(renderTutorialMarkdown({...tutorial,troubleshooting:[]},result,repository,plan,ctx.deliverableVideo()).includes('本次安装未发生报错'));passed('教程成稿模板包含译文/脚本/证据/排错；明确无报错口径');
  const pdfStage=ctx.abs('pdf-test'); await ensureDir(pdfStage);
  // 交付组包与交付预演共用同一个证据复制函数：预演 PDF 不能因为缺图直接报 ENOENT。
  await copyInstallationEvidence(ctx,result,pdfStage);
  for (const attempt of result.attempts) {
    assert.ok(await pathExists(join(pdfStage,'evidence',`${attempt.step_id}.png`)) && await pathExists(join(pdfStage,'evidence',`${attempt.step_id}.txt`)));
  }
  passed('安装证据按步骤复制到目标目录（交付包与预演共用）');
  const pdfPath=join(pdfStage,'tutorial.pdf'); await renderTutorialPdf(ctx,markdown,pdfStage,pdfPath);
  const pdf=await readFile(pdfPath); assert.equal(pdf.subarray(0,5).toString(),'%PDF-'); assert.ok(pdf.length>10000); passed('实际浏览器生成包含教程与证据截图的 PDF');
  // 标题是交付物：按平台各落一份 txt，只抄 script.json 的候选原文。
  const titleScript={title_candidates:{douyin:['用 3 个命令跑通部署','本地跑起工具甲的两种方式','装完就能用的开源工具'],xiaohongshu:['工具甲怎么装：3 步','开源工具甲上手记录']}};
  assert.equal(TITLE_FILES.length, TITLE_PLATFORMS.length);
  assert.deepEqual(TITLE_FILES, ['标题-抖音.txt','标题-小红书.txt']);
  const douyinTitles=renderTitleFile(TITLE_PLATFORMS[0]!,titleScript);
  assert.ok(douyinTitles.includes('抖音标题（3 条候选') && douyinTitles.includes('1. 用 3 个命令跑通部署') && douyinTitles.includes('3. 装完就能用的开源工具'));
  assert.ok(!douyinTitles.includes('开源工具甲上手记录'));
  assert.throws(()=>renderTitleFile(TITLE_PLATFORMS[1]!,{title_candidates:{douyin:[],xiaohongshu:[]}}),/没有小红书标题候选/);
  passed('按平台交付标题 txt，空候选直接阻断');
  // 发布链路已下线：没有发布配置、没有发布实现，标题 txt 只随本地交付包给出。
  assert.equal(await pathExists(at('config','publish.json')),false);
  assert.equal(await pathExists(at('config','publish.example.json')),false);
  passed('发布链路已下线：项目里不再有平台发布配置');
  const forbiddenTitle={title_candidates:{douyin:['x'.repeat(200)],xiaohongshu:['x'.repeat(200)]}};
  await assertPublic(renderTitleFile(TITLE_PLATFORMS[0]!,forbiddenTitle)); passed('标题文件里的长文本照样过公开性检查');
  await ctx.writeJson('tutorial.json',{...tutorial,troubleshooting:[]});await assert.rejects(validateTutorial(ctx),/实际失败一一对应/);await ctx.writeJson('tutorial.json',tutorial);passed('不能遗漏真实错误或伪造无报错');
  await writeText(ctx.abs(result.attempts[0]!.log_path),'forged log');await assert.rejects(validateTutorial(ctx),/哈希/);passed('真实安装日志被修改后拒绝交付');
  await assert.rejects(deliveryStage(ctx),/夹具/);passed('自检不能作为真实视频＋教程交付');
  await assert.rejects(inside(work,'../../../../AGENTS.md'));passed('阻断目录逃逸');
  assert.throws(()=>assertDeploymentExecutable(at('AGENTS.md'),work),/拒绝宿主任意程序/);passed('动态程序仅允许既有引导工具或当前 run 工作区');
  await assert.rejects(assertPublic('ghp_'+'a'.repeat(36)),/密钥/);
  await assert.rejects(assertPublic('Authorization: Bearer '+ 'a'.repeat(32)),/密钥/);
  await assertPublic('Use Bearer authentication for the Bot API.'); // 说明文字里的 Bearer 不是凭据
  assert.equal(deploymentEnv(work).OPENAI_API_KEY,undefined);passed('不继承模型密钥，敏感文本禁止落盘；Bearer 凭据形状才拦');
  // 代理透传：直连 github.com 被拦的机器靠它 clone 固定提交；带 userinfo 的值按凭据处理。
  const savedProxy={http:process.env.HTTP_PROXY,https:process.env.HTTPS_PROXY};
  process.env.HTTPS_PROXY='http://127.0.0.1:7890';process.env.HTTP_PROXY=`http://user:${'pa'}${'ss'}@127.0.0.1:7890`;
  const proxyEnv=deploymentEnv(work);
  assert.equal(proxyEnv.HTTPS_PROXY,'http://127.0.0.1:7890','不含凭据的代理必须透传');
  assert.equal(proxyEnv.HTTP_PROXY,undefined,'带账号密码的代理值不得透传');
  if(savedProxy.http===undefined)delete process.env.HTTP_PROXY;else process.env.HTTP_PROXY=savedProxy.http;
  if(savedProxy.https===undefined)delete process.env.HTTPS_PROXY;else process.env.HTTPS_PROXY=savedProxy.https;
  passed('安装执行器只透传不含凭据的代理变量');
  const installTemp = join(scratchRoot(ctx.contentId, ctx.runId), 'cache-probe');
  const cacheProbe = await execute(process.execPath, ['-e', "process.stdout.write(JSON.stringify(['npm_config_cache','PIP_CACHE_DIR','UV_CACHE_DIR','XDG_CACHE_HOME'].map(key=>process.env[key])))"], work, 10_000, { temp: installTemp });
  assert.equal(cacheProbe.code, 0, cacheProbe.output);
  assert.deepEqual(JSON.parse(cacheProbe.output), ['npm', 'pip', 'uv', ''].map(name => join(installTemp, 'cache', name)));
  passed('真实安装子进程的 npm/pip/uv 下载缓存全部指向本次临时目录');
  const timeout=await execute(process.execPath,['-e','setTimeout(()=>{},30000)'],work,100);assert.equal(timeout.timedOut,true);assert.notEqual(timeout.code,0);passed('超时为失败而不是退出成功');
  const failed=await RunContext.create('selftest-workflow-failure','dev');contexts.push(failed);
  const failedRel=`workspaces/${failed.contentId}/${failed.runId}`, failedWork=at(failedRel);workRoots.push(failedWork);
  await ensureDir(join(failedWork,'repo'));await ensureDir(join(failedWork,'clean'));
  await writeText(join(failedWork,'repo/README.md'),readme);await writeText(failed.abs('readme/original.md'),readme);
  await writeText(join(failedWork,'deploy.mjs'),await readFile(join(work,'deploy.mjs'),'utf8'));
  await failed.writeJson('repository.json',{...repository,content_id:failed.contentId,workspace:failedRel});
  await failed.writeJson('translation.json',{...translation,content_id:failed.contentId});
  await failed.writeJson('install_plan.json',{...plan,content_id:failed.contentId,steps:plan.steps.map(s=>({...s,resolves:[],args:s.id==='launch'?[join(failedWork,'deploy.mjs')]:s.args}))});
  await assert.rejects(installStage(failed,await sha256File(failed.abs('install_plan.json'))),/未通过/);
  const stopped=await contract<{status:string;attempts:unknown[]}>(failed.dir,'installation');assert.equal(stopped.status,'blocked');assert.equal(stopped.attempts.length,1);passed('未解决失败真实阻断，不继续执行一键或功能验证');
  extraPaths.push(at('.scratch',ctx.contentId),at('.scratch',failed.contentId));

  // —— 目录边界与交付后清理 ——
  const cleanCtx=await RunContext.create('wf-cleanup','dev');contexts.push(cleanCtx);
  const cleanWork=`workspaces/wf-cleanup/${cleanCtx.runId}`, cleanScan='scan-2026-10-30t120000z', cleanScratch=`.scratch/wf-cleanup/${cleanCtx.runId}`;
  extraPaths.push(at('scan',cleanScan),at('input','wf-cleanup'),at('.scratch','wf-cleanup'));
  await ensureDir(join(at(cleanWork),'repo'));await writeText(join(at(cleanWork),'repo','package.json'),'{"name":"one-click-installed"}');
  await ensureDir(join(at(cleanScratch),'tmp'));await writeText(join(at(cleanScratch),'tmp','npm-debug.log'),'temp');
  await ensureDir(at('scan',cleanScan));await writeText(at('scan',cleanScan,'trending.json'),'{}');
  await ensureDir(at('input','wf-cleanup'));await writeJson(at('input','wf-cleanup','input.json'),{schema_version:'1.0.0',content_id:'wf-cleanup',scan_id:cleanScan});
  await cleanCtx.writeJson('repository.json',{...repository,content_id:'wf-cleanup',workspace:cleanWork});
  const cleanPlan=await planCleanup(cleanCtx);
  for(const kind of ['workspace','run','scan','input','scratch'] as const) assert.ok(cleanPlan.entries.some(e=>e.kind===kind),`缺少 ${kind} 清理目标`);
  assert.ok(cleanPlan.entries.every(e=>e.path.split('/').length>=2));passed('清理清单只含本次 run 的工作区/run/scan/input/临时目录，且拒绝顶层目录');

  const tampered=await readJson<RunFile>(join(cleanCtx.dir,'run.json'));
  tampered.stages.push({name:'evil',executor:'test',executor_version:'1.0.0',input_hash:'0'.repeat(64),output_files:['../outside.txt'],started_at:time,finished_at:time,cost:{amount:0,currency:'CNY'},retries:0,error_type:null,status:'OK',cached:false});
  await writeJson(join(cleanCtx.dir,'run.json'),tampered);
  assert.equal((await auditRunContainment(cleanCtx)).ok,false);passed('记录里的产物路径越出项目目录即被边界审计拦住');
  tampered.stages.pop();await writeJson(join(cleanCtx.dir,'run.json'),tampered);
  assert.equal((await auditRunContainment(cleanCtx)).ok,true);
  // 真实 run.json 里两种基准混用：阶段产物相对 run 目录（repository.json），成片相对项目根（output/…）。
  // 两种都要能通过；这是夹具之前没覆盖的形态（旧实现把 run 目录相对路径也当项目根相对解析，直接误报越界）。
  tampered.stages.push({name:'recorded',executor:'test',executor_version:'1.0.0',input_hash:'0'.repeat(64),output_files:['repository.json',`output/${new Date().toISOString().slice(0,10)}/wf-cleanup-${cleanCtx.runId}.mp4`],started_at:time,finished_at:time,cost:{amount:0,currency:'CNY'},retries:0,error_type:null,status:'OK',cached:false});
  await writeJson(join(cleanCtx.dir,'run.json'),tampered);
  assert.equal((await auditRunContainment(cleanCtx)).ok,true);passed('run 目录相对与项目根相对的产物路径都能通过边界审计');
  tampered.stages.pop();await writeJson(join(cleanCtx.dir,'run.json'),tampered);
  await assert.rejects(writeText(at('..','__boundary_probe__.txt'),'x'),/拒绝写出项目目录/);
  assertCurrentDirectoryIsProjectRoot();passed('写出项目目录之外直接报错，命令必须在项目根执行');

  await assert.rejects(cleanupAfterDelivery(cleanCtx),/缺少|不存在|交付/);passed('未通过交付校验的 run 不清理');
  const cleanOutcome=await applyCleanup(cleanPlan);assert.equal(cleanOutcome.failures.length,0);
  for(const entry of cleanPlan.entries) assert.equal(await pathExists(at(entry.path)),false,`${entry.path} 应已删除`);
  assert.equal(await pathExists(join(at(cleanWork),'repo','package.json')),false);
  assert.equal(await pathExists(cleanCtx.dir),false);passed('清理删掉工作区（含测试安装的项目）/run/scan/input/临时目录');

  await assert.rejects(checkDelivered('output/'+today+'/obsolete-tutorial'),/当前|标题|titles/);
  passed('拒绝旧教程交付入口；最终文件与清理验证由 final-delivery 回归覆盖');

  // 教程文本必须在交付前机器可判定：本次真实事故是反斜杠被吞后命令变成 launcherlauncher.mjs。
  const tutorialPlan: InstallPlan = { ...plan, one_click: { ...plan.one_click, path: 'launcher/deploy.mjs' } };
  const tutorialInstallation = { ...result, attempts: plan.steps.map((step, index) => ({ ...result.attempts[index]!, step_id: step.id })) };
  const okTutorial: Tutorial = { ...tutorial, reader_guide: {
    preparation: '解压教程包，新建空目录。',
    launch: '执行 node "教程包/launcher/deploy.mjs" one-click，确认输出 launcher ready。',
    verification: '执行 node "教程包/launcher/deploy.mjs" verify，确认输出 verified。',
    next_steps: '删除目录即可退出。',
  }, steps: plan.steps.map(step => ({ step_id: step.id, explanation: '实际步骤' })) };
  assert.equal(checkTutorialText(okTutorial, tutorialPlan, tutorialInstallation).filter(item => item.status !== 'pass').length, 0);
  const mangled: Tutorial = { ...okTutorial, reader_guide: { ...okTutorial.reader_guide, launch: '执行 node "教程包launcherdeploy.mjs" one-click，确认输出 launcher ready。' } };
  const mangledCodes = checkTutorialText(mangled, tutorialPlan, tutorialInstallation).filter(item => item.status === 'blocked').map(item => item.code);
  assert.ok(mangledCodes.includes('TD-01') || mangledCodes.includes('TD-02'), mangledCodes.join(','));
  // 盘符被吐真拦；但 host:port（localhost:5391）不是盘符，不能误报。
  const ported: Tutorial = { ...okTutorial, reader_guide: { ...okTutorial.reader_guide, launch: '执行 node "教程包/launcher/deploy.mjs" one-click 后打开 http://localhost:5391，确认输出 launcher ready。' } };
  assert.equal(checkTutorialText(ported, tutorialPlan, tutorialInstallation).filter(item => item.code === 'TD-02' && item.status !== 'pass').length, 0);
  const driveEaten: Tutorial = { ...okTutorial, reader_guide: { ...okTutorial.reader_guide, preparation: '解压到 C:tutorial 目录。' } };
  assert.ok(checkTutorialText(driveEaten, tutorialPlan, tutorialInstallation).some(item => item.code === 'TD-02' && item.status === 'blocked'));
  passed('教程命令与成功标志可机器校验：字符被吞即阻断，host:port 不算盘符吞字符');

  // 配音前先按字数估时长：太短/太长都该在 TTS 之前报出来。
  const pipelineConfig = await loadPipelineConfig();
  const pacingShort = checkPacing({
    schema_version: '1.0.0', content_id: ctx.contentId, generated_at: new Date().toISOString(),
    producer: { stage: 'test', executor: 'test', executor_version: '1.0.0', mode: 'dev' },
    template: 'single_tool',
    lines: [{ line_id: 'L01', text: '很短。', origin: 'editorial', kind: 'voice' }],
    title_candidates: { douyin: [], xiaohongshu: [] },
    range_disclaimer: 'x', ai_disclosure: { used_ai_generation: true, statement: 'x' },
  } as never, pipelineConfig);
  assert.equal(pacingShort[0]!.code, 'VS-01');
  assert.equal(pacingShort[0]!.status, 'fail');
  passed('按字数预付时长：太短的脚本在配音前就报警');

  // 构件回源探测的判定是纯函数：读者拿不到构件就不能交付，显式降级才放行。
  const deadProbes = [{ id: 'x', url: 'https://example.org/x.zip', sha256: 'a'.repeat(64), bytes: 10, status: 404, content_length: null, reachable: false, checked_at: new Date().toISOString() }];
  assert.throws(() => assertArtifactsReachable(tutorialPlan, deadProbes, false), /取不到/);
  assert.doesNotThrow(() => assertArtifactsReachable(tutorialPlan, deadProbes, true));
  passed('构件地址失效默认阻断，--allow-dead-artifact 才能降级');

  // qa.json 只有时间戳变化时，稳定摘要不变；真的改了断言才变。
  const qaPath = ctx.abs('qa-digest.json');
  await writeJson(qaPath, { schema_version: '1.0.0', content_id: ctx.contentId, generated_at: '2026-01-01T00:00:00Z', summary: { overall: 'pass' } });
  const firstDigest = await stableJsonDigest(qaPath);
  await writeJson(qaPath, { schema_version: '1.0.0', content_id: ctx.contentId, generated_at: '2026-01-02T00:00:00Z', summary: { overall: 'pass' } });
  assert.equal(await stableJsonDigest(qaPath), firstDigest);
  await writeJson(qaPath, { schema_version: '1.0.0', content_id: ctx.contentId, generated_at: '2026-01-02T00:00:00Z', summary: { overall: 'fail' } });
  assert.notEqual(await stableJsonDigest(qaPath), firstDigest);
  passed('qa.json 用稳定摘要入账：重跑检查不算内容变化');

  // 返工现场：同内容存在更新的已交付 run 时，旧 run 才算被取代。
  const runSummary = (runId: string, delivered: boolean) => ({ contentId: 'wf-x', runId, status: 'OK', minutes: null, failedStages: [] as string[], delivered, workspaceBytes: 1 });
  const superseded = supersededRuns([runSummary('a', false), runSummary('b', true), runSummary('c', false)]);
  assert.equal(superseded?.baseline.runId, 'b');
  assert.deepEqual(superseded?.removable.map(run => run.runId), ['a']);
  assert.equal(supersededRuns([runSummary('a', false)]), null);
  // 已交付的旧 run 留着自己的交付记录，不参与回收；更新的未交付 run 也不算被取代。
  assert.deepEqual(supersededRuns([runSummary('a', true), runSummary('b', true)])?.removable, []);
  passed('被取代的返工 run 只在同内容有更新已交付 run 时可回收');

  console.log(`\n工作流 ${checks} 项通过（本地离线夹具；未安装真实第三方工具，未渲染正式视频）`);
} finally {
  await cleanupTestRuns(contexts);
  for(const path of extraPaths) await rm(path,{recursive:true,force:true});
  for(const root of workRoots) {
    await rm(root,{recursive:true,force:true});
    try {await rmdir(dirname(root));} catch (error) {if (!['ENOTEMPTY','ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;}
  }
  try {await rmdir(at('output',new Date().toISOString().slice(0,10)));} catch (error) {if (!['ENOTEMPTY','ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;}
}
