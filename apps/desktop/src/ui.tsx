import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import { TOPIC_STATUSES, STATUS_LABELS, type ScriptInput, type Topic } from '../../../packages/schema/src/index';
import { useWorkspace } from './workspace';
export function Field({
  label,
  children,
  hint
}: {
  label: string;
  children: ReactElement<{ id?: string; 'aria-describedby'?: string }>;
  hint?: string;
}) {
  const generated = useId();
  const id = children.props.id ?? generated;
  const description = [children.props['aria-describedby'], hint ? `${id}-hint` : undefined].filter(Boolean).join(' ') || undefined;
  return <div className="field"><label htmlFor={id}>{label}</label>{cloneElement(children, { id, 'aria-describedby': description })}{hint && <small id={`${id}-hint`}>{hint}</small>}</div>;
}
export function Empty({
  title,
  children
}: {
  title: string;
  children: ReactNode;
}) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p></div>;
}
export function PiNotice({ source }: { source: 'case' | 'script' }) {
  const material = source === 'case'
    ? '案例标题、开场和全文转写、至多 20 条评论'
    : '选题、爽点、证据链接、原稿和至多 12 条已启用的复盘规则';
  return <p className="muted">请求 Pi 会将{material}发给所配置的模型。另附编辑指令、模型与提供商名称、项目绝对路径，不发原片。请先核对授权和费用。</p>;
}
export function Feedback({
  task
}: {
  task: {
    pending: boolean;
    error: string;
    message: string;
  };
}) {
  return <div aria-live="polite" aria-atomic="true">{task.pending && <p className="notice">正在处理，请勿重复提交…</p>}{task.error && <p role="alert" className="notice danger">{task.error}<br /><small>输入已保留。可在设置中检查工具和服务，再重试本操作。</small></p>}{task.message && <p className="notice">{task.message}</p>}</div>;
}
export function TopicPicker() {
  const {
    snapshot,
    selectedId,
    select
  } = useWorkspace();
  return <Field label="当前选题"><select value={selectedId} onChange={e => select(e.target.value)}><option value="">请选择选题</option>{snapshot.topics.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>;
}
const steps = { idea: '灵感', payoff_locked: '爽点', packaging: '包装', editing: '精修', production: '封装', publish_pending: '终审', review_pending: '复盘', archived: '归档' };
export function Progress({
  topic
}: {
  topic?: Topic;
}) {
  const index = topic ? TOPIC_STATUSES.indexOf(topic.status) : -1;
  return <ol className="progress" aria-label="选题创作进度">{TOPIC_STATUSES.map((status, i) => <li key={status} className={i <= index ? 'reached' : ''} aria-current={i === index ? 'step' : undefined} aria-label={STATUS_LABELS[status]}><span />{steps[status]}</li>)}</ol>;
}
export function ReferenceStructure({ caseId }: { caseId: string | null }) {
  const { snapshot } = useWorkspace();
  const source = caseId ? snapshot.cases.find(c => c.id === caseId) : undefined;
  if (!source?.structure.length) return null;
  return <p className="muted">来源案例当前结构 · {source.hookType}：{source.structure.join(' → ')}</p>;
}
export function TopicContext({
  topic
}: {
  topic: Topic;
}) {
  return <section className="topic-context"><div><strong>{topic.title}</strong><span className="tag">{STATUS_LABELS[topic.status]}</span></div><Progress topic={topic} /><details><summary>来源证据与唯一爽点</summary><p>{topic.singlePayoff || '尚未锁定爽点'}</p><p className="path">{topic.evidenceUrl || '尚未填写证据链接，请回选题页补全。'}</p><ReferenceStructure caseId={topic.sourceViralId} /></details></section>;
}
export function scriptDraft(topicId: string): ScriptInput {
  return {
    topicId,
    hookVariants: ['', '', '', '', ''],
    chosenHook: '',
    firstFrameSpec: '',
    coverSpec: {
      headline: '',
      subtitle: '',
      theme: 'blue'
    },
    dyTitle: '',
    xhsTitle: '',
    rawBody: '',
    trimmedBody: ''
  };
}
export function platformLabel(p: string) {
  return p === 'douyin' ? '抖音' : '小红书';
}
export function PageHeading({
  title,
  description,
  children
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{children}</header>;
}
