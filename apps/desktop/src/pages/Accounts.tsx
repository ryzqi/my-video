import type { Platform } from '../../../../packages/schema/src/index';
import { platforms, type AccountReport, type Indicator } from '../../../../packages/schema/src/platform';
import { usePlatforms } from '../platform';
import { platformLabel } from '../ui';
import './accounts.css';

const format = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function Values({ items }: { items: Indicator[] }) {
  return <dl className="account-metrics">{items.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function Recent({ platform, report }: { platform: Platform; report: AccountReport }) {
  const works = report.works;
  if (!works) return <p className="risk">本次未能读取作品列表。</p>;
  if (!works.length) return <p className="muted">当前页没有可显示的作品。</p>;
  const columns = [platform === 'douyin' ? '播放' : '观看', '点赞', '评论', '收藏', '分享'];
  return <details className="recent-works"><summary>近期作品 · {works.length} 条</summary>
    <div className="table-scroll" role="region" aria-label={platformLabel(platform) + '近期作品'} tabIndex={0}>
      <table><thead><tr><th>标题与发布时间</th>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{works.map((row, i) => {
          const rest = row.metrics.filter(m => !columns.includes(m.label));
          return <tr key={i}><th scope="row">{rest.length ? <details><summary>{row.title}</summary><Values items={rest} /></details> : row.title}<small>{row.published}</small></th>
            {columns.map(c => <td key={c} data-label={c}>{row.metrics.find(m => m.label === c)?.value ?? '—'}</td>)}</tr>;
        })}</tbody>
      </table>
    </div>
  </details>;
}
export default function Accounts() {
  const { enabled, data } = usePlatforms();
  if (!enabled || !data) return null;
  return <section className="paper accounts" aria-label="我的账号">
    <header><h2>我的账号</h2><span>数据由 Agent 自动同步</span></header>
    {!data.synced && <p className="muted">使用 ego lite 当前登录的抖音和小红书账号。数据只保存在本机。</p>}
    {platforms.map(p => {
      const report = data.accounts[p];
      const stale = data.synced && !data.synced.includes(p);
      const main = p === 'douyin' ? ['播放量','主页访问量','作品点赞','作品评论','作品分享','净增粉丝'] : ['曝光数','观看数','封面点击率','点赞数','收藏数','净涨粉'];
      const extra = report?.metrics.filter(m => !main.includes(m.label));
      return <article key={p} className="account-row">
        <header><h3>{platformLabel(p)}{report && <span>{report.name}</span>}</h3>
          <small>{stale && <span className="risk">本次未更新　</span>}{report ? format.format(new Date(report.capturedAt)) + (report.source === 'observed' ? ' 后台核对' : ' 同步') : '尚无记录'}</small></header>
        {report && <>
          <div className="account-totals">{report.totals.map(t => <span key={t.label}>{t.label} {t.value}</span>)}</div>
          <div className="account-period">统计周期　{report.period}</div>
          <Values items={report.metrics.filter(m => main.includes(m.label))} />
          {!!extra?.length && <details><summary>更多指标</summary><Values items={extra} /></details>}
          <Recent platform={p} report={report} />
        </>}
      </article>;
    })}
  </section>;
}
