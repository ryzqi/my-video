import { useMemo, useState } from 'react';
import { AgentProgress, useAgent } from '../agent';
import { platformLabel } from '../ui';
import Accounts from './Accounts';
const pct = (n: number | null) => n === null ? '未采集' : (n * 100).toFixed(2) + '%';
export default function Review() {
  const { data } = useAgent();
  const [platform, setPlatform] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('latest');
  const rows = useMemo(() => [...data?.workspace.reviews ?? []].filter(r => (!platform || r.platform === platform) && r.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'completion' ? (b.completionRate ?? -1) - (a.completionRate ?? -1) : sort === 'interaction' ? (b.interactionRate ?? -1) - (a.interactionRate ?? -1) : b.published.localeCompare(a.published)), [data?.workspace.reviews, platform, query, sort]);
  return <section className="review-page"><div className="agent-review-head"><h1>逐条数据复盘</h1><span>{data?.workspace.reviews.length ?? 0} 条作品</span></div>
    <p className="page-description">从每条作品的表现，找到下一期可用的改进。</p>
    <AgentProgress />
    <details className="review-explainer"><summary>指标怎么计算</summary><p className="muted">互动率 =（赞 + 评 + 藏 + 转）÷ 播放或观看量。缺项或分母为零时不计算；图文或页面未提供的完播率显示「未采集」。复盘建议会进入后续选题和写稿。</p></details>
    <details className="paper"><summary>查看账号与原始指标</summary><Accounts /></details>
    <div className="agent-review-filters"><label>平台 <select aria-label="复盘平台" value={platform} onChange={e => setPlatform(e.target.value)}><option value="">全部</option><option value="douyin">抖音</option><option value="xiaohongshu">小红书</option></select></label>
      <input type="search" aria-label="搜索复盘作品" placeholder="搜索作品标题" value={query} onChange={e => setQuery(e.target.value)} />
      <label>排序 <select aria-label="复盘排序" value={sort} onChange={e => setSort(e.target.value)}><option value="latest">发布时间</option><option value="completion">完播率</option><option value="interaction">互动率</option></select></label></div>
    <div className="agent-review-list">{rows.map(row => <article className="agent-review" key={row.id}>
      <div><small>{platformLabel(row.platform)} · {row.account}</small><h2>{row.title}</h2><small>发布 {row.published}<br />读取 {new Date(row.capturedAt).toLocaleString('zh-CN')}</small></div>
      <div><dl><div><dt>完播率</dt><dd>{pct(row.completionRate)}</dd></div><div><dt>互动率</dt><dd>{pct(row.interactionRate)}</dd></div><div><dt>播放 / 观看</dt><dd>{row.views?.toLocaleString() ?? '未采集'}</dd></div><div><dt>互动总数</dt><dd>{row.interactions?.toLocaleString() ?? '未采集'}</dd></div></dl>
        <small>赞 {row.likes ?? '—'} / 评 {row.comments ?? '—'} / 藏 {row.collects ?? '—'} / 转 {row.shares ?? '—'}</small></div>
      <div><p>{row.diagnosis}</p><p className="next-action"><strong>下一期</strong>　{row.nextAction}</p>{row.missing.length > 0 && <details><summary>数据缺口</summary><p>{row.missing.join('；')}</p></details>}</div>
    </article>)}</div>
    {!rows.length && <div className="empty"><h2>{query || platform ? '没有匹配作品' : '等第一轮真实数据'}</h2><p>桌面启动后，Agent 自动读取两端当前可见作品；登录验证在顶部任务栏处理。</p></div>}
  </section>;
}
