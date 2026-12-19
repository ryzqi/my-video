import { checkFields, choice, contentKey, line, rows, uniqueKey } from './records.ts';
import { contentId, platform, postUrl, timestamp, type LifeMetricHistory } from './metrics.ts';

const categories = ['question','confusion','objection','use_case','bug','feature_request','purchase_intent'] as const;

/** Only anonymized, editorially classified public observations. A mention is not a distinct customer. */
function parseComments(input:unknown, history:Map<string,LifeMetricHistory>) {
  const seen = new Set<string>();
  return rows(input,'comments').map((raw,i)=>{
    const row = checkFields(raw,`comments[${i}]`,['content_id','platform','post_url','id','observed_at','category','topic','summary']);
    const content_id = contentId(row.content_id,'content_id'), channel = platform(row.platform,'platform');
    const post = history.get(contentKey(content_id,channel));
    const post_url = postUrl(row.post_url,'post_url');
    if (!post || post.post_url !== post_url) throw new Error('评论与本地发布记录不符');
    const observed_at = timestamp(row.observed_at,'observed_at');
    if (Date.parse(observed_at) < Date.parse(post.published_at) || Date.parse(observed_at)>Date.now()) throw new Error('评论观察时间无效');
    const id = contentId(row.id,'comment.id');
    uniqueKey(seen,`${content_id}:${channel}:${id}`,'评论');
    return {content_id,platform:channel,post_url,id,observed_at,category:choice(row.category,categories,'category'),
      topic:line(row.topic,'topic',80),summary:line(row.summary,'summary')};
  });
}

export function commentReport(input:unknown, history:Map<string,LifeMetricHistory>) {
  const comments = parseComments(input,history);
  // Filter before grouping so product mentions never change the order or source IDs of editorial topics.
  const editorial = groupComments(comments.filter(c=>!['feature_request','purchase_intent'].includes(c.category)))
    .map(({topic,platform,content_ids,questions,use_cases})=>({topic,platform,content_ids,questions,use_cases}));
  return {feedback:{comments,next_topics:groupComments(comments)},editorial};
}

function groupComments(comments:ReturnType<typeof parseComments>) {
  const grouped = new Map<string,typeof comments>();
  for (const comment of comments) {
    const key = contentKey(comment.topic,comment.platform);
    const group = grouped.get(key) ?? [];
    group.push(comment);
    grouped.set(key,group);
  }
  return [...grouped.values()].map(group=>({
    topic:group[0]!.topic,platform:group[0]!.platform,mentions:group.length,
    content_ids:[...new Set(group.map(c=>c.content_id))],
    questions:group.filter(c=>['question','confusion','objection','bug'].includes(c.category)).map(c=>c.summary),
    use_cases:group.filter(c=>c.category==='use_case').map(c=>c.summary),
    product_requests:group.filter(c=>['feature_request','purchase_intent'].includes(c.category)).map(c=>c.summary),
  })).sort((a,b)=>b.mentions-a.mentions);
}
