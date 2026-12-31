import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlaybookInput, PublishJob } from '../../../../packages/schema/src/index';
import { toPlaybookInput } from '../drafts';
import { checkpoints } from '../../../../packages/workbench-core/src/checkpoints';
import { metricsHeader, prefillMetricsCsv, reviewInsights, reviewRows, type ReviewSample } from '../review';
import { Empty, Feedback, Field, PageHeading, platformLabel } from '../ui';
import { useTask, useWorkspace } from '../workspace';
function percentage(value: number | null) {
  return value === null ? '未采集' : `${(value * 100).toFixed(1)}%`;
}
function jobLabel(job: PublishJob) {
  return `${job.payload.title} · ${platformLabel(job.platform)} · 任务 ID：${job.id}`;
}

function SampleRow({ sample }: { sample: ReviewSample }) {
  const { job, script, views, interactions, ratio } = sample;
  const unit = job.platform === 'douyin' ? '播放' : '阅读';
  return <div className="list-row long-item">
    <div>
      <strong>{job.payload.title} · {interactions.toLocaleString()} 次互动 / {views.toLocaleString()} 次{unit}（{(ratio * 100).toFixed(2)}%）</strong>
      <p>{script?.chosenHook ? `脚本 v${script.version} 开场：${script.chosenHook}` : '未找到对应脚本开场，请核对原作。'}</p>
      <small>任务 ID：{job.id} · 脚本 ID：{job.scriptId}</small>
    </div>
  </div>;
}

const blankRule: PlaybookInput = {
  publishJobId: null,
  platform: 'douyin',
  bottleneckStage: '',
  rootCause: '',
  reusableRule: '',
  sentiment: 'positive',
  weight: 1,
  active: true
};

export default function Warroom() {
  const { snapshot, act } = useWorkspace();
  const task = useTask();
  const [csv, setCsv] = useState('');
  const [rule, setRule] = useState<PlaybookInput>(blankRule);
  const editor = useRef<HTMLHeadingElement>(null);
  const csvEditor = useRef<HTMLTextAreaElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [snapshot]);
  const { due, groups } = useMemo(() => reviewInsights(snapshot, now), [snapshot, now]);
  const rows = useMemo(() => reviewRows(snapshot, now), [snapshot, now]);
  const pending = rows.filter(row => row.draft && !row.rules.length);
  const linked = rows.find(row => row.job.id === rule.publishJobId);
  function openRule(draft: PlaybookInput) {
    setRule(draft);
    editor.current?.focus();
  }
  return <><PageHeading title="数据复盘室" description="先看真实表现，再留下下一期能执行的一条规则。没有数据，就不做归因。" /><Feedback task={task} />
    <section className="paper">
      <h2>导入平台 CSV</h2>
      {!due.length ? <p className="muted">按发布收据和本机时间，暂无到期未采集的指标。</p> : <>
        <details>
          <summary>到期未采集：{due.length} 个检查点 · 最早 {new Date(due[0].dueAt).toLocaleString()}（本机时间）</summary>
          {due.map(({ job, checkpoint, dueAt }) => <div key={`${job.id}:${checkpoint}`} className="list-row long-item">
            <div><strong>{checkpoint} · {new Date(dueAt).toLocaleString()} 到期</strong><small>{jobLabel(job)}</small></div>
          </div>)}
        </details>
        <div className="actions">
          <button type="button" disabled={task.pending || Boolean(csv)} onClick={() => {
            setCsv(current => prefillMetricsCsv(current, due));
            csvEditor.current?.focus();
          }}>预填到期 CSV</button>
          <span className="muted">{csv ? '已有内容，清空后才能预填。' : '只填表头、任务 ID 和检查点，不写入数据库。'}</span>
        </div>
      </>}
      <p className="muted">到期后填写对应时点的播放或阅读量、赞、评、藏、转和新增粉丝。缺少记录就先删掉该行，不用零或当前数据代替。点击导入才写入本地。</p>
      <details><summary>CSV 字段说明</summary><code className="path">{metricsHeader}</code><p>checkpoint 使用 2h / 24h / 72h / 7d；比例用 0–1 小数，未采集的比例和平均观看时长可留空。</p></details>
      <Field label="读取本地 CSV 文件"><input type="file" accept=".csv,text/csv" disabled={task.pending} onChange={e => {
          const file = e.target.files?.[0];
          if (file) void task.run(async () => setCsv(await file.text()), '文件已读取，尚未导入。请核对后点击导入。');
        }} /></Field><form onSubmit={e => {
        e.preventDefault();
        void task.run(() => act({
          action: 'import_metrics_csv',
          data: {
            csv
          }
        }), 'CSV 导入已返回，下方显示实际数据库指标。');
      }}><fieldset disabled={task.pending}><Field label="CSV 内容"><textarea ref={csvEditor} required rows={5} value={csv} onChange={e => setCsv(e.target.value)} /></Field><button className="primary">校验并导入指标</button></fieldset></form></section><section className="paper"><h2>逐条表现</h2>{!snapshot.metrics.length ? <Empty title="还没有真实表现数据">先登记真发收据，再导入对应作品的平台 CSV。未采集值不会冒充零。</Empty> : <div className="table-scroll" tabIndex={0} role="region" aria-label="真实作品指标"><table><thead><tr><th>作品 / 检查点</th><th>播放 / 阅读</th><th>封面点击率</th><th>2 秒留存</th><th>5 秒留存</th><th>完播率</th><th>平均观看</th><th>赞 / 评 / 藏 / 转</th><th>新增粉丝</th></tr></thead><tbody>{snapshot.metrics.map(m => <tr key={m.id} className="long-item"><th scope="row">{snapshot.publishJobs.find(j => j.id === m.publishJobId)?.payload.title ?? m.publishJobId}<small>{m.checkpoint} · {m.capturedAt}</small></th><td>{m.views.toLocaleString()}</td><td>{percentage(m.ctr)}</td><td>{percentage(m.retention2s)}</td><td>{percentage(m.retention5s)}</td><td>{percentage(m.completionRate)}</td><td>{m.avgWatchSec === null ? '未采集' : `${m.avgWatchSec} 秒`}</td><td>{m.likes} / {m.comments} / {m.collects} / {m.shares}</td><td>{m.newFollowers}</td></tr>)}</tbody></table></div>}<details><summary>按需回采已发布作品</summary><p>{snapshot.settings.browserEnabled ? '账号未登录时会停止，不生成替代指标。' : '平台回采尚未接通，请用上方的 CSV 导入对应时点的真实记录。'}</p>{snapshot.publishJobs.filter(j => j.status === 'published').map(j => <div key={j.id} className="list-row"><span>{jobLabel(j)}</span><div className="actions">{checkpoints.map(checkpoint => <button disabled={task.pending || !snapshot.settings.browserEnabled} key={checkpoint} onClick={() => void task.run(() => act({
              action: 'collect_metrics',
              data: {
                jobId: j.id,
                checkpoint
              }
            }), '回采请求已返回，请检查实际指标。')}>{checkpoint} 回采</button>)}</div></div>)}</details></section>
    <section className="paper">
      <h2>24h 高信号回看</h2>
      <p className="muted">同平台按（赞 + 评 + 藏 + 转）÷ 播放或阅读量从高到低排列。不是曝光率，一人可多次互动。缺少 24h 数据或分母为零的不参与。</p>
      {!groups.length && <p>暂无可回看的 24h 样本。</p>}
      {groups.map(({ platform, samples }) => {
        return <div className="case-row" key={platform}>
          <h3>{platformLabel(platform)} · {samples.length} 条{samples.length === 1 && '（仅作基线，暂无同平台对照）'}</h3>
          <SampleRow sample={samples[0]} />
          {samples.length > 1 && <details><summary>其余 {samples.length - 1} 条同平台对照</summary>{samples.slice(1).map(sample => <SampleRow key={sample.job.id} sample={sample} />)}</details>}
        </div>;
      })}
      {groups.length > 0 && <p className="muted">作品少或播放、阅读量低时，比值容易波动。先核对靠前选题是否值得扩写。下次只改开场首句，保持主题、正文和封面不变，再比较同平台 24h 表现。这不是平台算法结论。</p>}
    </section>
    <section className="paper">
      <h2>24h 启发式诊断</h2>
      <p className="muted">待复盘作品：{pending.length} 条。仅依据已有的 24h 指标提示排查方向，不是因果结论。预填后请核对并手动保存。</p>
      {!rows.length && <p>尚无已登记发布收据的作品。</p>}
      {rows.map(({ job, draft, rules }) => <article key={job.id} className="case-row long-item">
        <h3>{jobLabel(job)}</h3>
        {!draft ? <p className="muted">24h 指标未采集，请导入 CSV 或按需回采。</p> : <>
          <span className="tag">{rules.length ? '已复盘' : '待复盘'}</span>
          <p>{draft.rootCause}</p>
          <p>建议：{draft.reusableRule}</p>
          {!rules.length && <button disabled={task.pending} onClick={() => openRule(draft)}>预填复盘规则</button>}
          {rules.map(saved => <button key={saved.id} disabled={task.pending} onClick={() => openRule(toPlaybookInput(saved))}>
            编辑已复盘规则：{saved.reusableRule}
          </button>)}
        </>}
      </article>)}
    </section>
    <div className="split-layout">
      <section className="paper">
        <h2 ref={editor} tabIndex={-1}>{rule.id ? '编辑复盘规则' : '把判断沉淀为规则'}</h2>
        {linked && <p className="path">{jobLabel(linked.job)}</p>}
        <form onSubmit={e => {
          e.preventDefault();
          void task.run(async () => {
            await act({ action: 'save_playbook', data: rule });
            setRule(blankRule);
          }, '复盘规则已保存到本地工作台。');
        }}>
          <fieldset disabled={task.pending}>
            <Field label="关联真实发布任务（可不关联）">
              <select value={rule.publishJobId ?? ''} disabled={Boolean(rule.id || rule.publishJobId)} onChange={e => {
                const selected = rows.find(row => row.job.id === e.target.value);
                if (selected?.draft) setRule(selected.draft);
              }}>
                <option value="">通用规则</option>
                {rows.map(({ job, draft }) => <option key={job.id} value={job.id} disabled={!draft}>{jobLabel(job)}</option>)}
              </select>
            </Field>
            <Field label="适用平台"><select disabled={Boolean(rule.publishJobId || rule.id)} value={rule.platform} onChange={e => {
              const platform = e.target.value;
              if (platform === 'douyin' || platform === 'xiaohongshu') setRule({ ...rule, platform });
            }}><option value="douyin">抖音</option><option value="xiaohongshu">小红书</option></select></Field><Field label="瓶颈环节"><input required value={rule.bottleneckStage} onChange={e => setRule({
                ...rule,
                bottleneckStage: e.target.value
              })} /></Field><Field label="基于数据的原因判断"><textarea required rows={3} value={rule.rootCause} onChange={e => setRule({
                ...rule,
                rootCause: e.target.value
              })} /></Field><Field label="下一期可执行的规则"><textarea required rows={3} value={rule.reusableRule} onChange={e => setRule({
                ...rule,
                reusableRule: e.target.value
              })} /></Field><div className="form-grid"><Field label="经验类型"><select value={rule.sentiment} onChange={e => {
                  const sentiment = e.target.value;
                  if (sentiment === 'positive' || sentiment === 'negative') setRule({
                    ...rule,
                    sentiment
                  });
                }}><option value="positive">有效做法</option><option value="negative">避坑教训</option></select></Field><Field label="权重"><input type="number" required min={0} step="any" value={rule.weight} onChange={e => setRule({
                  ...rule,
                  weight: e.target.valueAsNumber
                })} /></Field></div><label className="check"><input type="checkbox" checked={rule.active} onChange={e => setRule({
                ...rule,
                active: e.target.checked
              })} />启用并用于后续创作</label><div className="actions">
              <button className="primary">保存复盘规则</button>
              <button type="button" onClick={() => openRule(blankRule)}>清空并新建</button>
            </div>
          </fieldset>
        </form>
      </section>
      <section className="paper">
        <h2>已沉淀规则</h2>
        {!snapshot.playbooks.length ? <p className="muted">尚未保存规则。先从一条有数据支持的判断开始。</p> : snapshot.playbooks.map(p => <article key={p.id} className="case-row long-item">
          <span className="tag">{platformLabel(p.platform)} · {p.active ? '启用中' : '已停用'}</span>
          <h3>{p.reusableRule}</h3>
          <p>{p.rootCause}</p>
          <p className="muted">{p.publishJobId ? '任务 ID：' + p.publishJobId : '通用规则'}</p>
          <button disabled={task.pending} onClick={() => openRule(toPlaybookInput(p))}>编辑规则</button>
        </article>)}
      </section>
    </div>
  </>;
}
