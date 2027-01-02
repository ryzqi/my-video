import { useState } from 'react';
import { useAgent } from './agent';
import { nativeDesktop, retryTrendAnalysis } from './api';
import { SourceAnchor } from './SourceAnchor';

const actions = { research: '继续取证', watch: '持续观察', human: '人工复核', ignore: '已过滤' };
export default function Trends() {
  const { data, active, refresh } = useAgent();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const state = data?.workspace.trends;
  if (!state) return <section className="trend-monitor" aria-label="自动热点监控"><h2>热点监控</h2><p className="studio-note">Agent 自动采集热榜与技术社区，再把相关方向带入检索、选题和制作。</p></section>;
  const current = state.items.filter(i => i.current);
  const currentIds = new Set(current.map(item => item.id));
  const decisions = (state.analysis?.decisions ?? []).filter(d => d.action !== 'ignore' && d.itemIds.some(id => currentIds.has(id)));
  const sources = state.sources.filter(s => s.status !== 'failed');
  const working = state.status === 'collecting' || state.status === 'analyzing';
  const retry = async () => {
    setPending(true); setError('');
    try { await retryTrendAnalysis(); await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '热点分析未启动。'); }
    finally { setPending(false); }
  };
  return <section className="trend-monitor" aria-label="自动热点监控">
    <header><div><h2>热点监控</h2><p className="studio-note">{working ? state.status === 'analyzing' ? 'Agent 正在判断相关性与取证方向…' : '正在更新热榜与 RSS…' : state.status === 'failed' ? '本轮来源不可用，历史记录已保留。' : `${sources.length}/${state.sources.length} 个来源可读 · ${current.length} 条热点 · ${decisions.filter(d => d.action === 'research').length} 个取证方向`}</p></div>
      <small>最近采集 {new Date(state.attemptedAt).toLocaleString('zh-CN')}<br/>软件运行期间自动更新</small></header>
    {state.analysis?.summary && <p>{state.analysis.summary}</p>}
    {state.analysis?.completedAt && <small className="studio-note">Agent 分析于 {new Date(state.analysis.completedAt).toLocaleString('zh-CN')}；新热榜先保存，按分析间隔更新判断。</small>}
    {state.analysis?.error && !(active && state.status === 'analyzing') && <div className="trend-error"><p role="alert">{new Date(state.analysis.attemptedAt).toLocaleString('zh-CN')} 的分析未完成。{state.analysis.error}</p>
      {nativeDesktop() && <button disabled={active || pending} onClick={() => void retry()}>{pending ? '正在启动…' : '继续热点分析'}</button>}</div>}
    {error && <p role="alert">{error}</p>}
    <div className="agent-topic-list">{decisions.slice(0, 8).map(decision => {
      const items = current.filter(i => decision.itemIds.includes(i.id));
      return <article className="agent-topic" key={decision.itemIds.join(':')} data-action={decision.action}>
        <small>{actions[decision.action]} · {new Set(items.map(i => i.sourceId)).size} 个来源</small>
        <h3>{decision.angle || items[0].title}</h3><p>{decision.reason}</p>
        {items.map(item => <p key={item.id}><SourceAnchor url={item.url}>{item.title}</SourceAnchor><small>　{item.sourceName} #{item.rank}{item.previousRank !== null && item.previousRank > item.rank ? ' · 上升 ' + (item.previousRank - item.rank) + ' 位' : ''}</small></p>)}
        {decision.evidenceNeeded.length > 0 && <p className="studio-note">待核：{decision.evidenceNeeded.join('；')}</p>}
      </article>;
    })}</div>
    {!decisions.length && !working && !state.analysis?.error && <p className="studio-note">{state.analysis ? '本轮没有适合直接展开的相关方向，继续监控。' : '本轮未取得可供分析的新条目，继续监控。'}</p>}
    <details onToggle={event => setExpanded(event.currentTarget.open)}><summary>全部热榜与来源状态</summary>
      {expanded && <>
      <p className="studio-note">下次采集不早于 {new Date(state.nextCheckAt).toLocaleTimeString('zh-CN')}。热榜排名、出现频次和摘要只作发现线索，制作前另核原作、中文需求及官方条件。</p>
      <ul className="trend-sources">{state.sources.map(source => <li key={source.id}>{source.name}：{source.status === 'failed' ? source.error : `${source.count} 条${source.status === 'cache' ? ' · 来源缓存' : ''}`}{source.updatedAt && ` · 源更新 ${new Date(source.updatedAt).toLocaleString('zh-CN')}`}</li>)}</ul>
      <div className="trend-raw">{current.map(item => <article key={item.id}><small>{item.sourceName} #{item.rank} · 观测 {item.observations} 次</small><p><SourceAnchor url={item.url}>{item.title}</SourceAnchor></p></article>)}</div>
      {!current.length && <p>本轮未读取到新条目，保留 {state.items.length} 条历史观测。</p>}
      </>}
    </details>
  </section>;
}
