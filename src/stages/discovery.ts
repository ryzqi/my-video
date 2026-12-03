/** 完整审阅本次多来源候选板，比较大众工具。 */
import { dirname, join } from 'node:path';import { copyFile, readFile, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import type { ScanLedger } from './scan.ts';
import { at, ensureDir, pathExists, readJson, writeJson } from '../lib/fsx.ts';
import { sha256File } from '../lib/hash.ts';
import { assertContract, assertPublic, contract, evidenceText, inside } from '../lib/workflow-io.ts';
import { describeDelivered, loadDeliveredHistory } from '../lib/revision.ts';
import { classifySubject, type Candidate, type CandidateBoard } from '../lib/candidates.ts';
import type { DiscoveryPolicy, Screening, Selection, Trending } from '../lib/workflow.ts';

const previousDate = (iso: string): string =>
  new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

interface PreviousTop { repository: string; source: string }

/** 前一日的榜首，供 rank 模式去重。只读本次扫描目录内的依据，复制到 run 后结果不变。 */
async function previousDayTop(root: string, todayIso: string): Promise<PreviousTop | null> {
  const yesterday = previousDate(todayIso);
  // scan 阶段把前一日榜单整份复制进本次扫描；缺副本时退回本次扫描自带的 archive 快照。
  const pinned = join(root, 'previous-day-trending.json');
  if (await pathExists(pinned)) {
    const previous = await readJson<Trending>(pinned);
    await assertContract('trending', previous);
    const top = previous.repositories.find(r => r.rank === 1);
    if (top && previous.retrieved_at.slice(0, 10) === yesterday) {
      return { repository: top.repository, source: 'previous-day-trending.json' };
    }
  }
  const evidenceDir = join(root, 'evidence');
  if (await pathExists(evidenceDir)) {
    const files = (await readdir(evidenceDir))
      .filter(f => /^archive-trending-\d{14}\.txt$/.test(f))
      .sort((a, b) => b.localeCompare(a));
    for (const file of files) {
      const ts = file.slice('archive-trending-'.length, -'.txt'.length);
      if (`${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` !== yesterday) continue;
      const text = await readFile(join(evidenceDir, file), 'utf8');
      const line = text.split('\n').find(l => l.startsWith('1\t') && l.includes(`\t${yesterday}\t`));
      const repo = line?.split('\t')[2]?.trim();
      if (repo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return { repository: repo, source: `evidence/${file}` };
    }
  }
  return null;
}

export async function evaluateDiscovery(root: string, policy: DiscoveryPolicy): Promise<Selection> {
  await assertContract('discovery_policy', policy);
  return evaluateBoard(root, policy);
}

/** 候选板一行在 screening 里的对应键：仓库候选可能只填 repository，站点/App 只有 subject_id。 */
const screeningKey = (item: { subject_id?: string; repository?: string }): string =>
  (item.subject_id ?? item.repository ?? '').toLowerCase();

/** 完整审阅候选板后比较受众和上手条件。 */
async function evaluateBoard(root: string, policy: DiscoveryPolicy): Promise<Selection> {
  if (policy.selection_mode !== 'public_compare') throw new Error('只支持 public_compare 完整比较');
  const board = await contract<CandidateBoard>(root, 'candidates');
  const ledger = await readJson<ScanLedger>(join(root, 'sources.json'));
  await assertContract('scan', ledger);
  if (ledger.scan_id !== board.scan_id) throw new Error('候选板与扫描账本的 scan_id 不一致');
  if (board.candidates.length === 0) throw new Error('候选板没有候选，无法选题');

  // 覆盖统计必须包含失败渠道，不能删掉来源后声称完整比较。
  const sourceIds = new Set(board.sources.map(source => source.source_id));
  const recordedIds = new Set([...ledger.sources, ...ledger.failures].map(source => source.source_id));
  if (sourceIds.size !== board.sources.length || sourceIds.size !== recordedIds.size
    || [...recordedIds].some(id => !sourceIds.has(id))) throw new Error('候选板来源覆盖与扫描账本不一致');
  for (const source of board.sources) {
    const entry = ledger.sources.find(item => item.source_id === source.source_id);
    const failure = ledger.failures.find(item => item.source_id === source.source_id);
    const status = failure ? 'failed' : entry?.status;
    if (source.status !== status || (source.status !== 'ok' && source.items !== 0)) {
      throw new Error(`候选板来源状态与扫描账本不一致：${source.source_id}`);
    }
  }

  // 顺序、主体 id 与 URL 必须自洽：按板顺序登记审阅，比较模式不在首个合格项处停止。
  const seen = new Set<string>();
  for (const [index, candidate] of board.candidates.entries()) {
    if (candidate.rank !== index + 1) throw new Error(`候选顺序不连续：第 ${index + 1} 位的 rank 是 ${candidate.rank}`);
    const key = candidate.subject_id.toLowerCase();
    if (seen.has(key)) throw new Error(`候选主体重复：${candidate.subject_id}`);
    seen.add(key);
    const classified = classifySubject(candidate.url);
    if (classified.subject_id !== candidate.subject_id || classified.kind !== candidate.kind) {
      throw new Error(`候选主体 id 与 URL 不一致：${candidate.subject_id} ↔ ${candidate.url}`);
    }
  }
  // 来源快照逐个复核：候选来自哪张页面，那张页面的哈希就要对得上。
  for (const sourceId of new Set(board.candidates.map((candidate) => candidate.source_id))) {
    const source = ledger.sources.find((entry) => entry.source_id === sourceId);
    const boardSource = board.sources.find(entry => entry.source_id === sourceId);
    if (!boardSource || boardSource.status !== 'ok' || !source || source.status !== 'ok' || !source.html_path || !source.html_hash) {
      throw new Error(`候选来源缺少有效快照：${sourceId}`);
    }
    const file = await inside(root, source.html_path);
    if (await sha256File(file) !== source.html_hash) throw new Error(`候选来源快照哈希不符：${sourceId}`);
  }

  const screening = await contract<Screening>(root, 'screening');
  await assertPublic(JSON.stringify(screening));
  if (screening.scan_id !== board.scan_id) throw new Error('screening.scan_id 与候选板不一致');

  const prev = await previousDayTop(root, board.retrieved_at);
  const yesterday = previousDate(board.retrieved_at);
  const history = await loadDeliveredHistory(root);
  const pick = policy.operator_pick ? policy.operator_pick.toLowerCase() : null;
  const pickRank = pick ? board.candidates.findIndex((candidate) => candidate.subject_id.toLowerCase() === pick) : -1;
  if (pick && pickRank < 0) throw new Error(`operator_pick 指定的主体不在本次候选板上：${policy.operator_pick}`);

  const items: Selection['items'] = [];
  const reviewed = new Set<string>();
  const qualified: { candidate: Candidate; review: Screening['items'][number]; item: Selection['items'][number] }[] = [];
  let picked: Candidate | null = null;
  let next = 0;
  for (const candidate of board.candidates) {
    const item: Selection['items'][number] = {
      subject_id: candidate.subject_id,
      kind: candidate.kind,
      name: candidate.name,
      url: candidate.url,
      ...(candidate.kind === 'repo' ? { repository: candidate.subject_id } : {}),
      eligible: false,
      reasons: [],
    };
    items.push(item);
    const isPick = pick !== null && candidate.subject_id.toLowerCase() === pick;
    if (pick && !isPick) {
      item.reasons = [candidate.rank <= pickRank ? '运营指定本期选题（用户授权），跳过更高顺位' : '运营指定本期选题，按顺位只做指定项'];
      continue;
    }
    if (prev && candidate.kind === 'repo' && candidate.subject_id.toLowerCase() === prev.repository.toLowerCase()) {
      if (isPick) throw new Error(`operator_pick 指向前一日（${yesterday}）榜首：${prev.repository}，不能重复选题`);
      item.reasons = [`与前一日（${yesterday}）榜首重复（${prev.repository}），跳过`];
      continue;
    }
    const past = history?.bySubject.get(candidate.subject_id.toLowerCase())
      ?? (candidate.kind === 'repo' ? history?.byRepository.get(candidate.subject_id.toLowerCase()) : undefined);
    if (past) {
      if (isPick) throw new Error(`operator_pick 指向已交付过的主体：${candidate.subject_id}（${describeDelivered(past)}），不能重复选题`);
      item.reasons = [`${describeDelivered(past)}，按顺位跳过`];
      continue;
    }
    const review = screening.items[next++];
    if (!review || screeningKey(review) !== candidate.subject_id.toLowerCase()) {
      throw new Error(`缺少按候选顺位完成的审阅：${candidate.subject_id}（screening.items 必须与 candidates.json 同序）`);
    }
    for (const evidence of review.evidence) await evidenceText(root, evidence);
    reviewed.add(candidate.subject_id);
    const paidAllowed = policy.allow_paid_ai_core === true || policy.allow_paid_prerequisite === true;
    const documented = policy.allow_documented_verification === true && review.verifiable === 'no';
    const developerAllowed = policy.allow_developer_tool === true && review.public_use === 'no';
    {
      const ruledOut = (policy.require_mainland_china && review.mainland_china === 'no')
        || (review.public_use === 'no' && !developerAllowed)
        || (review.free_core === 'no' && !paidAllowed)
        || (review.verifiable === 'no' && !documented);
      if (!ruledOut && [
        ...(policy.require_mainland_china ? [review.mainland_china] : []),
        review.public_use, review.free_core, review.verifiable,
      ].includes('unknown')) {
        throw new Error(`候选条件仍未确认：${candidate.subject_id}；补齐官方依据或明确淘汰原因后再比较`);
      }
    }
    const failed: string[] = [];
    if (policy.require_mainland_china && review.mainland_china !== 'yes') failed.push('中国大陆可用');
    if (review.public_use !== 'yes' && !developerAllowed) failed.push('大众用途');
    if (review.free_core !== 'yes' && !(paidAllowed && review.free_core === 'no')) failed.push('免费可用');
    if (review.verifiable !== 'yes' && !documented) failed.push('当前可验证');
    const eligible = failed.length === 0;
    if (eligible) {
      if (!review.comparison) throw new Error(`合格候选缺少比较依据：${candidate.subject_id}`);
      item.comparison = review.comparison;
      qualified.push({ candidate, review, item });
    }
    item.eligible = eligible;
    item.reasons = eligible ? [] : [review.reason];
    item.notes = [
      ...(pick ? [`本期选题由用户指定（operator_pick）：${candidate.subject_id}`, ...(policy.operator_pick_note ? [`指定说明：${policy.operator_pick_note}`] : [])] : []),
      `候选来源：${candidate.rank_basis}（${candidate.source_id}）`,
      `用途/境内可用/免费可用/可验证：${[review.public_use, review.mainland_china, review.free_core, review.verifiable].join('/')}${review.open_source === 'yes' ? '；开源（加分）' : review.open_source === 'no' ? '；闭源（不淘汰）' : ''}`,
      review.reason,
      `条件：${review.conditions}`,
      ...(developerAllowed ? ['已授权允许开发流程工具/库入选；大众用途仍按实际填 no，教程与视频必须写明适用人群、宿主条件与不适用场景'] : []),
      ...(policy.allow_paid_ai_core && review.free_core !== 'yes' ? ['已授权允许核心功能依赖付费第三方 AI 账号；筛选记录仍按实际填写免费条件'] : []),
      ...(policy.allow_paid_prerequisite && review.free_core !== 'yes' ? ['已授权允许核心前提需要付费平台账号；筛选记录仍按实际填写免费条件，教程与视频必须写明账号与费用前提'] : []),
      ...(documented && eligible ? ['已授权按官方说明交付：可验证=no，站点/安装计划须标明未在本机验证的步骤'] : []),
      ...(prev ? (candidate.kind === 'repo' ? [] : ['前一日榜首依据只覆盖仓库主体，本主体未按前一日去重']) : ['缺少前一日榜首依据，未进行去重']),
      ...(!history ? ['缺少已交付选题账本，未按交付历史去重'] : []),
      ...(candidate.signals ?? []),
    ];
  }
  if (next !== screening.items.length) throw new Error('screening 含多余、重复或未按候选顺位审阅的主体');
  {
    // 按可解释的条件逐项比较，跨平台榜单热度和推广标记不构成加分。
    qualified.sort((a, b) =>
      Number(b.review.public_use === 'yes') - Number(a.review.public_use === 'yes')
      || b.item.comparison!.audience_breadth - a.item.comparison!.audience_breadth
      || b.item.comparison!.ease_of_use - a.item.comparison!.ease_of_use
      || Number(b.review.free_core === 'yes') - Number(a.review.free_core === 'yes')
      || Number(b.review.verifiable === 'yes') - Number(a.review.verifiable === 'yes')
      || Number(b.review.open_source === 'yes') - Number(a.review.open_source === 'yes')
      || a.candidate.rank - b.candidate.rank);
    picked = qualified[0]?.candidate ?? null;
    for (const [index, entry] of qualified.entries()) {
      entry.item.comparison_rank = index + 1;
      entry.item.notes!.push(`跨渠道比较第 ${index + 1} 位：受众广度 ${entry.item.comparison!.audience_breadth}/3，上手难度评分 ${entry.item.comparison!.ease_of_use}/3；${index === 0 ? '本次入选' : `本次优先 ${picked!.subject_id}`}`);
    }
  }

  return {
    schema_version: '1.3.0',
    scan_id: board.scan_id,
    evaluated_at: new Date().toISOString(),
    candidates_hash: await sha256File(join(root, 'candidates.json')),
    screening_hash: await sha256File(join(root, 'screening.json')),
    ...(prev ? { previous_day_hash: await sha256File(await inside(root, prev.source)) } : {}),
    ...(history ? { history_hash: history.hash } : {}),
    policy,
    source_coverage: board.sources.map(source => {
      const candidates = board.candidates.filter(candidate => candidate.source_id === source.source_id);
      return {
        source_id: source.source_id, status: source.status, candidates: candidates.length,
        reviewed: candidates.filter(candidate => reviewed.has(candidate.subject_id)).length,
        qualified: qualified.filter(entry => entry.candidate.source_id === source.source_id).length,
      };
    }),
    chosen_repository: picked && picked.kind === 'repo' ? picked.subject_id : null,
    ...(picked ? { chosen_subject: { subject_id: picked.subject_id, kind: picked.kind, name: picked.name, url: picked.url } } : {}),
    items,
  };
}

export async function selectStage(scanId: string): Promise<Selection> {
  if (!/^scan-\d{4}-\d{2}-\d{2}t\d{6}z$/.test(scanId)) throw new Error('scan_id 非法');
  const root = at('scan',scanId);
  if (await pathExists(join(root,'selection.json'))) throw new Error('selection.json 已存在；新建扫描，不覆盖旧选题');
  const policy = await readJson<DiscoveryPolicy>(at('config','discovery.json'));
  await assertContract('discovery_policy',policy);
  const today = new Date().toISOString().slice(0, 10);
  const board = await contract<CandidateBoard>(root, 'candidates');
  if (board.retrieved_at.slice(0, 10) !== today) throw new Error('选题必须使用当天 UTC 候选板；请重新 scan');
  const selection = await evaluateDiscovery(root,policy);
  await assertContract('selection',selection);
  await writeJson(join(root,'selection.json'),selection);
  return selection;
}

/** 只打包选题复核的依赖；包含所有落选项证据，研究辅助文件留在 scan。 */
export async function copyDiscovery(source: string, destination: string): Promise<Selection> {
  const selection = await verifySelection(source);
  const board = await contract<CandidateBoard>(source, 'candidates');
  const screening = await contract<Screening>(source, 'screening');
  const ledger = await readJson<ScanLedger>(join(source, 'sources.json'));
  const files = new Set(['candidates.json', 'screening.json', 'sources.json', 'selection.json']);
  for (const entry of ledger.sources) {
    for (const path of [entry.html_path, entry.text_path, entry.markdown_path]) {
      if (path) files.add(path);
    }
  }
  for (const item of screening.items) {
    for (const evidence of item.evidence) files.add(evidence.path);
  }
  const previous = await previousDayTop(source, board.retrieved_at);
  if (previous) files.add(previous.source);
  if (selection.history_hash) files.add('delivered-history.json');
  if (await pathExists(join(source, 'trending.json'))) files.add('trending.json');

  // 先验证全部路径，再创建目标；已存在的目录不合并，避免带入旧运行资料。
  const sources = await Promise.all([...files].sort((a, b) => a.localeCompare(b)).map(async path => ({ path, file: await inside(source, path) })));
  if (await pathExists(destination)) throw new Error('选题审计目标目录已存在，不覆盖或混入旧资料');
  await ensureDir(destination);
  for (const { path, file } of sources) {
    const target = join(destination, path);
    await ensureDir(dirname(target));
    await copyFile(file, target, constants.COPYFILE_EXCL);
  }
  await verifySelection(destination);
  return selection;
}

/** 入选结果每次消费前重算，不能靠手改 eligible 或 chosen_repository 绕闸门。 */
export async function verifySelection(root: string): Promise<Selection> {
  const saved = await contract<Selection>(root,'selection');
  const current = await evaluateDiscovery(root,saved.policy);
  const { evaluated_at: _a, ...a } = saved;
  const { evaluated_at: _b, ...b } = current;
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('选题记录已过期/被改动，需新扫描');
  return saved;
}
