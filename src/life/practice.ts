/** Source notes and optional test evidence for the AI practice desk. Names and scores do not prove real reach. */
import { communityPostIdentity, type CommunityExperience } from './community.ts';
import { attentionKey } from './attention.ts';
import type { LifeEditorial } from './editorial.ts';
import type { LifeSolution } from './solution.ts';

export const PRACTICE_ROUTES = ['community-original', 'peer-trend'] as const;
export const PRACTICE_CATEGORIES = ['ai-tool', 'skill', 'open-source', 'ai-workflow'] as const;
export type Practice = {
  route: typeof PRACTICE_ROUTES[number];
  category: typeof PRACTICE_CATEGORIES[number];
  subject: string;
  task: string;
  reach: { contexts: string[]; search: string; barrier: string };
  test?: {
    tested_at: string; by: 'agent'; environment: string; input: string;
    before: string; after: string; boundary: string; visible_result: string;
    receipt: string; sha256: string;
  };
  community?: CommunityExperience;
  peer?: { url: string; source_title: string; hook: string; rhythm: string; observed_metric?: string; original_delta: string;
    trend_url?: string; trend_term?: string; observed_at: string };
};

const target = (a: string | undefined, b: string) => attentionKey(a ?? '').includes(attentionKey(b));

export function communityProblems(post: CommunityExperience | undefined, now:number) {
  const problems: string[] = [];
  if (!post || communityPostIdentity(post.url)?.platform !== post.platform) {
    return ['社区路线必须记录匹配的平台原帖，搜索页、转发或短链不能过闸'];
  }
  const published = Date.parse(post.published_at), observed = Date.parse(post.observed_at);
  if (published > observed || observed > now || now - published > 14 * 86_400_000) {
    problems.push('社区原帖原发不得超过 14 日；重新看到旧帖不算新发现');
  }
  if (attentionKey(post.condition) === attentionKey(post.observation)) problems.push('分开记录原作者的触发条件与观察结果');
  return problems;
}

export function practiceProblems(practice: Practice, solution: LifeSolution, now: number): string[] {
  const { test, reach, peer, route, category, subject } = practice;
  const problems: string[] = [];
  if (test && Date.parse(test.tested_at) > now) problems.push('实测记录时间不能晚于当前时间');
  if (route === 'community-original') {
    problems.push(...communityProblems(practice.community,now));
  } else if (practice.community) {
    problems.push('已录入社区原帖时使用 community-original 路线，不能降成热点复写');
  }
  if (route === 'peer-trend') {
    if (!peer) problems.push('备用路线须记录一条可读的同行原作和自己的任务化切入点');
    else {
      const age = now - Date.parse(peer.observed_at);
      if (age < 0 || age > 14 * 86_400_000) {
        problems.push('同行原作须为近 14 天内观察到的公开内容');
      }
      if (new Set([peer.hook, peer.rhythm, peer.original_delta].map(attentionKey)).size !== 3) {
        problems.push('拆解别人的切入、兑现次序和自己的新增价值必须分开');
      }
    }
  }
  if (attentionKey(reach.search).length < 3 || target(reach.search, subject) || !target(practice.task, reach.search)) {
    problems.push('大众搜索词须是任务语言，并出现在用户任务里，不用产品名充当需求');
  }
  if (test && (new Set([test.input, test.before, test.after, test.boundary].map(attentionKey)).size !== 4
    || !target(test.after, test.visible_result) || target(test.before, test.visible_result))) {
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
  const test = selected.practice.test;
  if (!test) return;
  const { receipt: _receipt, sha256: _hash, ...expected } = test;
  const document = received as Record<string, unknown> | null;
  if (!document || document.schema_version !== '1.0.0' || document.subject !== selected.practice.subject
    || Object.entries(expected).some(([key, value]) => document[key] !== value)) {
    throw new Error('实测回执的版本、工具、环境、输入、前后结果或边界与选题不一致');
  }
}

/** Catch exact reuse of an original headline in audience-facing copy, not plagiarism in general. */
export function practiceDraftProblems(practice: Practice, draft: LifeEditorial): string[] {
  const originalTitle = (practice.community ?? practice.peer)?.source_title;
  const early = draft.scenes.filter(s => s.beat === 'hook' || s.beat === 'stakes');
  const copied = originalTitle && [draft.topic, ...early.map(s => s.narration), ...Object.values(draft.copy).map(c => c.title),
    draft.xhs_cards?.[0]?.headline].some(text => attentionKey(text ?? '').includes(attentionKey(originalTitle)));
  return copied ? ['不要照搬原帖或同行原标题，按观众要做的任务重写'] : [];
}
