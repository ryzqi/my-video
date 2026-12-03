import { JSDOM } from 'jsdom';

export interface TrendingRepository {
  rank: number;
  repository: string;
  url: string;
  description: string | null;
  stars_today: number;
}

/** 榜单最多取前 10 条；GitHub 页面有时只返回少于 10 条，按实际条数处理，不从榜外补。 */
export const TRENDING_MAX = 10;

/** GitHub 页面结构变化或数据不完整时拒绝猜测。 */
export function parseTrending(html: string): TrendingRepository[] {
  const doc = new JSDOM(html).window.document;
  const rows = [...doc.querySelectorAll('article.Box-row')].slice(0, TRENDING_MAX);
  if (rows.length === 0) throw new Error(`Trending 没有解析到任何仓库（上限 ${TRENDING_MAX} 条）`);
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const href = row.querySelector('h2 a')?.getAttribute('href')?.trim() ?? '';
    if (!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(href) || seen.has(href.toLowerCase())) {
      throw new Error(`Trending 第 ${index + 1} 条仓库地址无效或重复`);
    }
    seen.add(href.toLowerCase());
    const match = row.textContent?.match(/([\d,]+)\s+stars?\s+today/i);
    if (!match) throw new Error(`Trending 第 ${index + 1} 条缺少今日新增星标`);
    return {
      rank: index + 1,
      repository: href.slice(1),
      url: `https://github.com${href}`,
      description: row.querySelector('p')?.textContent?.trim().replace(/\s+/g, ' ') || null,
      stars_today: Number(match[1]!.replace(/,/g, '')),
    };
  });
}
