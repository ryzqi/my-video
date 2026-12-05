import assert from 'node:assert/strict';
import test from 'node:test';
import { communityPostIdentity } from '../../src/life/community.ts';

test('matches public permalinks and collapses platform aliases', () => {
  for (const [a, b, platform] of [
    ['https://x.com/example/status/12345678?s=20','https://mobile.twitter.com/i/web/status/12345678','x'],
    ['https://www.reddit.com/r/example/comments/abcd98/title/xyz2/', 'https://old.reddit.com/comments/abcd98/other?share=1','reddit'],
    ['https://github.com/Example/Project/issues/4', 'https://github.com/example/project/issues/4#issuecomment-12','github'],
    ['https://news.ycombinator.com/item?id=12345', 'https://news.ycombinator.com/item?view=comments&id=12345','hacker-news'],
    ['https://global.v2ex.co/t/12345','https://www.v2ex.com/t/12345','v2ex'],
    ['https://linux.do/t/topic/12345/2','https://linux.do/t/this-title/12345','linux-do'],
  ] as const) {
    assert.equal(communityPostIdentity(a)?.platform, platform);
    assert.deepEqual(communityPostIdentity(a), communityPostIdentity(b));
  }
});
test('never accepts a search result, URL shortener, fake domain or project landing page as original', () => {
  for (const url of [
    'https://x.com/search?q=test','https://www.reddit.com/r/LocalLLaMA/','https://redd.it/abc','https://github.com/x/y/pull/41',
    'https://x.com.evil.com/u/status/1234','https://search-github.example.org/x/y/issues/3','https://www.v2ex.com/go/python',
    'https://news.ycombinator.com/news','https://github.com/x/y',
  ]) assert.equal(communityPostIdentity(url), undefined);
});
