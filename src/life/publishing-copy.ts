import type { LifeEditorial } from './editorial.ts';

/** Format already-validated copy as a standalone, human-readable local document. */
export function formatLifePublishingCopy<P extends keyof LifeEditorial['copy']>(platform: P, payload: LifeEditorial['copy'][P]): string {
  const document = [
    platform === 'douyin' ? '# 抖音发布文案' : '# 小红书图文笔记',
    `## 标题\n\n${payload.title}`,
    `## 正文\n\n${payload.body}\n${payload.topics.map(topic => `#${topic}`).join(' ')}`,
    ...(platform === 'xhs' ? ['---\n\n按 01–05 顺序选择同目录的 JPG，首图即封面。'] : []),
  ].join('\n\n');
  return `${document}\n`;
}
