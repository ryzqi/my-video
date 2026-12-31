import { randomUUID } from 'node:crypto';
import type { Creator, RadarCandidate, Seed, ViralCase, WorkRequest } from '../../schema/src/index.ts';
import { caseImagePath } from './case-image.ts';
import { analyzeTranscript, creatorTier, scoreCandidate } from './domain.ts';
import type { WorkbenchStore } from './store.ts';

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function rank(candidates: RadarCandidate[], seed: Seed, time: number, blocked: Set<string>) {
  const unique = new Map<string, RadarCandidate>();
  for (const item of candidates) {
    const key = `${item.platform}:${item.platformItemId}`;
    const previous = unique.get(key);
    if (previous && previous.creator.platformUid !== item.creator.platformUid) throw new Error('同一作品对应不同作者，请先核对证据。');
    unique.set(key, item);
  }
  const ranked = [...unique.values()]
    .filter(item => !blocked.has(`${item.platform}:${item.creator.platformUid}`))
    .map(item => ({ item, score: scoreCandidate(item, seed, time) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const remaining = { douyin: seed.topN, xiaohongshu: seed.topN };
  return {
    candidatesFound: unique.size,
    entries: ranked.map(({ item, score }) => {
      const selected = score !== null && remaining[item.platform] > 0;
      if (selected) remaining[item.platform]--;
      return { item, score: score ?? 0, selected };
    }),
  };
}

export function ingestRadar(store: WorkbenchStore, rootDir: string, seedId: string, candidates: RadarCandidate[], runType: 'manual_import' | 'keyword') {
  const time = Date.now();
  const startedAt = new Date(time).toISOString();
  return store.transaction(() => {
    const seed = store.get('niche_seeds', seedId);
    const blocked = new Set(store.all('watched_creators').filter(c => c.tier === 'blocked').map(c => `${c.platform}:${c.platformUid}`));
    const { candidatesFound, entries } = rank(candidates, seed, time, blocked);
    const selectedCases: { caseId: string; score: number }[] = [];
    let creatorsAdded = 0, asrProcessed = 0;
    for (const { item, score, selected } of entries) {
      const { platform, creator: author, platformItemId, url, title, publishedAt, likes, collects, comments, shares } = item;
      const coverPath = selected && item.coverLocalPath ? caseImagePath(rootDir, item.coverLocalPath) : undefined;
      const current = store.byPlatform('watched_creators', platform, author.platformUid);
      const old = store.byPlatform('viral_cases', platform, platformItemId);
      if (old?.creatorId && old.creatorId !== current?.id) throw new Error('已入库作品与本轮提供的作者不一致。');
      const creator: Creator = {
        id: current?.id ?? randomUUID(), platform, platformUid: author.platformUid, nickname: author.nickname,
        profileUrl: author.profileUrl, followers: author.followers, totalLikes: author.totalLikes,
        medianInteract: median(author.recentInteractions), tier: creatorTier(item, seed),
        source: current?.source ?? (runType === 'keyword' ? 'auto_keyword' : 'manual_import'),
        autoTrack: current?.autoTrack ?? true, lastCheckedAt: startedAt,
      };
      if (!current) creatorsAdded++;
      store.put('watched_creators', creator);
      // 本轮未入选不新增详情，不清掉此前已确认的拆解、评论、封面或转写。
      const record: ViralCase = {
        id: old?.id ?? randomUUID(), platform, platformItemId, url, title, publishedAt, creatorId: creator.id,
        viralScore: score, metrics: { likes, collects, comments, shares, followers: author.followers },
        coverLocalPath: coverPath ?? old?.coverLocalPath ?? null,
        hotComments: (selected ? item.hotComments?.slice(0, 20) : undefined) ?? old?.hotComments ?? [],
        asrEngine: old?.asrEngine ?? null, transcript: old?.transcript ?? [], first3sFrames: old?.first3sFrames ?? [],
        first3sText: old?.first3sText ?? '', first3sChars: old?.first3sChars ?? 0, speechRate: old?.speechRate ?? 0,
        hookType: old?.hookType ?? '', singlePayoff: old?.singlePayoff ?? '', structure: old?.structure ?? [],
        createdAt: old?.createdAt ?? startedAt,
      };
      store.put('viral_cases', record);
      if (selected) {
        selectedCases.push({ caseId: record.id, score });
        if (record.transcript.length) asrProcessed++;
      }
    }
    store.put('crawl_runs', {
      id: randomUUID(), seedId, platform: null, runType, candidatesFound, selectedCases,
      topSelected: selectedCases.length, asrProcessed, status: 'completed', errorLog: null, startedAt, finishedAt: new Date().toISOString(),
    });
    return { selected: selectedCases.length, candidatesFound, creatorsAdded };
  });
}

export function saveTranscript(store: WorkbenchStore, data: Extract<WorkRequest, { action: 'save_transcript' }>['data']) {
  const analysis = analyzeTranscript(data.segments);
  return store.transaction(() => {
    const item = store.get('viral_cases', data.caseId);
    // ASR 计数表示入选作品当前有文本的数量（含复用），而非本轮执行了几次推理。
    const delta = Number(data.segments.length > 0) - Number(item.transcript.length > 0);
    if (delta) {
      for (const run of store.all('crawl_runs')) {
        if (run.selectedCases?.some(c => c.caseId === item.id)) {
          store.put('crawl_runs', { ...run, asrProcessed: run.asrProcessed + delta });
        }
      }
    }
    return store.put('viral_cases', { ...item, ...analysis, asrEngine: data.engine, transcript: data.segments, first3sFrames: data.frames });
  });
}
