import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
export function Field({ label, children, hint }: { label: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }>; hint?: string }) {
  const generated = useId();
  const id = children.props.id ?? generated;
  const description = [children.props['aria-describedby'], hint ? id + '-hint' : undefined].filter(Boolean).join(' ') || undefined;
  return <div className="field"><label htmlFor={id}>{label}</label>{cloneElement(children, { id, 'aria-describedby': description })}{hint && <small id={id + '-hint'}>{hint}</small>}</div>;
}
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p></div>;
}
export function Feedback({ task }: { task: { pending: boolean; error: string; message: string } }) {
  return <div aria-live="polite" aria-atomic="true">{task.pending && <p className="notice">正在处理，请勿重复提交…</p>}{task.error && <p role="alert" className="notice danger">{task.error}</p>}{task.message && <p className="notice">{task.message}</p>}</div>;
}
export function platformLabel(p: string) { return p === 'douyin' ? '抖音' : '小红书'; }
