import { checkFields, choice, contentKey, line, plainMarkdown, rows, uniqueKey } from './records.ts';
import { contentId, LIFE_METRIC_FIELDS, platform, type LifeMetricHistory } from './metrics.ts';
import { commentReport } from './comments.ts';
import { commercialReport } from './commercial.ts';

function editing(input:unknown) {
  const seen = new Set<string>();
  const edits = rows(input,'edits').map((raw,i)=>{
    const row = checkFields(raw,`edits[${i}]`,['content_id','platform','field','human_confirmed','ai_draft','human_edited','reason']);
    if (row.human_confirmed !== true) throw new Error('只学习已由操作者确认的真实人工改稿');
    const content_id = contentId(row.content_id,'content_id'), channel = platform(row.platform,'platform');
    const field = line(row.field,'field',60), reason = line(row.reason,'reason');
    const ai_draft = row.ai_draft === '' ? '' : line(row.ai_draft,'ai_draft',900);
    const human_edited = row.human_edited === '' ? '' : line(row.human_edited,'human_edited',900);
    if (ai_draft === human_edited) throw new Error('没有可分析的人工改动');
    uniqueKey(seen,JSON.stringify([content_id,channel,field,ai_draft,human_edited]),'改稿');
    // One edited passage per observation. Trim unchanged context at both ends without splitting Unicode characters.
    const a = Array.from(ai_draft), b = Array.from(human_edited);
    const limit = Math.min(a.length,b.length);
    let start = 0, end = 0;
    while (start < limit && a[start] === b[start]) start++;
    while (end < limit-start && a.at(-1-end) === b.at(-1-end)) end++;
    const removed = a.slice(start,a.length-end).join(''), added = b.slice(start,b.length-end).join('');
    return {content_id,platform:channel,field,reason,ai_draft,human_edited,removed,added,
      kind:removed && added ? '改写' : removed ? '删除' : '补充'};
  });
  const profile = ['# 人工改稿样本','','仅记录操作者确认的改动和适用原因。下期按场景取用，不自动修改技能。',''];
  if (!edits.length) profile.push('暂无已确认样本。');
  for (const edit of edits) {
    profile.push(`## ${edit.content_id} / ${edit.platform} / ${plainMarkdown(edit.field)}`,'',
      `${edit.kind}理由为${plainMarkdown(edit.reason)}`,'',
      `- 原稿为「${plainMarkdown(edit.ai_draft)}」`,`- 改稿为「${plainMarkdown(edit.human_edited)}」`,'');
  }
  return {edits,profile:profile.join('\n')+'\n'};
}

const checkpoints = [['24h',24,4],['72h',72,12],['7d',168,24],['30d',720,48]] as const;

function experiments(input:unknown, history:Map<string,LifeMetricHistory>) {
  const ids = new Set<string>();
  return rows(input,'experiments').map((raw,i)=>{
    const row = checkFields(raw,`experiments[${i}]`,['id','platform','variable','hypothesis','a','b','metric','posts'],['conclusion']);
    const id = contentId(row.id,'experiment.id'), channel = platform(row.platform,'platform');
    uniqueKey(ids,id,'实验');
    const a = line(row.a,'a'), b = line(row.b,'b');
    if (a === b) throw new Error('实验的两种做法不能相同');
    const metric = choice(row.metric,[...LIFE_METRIC_FIELDS,'save_rate','follow_rate'] as const,'metric');
    const used = new Set<string>();
    const posts = rows(row.posts,'posts').map(item=>{
      const assignment = checkFields(item,'posts',['content_id','variant','traffic_source']);
      const content_id = contentId(assignment.content_id,'content_id');
      uniqueKey(used,content_id,'同一实验的作品');
      const post = history.get(contentKey(content_id,channel));
      if (!post) throw new Error('实验缺少对应平台的发布记录');
      const observations = post.snapshots.flatMap(s=>{
        if (Date.parse(s.observed_at)>Date.now()) return [];
        let value:number|undefined;
        if (metric === 'save_rate' || metric === 'follow_rate') {
          const numerator = metric === 'save_rate' ? s.metrics.saves : s.metrics.follows;
          if (numerator !== undefined && s.metrics.views) value = numerator / s.metrics.views;
        } else value = s.metrics[metric];
        if (value === undefined) return [];
        return [{observed_at:s.observed_at,hours:(Date.parse(s.observed_at)-Date.parse(post.published_at))/3600000,
          value,context:s.context}];
      });
      const selected = checkpoints.flatMap(([key,target,tolerance])=>{
        const nearest = observations.filter(s=>Math.abs(s.hours-target)<=tolerance)
          .sort((x,y)=>Math.abs(x.hours-target)-Math.abs(y.hours-target))[0];
        return nearest ? [[key,nearest]] : [];
      });
      return {content_id,variant:choice(assignment.variant,['a','b'] as const,'variant'),
        traffic_source:line(assignment.traffic_source,'traffic_source'),topic:post.topic,content_pillar:post.content_pillar,
        published_at:post.published_at,post_url:post.post_url,checkpoints:Object.fromEntries(selected)};
    });
    return {id,platform:channel,variable:choice(row.variable,['topic','hook','cover','visual','motion','copy','ending'] as const,'variable'),
      hypothesis:line(row.hypothesis,'hypothesis'),a,b,metric,posts,
      conclusion:row.conclusion === undefined ? undefined : line(row.conclusion,'conclusion',600)};
  });
}

export function creatorReport(input:unknown, histories:LifeMetricHistory[]) {
  const data = checkFields(input,'creator',['schema_version','edits','comments','experiments','commercial']);
  if (data.schema_version !== '1.0.0') throw new Error('经营记录需使用 1.0.0');
  const history = new Map(histories.map(post=>[contentKey(post.content_id,post.platform),post]));
  const {edits,profile} = editing(data.edits);
  const {feedback,editorial} = commentReport(data.comments,history);
  const report = {generated_at:new Date().toISOString(),edits,feedback,
    experiments:experiments(data.experiments,history),commercial:commercialReport(data.commercial,history),
    scope:'人工提供的脱敏记录。评论条数不代表独立需求人数，自然发布不可推断因果，实收与平台快照分开核算。'};
  return {report,profile,editorial};
}
