import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lstatSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, join, dirname } from 'node:path';
import { inside, localDirectory } from './config.ts';
import { caseImagePath, readCaseImage } from './case-image.ts';
import { checkpointTime, receiptTime, usableMetric } from './checkpoints.ts';
import { acquireJobLock } from './job-lock.ts';
import type * as S from '../../schema/src/index.ts';
import { DEFAULT_PI_SETTINGS } from '../../schema/src/index.ts';
import { WorkbenchStore } from './store.ts';
import * as V from './validation.ts';
import { qualityGate, scanCompliance, diagnoseMetrics, coverSvg, parseMetricsCsv, validateTransition } from './domain.ts';
import { ingestRadar, saveTranscript } from './radar.ts';
const now=()=>new Date().toISOString();
export class WorkbenchService {
 readonly store:WorkbenchStore;
 readonly settings:S.WorkbenchSettings;
 readonly rootDir:string;
 private readonly external?: (request:S.WorkRequest)=>Promise<unknown>;
 constructor(options:{rootDir:string;dbPath?:string;settings?:S.WorkbenchSettings;external?:(request:S.WorkRequest)=>Promise<unknown>}) {
  this.rootDir=realpathSync(options.rootDir);
  this.settings=options.settings??{rootDir:this.rootDir,dataDir:join(this.rootDir,'.workbench'),dailyDouyin:1,dailyXhs:1,tools:[],autoDiscovery:false,douyinDraftEnabled:false,browserEnabled:false,schedulerEnabled:false,asrProfile:'sensevoice',...DEFAULT_PI_SETTINGS};
  const requestedPath=options.dbPath??join(this.rootDir,'.workbench','workbench.sqlite');
  let dbPath=requestedPath;
  if(requestedPath!==':memory:') {
   dbPath=resolve(this.rootDir,requestedPath);
   const rel=relative(this.rootDir,dbPath);
   if(rel==='..'||rel.startsWith('../')||rel.startsWith('..\\')||isAbsolute(rel))throw new Error('数据库必须在 rootDir 项目内');
   localDirectory(this.rootDir,dirname(dbPath));
   for(const path of [dbPath,`${dbPath}-wal`,`${dbPath}-shm`])if(lstatSync(path,{throwIfNoEntry:false})){inside(this.rootDir,path);if(!statSync(path).isFile())throw new Error('数据库路径必须为项目内普通文件');}
  }
  this.store=new WorkbenchStore(dbPath);
  this.external=options.external;
 }
 close():void {this.store.close();}
 private path(path:string):string {
  const resolved=inside(this.rootDir,path);
  if(!statSync(resolved).isFile())throw new Error('文件必须存在且位于 rootDir 内');
  return resolved;
 }
 private clean(text:string):void {if(scanCompliance(text).some(i=>i.severity==='error'))throw new Error('合规门禁未通过');}
 private latest(topicId:string):S.Script|undefined {return this.store.all('scripts').filter(s=>s.topicId===topicId).sort((a,b)=>b.version-a.version)[0];}
 private checkedScript(id:string):{script:S.Script;topic:S.Topic} {
  const script=this.store.get('scripts',id),topic=this.store.get('topics',script.topicId);
  if(!qualityGate(script,topic).passed)throw new Error('质量门禁未通过');
  this.clean([script.chosenHook,script.dyTitle,script.xhsTitle,script.coverSpec.headline,script.coverSpec.subtitle,script.trimmedBody].join('\n'));
  return {script,topic};
 }
 private checkJob(job:S.PublishJobInput,operation:'queue'|'receipt'='queue'):S.PublishJobInput {
  const {topic}=this.checkedScript(job.scriptId);
  if(operation==='queue'&&this.latest(topic.id)?.id!==job.scriptId)throw new Error('仅可将本选题的最新定稿加入队列或准备填表。');
  if(!['production','publish_pending'].includes(topic.status))throw new Error('选题尚未进入 production');
  if(!topic.targetPlatforms.includes(job.platform))throw new Error('发布平台不在选题目标内');
  if(!job.mediaPaths.length)throw new Error('媒体不能为空');
  const local=(path:string)=>relative(this.rootDir,this.path(path));
  const mediaPaths=job.mediaPaths.map(local),coverPath=local(job.coverPath);
  this.clean([job.payload.title,job.payload.body,...job.payload.hashtags,job.payload.declaration].join('\n'));
  if(job.platform==='xiaohongshu'&&Array.from(job.payload.title).length>20)throw new Error('小红书标题不能超过20字');
  return {...job,mediaPaths,coverPath};
 }
 private saveMetrics(input:S.MetricsInput):S.MetricsSnapshot {
  const data=V.parseMetrics(input);const job=this.store.get('publish_jobs',data.publishJobId);
  const clock=Date.now();
  const published=receiptTime(job,clock);
  if(published===null)throw new Error('尚无发布收据，不能录入指标');
  if(clock<checkpointTime(published,data.checkpoint))throw new Error(`未到发布后 ${data.checkpoint} 检查点，请到期后再导入对应数据。`);
  const previous=this.store.all('metrics_snapshots').find(m=>m.publishJobId===data.publishJobId&&m.checkpoint===data.checkpoint);
  return this.store.put('metrics_snapshots',{...data,id:previous?.id??randomUUID(),capturedAt:new Date(clock).toISOString()});
 }
 private ingest(seedId:string,candidates:S.RadarCandidate[],runType:'manual_import'|'keyword') {
  return ingestRadar(this.store,this.rootDir,seedId,candidates,runType);
 }
 async execute(input:unknown):Promise<unknown> {
  const request=V.parseRequest(input);
  switch(request.action){
   case 'agent_read': {
    const { readAgentWorkspace } = await import('./creator-agent.ts');
    return { active: false, enabled: false, error: null, workspace: readAgentWorkspace(this.rootDir) };
   }
   case 'studio_cover': {
    const {date,id}=request.data;
    this.path(join('output',date,'.life',id,'selection.json'));
    const {bytes}=readCaseImage(this.rootDir,join('output',date,id,'抖音','封面.jpg'));
    return 'data:image/jpeg;base64,'+bytes.toString('base64');
   }
   case 'studio': {
    const { dailyDeliveries, readStudio } = await import('./studio.ts');
    const { dailyDouyin, dailyXhs } = this.settings;
    const daily = { ...await dailyDeliveries(this.rootDir), dailyDouyin, dailyXhs };
    return { ...readStudio(this.rootDir, this.store.all('topics'), this.store.all('watched_creators'), this.settings), daily, settings: this.settings };
   }
   case 'snapshot': {const search=request.data?.search;const snapshot:S.WorkspaceSnapshot={seeds:this.store.all('niche_seeds'),creators:this.store.all('watched_creators'),cases:this.store.all('viral_cases',search),topics:this.store.all('topics',search),scripts:this.store.all('scripts'),publishJobs:this.store.all('publish_jobs'),metrics:this.store.all('metrics_snapshots'),playbooks:this.store.all('playbooks'),crawlRuns:this.store.all('crawl_runs'),settings:this.settings};return snapshot;}
   case 'snapshot_page':return this.store.snapshotPage(request.data,this.settings);
   case 'save_seed': {const d=request.data;if(d.keywords.length<3||d.keywords.length>8)throw new Error('关键词需要3–8个');if(d.id)this.store.get('niche_seeds',d.id);return this.store.put('niche_seeds',{...d,id:d.id??randomUUID()});}
   case 'save_topic': {const d=request.data;const old=d.id?this.store.get('topics',d.id):undefined;
    if(d.status!==(old?.status??'idea'))throw new Error('请使用 transition_topic 逐级转移');
    if(old&&old.status!=='idea'){
     const unchanged=old.title===d.title&&old.singlePayoff===d.singlePayoff&&old.evidenceUrl===d.evidenceUrl&&old.sourceViralId===d.sourceViralId&&old.contentFormat===d.contentFormat&&JSON.stringify(old.targetPlatforms)===JSON.stringify(d.targetPlatforms);
     if(!unchanged)throw new Error('锁定选题仅允许调整排期和优先级');
    }
    // 既有选题保留创建时的原帖地址；同一作品重导时分享参数可能变化。
    const sourceChanged=old?.sourceViralId!==d.sourceViralId||old?.evidenceUrl!==d.evidenceUrl;
    if(sourceChanged&&d.sourceViralId&&this.store.get('viral_cases',d.sourceViralId).url!==d.evidenceUrl)throw new Error('来源证据不匹配');
    if(!d.targetPlatforms.length||new Set(d.targetPlatforms).size!==d.targetPlatforms.length)throw new Error('目标平台无效');
    return this.store.put('topics',{...d,id:old?.id??randomUUID(),createdAt:old?.createdAt??now()});}
   case 'topic_from_case': {const c=this.store.get('viral_cases',request.data.caseId);if(request.data.comment&&!c.hotComments.includes(request.data.comment))throw new Error('评论必须来自已入库证据');return this.store.put('topics',{id:randomUUID(),title:request.data.comment??c.title,singlePayoff:c.singlePayoff,evidenceUrl:c.url,sourceViralId:c.id,contentFormat:c.platform==='douyin'?'dy_video':'xhs_note',status:'idea',priority:2,scheduledDate:null,targetPlatforms:[c.platform],createdAt:now()});}
   case 'transition_topic': {const topic=this.store.get('topics',request.data.id);const script=this.latest(topic.id);
    // 历史队列可能使用同一选题的旧稿，按真实任务及其脚本复盘，不把旧稿改绑到新版。
    const versions=new Map(this.store.all('scripts').filter(s=>s.topicId===topic.id).map(s=>[s.id,s]));
    const jobs=this.store.all('publish_jobs').filter(j=>versions.has(j.scriptId));
    const clock=Date.now();
    const published=jobs.filter(j=>receiptTime(j,clock)!==null);
    const job=published[0]??jobs[0];
    const metrics=this.store.all('metrics_snapshots'),playbooks=this.store.all('playbooks');
    const hasReview=topic.targetPlatforms.every(platform=>published.some(j=>j.platform===platform&&metrics.some(m=>m.checkpoint==='24h'&&usableMetric(j,m,clock))&&playbooks.some(p=>p.publishJobId===j.id&&p.platform===platform)));
    if(request.data.status==='review_pending'&&!topic.targetPlatforms.every(platform=>published.some(j=>j.platform===platform)))throw new Error('每个目标平台都需要合法发布收据才能进入复盘');
    if(request.data.status==='archived'&&!hasReview)throw new Error('每个目标平台都需要同一发布任务的24h指标和复盘规则才能归档');
    const relevantScript=request.data.status==='review_pending'&&job?versions.get(job.scriptId):script;
    validateTransition(topic,request.data.status,relevantScript,job,hasReview);
    if(['production','publish_pending'].includes(request.data.status)){if(!script)throw new Error('缺少脚本');this.checkedScript(script.id);}
    return this.store.put('topics',{...topic,status:request.data.status});}
   case 'save_script': {const d=request.data;const topic=this.store.get('topics',d.topicId);if(!['packaging','editing'].includes(topic.status))throw new Error('脚本仅能在包装或编辑阶段保存');if(d.id&&this.store.get('scripts',d.id).topicId!==topic.id)throw new Error('脚本选题不匹配');const report=qualityGate(d,topic);const latest=this.latest(topic.id);return this.store.put('scripts',{...d,id:randomUUID(),version:(latest?.version??0)+1,gateReport:report,qaPassed:report.passed,updatedAt:now()});}
   case 'save_publish_job': return this.store.transaction(()=>{
    const d=this.checkJob(request.data);
    // 在同一写事务中查重；历史队列可能有多条，优先复用完全一致的任务，不改写旧记录。
    const active=this.store.all('publish_jobs').filter(job=>job.scriptId===d.scriptId&&job.platform===d.platform&&job.status!=='published');
    // 历史记录可能仍用原项目的绝对路径。只统一比较口径，不重写历史或挪用项目外文件。
    const comparable=(path:string)=>relative(this.rootDir,resolve(this.rootDir,path));
    const match=active.find(job=>job.mode===d.mode&&job.scheduledAt===d.scheduledAt&&comparable(job.coverPath)===d.coverPath
     &&isDeepStrictEqual(job.mediaPaths.map(comparable),d.mediaPaths)&&isDeepStrictEqual(job.payload,d.payload));
    if(match)return match;
    if(active.length)throw new Error(`同一脚本在该平台已有未发布任务 ${active[0].id}，本次内容或排期不同。请在发布队列核对并继续处理原任务。`);
    return this.store.put('publish_jobs',{...d,id:randomUUID(),status:'pending',platformPostId:null,screenshotPath:null,errorCode:null,errorLog:null,publishedAt:null});
   });
   case 'record_publication': {const d=request.data;const job=this.store.get('publish_jobs',d.id);if(!['pending','needs_human','failed','awaiting_confirmation'].includes(job.status))throw new Error('当前任务状态不能手工登记发布收据');this.checkJob(job,'receipt');if(receiptTime({...d,status:'published'},Date.now())===null)throw new Error('发布收据需要有效平台ID和不晚于当前时间的完整发布时间');const manual=job.status!=='awaiting_confirmation';return this.store.put('publish_jobs',{...job,status:'published',platformPostId:d.platformPostId,publishedAt:d.publishedAt,errorLog:manual?'manual_publication: 用户手工登记真实发布收据；未执行自动准备或平台发布。':job.errorLog});}
   case 'save_metrics':return this.saveMetrics(request.data);
   case 'import_metrics_csv': {const rows=parseMetricsCsv(request.data.csv).map(V.parseMetrics);return this.store.transaction(()=>rows.map(row=>this.saveMetrics(row)));}
   case 'save_playbook': {const d=request.data;
    const original=d.id?this.store.get('playbooks',d.id):undefined;
    if(original&&(original.publishJobId!==d.publishJobId||original.platform!==d.platform))throw new Error('已保存的规则不能更改关联任务或平台，请另建规则。');
    if(d.publishJobId){const job=this.store.get('publish_jobs',d.publishJobId);if(job.platform!==d.platform||job.status!=='published')throw new Error('复盘平台或发布状态无效');const metrics=this.store.all('metrics_snapshots').find(m=>m.checkpoint==='24h'&&usableMetric(job,m,Date.now()));if(!metrics)throw new Error('需要24h指标再复盘');diagnoseMetrics(job.platform,metrics);}this.clean(d.reusableRule);return this.store.put('playbooks',{...d,id:d.id??randomUUID(),createdAt:original?.createdAt??now()});}
   case 'update_creator': {const d=request.data;return this.store.put('watched_creators',{...this.store.get('watched_creators',d.id),tier:d.tier,autoTrack:d.autoTrack});}
   case 'ingest_radar':return this.ingest(request.data.seedId,request.data.candidates,'manual_import');
   case 'save_deconstruction': {
    const {caseId,...notes}=request.data;
    return this.store.put('viral_cases',{...this.store.get('viral_cases',caseId),...notes});
   }
   case 'save_transcript': {
    const frames=request.data.frames.map(path=>caseImagePath(this.rootDir,path));
    return saveTranscript(this.store,{...request.data,frames});
   }
   case 'export_cover': {const d=request.data;const script=this.store.get('scripts',d.scriptId);
    const problem=qualityGate(script,this.store.get('topics',script.topicId)).issues.find(issue=>issue.code==='cover_length');
    if(problem)throw new Error(problem.message);
    const dir=localDirectory(this.rootDir,'.workbench/covers');const path=join(dir,`${script.id}-${d.platform}-${randomUUID()}.svg`);writeFileSync(path,coverSvg(script,d.platform),{encoding:'utf8',flag:'wx'});return {path};}
   default:return this.executeExternal(request);
  }
 }
 private async executeExternal(request:Extract<S.WorkRequest,{action:'run_radar'|'prepare_publish'|'collect_metrics'|'transcribe'|'ai_assist'|'suggest_deconstruction'|'initialize_asr'}>):Promise<unknown> {
  if(!this.external)throw new Error('Blocked: 未配置外部运行时');
  let job:S.PublishJob|undefined;
  if(request.action==='prepare_publish'){job=this.store.get('publish_jobs',request.data.jobId);if(!['pending','failed','needs_human'].includes(job.status))throw new Error('发布任务状态不可执行');this.checkJob(job);}
  if(request.action==='run_radar')this.store.get('niche_seeds',request.data.seedId);
  if(request.action==='collect_metrics'&&this.store.get('publish_jobs',request.data.jobId).status!=='published')throw new Error('尚无发布收据');
  if(request.action==='transcribe'){this.path(request.data.path);if(request.data.caseId)this.store.get('viral_cases',request.data.caseId);}
  if(request.action==='suggest_deconstruction')this.store.get('viral_cases',request.data.caseId);
  if(request.action==='ai_assist')this.store.get('topics',request.data.topicId);
  const release=acquireJobLock(this.rootDir);
  try {
   if(job)this.store.put('publish_jobs',{...job,status:'running'});
   const result=await this.external(request);
   if(request.action==='prepare_publish'&&job){const d=V.parsePrepareResult(result);if(d.screenshotPath)this.path(d.screenshotPath);if(d.status==='awaiting_confirmation'&&!d.screenshotPath)throw new Error('终审需要截图证据');if(d.status==='needs_human'&&d.errorCode!==2)throw new Error('人工接管需要 exit 2');return this.store.put('publish_jobs',{...job,...d,screenshotPath:d.screenshotPath??job.screenshotPath,errorLog:d.errorLog?'外部运行时报告失败，请检查受控日志':null});}
   if(request.action==='run_radar'){if(!Array.isArray(result))throw new Error('雷达必须返回候选数组');return this.ingest(request.data.seedId,result.map(V.parseCandidate),'keyword');}
   if(request.action==='suggest_deconstruction')return V.parseDeconstruction(result);
   if(request.action==='ai_assist'&&request.data.task==='trim_paragraphs')return V.parseParagraphReview(result,request.data.text);
   if(request.action==='collect_metrics'){const d=V.parseMetrics(result);if(d.publishJobId!==request.data.jobId||d.checkpoint!==request.data.checkpoint)throw new Error('指标回执与请求不匹配');return this.saveMetrics(d);}
   if(request.action==='transcribe'&&request.data.caseId){const d=V.parseTranscript(result);if(d.caseId!==request.data.caseId)throw new Error('转写回执与请求不匹配');return this.execute({action:'save_transcript',data:d});}
   return result;
  }catch(error){if(job)this.store.put('publish_jobs',{...job,status:'failed',errorLog:job.errorCode===2?'外部运行时未完成或回执校验失败；此前曾以 exit 2 转人工接管':'外部运行时未完成或回执校验失败',errorCode:1});throw error;}
  finally{release();}
 }
}
