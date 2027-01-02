import { useState } from 'react';
import { useAgent } from './agent';
import { platformLabel } from './ui';
import Trends from './Trends';
import { SourceAnchor } from './SourceAnchor';
export default function AgentLibrary() {
  const { data } = useAgent();
  const [tab, setTab] = useState<'topics' | 'peers'>('topics');
  const [query, setQuery] = useState('');
  const topics = [...data?.workspace.topics ?? []].sort((a, b) => b.priority - a.priority);
  const peers = [...data?.workspace.peers ?? []].sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
  const q = query.trim().toLowerCase();
  return <><Trends /><section className="agent-library" aria-label="Agent 选题与同行结构">
    <header><h2>选题与同行</h2><small>{topics.length} 条选题 · {peers.length} 份结构拆解</small></header>
    <div className="agent-library-tools">
    <div className="segmented" role="group" aria-label="创作积累"><button aria-pressed={tab === 'topics'} onClick={() => setTab('topics')}>选题库</button><button aria-pressed={tab === 'peers'} onClick={() => setTab('peers')}>同行结构</button></div>
    <label className="studio-search"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input type="search" aria-label="搜索创作积累" placeholder="搜索任务、受众或收益" value={query} onChange={e => setQuery(e.target.value)} /></label>
    </div>
    <div className="agent-topic-list">{tab === 'topics' ? topics.filter(t => [t.title, t.audience, t.payoff, t.reason].some(s => s.toLowerCase().includes(q))).map(topic => <article className="agent-topic" key={topic.id}>
      <small>优先级 {topic.priority} / 5 · {topic.audience}</small><h3>{topic.title}</h3><p>{topic.payoff}</p>
      <p><strong>第一步</strong>　{topic.firstStep}</p><p>{topic.reason}</p>
      <details><summary>来源与待核事实</summary>{topic.sourceUrls.map((url, i) => <p key={url}><SourceAnchor url={url}>原作来源 {i + 1}</SourceAnchor></p>)}
        <p>{topic.evidenceNeeded.length ? '制作前待核：' + topic.evidenceNeeded.join('；') : '制作时仍会独立核对事实与费用条件。'}</p>
        <p>引用 {topic.reviewIds.length} 条作品复盘；正式立项由制作技能核验。</p></details>
    </article>) : peers.filter(p => [p.title, p.payoff, p.reusable].some(s => s.toLowerCase().includes(q))).map(peer => <article className="agent-topic" key={peer.url}>
      <small>{platformLabel(peer.platform)} · {peer.likes === null ? '未读取点赞数' : peer.likes.toLocaleString() + ' 赞'} · {peer.basis === 'transcript' ? '已有授权转写' : '原作页面文字'} · {new Date(peer.capturedAt).toLocaleDateString('zh-CN')}</small>
      <h3><SourceAnchor url={peer.url}>{peer.title}</SourceAnchor></h3>
      <p><strong>开场表达</strong>　{peer.hook || '页面依据不足'}</p><p><strong>单一收益</strong>　{peer.payoff || '待核对原作'}</p>
      <p><strong>展开顺序</strong>　{peer.structure.join(' → ') || '页面依据不足'}</p><p><strong>互动设计</strong>　{peer.interaction || '未读取到'}</p><p><strong>可用方法</strong>　{peer.reusable}</p>
      <details><summary>查看依据与分析范围</summary>{peer.evidence.map(quote => <blockquote key={quote}>{quote}</blockquote>)}<p>{peer.limitation}</p></details>
    </article>)}</div>
    {!(tab === 'topics' ? topics.length : peers.length) && <p className="studio-note">{tab === 'topics' ? 'Agent 找到可引用线索后，会把具体任务、收益和第一步保存到这里。' : 'Agent 读取到同行原作后，会留下结构拆解与原文依据。'}</p>}
  </section></>;
}
