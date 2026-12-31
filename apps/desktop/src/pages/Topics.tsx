import { toTopicInput } from '../drafts';
import { cadence, localDay, weekOf } from '../cadence';
import { useState } from 'react';
import { TOPIC_STATUSES, STATUS_LABELS, type TopicInput } from '../../../../packages/schema/src/index';
import { Empty, Feedback, Field, PageHeading, Progress, ReferenceStructure } from '../ui';
import { useTask, useWorkspace } from '../workspace';
const emptyTopic: TopicInput = {
  title: '',
  singlePayoff: '',
  evidenceUrl: '',
  sourceViralId: null,
  contentFormat: 'dual',
  status: 'idea',
  priority: 2,
  scheduledDate: null,
  targetPlatforms: ['douyin', 'xiaohongshu']
};
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
function Schedule({ anchor, day, choose }: { anchor: string; day: string; choose: (anchor: string, day: string) => void }) {
  const { snapshot } = useWorkspace();
  const { scheduled, stock, minimum } = cadence(snapshot);
  const week = weekOf(anchor);
  const today = localDay();
  return <section className="paper schedule" aria-label="选题周历与库存">
    <div className="section-head">
      <div><h2>选题周历</h2><span className="muted" aria-live="polite">{week[0]} 至 {week[6]}</span></div>
      <div className="actions">
        <button onClick={() => choose(weekOf(anchor, -1)[0], '')}>上周</button>
        <button onClick={() => choose(today, '')}>本周</button>
        <button onClick={() => choose(weekOf(anchor, 1)[0], '')}>下周</button>
      </div>
    </div>
    <div className="schedule-days">{week.map((key, i) => {
      const count = scheduled.get(key) ?? 0;
      return <button key={key} aria-pressed={day === key} aria-current={key === today ? 'date' : undefined}
        aria-label={key + ' ' + weekdays[i] + '，' + count + ' 个选题'} onClick={() => choose(key, key === day ? '' : key)}>
        <span>{key === today ? '今天' : weekdays[i]}</span>
        <time dateTime={key}>{key.slice(5).replace('-', '/')}</time>
        <small>{count ? count + ' 题' : '—'}</small>
      </button>;
    })}</div>
    <div className="schedule-stock">
      <strong>三天定稿库存</strong>
      {(['douyin', 'xiaohongshu'] as const).map(platform => {
        const gap = minimum[platform] - stock[platform];
        return <div key={platform}>
          <span>{platform === 'douyin' ? '抖音' : '小红书'} · 可用 {stock[platform]} 条</span>
          <b className={gap > 0 ? 'warning' : 'muted'}>{minimum[platform] === 0 ? '未设目标' : gap > 0 ? '还缺 ' + gap + ' 条' : '已备足'}</b>
        </div>;
      })}
    </div>
    <p className="muted">点日期筛选当天选题。库存按全部日期统计，只计封装成片或待终审的最新质检通过稿，扣除各平台已发布作品。</p>
  </section>;
}

export default function Topics() {
  const {
    snapshot,
    editorBodies,
    act,
    select,
    navigate
  } = useWorkspace();
  const task = useTask();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TopicInput>(emptyTopic);
  const [date, setDate] = useState('');
  const [anchor, setAnchor] = useState(localDay);
  function choose(week: string, day: string) {
    setAnchor(week);
    setDate(day);
  }
  const locked = !!draft.id && draft.status !== 'idea';
  const topics = snapshot.topics.filter(t => !date || t.scheduledDate?.slice(0, 10) === date);
  return <><PageHeading title="选题排期" description="证据不丢，状态不跳级。让每一个选题沿着同一条线向前。"><button className="primary" onClick={() => {
        setDraft({ ...emptyTopic, scheduledDate: date || null });
        setEditing(true);
      }}>新建选题</button></PageHeading><Feedback task={task} />{editing && <section className="paper"><h2>{draft.id ? '编辑选题与排期' : '新建带证据的选题'}</h2>{draft.id && draft.status !== 'idea' && <p className="notice">选题已锁定，题名、来源、爽点与目标平台不可更改；仍可调整计划日期与优先级。若要调整内容，请新建选题。<button onClick={() => setEditing(false)}>关闭详情</button></p>}<ReferenceStructure caseId={draft.sourceViralId} /><form onSubmit={e => {
        e.preventDefault();
        void task.run(async () => {
          await act({
            action: 'save_topic',
            data: draft
          });
          choose(draft.scheduledDate || anchor, date ? draft.scheduledDate ?? '' : '');
          setEditing(false);
        });
      }}><fieldset disabled={task.pending}><div className="form-grid"><Field label="选题名称"><input disabled={locked} required value={draft.title} onChange={e => setDraft({
                ...draft,
                title: e.target.value
              })} /></Field><Field label="唯一爽点（25 字内）"><input disabled={locked} required maxLength={25} value={draft.singlePayoff} onChange={e => setDraft({
                ...draft,
                singlePayoff: e.target.value
              })} /></Field><Field label="来源证据链接"><input disabled={locked || !!draft.sourceViralId} required type="url" value={draft.evidenceUrl} onChange={e => setDraft({
                ...draft,
                evidenceUrl: e.target.value
              })} /></Field><Field label="计划日期"><input type="date" value={draft.scheduledDate ?? ''} onChange={e => setDraft({
                ...draft,
                scheduledDate: e.target.value || null
              })} /></Field><Field label="内容平台"><select disabled={locked} value={draft.contentFormat} onChange={e => {
                const value = e.target.value;
                if (value === 'dual' || value === 'dy_video' || value === 'xhs_note') setDraft({
                  ...draft,
                  contentFormat: value,
                  targetPlatforms: value === 'dual' ? ['douyin', 'xiaohongshu'] : [value === 'dy_video' ? 'douyin' : 'xiaohongshu']
                });
              }}><option value="dual">双平台</option><option value="dy_video">抖音视频</option><option value="xhs_note">小红书笔记</option></select></Field><Field label="优先级（1 最高）"><input required type="number" min={1} max={3} value={draft.priority} onChange={e => setDraft({
                ...draft,
                priority: e.target.valueAsNumber
              })} /></Field></div><div className="actions"><button className="primary">{locked ? '保存排期与优先级' : '保存选题'}</button><button type="button" onClick={() => setEditing(false)}>取消</button></div></fieldset></form></section>}
      <Schedule anchor={anchor} day={date} choose={choose} />
      <div className="toolbar"><Field label="按计划日期筛选"><input type="date" max="9999-12-31" value={date} onChange={e => {
        if (!e.target.value || e.target.validity.valid) choose(e.target.value || anchor, e.target.value);
      }} /></Field>{date && <button onClick={() => setDate('')}>显示全部日期</button>}<span className="muted">{topics.length} 个选题 · 看板可横向滚动</span></div>{!snapshot.topics.length && <Empty title="从一个明确的问题开始">点击「新建选题」，填入原作证据与唯一爽点；也可在雷达将真实案例直接转入。</Empty>}<div className="board" role="region" aria-label="逐级选题状态看板" tabIndex={0}>{TOPIC_STATUSES.map((status, index) => <section className="board-column" key={status}><h2>{STATUS_LABELS[status]} <span className="count">{topics.filter(t => t.status === status).length}</span></h2>{topics.filter(t => t.status === status).map(t => <article key={t.id} className="topic-card long-item"><small>{t.scheduledDate || '未排期'} · 优先级 {t.priority}</small><h3>{t.title}</h3><p>{t.singlePayoff || '待明确爽点'}</p><Progress topic={t} /><div className="actions"><button onClick={() => {
              setDraft({ ...toTopicInput(t), scheduledDate: t.scheduledDate?.slice(0, 10) ?? null });
              setEditing(true);
            }}>编辑排期</button><button onClick={() => {
              select(t.id);
              navigate(editorBodies.has(t.id) ? 'editor' : index < 3 ? 'hooks' : index === 3 ? 'editor' : index < 6 ? 'publisher' : 'warroom');
            }}>打开工作页</button></div>
            {editorBodies.has(t.id) && <p className="warning">正文未保存，请先回精修页保存。</p>}
            {index < TOPIC_STATUSES.length - 1 && <button disabled={task.pending || editorBodies.has(t.id)} onClick={() => void task.run(() => act({
            action: 'transition_topic',
            data: {
              id: t.id,
              status: TOPIC_STATUSES[index + 1]
            }
          }), '状态已更新。')}>推进至{STATUS_LABELS[TOPIC_STATUSES[index + 1]]}</button>}</article>)}{!topics.some(t => t.status === status) && <p className="column-empty">暂无选题</p>}</section>)}</div></>;
}
