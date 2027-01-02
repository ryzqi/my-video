import type * as S from '../../schema/src/index.ts';
import { TOPIC_STATUSES } from '../../schema/src/index.ts';
type Parser<T>=(value:unknown)=>T;
export function object(value:unknown):Record<string,unknown> { if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('需要对象'); return Object.fromEntries(Object.entries(value)); }
export function text(value:unknown):string {if(typeof value!=='string'||value.length>200000)throw new Error('需要有效文本');return value;}
export function nonempty(value:unknown):string {const s=text(value);if(!s.trim())throw new Error('文本不能为空');return s;}
export function number(value:unknown):number {if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('需要有限非负数字');return value;}
function integer(value:unknown):number {const n=number(value);if(!Number.isSafeInteger(n))throw new Error('需要安全整数');return n;}
function bool(value:unknown):boolean {if(typeof value!=='boolean')throw new Error('需要布尔值');return value;}
function list<T>(parse:Parser<T>):Parser<T[]> {return value=>{if(!Array.isArray(value)||value.length>10000)throw new Error('需要数组');return value.map(parse);};}
function choice<const T extends string>(values:readonly T[]):Parser<T> {return value=>{for(const item of values)if(value===item)return item;throw new Error('枚举值无效');};}
function nullable<T>(parse:Parser<T>):Parser<T|null>{return value=>value===null?null:parse(value);}
function optional<T>(parse:Parser<T>):Parser<T|undefined>{return value=>value===undefined?undefined:parse(value);}
function shape<T extends Record<string,Parser<unknown>>>(fields:T):(value:unknown)=>{[K in keyof T]:ReturnType<T[K]>} {
  return value=>{
    const row=object(value);
    for(const key of Object.keys(row))if(!Object.hasOwn(fields,key))throw new Error(`不允许字段 ${key}`);
    // 通过逐字段解析构造结果，不将外部对象断言为业务类型。
    return Object.fromEntries(Object.entries(fields).map(([key,parse])=>[key,parse(row[key])])) as {[K in keyof T]:ReturnType<T[K]>};
  };
}
export function url(value:unknown):string {const s=nonempty(value);const u=new URL(s);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('URL 必须为无凭据 HTTP(S)');return s;}
function date(value:unknown):string {const s=nonempty(value);if(!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/u.test(s)||!Number.isFinite(Date.parse(s))||new Date(s.slice(0,10)).toISOString().slice(0,10)!==s.slice(0,10))throw new Error('日期无效');return s;}
const platform=choice(['douyin','xiaohongshu']);
const checkpoint=choice(['2h','24h','72h','7d']);
const tier=choice(['S_top','A_rising','B_observe','blocked']);
const id=nonempty;
const ratio=(value:unknown)=>{const n=number(value);if(n>1)throw new Error('比例必须在 0–1');return n;};
export const parseSeed=shape({id:optional(id),name:nonempty,keywords:list(nonempty),excludeKeywords:list(nonempty),dyMinLikes:integer,xhsMinInteract:integer,dyMinRatio:number,xhsMinRatio:number,dyCreatorMinFans:integer,xhsCreatorMinFans:integer,maxAgeDays:(v:unknown)=>{const n=number(v);if(n<=0)throw new Error('maxAgeDays 必须大于0');return n;},topN:(v:unknown)=>{const n=integer(v);if(n<1||n>100)throw new Error('topN 必须为1–100');return n;},cronExpr:nonempty,enabled:bool});
export const parseTopic=shape({id:optional(id),title:nonempty,singlePayoff:text,evidenceUrl:url,sourceViralId:nullable(id),contentFormat:choice(['dy_video','xhs_note','dual']),status:choice(TOPIC_STATUSES),priority:integer,scheduledDate:nullable(date),targetPlatforms:list(platform)});
export const parseScript=shape({id:optional(id),topicId:id,hookVariants:list(text),chosenHook:text,firstFrameSpec:text,coverSpec:shape({headline:text,subtitle:text,theme:choice(['blue','pink','green'])}),dyTitle:text,xhsTitle:text,rawBody:text,trimmedBody:text});
export const parseJob=shape({scriptId:id,platform,mediaPaths:list(nonempty),coverPath:nonempty,payload:shape({title:nonempty,body:text,hashtags:list(nonempty),declaration:text}),scheduledAt:nullable(date),mode:choice(['draft_confirm'])});
export const parseMetrics=shape({publishJobId:id,checkpoint,views:integer,ctr:nullable(ratio),retention2s:nullable(ratio),retention5s:nullable(ratio),completionRate:nullable(ratio),avgWatchSec:nullable(number),likes:integer,comments:integer,collects:integer,shares:integer,newFollowers:integer});
export const parsePlaybook=shape({id:optional(id),publishJobId:nullable(id),platform,bottleneckStage:nonempty,rootCause:nonempty,reusableRule:nonempty,sentiment:choice(['positive','negative']),weight:number,active:bool});
export const parseCandidate=shape({platform,platformItemId:id,url,title:nonempty,publishedAt:date,likes:integer,collects:integer,comments:integer,shares:integer,creator:shape({platformUid:id,nickname:nonempty,profileUrl:url,followers:integer,totalLikes:integer,recentInteractions:list(number),recentViralCount:integer,activeWithin30Days:bool}),coverLocalPath:optional(nonempty),hotComments:optional(list(text))});
export function numberedParagraphs(raw: string): { line: number; text: string }[] {
 if (raw.length > 30000) throw new Error('原稿超过 3 万字符，请分批精修。');
 const rows = raw.split(/\r\n?|\n/u).map((text, i) => ({ line: i + 1, text })).filter(row => row.text.trim());
 if (!rows.length || rows.length > 100) throw new Error('原稿需要 1–100 个非空段落，一行一段。');
 return rows;
}
const paragraphReview = shape({ line: integer, suggestion: text, reason: nonempty, offTopic: bool });
export function parseParagraphReview(value: unknown, raw: string): S.ParagraphReview[] {
 const rows = numberedParagraphs(raw);
 if (!Array.isArray(value) || value.length !== rows.length) throw new Error('逐段建议数量与原稿不符，未采用。');
 return rows.map(({ line }, i) => {
  const row = paragraphReview(value[i]);
  if (row.line !== line || /[\r\n\u2028\u2029]/u.test(row.suggestion) || row.reason.length > 300 || row.suggestion.length > 30000) {
   throw new Error('逐段建议行号、换行或长度不符合要求，未采用。');
  }
  return { ...row, suggestion: row.suggestion.trim(), reason: row.reason.trim() };
 });
}
const deconstructionFields = {
 hookType: nonempty,
 singlePayoff: (value: unknown) => {
  const payoff = nonempty(value).trim();
  if (Array.from(payoff).length > 25 || !/[\p{L}\p{N}]/u.test(payoff)) throw new Error('拆解的唯一爽点需要 1–25 字。');
  return payoff;
 },
 structure: (value: unknown) => {
  const steps = list(nonempty)(value);
  if (!steps.length) throw new Error('至少提供一步参考结构。');
  return steps;
 },
};
export const parseDeconstruction = shape(deconstructionFields);
const saveDeconstruction = shape({ caseId: id, ...deconstructionFields });
export const parseSegment=shape({startMs:number,endMs:number,text:text,emotion:optional(text),events:optional(list(text)),timing:choice(['word','segment'])});
export const parseTranscript=shape({caseId:id,engine:nonempty,segments:list(parseSegment),frames:(value:unknown)=>{
 const frames=list(nonempty)(value);
 if(frames.length>3)throw new Error('首帧最多三张。');
 return frames;
}});
const prepareResult=shape({status:choice(['awaiting_confirmation','needs_human','failed']),screenshotPath:nullable(nonempty),errorCode:nullable(integer),errorLog:nullable(text)});
export function parsePrepareResult(value:unknown):ReturnType<typeof prepareResult> {
 const result=prepareResult(value);
 if(result.status==='awaiting_confirmation'&&((result.errorCode!==null&&result.errorCode!==0)||result.errorLog!==null))throw new Error('待终审回执不能含错误码或错误日志');
 if(result.errorCode===2&&result.status!=='needs_human')throw new Error('exit 2 必须进入人工接管');
 if(result.status==='needs_human'&&result.errorCode!==2)throw new Error('人工接管必须使用 exit 2');
 if(result.status==='failed'&&(result.errorCode===null||result.errorCode===0))throw new Error('失败回执必须包含非零错误码');
 return result;
}
export function parseRequest(input:unknown):S.WorkRequest {
 const request=object(input);for(const key of Object.keys(request))if(!['action','data'].includes(key))throw new Error(`不允许字段 ${key}`);
 const d=request.data;
 switch(request.action){
 case 'agent_read':if(d!==undefined)throw new Error('Agent 资料读取不接受参数');return {action:'agent_read'};
 case 'studio_cover': {
  const data=shape({date:nonempty,id:nonempty})(d);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(data.date)||!/^[a-z0-9-]{1,240}$/.test(data.id))throw new Error('交付日期或标识无效');
  return {action:'studio_cover',data};
 }
 case 'studio':if(d!==undefined)throw new Error('来源库不接受外部路径或参数');return {action:'studio'};
 case 'snapshot':return {action:'snapshot',data:d===undefined?undefined:shape({search:optional(text)})(d)};
 case 'snapshot_page':return {action:'snapshot_page',data:shape({table:integer,after:integer,offset:optional(integer)})(d)};
 case 'save_seed':return {action:'save_seed',data:parseSeed(d)};
 case 'save_topic':return {action:'save_topic',data:parseTopic(d)};
 case 'save_script':return {action:'save_script',data:parseScript(d)};
 case 'save_publish_job':return {action:'save_publish_job',data:parseJob(d)};
 case 'save_metrics':return {action:'save_metrics',data:parseMetrics(d)};
 case 'save_playbook':return {action:'save_playbook',data:parsePlaybook(d)};
 case 'topic_from_case':return {action:'topic_from_case',data:shape({caseId:id,comment:optional(nonempty)})(d)};
 case 'transition_topic':return {action:'transition_topic',data:shape({id,status:choice(TOPIC_STATUSES)})(d)};
 case 'record_publication':return {action:'record_publication',data:shape({id,platformPostId:nonempty,publishedAt:date})(d)};
 case 'import_metrics_csv':return {action:'import_metrics_csv',data:shape({csv:nonempty})(d)};
 case 'update_creator':return {action:'update_creator',data:shape({id,tier,autoTrack:bool})(d)};
 case 'ingest_radar':return {action:'ingest_radar',data:shape({seedId:id,candidates:list(parseCandidate)})(d)};
 case 'save_deconstruction':return {action:'save_deconstruction',data:saveDeconstruction(d)};
 case 'suggest_deconstruction':return {action:'suggest_deconstruction',data:shape({caseId:id})(d)};
 case 'save_transcript':return {action:'save_transcript',data:parseTranscript(d)};
 case 'export_cover':return {action:'export_cover',data:shape({scriptId:id,platform})(d)};
 case 'run_radar':return {action:'run_radar',data:shape({seedId:id})(d)};
 case 'prepare_publish':return {action:'prepare_publish',data:shape({jobId:id})(d)};
 case 'collect_metrics':return {action:'collect_metrics',data:shape({jobId:id,checkpoint})(d)};
 case 'transcribe':return {action:'transcribe',data:shape({path:nonempty,caseId:optional(id)})(d)};
 case 'ai_assist':return {action:'ai_assist',data:shape({task:choice(['hooks','trim','trim_paragraphs','deconstruct']),topicId:id,text})(d)};
 case 'initialize_asr':return {action:'initialize_asr',data:shape({profile:choice(['sensevoice','paraformer','whisper'])})(d)};
 default:throw new Error('未知 action');
 }
}
