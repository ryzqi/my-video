import { attentionKey } from './attention.ts';
import type { LifeEditorial } from './editorial.ts';

export const SOLUTION_KINDS = ['method', 'ai-tool', 'skill', 'open-source', 'website', 'book'] as const;
export interface LifeSolution {
  kind: typeof SOLUTION_KINDS[number];
  name: string;
  first_step: string;
  fit: string;
  limit: string;
  fallback: string;
  resource?: { official_url: string; checked_at: string; access: string; license?: string; cost?: string; account?: string; privacy?: string };
}

export function solutionPlanProblems(solution: LifeSolution, asOf: number, costPolicy: 'reject'|'defer' = 'reject'): string[] {
  const { kind, first_step, fit, limit, fallback, resource } = solution;
  const problems: string[] = [];
  if (/^(?:(?:自行学习|保持自律|科学管理|提升认知|保持耐心|合理安排|理性消费|多沟通|去了解一下|上网找教程))+(?:就(?:行|好)|即可)?$/u.test(attentionKey(first_step))) {
    problems.push('解决方法不能只写口号，请说明从哪里开始、具体做什么');
  }
  if (attentionKey(first_step).length < 4 || attentionKey(limit).length < 4) problems.push('第一步和不适用边界都需要具体文字');
  if (new Set([first_step, fit, limit, fallback].map(attentionKey)).size !== 4) {
    problems.push('解决方法需分别写清第一步、适用条件、何时不管用和替代办法');
  }
  if (kind !== 'method' && !resource) problems.push('工具、Skill、软件、网站或书籍需提供官方原页、核对时间及访问条件');
  if (kind === 'open-source' && !resource?.license) problems.push('开源推荐必须核实仓库或项目的开源许可证');
  if (['ai-tool', 'skill', 'open-source'].includes(kind)) {
    if (!resource?.account || !resource?.privacy || (costPolicy === 'reject' && !resource.cost)) {
      problems.push('AI 工具、Skill 和开源项目须注明费用、账号或设备门槛及隐私去向');
    }
  }
  if (resource) {
    const age = asOf - Date.parse(resource.checked_at);
    if (age < 0 || age > 30 * 86_400_000) problems.push('推荐资源须按官网、原仓库或出版社页面在近 30 天内复核，不能填未来时间');
  }
  return problems;
}

/** Pre-render text binding; the editor still verifies that the solution fits and the first step works. */
export function solutionDraftProblems(solution: LifeSolution, draft: LifeEditorial): string[] {
  const video = draft.scenes.filter(scene => scene.beat === 'takeaway').map(s => s.narration);
  const card = draft.xhs_cards?.find(c => c.role === 'action');
  const image = card ? [card.headline, card.detail, ...card.items.flatMap(item => [item.label, item.text])] : [];
  const includes = (texts: string[], expected: string) => texts.some(text => attentionKey(text).includes(attentionKey(expected)));
  return [
    ...(!includes(video, solution.first_step) ? ['抖音结尾须说出 solution.first_step，不能只分析困境'] : []),
    ...(!includes(image, solution.first_step) ? ['小红书行动页须写明 solution.first_step，读者应能照做'] : []),
    ...((!includes(video, solution.limit) || !includes(image, solution.limit)) ? ['抖音结尾和小红书行动页都须交代 solution.limit 的不适用边界'] : []),
    ...(solution.kind !== 'method' && (!includes(video, solution.name) || !includes(image, solution.name))
      ? [`请在${[!includes(video, solution.name) && '抖音 takeaway 旁白', !includes(image, solution.name) && '小红书 action 页'].filter(Boolean).join('、')}中写出准确名称 solution.name「${solution.name}」`] : []),
  ];
}
