/** 真实公开页面交互录制。录制源帧率由 ffprobe 测量，绝不标成原生 60fps。 */
import { launchChromium, type BrowserContext, type Locator, type Page } from '../lib/browser.ts';
import { loadPipelineConfig } from '../lib/config.ts';
import { at, ensureDir } from '../lib/fsx.ts';
import { sha256File } from '../lib/hash.ts';
import { contract, assertContract, assertPublic } from '../lib/workflow-io.ts';
import { browserRobotsFetcher, createFetchGate } from '../lib/fetch-page.ts';
import { mediaCommand, probeFile } from '../lib/media-tools.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import { scratchRoot } from '../lib/scratch.ts';
import type { CaptureConfig } from '../lib/config.ts';
import type { CaptureAction, RecordingPlan, Recordings } from '../lib/production.ts';
import { recordingPlanIssues } from './checks.ts';
import type { ToolInput } from '../lib/artifacts.ts';

type ClipPlan = RecordingPlan['clips'][number];

async function openPublicPage(context: BrowserContext, clip: ClipPlan, officialOrigins: Set<string>, config: CaptureConfig): Promise<Page> {
  const url = new URL(clip.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !officialOrigins.has(url.origin)) {
    throw new Error('录屏地址必须是本次正式取证的官方来源');
  }
  const gate = createFetchGate({ settings: config, robotsFetcher: browserRobotsFetcher(context), scope: 'record' });
  const decision = await gate.admit(url);
  if (!decision.allowed) throw new Error(decision.reason);
  await context.route('**/*', async route => {
    const request = route.request();
    if (!['GET', 'HEAD'].includes(request.method())) return route.abort('blockedbyclient');
    if (request.isNavigationRequest()) {
      const target = new URL(request.url());
      if (!officialOrigins.has(target.origin) || !(await gate.admit(target)).allowed) return route.abort('blockedbyclient');
      await gate.waitTurn(target);
    }
    return route.continue();
  });
  const page = await context.newPage();
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: config.timeout_ms });
  if (!response?.ok()) throw new Error(`录制页面 HTTP ${response?.status()}`);
  await page.waitForTimeout(700);
  const text = await page.locator('body').innerText();
  await assertPublic(text);
  if (/verify you are human|checking your browser|access denied|请完成验证|验证码|扫码登录/i.test(text)) throw new Error('页面需要验证或登录，不绕过限制');
  return page;
}

async function focusRegion(page: Page, clip: ClipPlan) {
  const focus = page.locator(clip.focus_selector);
  if (await focus.count() !== 1) throw new Error(`focus_selector 必须唯一：${clip.clip_id}`);
  await focus.scrollIntoViewIfNeeded({ timeout: 3000 });
  const box = await focus.boundingBox();
  if (!box || box.width < 100 || box.height < 100 || !(await focus.isVisible())) throw new Error('焦点区域不可见或过小');
  if (box.x < 0 || box.y < 0 || box.x + box.width > clip.viewport.width || box.y + box.height > clip.viewport.height) {
    throw new Error('focus_selector 必须完整位于视口内，请调整取景或 viewport');
  }
  return { focus, box };
}

async function actionTarget(page: Page, action: Extract<CaptureAction, { selector: string }>): Promise<Locator> {
  const target = page.locator(action.selector);
  if (await target.count() !== 1) throw new Error(`操作定位不唯一：${action.selector}`);
  if (!(await target.isVisible())) throw new Error(`操作目标不可见：${action.selector}`);
  if (action.type === 'click') {
    const forbidden = await target.evaluate(el => el.matches('input,button[type=submit],[role=checkbox]') || !!el.closest('form') || /登录|购买|订阅|支付|删除|授权|sign in|log in|buy|checkout|subscribe|delete|authorize/i.test(el.textContent ?? ''));
    if (forbidden) throw new Error('拒绝表单、登录、付费、授权或写入操作');
  }
  return target;
}

export async function recordStage(ctx: RunContext): Promise<Recordings> {
  const plan=await contract<RecordingPlan>(ctx.dir,'recording_plan');
  if(plan.content_id!==ctx.contentId)throw new Error('录制计划主体不符');
  const planIssues = recordingPlanIssues(plan);
  if (planIssues.length) throw new Error(planIssues.join('; '));
  const config=await loadPipelineConfig(),scratch=scratchRoot(ctx.contentId,ctx.runId);
  return ctx.runStage({name:'record',executor:'src/stages/record.ts',executorVersion:'2.0.0',inputs:['recording_plan.json','input/input.json',at('config/pipeline.json')],maxRetries:0},async()=>{
    const input=await contract<ToolInput>(ctx.abs('input'),'input');
    const officialOrigins=new Set(input.pages.map(p=>new URL(p.url).origin));
    const planHash=await sha256File(ctx.abs('recording_plan.json'));
    const result:Recordings={schema_version:'2.0.0',content_id:ctx.contentId,plan_hash:planHash,mode:plan.mode,limitations:plan.limitations,clips:[]};
    if(plan.mode==='interactive'){
      const browser=await launchChromium(config.capture,scratch);
      try {
        // 先检查所有片段的初始页面，不执行计划动作，也不创建录像文件。
        const issues: string[] = [];
        for (const clip of plan.clips) {
          const context = await browser.newContext({ viewport: clip.viewport, userAgent: config.capture.user_agent, acceptDownloads: false, serviceWorkers: 'block' });
          try {
            const page = await openPublicPage(context, clip, officialOrigins, config.capture);
            await focusRegion(page, clip);
            for (const action of clip.actions) {
              if (action.type === 'hover' || action.type === 'click') {
                try { await actionTarget(page, action); }
                catch (error) { issues.push(`${clip.clip_id}: ${(error as Error).message}`); }
              }
            }
          } catch (error) { issues.push(`${clip.clip_id}: ${(error as Error).message}`); }
          finally { await context.close(); }
        }
        if (issues.length) throw new Error(`录制预检未通过：\n- ${issues.join('\n- ')}`);
        for(const clip of plan.clips){
        const url=new URL(clip.url);
        const context=await browser.newContext({viewport:clip.viewport,recordVideo:{dir:ctx.abs('recordings/raw'),size:clip.viewport},userAgent:config.capture.user_agent,acceptDownloads:false,serviceWorkers:'block'});
        try{
          const recordingStarted=Date.now();
          const page = await openPublicPage(context, clip, officialOrigins, config.capture);
          const { focus, box } = await focusRegion(page, clip);
          const video=page.video();if(!video)throw new Error('浏览器未启动真实录制');
          // 从聚焦完毕的位置开始，排除页面载入与等待。
          const rawStart=Date.now();
          for(const action of clip.actions){
            if((Date.now()-rawStart)/1000>clip.max_seconds)throw new Error('操作片段超出计划时长');
            if(action.type==='hover'||action.type==='click'){
              const target = await actionTarget(page, action);
              if(action.type==='click') await target.click({timeout:3000});
              else await target.hover({timeout:3000});
            }else if(action.type==='scroll')await page.mouse.wheel(0,action.pixels);
            await page.waitForTimeout(action.hold_ms);
          }
          const duration=(Date.now()-rawStart)/1000;
          if(duration>clip.max_seconds+.5)throw new Error('操作片段超出计划时长');
          const shot=`recordings/${clip.clip_id}.png`;await ensureDir(ctx.abs('recordings'));await focus.screenshot({path:ctx.abs(shot),timeout:3000});
          await page.close();await context.close();
          const raw=await video.path(),meta=await probeFile(raw,scratch);
          // 原始录制从 newPage 开始；按实测操作起止裁掉加载空档。
          const start=Math.max(0,(rawStart-recordingStarted)/1000),path=`recordings/${clip.clip_id}.mp4`;
          await mediaCommand('ffmpeg',['-y','-ss',String(start),'-i',raw,'-t',String(duration),'-an','-vf',`crop=${Math.floor(box.width/2)*2}:${Math.floor(box.height/2)*2}:${Math.floor(box.x/2)*2}:${Math.floor(box.y/2)*2},fps=30`,'-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',ctx.abs(path)],scratch);
          const output=await probeFile(ctx.abs(path),scratch);
          result.clips.push({clip_id:clip.clip_id,source_url:url.href,retrieved_at:nowIso(),path,sha256:await sha256File(ctx.abs(path)),screenshot_path:shot,screenshot_sha256:await sha256File(ctx.abs(shot)),source_fps:meta.fps,duration_s:output.duration,width:output.width,height:output.height,plan_hash:planHash});
        }finally{await context.close();}
      }}finally{await browser.close();}
    }
    await assertContract('recordings',result);await ctx.writeJson('recordings.json',result);
    ctx.noteOutputs(['recordings.json',...result.clips.flatMap(c=>[c.path,c.screenshot_path])]);return result;
  });
}
