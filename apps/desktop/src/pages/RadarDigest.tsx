import { useMemo, useState } from 'react';
import type { CrawlRun, Creator, Deconstruction, ViralCase } from '../../../../packages/schema/src/index';
import { parseDeconstruction } from '../../../../packages/workbench-core/src/validation';
import { CaseCover } from '../CaseCover';
import { Empty, Feedback, Field, PiNotice, platformLabel } from '../ui';
import { useTask, useWorkspace } from '../workspace';

function CaseTranscript({ item }: { item: ViralCase }) {
  const { act, snapshot } = useWorkspace();
  const task = useTask();
  const [path, setPath] = useState('');
  return <section>
    <h3>授权本地媒体转写</h3>
    <p className="path">仅处理 {snapshot.settings.rootDir} 内已有的授权媒体，不下载原片。</p>
    <Feedback task={task} />
    <form onSubmit={e => {
      e.preventDefault();
      void task.run(() => act({ action: 'transcribe', data: { path, caseId: item.id } }), '转写已返回，请对照原片核对时间和文字。');
    }}>
      <fieldset disabled={task.pending}>
        <Field label="项目内授权本地媒体路径"><input required value={path} onChange={e => setPath(e.target.value)} /></Field>
        <button>{item.asrEngine ? '重新转写并替换本条结果' : '转写此案例本地媒体'}</button>
      </fieldset>
    </form>
    {item.asrEngine && <p className="muted">{item.asrEngine} · 只显示引擎返回的标签，段级时间不是逐字对齐。</p>}
    {item.first3sFrames.length > 0 && <div className="opening-frames">
      {item.first3sFrames.slice(0, 3).map((path, frame) => <figure key={path}>
        <CaseCover caseId={item.id} frame={frame} title={item.title} />
        <figcaption>首帧 {frame + 1}</figcaption>
      </figure>)}
    </div>}
    {item.transcript.length ? <details>
      <summary>查看转写全文 · {item.transcript.length} 段</summary>
      {item.transcript.map(s => <div className="annotated-line" key={s.startMs}>
        <small>{s.startMs}–{s.endMs} ms · {s.timing === 'word' ? '字词级' : '段级'}{s.emotion && ` · 情绪 ${s.emotion}`}{!!s.events?.length && ` · 声音 ${s.events.join('、')}`}</small>
        <p>{s.text}</p>
      </div>)}
    </details> : <p className="muted">{item.asrEngine ? '未识别出有效口述。' : '尚未转写。'}</p>}
  </section>;
}

function Notes({ item }: { item: ViralCase }) {
  const { act } = useWorkspace();
  const task = useTask();
  const [hookType, setHook] = useState(item.hookType);
  const [singlePayoff, setPayoff] = useState(item.singlePayoff);
  const [structure, setStructure] = useState(() => item.structure.join('\n'));
  const [suggestion, setSuggestion] = useState<Deconstruction | null>(null);
  return <section>
    <h3>提炼可复用结构</h3>
    <PiNotice source="case" />
    <button disabled={task.pending} onClick={() => void task.run(async () => {
      setSuggestion(null);
      const result = await act({ action: 'suggest_deconstruction', data: { caseId: item.id } });
      setSuggestion(parseDeconstruction(result));
    }, '仅为模型建议，核对后再采纳。')}>请求 Pi 拆解建议</button>
    <Feedback task={task} />
    {suggestion && <div className="notice">
      <p>{suggestion.hookType} · {suggestion.singlePayoff}</p>
      <p>{suggestion.structure.join(' → ')}</p>
      <button type="button" onClick={() => {
        setHook(suggestion.hookType); setPayoff(suggestion.singlePayoff); setStructure(suggestion.structure.join('\n')); setSuggestion(null);
      }}>填入下方草稿，不保存</button>
    </div>}
    <form onSubmit={e => {
      e.preventDefault();
      const steps = structure.split('\n').map(s => s.trim()).filter(Boolean);
      void task.run(() => act({ action: 'save_deconstruction', data: { caseId: item.id, hookType: hookType.trim(), singlePayoff: singlePayoff.trim(), structure: steps } }), '拆解已保存，转选题将带入爽点和来源。');
    }}>
      <fieldset disabled={task.pending}>
        <div className="form-grid">
          <Field label="开场手法"><input required value={hookType} onChange={e => setHook(e.target.value)} /></Field>
          <Field label="案例唯一爽点（25 字内）"><input required maxLength={25} value={singlePayoff} onChange={e => setPayoff(e.target.value)} /></Field>
        </div>
        <Field label="参考结构（每行一步）"><textarea required rows={3} value={structure} onChange={e => setStructure(e.target.value)} /></Field>
        <button className="primary">保存拆解</button>
      </fieldset>
    </form>
  </section>;
}

function EvidenceCard({ item, author, score }: { item: ViralCase; author?: Creator; score: number }) {
  const { act, navigate } = useWorkspace();
  const task = useTask();
  const [opened, setOpened] = useState(false);
  function createTopic(comment?: string) {
    void task.run(() => act({ action: 'topic_from_case', data: { caseId: item.id, comment } }), '已带入来源和已保存的爽点，选题尚未锁定。');
  }
  return <article className="case-row long-item">
    <div className="evidence-head">
      {item.coverLocalPath && <CaseCover key={item.coverLocalPath} caseId={item.id} title={item.title} />}
      <div>
        <span className="tag">{platformLabel(item.platform)} · 得分 {score.toFixed(2)}</span>
        <h3>{item.title}</h3>
        <small>{author?.nickname ?? '作者未登记'} · {item.publishedAt.slice(0, 10)} · 赞 {item.metrics.likes.toLocaleString()} · 收藏 {item.metrics.collects.toLocaleString()}</small>
        <p>{item.singlePayoff || '尚未拆解唯一爽点'}</p>
        {item.hookType && <p className="muted">{item.hookType} · {item.structure.join(' → ')}</p>}
      </div>
    </div>
    {item.transcript.length > 0 && <blockquote>前 3 秒：{item.first3sText || '没有完整语音段'}<br />
      <small>{item.first3sChars} 字 · 有声段平均 {item.speechRate.toFixed(1)} 字/秒</small>
    </blockquote>}
    <details onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
      <summary>查看来源与拆解</summary>
      {opened && <div className="evidence-detail">
        <p className="path">原作：{item.url}</p>
        <CaseTranscript item={item} />
        {item.hotComments.map((comment, i) => <div className="list-row" key={i}><p>{comment}</p>
          <button disabled={task.pending} onClick={() => createTopic(comment)}>评论转选题</button>
        </div>)}
        <Notes item={item} />
      </div>}
    </details>
    <Feedback task={task} />
    <div className="actions">
      <button disabled={task.pending} onClick={() => createTopic()}>带证据转选题</button>
      {task.message && <button onClick={() => navigate('topics')}>前往选题排期</button>}
    </div>
  </article>;
}

export function runLabel(run: CrawlRun) {
  const source = run.runType === 'manual_import' ? '证据导入' : run.selectedCases ? '巡检' : '历史记录';
  return `${source} · ${new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false })}`;
}

export default function RadarDigest() {
  const { snapshot } = useWorkspace();
  const [runId, setRunId] = useState('latest');
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const [limit, setLimit] = useState(12);
  const runs = snapshot.crawlRuns.filter(run => run.selectedCases).reverse();
  const run = runId === 'latest' ? runs[0] : runs.find(r => r.id === runId);
  const authors = useMemo(() => new Map(snapshot.creators.map(c => [c.id, c])), [snapshot.creators]);
  const items = useMemo(() => new Map(snapshot.cases.map(c => [c.id, c])), [snapshot.cases]);
  const rows = useMemo(() => {
    const source = run?.selectedCases ?? snapshot.cases.map(item => ({ caseId: item.id, score: item.viralScore }));
    const term = query.trim().toLocaleLowerCase();
    return source.flatMap(({ caseId, score }) => {
      const item = items.get(caseId);
      if (!item || (platform && item.platform !== platform)) return [];
      const author = authors.get(item.creatorId ?? '');
      if (author?.tier === 'blocked') return [];
      if (term && ![item.title, author?.nickname, item.singlePayoff, item.first3sText, ...item.hotComments].some(s => s?.toLocaleLowerCase().includes(term))) return [];
      return [{ item, author, score }];
    });
  }, [run, query, platform, authors, items, snapshot.cases]);
  return <section className="paper radar-digest">
    <h2>{run ? '本轮精选' : '全部入库作品'} <span className="count">{rows.length} 条可见</span></h2>
    {run && <p className="muted">{snapshot.seeds.find(s => s.id === run.seedId)?.name} · {runLabel(run)} · 候选 {run.candidatesFound} · 精选 {run.topSelected} · 已有转写 {run.asrProcessed}</p>}
    <div className="toolbar">
      <Field label="查看范围"><select value={runs.length ? runId : 'all'} onChange={e => { setRunId(e.target.value); setLimit(12); }}>
        {!!runs.length && <option value="latest">最新一轮精选</option>}
        <option value="all">全部入库作品</option>
        {runs.map(r => <option key={r.id} value={r.id}>{snapshot.seeds.find(s => s.id === r.seedId)?.name} · {runLabel(r)}</option>)}
      </select></Field>
      <Field label="筛选平台"><select value={platform} onChange={e => { setPlatform(e.target.value); setLimit(12); }}>
        <option value="">双平台</option><option value="douyin">抖音</option><option value="xiaohongshu">小红书</option>
      </select></Field>
      <Field label="查找标题、作者、开场、爽点或评论"><input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(12); }} /></Field>
    </div>
    <p className="muted">{run ? '按入选时的分数排序，详情和转写显示当前记录。' : '包含未入选的元数据和早期无名单的历史作品。'}已屏蔽的作者不展示。</p>
    {!rows.length && <Empty title="没有符合条件的作品">切换到全部入库作品或调整筛选条件。</Empty>}
    {rows.slice(0, limit).map(row => <EvidenceCard key={row.item.id} {...row} />)}
    {rows.length > limit && <button onClick={() => setLimit(limit + 12)}>再显示 {Math.min(rows.length - limit, 12)} 条</button>}
  </section>;
}
