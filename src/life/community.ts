/** Canonical public thread identities. A search/short link is discovery, not an original experience. */
export const COMMUNITY_PLATFORMS = ['x', 'reddit', 'github', 'hacker-news', 'v2ex', 'linux-do'] as const;
export const COMMUNITY_LABELS = {
  x: 'X 原帖', reddit: 'Reddit 原帖', github: 'GitHub 原帖',
  'hacker-news': 'Hacker News 原帖', v2ex: 'V2EX 原帖', 'linux-do': 'Linux DO 原帖',
} as const;
export type CommunityPlatform = typeof COMMUNITY_PLATFORMS[number];
export type CommunityExperience = {
  platform: CommunityPlatform;
  kind: 'discovery' | 'pitfall';
  url: string;
  author: string;
  origin: string;
  source_title: string;
  published_at: string;
  observed_at: string;
  condition: string;
  observation: string;
};
export function communityPostIdentity(value: string): { platform: CommunityPlatform; key: string } | undefined {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|mobile|old|new)\./u, '').replace(/\.$/, '');
  const path = url.pathname.replace(/\/$/, '');
  if (host === 'x.com' || host === 'twitter.com') {
    const id = /^\/(?:i\/web|[a-z0-9_]+)\/status\/(\d+)(?:\/.*)?$/iu.exec(path)?.[1];
    if (id) return {platform:'x', key:`x.com/status/${id}`};
  }
  if (host === 'reddit.com') {
    const id = /^\/(?:r\/[a-z0-9_]+\/)?comments\/([a-z0-9]+)(?:\/.*)?$/iu.exec(path)?.[1];
    if (id) return {platform:'reddit', key:`reddit.com/comments/${id.toLowerCase()}`};
  }
  if (host === 'github.com') {
    const match = /^\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/(issues|discussions)\/([1-9]\d*)$/iu.exec(path);
    if (match) return {platform:'github', key:`github.com/${match[1]!.toLowerCase()}/${match[2]}/${match[3]}`};
  }
  if (host === 'news.ycombinator.com' && path === '/item' && /^[1-9]\d*$/u.test(url.searchParams.get('id') ?? '')) {
    return {platform:'hacker-news', key:`news.ycombinator.com/item?id=${url.searchParams.get('id')}`};
  }
  if (/(?:^|\.)v2ex\.(?:co|com)$/u.test(host)) {
    const id = /^\/t\/([1-9]\d*)(?:\/.*)?$/u.exec(path)?.[1];
    if (id) return {platform:'v2ex', key:`v2ex.com/thread/${id}`};
  }
  if (host === 'linux.do') {
    const id = /^\/t\/(?:[^/]+\/)?([1-9]\d*)(?:\/\d+)?$/u.exec(path)?.[1];
    if (id) return {platform:'linux-do', key:`linux.do/t/${id}`};
  }
  return undefined;
}
