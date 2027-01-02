import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { platformTask } from '../../packages/workbench-core/src/platform.ts';
import { searchBoth } from '../../packages/workbench-core/src/practice-browser.ts';
import { readPeerPages } from '../../packages/workbench-core/src/peer-browser.ts';
import { SEARCH_MARKER } from '../../packages/workbench-core/src/ego-runner.ts';

// 只跑离线页面，模拟平台已观察到的结构。验证脚本本身，不接触个人浏览器和账号。
const root = resolve(import.meta.dirname,'../..');
const scratch = mkdtempSync(join(localDirectory(root,'.scratch/workbench'),'platform-ui-'));
const artifact = mkdtempSync(join(localDirectory(root,'.workbench/verification'),'platform-'));
const bodies: Record<string, string> = {
  '/creator-micro/home': '<div><span>作者甲</span><div class="unique_id-abc">抖音号：不记录此字段</div></div><div>关注<br>4<br>粉丝指数<br>10<br>获赞<br>140<br>智能创作</div>统计周期：2026.12.24-2026.12.30（每天12点更新）<br>最新作品<br>播放量<br>800<br>账号总览<br>近7日<br>播放量<br>播放量<br>0<br>较前7日-13<br>主页访问量<br>1<br>作品点赞<br>2<br>作品分享<br>3<br>作品评论<br>4<br>净增粉丝<br>-5<br>收入变现',
  '/creator-micro/content/manage': ['私密','公开'].map(type => '<div class="creator-work-card-a"><div class="creator-work-card__heading-b">' + type + '视频</div><div class="creator-work-card__publish-a">2026年12月25日 12:39</div><div class="creator-work-card__metrics-a">播放<br>48<br>点赞<br>-<br>收藏<br>0<br>完播率<br>30%</div></div>').join(''),
  '/new/home': '<div>作者乙</div><div><div class="relation-link">12<br>关注数</div><div class="relation-link">34<br>粉丝数</div>56<br>获赞与收藏</div>统计周期 12-24 至 12-30<div class="grouped-note-data-grid">' + ['曝光数<br>6,819','观看数<br>636','封面点击率<br>9.8%','视频完播率<br>8.3%','收藏数<br>5'].map(v=>'<div class="creator-block">'+v+'<br>环比+45%</div>').join('') + '</div>',
  '/statistics/data-analysis': '<table><tr><th>笔记基础信息</th><th>点赞</th><th>观看</th><th>操作</th></tr><tr><td>打印标题行<br>发布于2026-12-30 12:18</td><td>3</td><td>42</td><td>分析详情</td></tr></table>',
  '/search/AI字幕': '<iframe src="/captcha" hidden></iframe><a href="/video/1234567890123456789?from=search">03:23<br>1.6万<br>自动字幕<br>@创作者甲<br>3周前</a>',
  '/search_result': '<section class="note-item"><a href="/explore/0123456789abcdef01234567?discard=1"></a><a class="title">字幕校对</a><a class="author">创作者乙<br>10-04</a><span class="like-wrapper"><span class="count">42</span></span></section>'
    + '<section class="note-item"><a class="title" href="/search_result/abcdef0123456789abcdef01?discard=2">站内笔记</a></section>'
    + '<section class="note-item"><a class="title" href="https://example.org/search_result/abcdef0123456789abcdef01">外站</a></section>',
};
try {
  Object.assign(process.env, localEnvironment(root, scratch));
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: localChromium(root) });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    let verification = false;
    let handoffs = 0;
    let finishes = 0;
    let pages = 0;
    await page.route('**/*', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (!Object.hasOwn(bodies,path)) return route.abort();
      pages++;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: verification ? '<iframe src="/captcha"></iframe>' : bodies[path] });
    });
    let failure: Error | undefined;
    const tab = { snapshot: () => page.content(), goto: async (url: string) => {
      await page.goto(url);
      if (failure) throw failure;
    }, evaluate: page.evaluate.bind(page), click: page.click.bind(page),
      waitForFunction: (fn: () => boolean, arg: unknown) => page.waitForFunction(fn, arg, { timeout: 800 }) };
    const task = () => ({ page: () => tab, handOff: () => handoffs++, finish: () => finishes++ });
    const run = async (code: string) => {
      let reply = '';
      await runInNewContext('(async () => {' + code + '})()', {
        createTaskSpace: task, useTaskSpace: task, takeOverTaskSpace: task, console: { log: (line: string) => { reply = line; } },
      });
      assert(reply.startsWith(SEARCH_MARKER));
      return JSON.parse(reply.slice(SEARCH_MARKER.length));
    };
    const pause = async () => {};
    const data = await platformTask(scratch,{ action: 'sync' },run,pause);
    assert.deepEqual(data.synced, ['douyin','xiaohongshu']);
    assert.deepEqual(data.accounts.douyin?.metrics.map(v=>v.value), ['0','1','2','3','4','-5']);
    assert.deepEqual(data.accounts.douyin?.works?.map(row=>row.title), ['公开视频']);
    assert.deepEqual(data.accounts.douyin?.works?.[0].metrics.map(v=>v.value), ['48','0','30%']);
    assert.deepEqual(data.accounts.xiaohongshu?.metrics.map(v=>v.value), ['6,819','636','9.8%','8.3%','5']);
    assert.deepEqual(data.accounts.xiaohongshu?.works?.[0].metrics, [{label:'点赞',value:'3'},{label:'观看',value:'42'}]);
    assert(!JSON.stringify(data).includes('不记录此字段'));
    const search = await platformTask(scratch,{ action:'search', query:'AI字幕' },run,pause);
    assert.deepEqual(search.search?.items.map(s=>[s.title,s.author,s.likes]), [['自动字幕','创作者甲','1.6万'],['字幕校对','创作者乙','42'],['站内笔记','','']]);
    assert.equal(search.search?.items[2].url,'https://www.xiaohongshu.com/explore/abcdef0123456789abcdef01');
    assert(!JSON.stringify(search).includes('discard'));
    assert.equal(finishes,2);
    verification = true;
    failure = Object.assign(new Error('page.goto timed out after 15000ms waiting for load; navigation committed at "http://example.invalid"'), { name: 'PageNavigationTimeoutError' });
    const stopped = await platformTask(scratch,{ action: 'sync' },run,pause);
    assert.equal(stopped.pending?.platform,'douyin');
    assert.equal(handoffs,1);
    assert.equal(pages,7);
    assert.equal(finishes,2);
    verification = false;
    await page.reload();
    const resumed = await platformTask(scratch,{ action: 'resume' },run,pause);
    assert.deepEqual(resumed.synced, ['douyin','xiaohongshu']);
    assert.equal(resumed.accounts.xiaohongshu?.works?.length, 1);
    assert.equal(resumed.closed, true);
    assert.equal(pages, 11, '每页只导航一次');
    failure = Object.assign(new Error('navigation did not commit'), { name: 'PageNavigationTimeoutError' });
    const aborted = await platformTask(scratch,{ action: 'sync' },run,pause);
    assert.deepEqual(aborted.synced, []);
    assert.equal(aborted.closed, false);
    assert.equal(finishes, 3);
    failure = undefined;
    const words = ['AI字幕', '图片 转文字', '旅行 路线规划'];
    const visited: string[] = [];
    for (const word of words) bodies['/search/' + word] = bodies['/search/AI字幕'];
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) visited.push(frame.url()); });
    const batch = await searchBoth(words, run, pause);
    assert.equal(batch.finish, 'closed');
    assert.equal(batch.completedPairs, 6);
    assert.deepEqual(batch.pages.map(p => p.rows.length), [1, 2, 1, 2, 1, 2]);
    assert.deepEqual(visited, words.flatMap(word => [
      'https://www.douyin.com/search/' + encodeURIComponent(word) + '?type=video',
      'https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(word) + '&source=web_search_result_notes',
    ]));
    assert.equal(finishes, 4);
    const capturedAt = new Date().toISOString();
    const note = 'abcdef0123456789abcdef01';
    const video = '1234567890123456789';
    bodies['/video/' + video] = '<div data-e2e="video-detail"><div data-e2e="detail-video-info"><h1>作品真实文案</h1></div><span data-e2e="video-player-digg">点赞</span></div>'
      + '<script>setTimeout(() => document.querySelector("span").innerText = "7", 300)</script>';
    bodies['/search_result'] = '<section class="note-item"><a class="title" href="/search_result/0123456789abcdef01234567">其他笔记</a></section>'
      + '<section class="note-item"><a class="title" href="/search_result/' + note + '?discard=1">原作标题</a></section>';
    bodies['/search_result/' + note] = '<div class="note-detail-mask"><div class="note-container"><div class="note-scroller"><h1 id="detail-title">原作标题</h1><div id="detail-desc">真实正文</div></div><div class="engage-bar"><div class="like-wrapper"><span class="count">39</span></div></div></div></div>';
    const peers = await readPeerPages(scratch, [
      { platform: 'douyin', url: 'https://www.douyin.com/video/' + video, title: '摘要', query: words[0], excerpt: '', capturedAt },
      { platform: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + note, title: '原作标题', query: words[1], excerpt: '', capturedAt },
    ], run);
    assert.deepEqual(peers.items.map(p => [p.text, p.likes]), [['作品真实文案', 7], ['真实正文', 39]]);
    assert(!JSON.stringify(peers).includes('discard'));
    assert.equal(finishes, 5);
    const toolbar = (like: string) => '<div data-e2e="video-detail"><span data-e2e="video-player-digg" hidden>3.6万</span>'
      + '<div data-e2e="detail-video-info"><h1>带互动栏的作品</h1><div><div>' + like + '</div><div>714</div><div>6.2万</div><div data-e2e="video-share-icon-container">1.3万</div></div></div></div>';
    bodies['/video/' + video] = toolbar('3.6万');
    bodies['/video/' + (video + '1')] = toolbar('8');
    const counts = await readPeerPages(scratch, [video, video + '1'].map(id => ({
      platform: 'douyin', url: 'https://www.douyin.com/video/' + id, title: '摘要', query: words[0], excerpt: '', capturedAt,
    })), run);
    assert.deepEqual(counts.items.map(p => p.likes), [36000, null]);
    assert.equal(finishes, 6);
    const report = { root, command:'node tests/workbench/platform.e2e.ts', artifact, pages, handoffs, finishes, status:'Verified passing', mode:'offline fixtures' };
    writeFileSync(join(artifact,'report.json'),JSON.stringify(report,null,2));
    console.log(report);
  } finally { await browser.close(); }
} finally { rmSync(scratch, { recursive:true, force:true }); }
