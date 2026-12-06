import assert from 'node:assert/strict';
import { parseTrending, TRENDING_MAX } from '../../src/lib/trending.ts';

const rows = Array.from({ length: 12 }, (_, i) =>
  `<article class="Box-row"><h2><a href="/owner/repo${i}">owner / repo${i}</a></h2><p>Tool ${i}</p><span>${i === 0 ? '1,234' : '12'} stars today</span></article>`,
);
const html = rows.join('');
const parsed = parseTrending(html);
assert.equal(parsed.length, 10);
assert.equal(TRENDING_MAX, 10);
assert.equal(parsed[0]?.stars_today, 1234);
assert.equal(parsed[9]?.repository, 'owner/repo9');
// 上游页面可能只有不足十条：按实际条数解析，不从榜外补。
const nine = parseTrending(rows.slice(0, 9).join(''));
assert.equal(nine.length, 9);
assert.deepEqual(nine.map(r => r.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
assert.equal(nine[8]?.repository, 'owner/repo8');
const one = parseTrending(rows.slice(0, 1).join(''));
assert.equal(one.length, 1);
assert.throws(() => parseTrending(''), /没有解析到任何仓库/);
assert.throws(() => parseTrending(html.replace('1,234 stars today', 'unknown')), /缺少今日新增星标/);
assert.throws(() => parseTrending(html.replace('/owner/repo1', '/owner/repo0')), /重复/);
console.log('Trending 原榜（最多十条，不足按实际条数）、星标与失败路径通过');
