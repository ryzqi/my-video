/** Required editorial evidence for the AI practice desk. Names and scores do not prove real reach. */
import { COMMUNITY_LABELS, communityPostIdentity, type CommunityExperience } from './community.ts';
import { attentionKey } from './attention.ts';
import type { LifeEditorial } from './editorial.ts';
import type { LifeSolution } from './solution.ts';

export const PRACTICE_ROUTES = ['recent-learning', 'recent-pitfall', 'community-original', 'peer-trend'] as const;
export const PRACTICE_CATEGORIES = ['ai-tool', 'skill', 'open-source', 'ai-workflow'] as const;
export type Practice = {
  route: typeof PRACTICE_ROUTES[number];
  category: typeof PRACTICE_CATEGORIES[number];
  subject: string;
  task: string;
  origin_note: string;
  reach: { contexts: string[]; search: string; barrier: string };
  test: {
    tested_at: string; by: 'creator' | 'agent'; environment: string; input: string;
    before: string; after: string; boundary: string; visible_result: string;
    receipt: string; sha256: string;
  };
  community?: CommunityExperience;
  peer?: { url: string; source_title: string; hook: string; rhythm: string; observed_metric: string; original_delta: string;
    trend_url: string; trend_term: string; observed_at: string };
};

const target = (a: string | undefined, b: string) => attentionKey(a ?? '').includes(attentionKey(b));
const firstPerson = /(?:我(?:刚|最近|亲测|实测|自己试|测试|也遇到|踩过|之前也|用过|试了|试过|用了)|亲测(?:有效|可用)|本人实测)/u;

export function practiceProblems(practice: Practice, solution: LifeSolution, now: number): string[] {
  const { test, reach, peer, route, category, subject } = practice;
  const problems: string[] = [];
  const age = now - Date.parse(test.tested_at);
  if (age < 0 || age > 14 * 86_400_000) problems.push('实测必须为最近 14 日的真实记录；何时做的不能用整理日期替代');
  if ((route === 'recent-learning' || route === 'recent-pitfall') && test.by !== 'creator') problems.push('最近所学/踩坑必须有创作者本人提供的经历，不能把代理复现冒充亲历');
  if (route === 'community-original') {
    const post = practice.community;
    if (!post || communityPostIdentity(post.url)?.platform !== post.platform) {
      problems.push('社区路线必须记录匹配的平台原帖，搜索页、转发或短链不能过闸');
    } else {
      const published = Date.parse(post.published_at), observed = Date.parse(post.observed_at);
      if (published > observed || observed > now || now - published > 14 * 86_400_000) {
        problems.push('社区原帖原发不得超过 14 日；重新看到旧帖不算新发现');
      }
      if (Date.parse(test.tested_at) < observed) problems.push('先核对社区原帖，再用自己的样本复现');
      if (attentionKey(post.condition) === attentionKey(post.observation)) problems.push('分开记录原作者的触发条件与观察结果');
    }
  } else if (practice.community) {
    problems.push('社区经历使用 community-original 路线，不能标为创作者亲历或热点复写');
  }
  if (route === 'peer-trend') {
    if (!peer) problems.push('备用路线须查同业原作和独立热点来源，并写出自己的切入点与验证');
    else {
      const age = now - Date.parse(peer.observed_at);
      const host = (url: string) => new URL(url).hostname.replace(/^(?:www|m)\./u, '');
      if (age < 0 || age > 7 * 86_400_000 || host(peer.url) === host(peer.trend_url)) {
        problems.push('同行原作、热点工具须为两个独立入口，近 7 天实际观察');
      }
      if (new Set([peer.hook, peer.rhythm, peer.original_delta].map(attentionKey)).size !== 3) {
        problems.push('拆解别人的切入、兑现次序和自己的新增价值必须分开');
      }
    }
  }
  const contexts = reach.contexts.map(attentionKey);
  if (new Set(contexts).size < 2 || contexts.some(a => contexts.some(b => a !== b && a.includes(b)))) {
    problems.push('受众覆盖至少两个普通人在同一任务中的具体场景，不能用同义标签凑数');
  }
  if (attentionKey(reach.search).length < 3 || target(reach.search, subject) || !target(practice.task, reach.search)) {
    problems.push('大众搜索词须是任务语言，并出现在用户任务里，不用产品名充当需求');
  }
  if (new Set([test.input, test.before, test.after, test.boundary].map(attentionKey)).size !== 4
    || !target(test.after, test.visible_result) || target(test.before, test.visible_result)) {
    problems.push('同一输入要有不同的起点与实际结果，并分开记录失败边界；可见结果须来自实测结果而非旧状态');
  }
  if (category !== 'ai-workflow' && solution.kind !== category) problems.push('明确推荐工具、Skill 或开源项目时，解法类型须对应');
  if ((category !== 'ai-workflow' || solution.kind !== 'method') && attentionKey(subject) !== attentionKey(solution.name)) {
    problems.push('实测对象与最终推荐名称应一致，不能测 A 推荐 B');
  }
  return problems;
}

/** Compare the local receipt to all test claims. Do not read or archive private raw/example inputs. */
export function assertPracticeReceipt(selected: {practice: Practice}, received: unknown): void {
  const { receipt: _receipt, sha256: _hash, ...expected } = selected.practice.test;
  const document = received as Record<string, unknown> | null;
  if (!document || document.schema_version !== '1.0.0' || document.subject !== selected.practice.subject
    || Object.entries(expected).some(([key, value]) => document[key] !== value)) {
    throw new Error('实测回执的版本、工具、环境、输入、前后结果或边界与选题不一致');
  }
}

/** Textual linker, not a visual similarity detector or author identity verifier. */
export function practiceDraftProblems(practice: Practice, draft: LifeEditorial): string[] {
  const early = draft.scenes.filter(s => s.beat === 'hook' || s.beat === 'stakes');
  const example = draft.xhs_cards?.find(s => s.role === 'example');
  const detail = (card: NonNullable<LifeEditorial['xhs_cards']>[number]) =>
    [card.headline, card.detail, ...card.items.flatMap(item => [item.label, item.text])];
  const result = practice.test.visible_result;
  const voiced = draft.scenes.map(s => s.narration);
  const publicText = [...voiced, ...draft.scenes.flatMap(s => [s.headline, s.detail, ...s.visual?.labels ?? []]),
    ...Object.values(draft.copy).flatMap(c => [c.title, c.body, ...c.topics]), ...draft.xhs_cards?.flatMap(detail) ?? []];
  const originalTitle = (practice.community ?? practice.peer)?.source_title;
  const copied = originalTitle && [draft.topic, ...early.map(s => s.narration), ...Object.values(draft.copy).map(c => c.title),
      draft.xhs_cards?.[0]?.headline].some(text => attentionKey(text ?? '').includes(attentionKey(originalTitle)));
  const label = practice.community && COMMUNITY_LABELS[practice.community.platform];
  return [
    ...(label && Object.values(draft.copy).some(c => !target(c.body, label))
      ? [`两端发布文案都需标明线索来源：${label}；链接随交付另附`] : []),
    ...(copied ? ['不得把原帖或同行原标题直接用作自己的标题或旁白'] : []),
    ...(!early.some(s => target(s.narration, result) && [s.headline, s.detail, ...s.visual?.labels ?? []].some(line => target(line, result)))
      ? ['抖音前两镜须说出并展示自己的实际结果'] : []),
    ...(!example || !detail(example).some(line => target(line, result)) ? ['小红书示例页须展示同一个实际结果'] : []),
    ...((practice.test.by !== 'creator' || practice.route === 'community-original') && publicText.some(line => firstPerson.test(line ?? '')) ? ['社区经历或代理复现不能使用创作者本人亲历的措辞'] : []),
  ];
}
