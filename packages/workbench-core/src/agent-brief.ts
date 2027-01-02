import type { AgentWorkspace, PeerAnalysis } from '../../schema/src/agent.ts';
import type { PracticeLead } from '../../schema/src/index.ts';
import { trendContext } from './trends.ts';

// 互动数只在同一平台同一查询的合格作品之间比较。轮流取样，避免一个热词挤掉其他任务。
export function selectPeerLeads(leads: PracticeLead[], peers: PeerAnalysis[]) {
  const seen = new Set(peers.map(p => p.url));
  const groups = new Map<string, PracticeLead[]>();
  for (const lead of leads) {
    if (seen.has(lead.url)) continue;
    seen.add(lead.url);
    const key = lead.platform + ':' + lead.query;
    const group = groups.get(key) ?? [];
    group.push(lead);
    groups.set(key, group);
  }
  const buckets = [...groups.values()].map(group => group.sort((a, b) => (b.searchLikes ?? -1) - (a.searchLikes ?? -1)));
  const selected: PracticeLead[] = [];
  for (let i = 0; i < 6 && selected.length < 6; i++) {
    for (const group of buckets) if (group[i] && selected.length < 6) selected.push(group[i]);
  }
  return selected;
}

// 历史账号资料仍保存在本地。只给模型当前身份的复盘，保留引用 ID 和观测时间。
export function activeReviews(state: AgentWorkspace) {
  const data = state.inputs.platform;
  return state.reviews.filter(r => data?.synced?.includes(r.platform) && data.accounts[r.platform]?.name === r.account)
    .map(({ account: _account, ...review }) => review)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

export function currentLeads(state: AgentWorkspace) {
  const feed = state.inputs.feed;
  return feed?.outcome === 'complete' ? feed.items.filter(i => i.capturedAt >= feed.attemptedAt) : [];
}

function peerNotes(peers: PeerAnalysis[]) {
  // 原文仍在拆解档案。下游只需要逐字引文、结论与适用范围。
  return peers.map(({ text: _text, ...peer }) => peer);
}

export function topicContext(state: AgentWorkspace) {
  const leads = currentLeads(state);
  const urls = new Set(leads.map(l => l.url));
  const peers = state.peers.toSorted((a, b) => Number(urls.has(b.url)) - Number(urls.has(a.url))
    || b.capturedAt.localeCompare(a.capturedAt)).slice(0, 24);
  return { trends: trendContext(state.trends), leads, peers: peerNotes(peers), reviews: activeReviews(state).slice(0, 60),
    existing: state.topics.map(({ title, payoff, audience, firstStep }) => ({ title, payoff, audience, firstStep })) };
}

export function productionBrief(state: AgentWorkspace, focus = '') {
  const reviews = activeReviews(state);
  const ids = new Set(reviews.map(r => r.id));
  const updated = new Set(state.inputs.topicIds);
  const topics = state.topics.filter(t => t.reviewIds.every(id => ids.has(id)))
    .sort((a, b) => Number(b.title === focus) - Number(a.title === focus) || Number(updated.has(b.id)) - Number(updated.has(a.id))
      || b.priority - a.priority || b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
  const links = new Set(topics.flatMap(t => t.sourceUrls));
  const cited = new Set(topics.flatMap(t => t.reviewIds));
  const leads = currentLeads(state);
  const fresh = new Set(leads.map(i => i.url));
  // 引用先于背景配额，避免选题指向已经被截掉的复盘或同行拆解。
  const peers = state.peers.filter(p => links.has(p.url));
  const background = state.peers.filter(p => !links.has(p.url)).sort((a, b) =>
    Number(fresh.has(b.url)) - Number(fresh.has(a.url)) || b.capturedAt.localeCompare(a.capturedAt));
  return { runId: state.run?.id ?? null, trends: trendContext(state.trends), queries: state.inputs.feed?.queries ?? [],
    leads: leads.filter((l, i) => i < 12 || links.has(l.url)), topics,
    reviews: [...reviews.filter(r => cited.has(r.id)), ...reviews.filter(r => !cited.has(r.id)).slice(0, 30)],
    peers: peerNotes([...peers, ...background.slice(0, 16)]) };
}
