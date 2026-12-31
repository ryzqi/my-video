import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, symlinkSync, readFileSync, renameSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { WorkbenchService } from '../../packages/workbench-core/src/service.ts';
import { WorkbenchStore } from '../../packages/workbench-core/src/store.ts';
import type * as S from '../../packages/schema/src/index.ts';
import * as guards from '../../packages/schema/src/guards.ts';
const temporaryRoots:string[]=[];
const testDirectory=fileURLToPath(new URL('../../.scratch/workbench/tests/',import.meta.url));
const root=()=>{mkdirSync(testDirectory,{recursive:true});const dir=mkdtempSync(join(testDirectory,'store-'));temporaryRoots.push(dir);return dir;};
after(()=>{for(const dir of temporaryRoots)rmSync(dir,{recursive:true,force:true});});
const seed:S.SeedInput={name:'AI实操',keywords:['AI','工具','写作'],excludeKeywords:['广告'],dyMinLikes:5000,xhsMinInteract:1000,dyMinRatio:0.3,xhsMinRatio:0.5,dyCreatorMinFans:100000,xhsCreatorMinFans:30000,maxAgeDays:7,topN:5,cronExpr:'0 9 * * *',enabled:true};
const topic:S.TopicInput={title:'工具整理步骤',singlePayoff:'整理出一份清单',evidenceUrl:'https://example.com/source',sourceViralId:null,contentFormat:'dual',status:'idea',priority:2,scheduledDate:null,targetPlatforms:['douyin','xiaohongshu']};
const script=(topicId:string):S.ScriptInput=>({topicId,hookVariants:['清单又乱了？'],chosenHook:'清单又乱了？',firstFrameSpec:'首屏显示散落的清单，大字标出整理',coverSpec:{headline:'清单整理只需三步',subtitle:'先统一字段再排序',theme:'blue'},dyTitle:'用清单整理工具把步骤讲清楚',xhsTitle:'清单整理的三个步骤',rawBody:'打开工具，新建清单。先统一字段，再给内容排序。最后核对结果，保留来源。',trimmedBody:'打开工具，新建清单。统一字段，再排序。最后核对来源。'});
async function setup(external?:(request:S.WorkRequest)=>Promise<unknown>){const dir=root();const service=new WorkbenchService({rootDir:dir,external});await service.execute({action:'save_topic',data:topic});const t=service.store.all('topics')[0];await service.execute({action:'transition_topic',data:{id:t.id,status:'payoff_locked'}});await service.execute({action:'transition_topic',data:{id:t.id,status:'packaging'}});await service.execute({action:'save_script',data:script(t.id)});return {service,dir,t};}
async function production(service:WorkbenchService,id:string){for(const status of ['editing','production'])await service.execute({action:'transition_topic',data:{id,status}});}
function metrics(jobId:string):S.MetricsInput{return {publishJobId:jobId,checkpoint:'24h',views:1000,ctr:0.1,retention2s:0.7,retention5s:0.6,completionRate:0.5,avgWatchSec:20,likes:50,comments:2,collects:10,shares:1,newFollowers:2};}

test('store: WAL、9业务表、外键/唯一约束和事务回滚',()=>{
 const db=new WorkbenchStore(join(root(),'test.sqlite'));
 try{
 assert.equal(db.db.prepare('PRAGMA journal_mode').get()?.journal_mode,'wal');
 const tables=db.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
 for(const name of ['niche_seeds','watched_creators','crawl_runs','viral_cases','topics','scripts','publish_jobs','metrics_snapshots','playbooks'])assert.ok(tables.includes(name));
 assert.throws(()=>db.transaction(()=>{db.put('niche_seeds',{...seed,id:'rollback'});throw new Error('abort');}));assert.equal(db.all('niche_seeds').length,0);
 assert.throws(()=>db.db.prepare('INSERT INTO scripts(id,topic_id,version,data) VALUES(?,?,?,?)').run('s','missing',1,'{}'),/FOREIGN KEY/);
 db.put('niche_seeds',{...seed,id:'persist'});
 db.db.prepare('INSERT INTO watched_creators(id,platform,platform_uid,data) VALUES(?,?,?,?)').run('a','douyin','u','{}');
 assert.throws(()=>db.db.prepare('INSERT INTO watched_creators(id,platform,platform_uid,data) VALUES(?,?,?,?)').run('b','douyin','u','{}'),/UNIQUE/);
 }finally{db.close();}
});

test('store: 已初始化资料库分页重开不提交写入，遇到新版库不回退版本',async()=>{
 const dir=root();
 const owner=new WorkbenchService({rootDir:dir});
 const dataVersion=()=>owner.store.db.prepare('PRAGMA data_version').get()?.data_version;
 try{
  await owner.execute({action:'save_topic',data:topic});
  const before=dataVersion();
  const reader=new WorkbenchService({rootDir:dir});
  try{
   const full=await guards.readSnapshotPages(async data=>reader.execute({action:'snapshot_page',data}));
   assert.equal(full.topics[0].title,topic.title);
  }finally{reader.close();}
  assert.equal(dataVersion(),before,'读取快照不应触发另一次迁移提交');
  owner.store.db.exec('PRAGMA user_version=2');
  assert.throws(()=>new WorkbenchService({rootDir:dir}).close(),/资料库版本/);
  assert.equal(owner.store.db.prepare('PRAGMA user_version').get()?.user_version,2);
 }finally{owner.close();}
});

test('service: 重启持久化、FTS更新同步、安全搜索、严格输入校验',async()=>{
 const dir=root();let service=new WorkbenchService({rootDir:dir});
 await service.execute({action:'save_topic',data:topic});const saved=service.store.all('topics')[0];
 assert.equal(service.store.all('topics','工具').length,1);
 await service.execute({action:'save_topic',data:{...topic,id:saved.id,title:'新词索引'}});
 assert.equal(service.store.all('topics','新词索引').length,1);assert.equal(service.store.all('topics','工具').length,0);
 assert.doesNotThrow(()=>service.store.all('topics','" OR * : DROP TABLE topics;'));
 for(const data of [{...topic,evidenceUrl:'javascript:alert(1)'},{...topic,priority:NaN},{...topic,priority:-1},{...topic,status:'production'},{...topic,unknown:1}])await assert.rejects(service.execute({action:'save_topic',data}));
 await assert.rejects(service.execute({action:'save_seed',data:{...seed,enabled:'true'}}));
 service.close();service=new WorkbenchService({rootDir:dir});assert.equal(service.store.all('topics')[0].title,'新词索引');service.close();
});

test('service: 超过 32 MB 的资料库分页读取、重启和再次刷新不丢版本',async()=>{
 const {service,dir}=await setup();
 try {
  const [saved]=service.store.all('scripts');
  const rawBody='中文稿😀'.repeat(38_000);
  service.store.transaction(()=>{
   for(let version=2;version<=68;version++)service.store.put('scripts',{...saved,id:'revision-'+version,version,rawBody});
   service.store.put('niche_seeds',{...seed,id:'before'});
   service.store.put('playbooks',{id:'after',publishJobId:null,platform:'douyin',bottleneckStage:'cover',rootCause:'测试',reusableRule:'再核对',sentiment:'positive',weight:1,active:true,createdAt:new Date().toISOString()});
  });
 }finally{service.close();}
 const reopened=new WorkbenchService({rootDir:dir});
 try{
  for(const data of [{table:9,after:0},{table:-1,after:0},{table:0,after:0.5},{table:'scripts',after:0}]){
   await assert.rejects(reopened.execute({action:'snapshot_page',data}));
  }
  for(let refresh=0;refresh<2;refresh++){
   if(refresh)await reopened.execute({action:'save_topic',data:topic});
   let pages=0,bytes=0;
   const full=await guards.readSnapshotPages(async data=>{
    const value=await reopened.execute({action:'snapshot_page',data});
    const size=Buffer.byteLength(JSON.stringify(value));
    assert.ok(size<32_000_000);bytes+=size;pages++;
    return value;
   });
   assert.ok(pages>1&&bytes>32_000_000);
   assert.deepEqual(full,await reopened.execute({action:'snapshot'}));
   assert.equal(full.topics.length,1+refresh);
  }
  const empty=await reopened.execute({action:'snapshot_page',data:{table:8,after:0}});
  await assert.rejects(guards.readSnapshotPages(async()=>({...Object(empty),next:{table:0,after:0}})),/游标/);
 }finally{reopened.close();}
});

test('service: 单条超过 32 MB 的导入数据也能分片重组，保留前后记录和完整的 Unicode',async()=>{
 const dir=root();
 const service=new WorkbenchService({rootDir:dir});
 const word='字😀"'.repeat(49_999);
 const excludeKeywords=Array.from({length:84},(_,i)=>String(i)+word);
 assert.ok(Buffer.byteLength(JSON.stringify(excludeKeywords))>32_000_000);
 try {
  for(const data of [seed,{...seed,name:'整库导入',excludeKeywords},{...seed,name:'末尾'}]){
   await service.execute({action:'save_seed',data});
  }
  await service.execute({action:'save_topic',data:topic});
 }finally{service.close();}
 const reopened=new WorkbenchService({rootDir:dir});
 try{
  let count=0;
  const full=await guards.readSnapshotPages(async data=>{
   const reply=await reopened.execute({action:'snapshot_page',data});
   const wire=JSON.stringify(reply);
   assert.ok(++count<50&&Buffer.byteLength(wire)<32_000_000);
   assert.doesNotMatch(wire,/\\u[dD][89a-fA-F][0-9a-fA-F]{2}/u,'不能向原生桥发送半个代理对');
   return JSON.parse(wire);
  });
  assert.ok(count>2);
  assert.deepEqual(full,await reopened.execute({action:'snapshot'}));
  assert.deepEqual(full.seeds.map(s=>s.name),[seed.name,'整库导入','末尾']);
  assert.deepEqual(full.seeds[1].excludeKeywords,excludeKeywords);
 }finally{reopened.close();}
});

test('service: 资料分片缺失、游标倒退或重组后的字段错误均不能当作完整快照',async()=>{
 const service=new WorkbenchService({rootDir:root()});
 try{
  const part=await service.execute({action:'snapshot'});
  const start={part,fragment:'{',next:{table:0,after:0,offset:1}};
  for(const [end,reason] of [
   [{part,next:null},/分片不完整/],
   [start,/游标未前进/],
   [{part,fragment:'}',next:{table:0,after:1}},/结构不完整/],
  ] as const){
   const responses=[start,end];
   await assert.rejects(guards.readSnapshotPages(async()=>responses.shift()),reason);
  }
  await service.execute({action:'save_seed',data:seed});
  for(const offset of [1,-1,'1',0.25])await assert.rejects(service.execute({action:'snapshot_page',data:{table:0,after:0,offset}}));
 }finally{service.close();}
});

test('service: 逐级状态、质量门禁、脚本版本和证据链保留',async()=>{
 const {service,t}=await setup();try{
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'production'}}));
 await service.execute({action:'save_script',data:{...script(t.id),chosenHook:'大家好今天聊聊这个工具怎么用'}});
 assert.equal(service.store.all('scripts').length,2);
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'editing'}}),/质量/);
 await service.execute({action:'save_script',data:script(t.id)});await production(service,t.id);
 assert.equal(service.store.all('scripts').length,3);assert.equal(service.store.get('topics',t.id).evidenceUrl,topic.evidenceUrl);
 await assert.rejects(service.execute({action:'save_topic',data:{...topic,id:t.id,status:'production',evidenceUrl:'https://example.com/changed'}}));
 }finally{service.close();}
});

test('service: 包装可空正文进精修，完整质检仍拦截封装和待终审',async()=>{
 const {service,t}=await setup();try{
  const draft={...script(t.id),rawBody:'',trimmedBody:' '};
  const advance=(status:S.TopicStatus)=>service.execute({action:'transition_topic',data:{id:t.id,status}});
  for(const invalid of [{firstFrameSpec:''},{dyTitle:'全网第一'},{coverSpec:{...draft.coverSpec,headline:'过短'}}]){
   await service.execute({action:'save_script',data:{...draft,...invalid}});
   await assert.rejects(advance('editing'),/质量/);
  }
  await service.execute({action:'save_script',data:draft});
  const saved=service.store.all('scripts').at(-1);assert.ok(saved);
  await advance('editing');
  assert.equal(saved.qaPassed,false);assert.equal(saved.gateReport.passed,false);
  assert.deepEqual(service.store.get('scripts',saved.id),saved);
  await assert.rejects(advance('production'),/精修正文不能为空/);
  await service.execute({action:'save_script',data:{...draft,trimmedBody:'核对来源。'}});
  await assert.rejects(advance('production'),/保留初稿/);
  await service.execute({action:'save_script',data:script(t.id)});await advance('production');
  const latest=service.store.all('scripts').at(-1);assert.ok(latest);
  service.store.put('scripts',{...latest,trimmedBody:''});
  await assert.rejects(advance('publish_pending'),/精修正文不能为空/);
  assert.equal(service.store.get('topics',t.id).status,'production');
 }finally{service.close();}
});

test('service: 工作台目录迁移后能复用队列、复验素材、登记收据',async()=>{
 const {service,t,dir}=await setup();
 const name='已核对的成片.mp4';
 const file=join(dir,name);
 const data:S.PublishJobInput={scriptId:service.store.all('scripts')[0].id,platform:'douyin',mediaPaths:[file],coverPath:join(dir,'封面.png'),payload:{title:'核对清单',body:'核对来源',hashtags:[],declaration:''},scheduledAt:null,mode:'draft_confirm'};
 try{
  await production(service,t.id);
  writeFileSync(file,'fixture');writeFileSync(data.coverPath,'fixture');
  await service.execute({action:'save_publish_job',data});
 }finally{service.close();}
 const moved=join(root(),'新 工作台');renameSync(dir,moved);
 const reopened=new WorkbenchService({rootDir:moved});
 try{
  const [saved]=reopened.store.all('publish_jobs');
  assert.deepEqual(saved.mediaPaths,[name]);assert.equal(saved.coverPath,'封面.png');
  const retry={...data,mediaPaths:[join(moved,name)],coverPath:join(moved,'封面.png')};
  assert.deepEqual(await reopened.execute({action:'save_publish_job',data:retry}),saved);
  await reopened.execute({action:'record_publication',data:{id:saved.id,platformPostId:'test',publishedAt:new Date().toISOString()}});
  assert.equal(reopened.store.get('publish_jobs',saved.id).status,'published');
 }finally{reopened.close();}
});

test('service: 同稿同平台未发布任务幂等，冲突不覆盖，已发布后可再建',async()=>{
 const {service,t,dir}=await setup();try{
  await production(service,t.id);const file=join(dir,'media');writeFileSync(file,'fixture');
  const data:S.PublishJobInput={scriptId:service.store.all('scripts')[0].id,platform:'douyin',mediaPaths:[file],coverPath:file,payload:{title:'核对清单',body:'核对来源',hashtags:['清单'],declaration:''},scheduledAt:null,mode:'draft_confirm'};
  const enqueue=(input:S.PublishJobInput)=>service.execute({action:'save_publish_job',data:input});
  await enqueue(data);const first=service.store.all('publish_jobs')[0];
  for(const status of ['pending','running','failed','needs_human','awaiting_confirmation'] as const){
   const current=service.store.put('publish_jobs',{...first,status,errorLog:'保留历史记录'});
   assert.deepEqual(await enqueue(data),current);
  }
  const before=service.store.all('publish_jobs');assert.equal(before.length,1);
  for(const change of [{scheduledAt:'2028-01-01T00:00:00Z'},{payload:{...data.payload,body:'另一正文'}},{mediaPaths:[file,file]}]){
   await assert.rejects(enqueue({...data,...change}),new RegExp(first.id));
  }
  assert.deepEqual(service.store.all('publish_jobs'),before);
  await enqueue({...data,platform:'xiaohongshu'});
  await service.execute({action:'record_publication',data:{id:first.id,platformPostId:'posted',publishedAt:new Date().toISOString()}});
  await enqueue(data);assert.equal(service.store.all('publish_jobs').length,3);
  assert.equal(service.store.get('publish_jobs',first.id).status,'published');
  const historical=service.store.put('publish_jobs',{...first,id:'historical',scheduledAt:'2028-01-01T00:00:00Z'});
  const snapshot=service.store.all('publish_jobs');
  const second=new WorkbenchService({rootDir:dir});try{
   assert.deepEqual(await second.execute({action:'save_publish_job',data:{...data,scheduledAt:historical.scheduledAt}}),historical);
   assert.deepEqual(second.store.all('publish_jobs'),snapshot);
  }finally{second.close();}
 }finally{service.close();}
});

test('service: 发布前验证路径/合规、仅draft_confirm、显式收据、CSV事务与复盘',async()=>{
 let screenshot='';const {service,dir,t}=await setup(async()=>({status:'awaiting_confirmation',screenshotPath:screenshot,errorCode:null,errorLog:null}));
 try{
 await production(service,t.id);const s=service.store.all('scripts')[0];const media=join(dir,'media.mp4');screenshot=join(dir,'confirmation.png');writeFileSync(media,'fixture');writeFileSync(screenshot,'fixture');
 const data:S.PublishJobInput={scriptId:s.id,platform:'douyin',mediaPaths:[media],coverPath:screenshot,payload:{title:'清单整理步骤',body:'统一字段，再排序。',hashtags:['清单'],declaration:''},scheduledAt:null,mode:'draft_confirm'};
 for(const bad of [{...data,mediaPaths:['../missing.mp4']},{...data,payload:{...data.payload,title:'全网第一'}},{...data,mode:'auto'},{...data,status:'published'}])await assert.rejects(service.execute({action:'save_publish_job',data:bad}));
 await service.execute({action:'save_publish_job',data});const j=service.store.all('publish_jobs')[0];
 await assert.rejects(service.execute({action:'record_publication',data:{id:j.id,platformPostId:' ',publishedAt:new Date().toISOString()}}));
 await service.execute({action:'prepare_publish',data:{jobId:j.id}});assert.equal(service.store.get('publish_jobs',j.id).status,'awaiting_confirmation');
 await service.execute({action:'record_publication',data:{id:j.id,platformPostId:'post',publishedAt:new Date(Date.now()-25*3600000).toISOString()}});
 await assert.rejects(service.execute({action:'save_metrics',data:{...metrics(j.id),checkpoint:'72h'}}),/未到.*72h/);
 await service.execute({action:'save_metrics',data:metrics(j.id)});await service.execute({action:'save_metrics',data:metrics(j.id)});assert.equal(service.store.all('metrics_snapshots').length,1);
 await assert.rejects(service.execute({action:'save_metrics',data:{...metrics(j.id),ctr:2}}));
 const header='publishJobId,checkpoint,views,likes,comments,collects,shares,newFollowers\n';
 await assert.rejects(service.execute({action:'import_metrics_csv',data:{csv:header+`${j.id},2h,10,1,0,0,0,0\nmissing,24h,10,1,0,0,0,0`}}));assert.equal(service.store.all('metrics_snapshots').length,1);
 await assert.rejects(service.execute({action:'import_metrics_csv',data:{csv:header+'"unclosed'}}));
 await service.execute({action:'import_metrics_csv',data:{csv:header+`${j.id},2h,10,1,0,0,0,0`}});
 await service.execute({action:'save_playbook',data:{publishJobId:j.id,platform:'douyin',bottleneckStage:'hook',rootCause:'对象清楚',reusableRule:'下条继续让首屏对象清楚',sentiment:'positive',weight:1,active:true}});
 await service.execute({action:'transition_topic',data:{id:t.id,status:'publish_pending'}});
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'review_pending'}}),/每个目标平台/);
 await service.execute({action:'save_publish_job',data:{...data,platform:'xiaohongshu'}});const xhs=service.store.all('publish_jobs').find(job=>job.platform==='xiaohongshu');assert.ok(xhs);
 await service.execute({action:'record_publication',data:{id:xhs.id,platformPostId:'xhs-post',publishedAt:new Date(Date.now()-25*3600000).toISOString()}});
 assert.match(service.store.get('publish_jobs',xhs.id).errorLog??'',/manual_publication/);
 await service.execute({action:'transition_topic',data:{id:t.id,status:'review_pending'}});
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'archived'}}),/每个目标平台/);
 await assert.rejects(service.execute({action:'save_playbook',data:{publishJobId:xhs.id,platform:'xiaohongshu',bottleneckStage:'cover',rootCause:'对象清楚',reusableRule:'对比标题',sentiment:'positive',weight:1,active:true}}),/24h/);
 await service.execute({action:'save_metrics',data:metrics(xhs.id)});
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'archived'}}),/每个目标平台/);
 await service.execute({action:'save_playbook',data:{publishJobId:xhs.id,platform:'xiaohongshu',bottleneckStage:'cover',rootCause:'对象清楚',reusableRule:'对比标题',sentiment:'positive',weight:1,active:true}});
 const day=service.store.all('metrics_snapshots').find(m=>m.publishJobId===xhs.id);assert.ok(day);
 // 旧库可能已有提前录入的 24h，不能因此放行归档。
 service.store.put('metrics_snapshots',{...day,capturedAt:new Date(Date.now()-2*3600000).toISOString()});
 await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'archived'}}),/24h/);
 await service.execute({action:'save_metrics',data:metrics(xhs.id)});
 await service.execute({action:'transition_topic',data:{id:t.id,status:'archived'}});
 assert.equal(service.store.get('topics',t.id).status,'archived');
 const rule = service.store.all('playbooks')[0];
 const {createdAt, ...draft} = rule;
 await assert.rejects(service.execute({action:'save_playbook',data:{...draft, publishJobId:null}}), /关联/);
 await assert.rejects(service.execute({action:'save_playbook',data:{...draft, publishJobId:xhs.id,platform:'xiaohongshu'}}), /关联/);
 await service.execute({action:'save_playbook',data:{...draft, active:false}});
 assert.deepEqual(service.store.get('playbooks',rule.id),{...draft,active:false,createdAt});
 const exported=await service.execute({action:'export_cover',data:{scriptId:s.id,platform:'douyin'}});assert.ok(exported);
 }finally{service.close();}
});

test('service: 新发布任务限当前定稿，不能将同一选题的旧版包装误作另一条库存',async()=>{
 const {service,dir,t}=await setup(async()=>{throw new Error('不应调用外部运行时');});try{
  const original=service.store.all('scripts')[0];
  await service.execute({action:'save_script',data:{...script(t.id),coverSpec:{...original.coverSpec,subtitle:'第二版'}}});
  await production(service,t.id);
  const file=join(dir,'fixture.png');writeFileSync(file,'fixture');
  const data:S.PublishJobInput={scriptId:original.id,platform:'douyin',mediaPaths:[file],coverPath:file,payload:{title:'清单整理步骤',body:'统一字段，再排序。',hashtags:['清单'],declaration:''},scheduledAt:null,mode:'draft_confirm'};
  await assert.rejects(service.execute({action:'save_publish_job',data}),/最新/);
  assert.equal(service.store.all('publish_jobs').length,0);
  await service.execute({action:'save_publish_job',data:{...data,scriptId:service.store.all('scripts')[1].id}});
  assert.equal(service.store.all('publish_jobs').length,1);
  // 旧工作台可能已为旧版建好队列。禁止再准备，但不能抹去已真实发布的历史。
  const job=service.store.all('publish_jobs')[0];
  const old=service.store.put('publish_jobs',{...job,id:'historical',scriptId:original.id});
  await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:old.id}}),/最新/);
  await service.execute({action:'record_publication',data:{id:old.id,platformPostId:'historical',publishedAt:new Date().toISOString()}});
  await service.execute({action:'transition_topic',data:{id:t.id,status:'publish_pending'}});
  await assert.rejects(service.execute({action:'transition_topic',data:{id:t.id,status:'review_pending'}}),/每个目标平台/);
  const xhs=service.store.put('publish_jobs',{...job,id:'other-platform',platform:'xiaohongshu'});
  await service.execute({action:'record_publication',data:{id:xhs.id,platformPostId:'newer',publishedAt:new Date().toISOString()}});
  await service.execute({action:'transition_topic',data:{id:t.id,status:'review_pending'}});
  assert.equal(service.store.get('topics',t.id).status,'review_pending');
 }finally{service.close();}
});

test('service: 雷达去重、FTS、评论证据、ASR、人工接管与Blocked',async()=>{
 const dir=root();const service=new WorkbenchService({rootDir:dir});try{
 await service.execute({action:'save_seed',data:seed});const seedId=service.store.all('niche_seeds')[0].id;
 const c:S.RadarCandidate={platform:'douyin',platformItemId:'one',url:'https://example.com/one',title:'AI清单工具',publishedAt:new Date(Date.now()-1000).toISOString(),likes:6000,collects:100,comments:10,shares:1,creator:{platformUid:'creator',nickname:'工具说明',profileUrl:'https://example.com/creator',followers:120000,totalLikes:100000, recentInteractions:[10,20,30,40],recentViralCount:3,activeWithin30Days:true},hotComments:['怎么整理清单']};
 assert.deepEqual(await service.execute({action:'ingest_radar',data:{seedId,candidates:[c,c]}}),{selected:1,candidatesFound:1,creatorsAdded:1});
 await service.execute({action:'ingest_radar',data:{seedId,candidates:[c]}});assert.equal(service.store.all('viral_cases').length,1);assert.equal(service.store.all('watched_creators').length,1);
 const viral=service.store.all('viral_cases')[0];assert.equal(service.store.all('viral_cases','AI清单工具').length,1);
 const creator=service.store.all('watched_creators')[0];await service.execute({action:'update_creator',data:{id:creator.id,tier:'blocked',autoTrack:false}});assert.equal(service.store.get('watched_creators',creator.id).autoTrack,false);
 await assert.rejects(service.execute({action:'topic_from_case',data:{caseId:viral.id,comment:'伪造评论'}}));
 await service.execute({action:'topic_from_case',data:{caseId:viral.id,comment:'怎么整理清单'}});assert.equal(service.store.all('topics')[0].sourceViralId,viral.id);
 await service.execute({action:'save_transcript',data:{caseId:viral.id,engine:'test',segments:[{startMs:0,endMs:2000,text:'先统一字段',timing:'word'}],frames:[]}});
 assert.equal(service.store.get('viral_cases',viral.id).first3sText,'先统一字段');
 await service.execute({action:'ingest_radar',data:{seedId,candidates:[c]}});assert.equal(service.store.get('viral_cases',viral.id).transcript.length,1);assert.equal(service.store.get('watched_creators',creator.id).tier,'blocked');
 await assert.rejects(service.execute({action:'save_transcript',data:{caseId:viral.id,engine:'test',segments:[{startMs:2,endMs:1,text:'错误',timing:'word'}],frames:[]}}));
 await assert.rejects(service.execute({action:'run_radar',data:{seedId}}),/Blocked/);
 }finally{service.close();}
});

test('service: 外部发布回执严格校验、人工接管码、重试和文件重新验证',async()=>{
 let response:unknown={status:'published'};let calls=0;
 const {service,dir,t}=await setup(async()=>{calls++;return response;});
 try{
  await production(service,t.id);const s=service.store.all('scripts')[0];const media=join(dir,'video.mp4');const screenshot=join(dir,'shot.png');writeFileSync(media,'fixture');writeFileSync(screenshot,'fixture');
  const data:S.PublishJobInput={scriptId:s.id,platform:'douyin',mediaPaths:[media],coverPath:screenshot,payload:{title:'清单整理',body:'按字段排序',hashtags:[],declaration:''},scheduledAt:null,mode:'draft_confirm'};
  await service.execute({action:'save_publish_job',data});const j=service.store.all('publish_jobs')[0];
  await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:j.id}}));assert.equal(service.store.get('publish_jobs',j.id).status,'failed');
  response={status:'needs_human',screenshotPath:screenshot,errorCode:2,errorLog:'测试敏感内容'};
  await service.execute({action:'prepare_publish',data:{jobId:j.id}});const human=service.store.get('publish_jobs',j.id);assert.equal(human.errorCode,2);assert.equal(human.screenshotPath,screenshot);assert.ok(!JSON.stringify(human).includes('测试敏感内容'));
  const original=service.store.get('scripts',s.id);service.store.put('scripts',{...original,chosenHook:'大家好'});
  await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:j.id}}),/质量/);assert.equal(calls,2);
  service.store.put('scripts',original);
  const outside=join(root(),'outside.mp4');writeFileSync(outside,'fixture');
  await assert.rejects(service.execute({action:'save_publish_job',data:{...data,mediaPaths:[outside]}}),/rootDir/);
  response={status:'awaiting_confirmation',screenshotPath:screenshot,errorCode:null,errorLog:null};await service.execute({action:'prepare_publish',data:{jobId:j.id}});
  await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:j.id}}),/状态/);assert.equal(calls,3);
 }finally{service.close();}
});

test('store: FTS删除同步且事务中的索引更新随之回滚',async()=>{
 const service=new WorkbenchService({rootDir:root()});try{
  await service.execute({action:'save_topic',data:topic});const saved=service.store.all('topics')[0];
  assert.throws(()=>service.store.transaction(()=>{service.store.put('topics',{...saved,title:'回滚索引词'});throw new Error('rollback');}));
  assert.equal(service.store.all('topics','回滚索引词').length,0);
  assert.equal(service.store.all('topics','工具整理步骤').length,1);
  service.store.db.prepare('DELETE FROM topics WHERE id=?').run(saved.id);
  assert.equal(service.store.all('topics','工具整理步骤').length,0);
 }finally{service.close();}
});

test('service: 构造前拒绝越界dbPath、数据库链接和默认目录junction',()=>{
 const dir=root(),outside=root();const nonexistent=join(outside,'must-not-create','db.sqlite');
 assert.throws(()=>new WorkbenchService({rootDir:dir,dbPath:nonexistent}),/项目内/);
 assert.equal(existsSync(join(outside,'must-not-create')),false);
 symlinkSync(outside,join(dir,'.workbench'),'junction');
 assert.throws(()=>new WorkbenchService({rootDir:dir}),/项目外/);
 assert.equal(existsSync(join(outside,'workbench.sqlite')),false);
 const nested=root();symlinkSync(outside,join(nested,'linked'),'junction');
 assert.throws(()=>new WorkbenchService({rootDir:nested,dbPath:'linked/new/db.sqlite'}),/项目外/);
 assert.equal(existsSync(join(outside,'new')),false);
 const memory=new WorkbenchService({rootDir:root(),dbPath:':memory:'});memory.close();
});

test('service: 锁定后允许修改排期优先级，但拒绝修改事实与目标',async()=>{
 const {service,t}=await setup();try{
 const old=service.store.get('topics',t.id);const {createdAt,...input}=old;
 await service.execute({action:'save_topic',data:{...input,scheduledDate:'2027-01-02',priority:1}});
 const updated=service.store.get('topics',t.id);assert.equal(updated.scheduledDate,'2027-01-02');assert.equal(updated.priority,1);assert.equal(updated.createdAt,createdAt);
 for(const changes of [{title:'改题名'},{singlePayoff:'改爽点'},{evidenceUrl:'https://example.com/other'},{sourceViralId:'other'},{contentFormat:'dy_video'},{targetPlatforms:['douyin']}])await assert.rejects(service.execute({action:'save_topic',data:{...input,...changes}}),/仅允许调整排期和优先级/);
 }finally{service.close();}
});

test('service: prepare回执按状态约束错误码与错误日志',async()=>{
 let response:unknown;const {service,dir,t}=await setup(async()=>response);try{
 await production(service,t.id);const s=service.store.all('scripts')[0];const file=join(dir,'artifact');writeFileSync(file,'fixture');
 await service.execute({action:'save_publish_job',data:{scriptId:s.id,platform:'douyin',mediaPaths:[file],coverPath:file,payload:{title:'清单整理',body:'核对来源',hashtags:[],declaration:''},scheduledAt:null,mode:'draft_confirm'}});const job=service.store.all('publish_jobs')[0];
 for(const fields of [{status:'awaiting_confirmation',errorCode:2,errorLog:'需人工接管'},{status:'awaiting_confirmation',errorCode:1,errorLog:null},{status:'awaiting_confirmation',errorCode:0,errorLog:'错误'},{status:'failed',errorCode:0,errorLog:null},{status:'failed',errorCode:null,errorLog:null},{status:'failed',errorCode:2,errorLog:null},{status:'needs_human',errorCode:1,errorLog:null}]){
  response={screenshotPath:file,...fields};await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:job.id}}));assert.equal(service.store.get('publish_jobs',job.id).status,'failed');
 }
 response={status:'awaiting_confirmation',screenshotPath:file,errorCode:0,errorLog:null};await service.execute({action:'prepare_publish',data:{jobId:job.id}});assert.equal(service.store.get('publish_jobs',job.id).status,'awaiting_confirmation');
 }finally{service.close();}
});

test('service: Blocked不妨碍用户手工登记，不能跳过质量文件或真实复盘',async()=>{
 const {service,dir,t}=await setup();try{
 await production(service,t.id);const s=service.store.all('scripts')[0],file=join(dir,'manual-artifact');writeFileSync(file,'fixture');
 const data:S.PublishJobInput={scriptId:s.id,platform:'douyin',mediaPaths:[file],coverPath:file,payload:{title:'整理清单',body:'核对来源',hashtags:[],declaration:''},scheduledAt:null,mode:'draft_confirm'};
 // 保留独立的待登记任务用于末尾质量和文件复验，避免与循环中的抖音任务共用 ID。
 await service.execute({action:'save_publish_job',data:{...data,platform:'xiaohongshu'}});const first=service.store.all('publish_jobs')[0];
 await assert.rejects(service.execute({action:'prepare_publish',data:{jobId:first.id}}),/Blocked/);
 for(const receipt of [{platformPostId:'',publishedAt:new Date().toISOString()},{platformPostId:'bad id',publishedAt:new Date().toISOString()},{platformPostId:'post',publishedAt:'2026-01-01'},{platformPostId:'post',publishedAt:'2026-02-30T00:00:00Z'},{platformPostId:'post',publishedAt:new Date(Date.now()+86400000).toISOString()}])await assert.rejects(service.execute({action:'record_publication',data:{id:first.id,...receipt}}));
 for(const status of ['pending','needs_human','failed'] as const){
  await service.execute({action:'save_publish_job',data});const job=service.store.all('publish_jobs').at(-1);assert.ok(job);service.store.put('publish_jobs',{...job,status,errorCode:status==='needs_human'?2:null});
  await service.execute({action:'record_publication',data:{id:job.id,platformPostId:`manual-${status}`,publishedAt:new Date().toISOString()}});
  const saved=service.store.get('publish_jobs',job.id);assert.equal(saved.status,'published');assert.match(saved.errorLog??'',/manual_publication/);assert.equal(saved.screenshotPath,null);
  await assert.rejects(service.execute({action:'save_playbook',data:{publishJobId:job.id,platform:'douyin',bottleneckStage:'hook',rootCause:'尚未采集',reusableRule:'先采集真实指标',sentiment:'positive',weight:1,active:true}}),/24h/);
 }
 const before=service.store.get('scripts',s.id);service.store.put('scripts',{...before,chosenHook:'大家好'});await assert.rejects(service.execute({action:'record_publication',data:{id:first.id,platformPostId:'post',publishedAt:new Date().toISOString()}}),/质量/);service.store.put('scripts',before);
 rmSync(file);await assert.rejects(service.execute({action:'record_publication',data:{id:first.id,platformPostId:'post',publishedAt:new Date().toISOString()}}));assert.equal(service.store.get('publish_jobs',first.id).status,'pending');
 }finally{service.close();}
});

test('service: 同项目跨实例文件锁串行，异常后释放',async()=>{
 const dir=root();let finish:()=>void=()=>{};let calls=0;
 const first=new WorkbenchService({rootDir:dir,external:async()=>{calls++;await new Promise<void>(resolve=>{finish=resolve;});return {done:true};}});
 const second=new WorkbenchService({rootDir:dir,external:async()=>{calls++;throw new Error('runtime failed');}});
 try{
  const pending=first.execute({action:'initialize_asr',data:{profile:'sensevoice'}});
  await assert.rejects(second.execute({action:'initialize_asr',data:{profile:'sensevoice'}}),/锁已占用/);assert.equal(calls,1);
  finish();await pending;assert.equal(existsSync(join(dir,'.workbench/external-job.lock')),false);
  await assert.rejects(second.execute({action:'initialize_asr',data:{profile:'sensevoice'}}),/runtime failed/);assert.equal(existsSync(join(dir,'.workbench/external-job.lock')),false);
 }finally{first.close();second.close();}
});

test('job-lock: 跨进程互斥、正常退出清理和崩溃旧锁恢复提示',async()=>{
 const dir=root();const moduleUrl=new URL('../../packages/workbench-core/src/job-lock.ts',import.meta.url).href;
 const program=`import {acquireJobLock} from ${JSON.stringify(moduleUrl)}; acquireJobLock(${JSON.stringify(dir)}); process.stdout.write('locked\\n'); setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',program],{cwd:dir,stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',chunk=>{stderr+=String(chunk);});
 try{
  await new Promise<void>((resolve,reject)=>{child.stdout.once('data',()=>resolve());child.once('exit',code=>reject(new Error(`child exited ${code}: ${stderr}`)));child.once('error',reject);});
  const service=new WorkbenchService({rootDir:dir,external:async()=>true});try{await assert.rejects(service.execute({action:'initialize_asr',data:{profile:'sensevoice'}}),/锁已占用/);}finally{service.close();}
  const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));child.kill('SIGKILL');await exited;
  const serviceAfterCrash=new WorkbenchService({rootDir:dir,external:async()=>true});try{await assert.rejects(serviceAfterCrash.execute({action:'initialize_asr',data:{profile:'sensevoice'}}),/已退出.*手工删除/);}finally{serviceAfterCrash.close();}
  const owner=JSON.parse(readFileSync(join(dir,'.workbench/external-job.lock/owner.json'),'utf8'));assert.equal(owner.pid,child.pid);
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
 const cleanDir=root();const normal=spawnSync(process.execPath,['--input-type=module','-e',`import {acquireJobLock} from ${JSON.stringify(moduleUrl)}; acquireJobLock(${JSON.stringify(cleanDir)});`],{cwd:cleanDir,encoding:'utf8'});assert.equal(normal.status,0,normal.stderr);assert.equal(existsSync(join(cleanDir,'.workbench/external-job.lock')),false);
});
