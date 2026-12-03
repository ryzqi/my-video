/** 视频标题交付物：把 script.json 里按平台记录的标题候选原文落成 txt，供平台发布直接取用。 */
import type { Script } from '../lib/artifacts.ts';

export interface TitlePlatform {
  key: keyof Script['title_candidates'];
  label: string;
  file: string;
}

export const TITLE_PLATFORMS: TitlePlatform[] = [
  { key: 'douyin', label: '抖音', file: '标题-抖音.txt' },
  { key: 'xiaohongshu', label: '小红书', file: '标题-小红书.txt' },
];

/** 交付清单里的标题文件名；交付组包与复核只认这一份命名。 */
export const TITLE_FILES: string[] = TITLE_PLATFORMS.map(platform => platform.file);

/** 标题文件只抄已过检查的候选，不在这里新写措辞；没有候选就阻断，不交付空标题。 */
export function renderTitleFile(platform: TitlePlatform, script: Pick<Script, 'title_candidates'>): string {
  const titles = script.title_candidates[platform.key];
  if (!titles || titles.length === 0) throw new Error(`script.json 没有${platform.label}标题候选，不能交付空标题`);
  return [`${platform.label}标题（${titles.length} 条候选，按推荐顺序）`, '', ...titles.map((title, index) => `${index + 1}. ${title}`), ''].join('\n');
}
