import { useRef, useState } from 'react';
import type { ParagraphReview, Topic } from '../../../../packages/schema/src/index';
import { hasLongSentence, qualityGate, scanCompliance } from '../../../../packages/workbench-core/src/domain';
import { parseParagraphReview } from '../../../../packages/workbench-core/src/validation';
import { bodyOnly, previousBodies, toScriptInput } from '../drafts';
import { Empty, Feedback, Field, PageHeading, PiNotice, TopicContext, TopicPicker } from '../ui';
import { useTask, useWorkspace } from '../workspace';

function Paragraph({ line, original, review, included, append, split }: {
  line: number;
  original: string;
  review?: ParagraphReview;
  included: Set<string>;
  append: (text: string) => void;
  split: () => void;
}) {
  const issues = scanCompliance(original);
  const long = hasLongSentence(original);
  const accepted = review && included.has(review.suggestion);
  return <div className={'annotated-line' + (long || issues.length ? ' flagged' : '') + (review?.offTopic ? ' off-topic' : '')}>
    <div>
      <small>第 {line} 行{long ? ' · 长句，建议拆短' : ''}</small>
      <p>{original.split(/(此外|然而|不可否认|总而言之)/u).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)}</p>
      {issues.map((issue, i) => <small className="risk" key={i}>{issue.message}</small>)}
      <div className="actions">
        <button disabled={included.has(original)} onClick={() => append(original)}>此段加入精简稿</button>
        <button onClick={split}>此段另立选题</button>
      </div>
    </div>
    {review && <div className="paragraph-suggestion">
      <small>Pi 建议 {review.offTopic && <strong className="warning">疑似偏题</strong>}</small>
      <p>{review.suggestion || '建议删去此段'}</p>
      <small>{review.reason}</small>
      {review.suggestion && <button disabled={accepted} aria-label={`采纳第 ${line} 行建议`} onClick={() => append(review.suggestion)}>
        {accepted ? '精简稿已包含' : '采纳并追加'}
      </button>}
    </div>}
  </div>;
}

function Edit({ topic }: { topic: Topic }) {
  const { snapshot, act, navigate, editorBodies, setEditorBodies } = useWorkspace();
  const saved = snapshot.scripts.filter(s => s.topicId === topic.id).sort((a, b) => b.version - a.version)[0];
  const [reviews, setReviews] = useState(() => new Map<number, ParagraphReview>());
  const [historyId, setHistoryId] = useState('');
  const revision = useRef(0);
  const [split, setSplit] = useState('');
  const [splitTitle, setSplitTitle] = useState('');
  const [splitPayoff, setSplitPayoff] = useState('');
  const task = useTask();
  if (!saved?.chosenHook || !saved.coverSpec.headline) return <Empty title="先锁定开场与封面，再展开正文">当前选题尚无已保存的开场与封面。<button onClick={() => navigate('hooks')}>去完成包装</button></Empty>;

  // 仅暂存正文。切回时沿用最新已保存的包装，避免旧草稿覆盖新版标题和封面。
  const history = previousBodies(snapshot.scripts, saved);
  const past = history.find(s => s.id === historyId) ?? history[0];
  const persisted = toScriptInput(saved);
  const pending = editorBodies.get(topic.id);
  const { rawBody, trimmedBody } = pending ?? persisted;
  const draft = { ...persisted, rawBody, trimmedBody };
  function updateBody(fields: { rawBody?: string; trimmedBody?: string }) {
    setEditorBodies(previous => {
      const current = previous.get(topic.id);
      const body = { rawBody: current?.rawBody ?? persisted.rawBody, trimmedBody: current?.trimmedBody ?? persisted.trimmedBody, saving: current?.saving ?? false, ...fields };
      const next = new Map(previous);
      // 回执抵达前，改回旧值也是一次有效编辑。跨页时也必须保留。
      if (!body.saving && body.rawBody === persisted.rawBody && body.trimmedBody === persisted.trimmedBody) next.delete(topic.id);
      else next.set(topic.id, body);
      return next;
    });
  }
  async function save() {
    setEditorBodies(previous => new Map(previous).set(topic.id, { rawBody, trimmedBody, saving: true }));
    let confirmed = false;
    try {
      await act({ action: 'save_script', data: draft });
      confirmed = true;
    } finally {
      setEditorBodies(previous => {
        const current = previous.get(topic.id);
        if (!current) return previous;
        const next = new Map(previous);
        if (confirmed && current.rawBody === rawBody && current.trimmedBody === trimmedBody) next.delete(topic.id);
        else next.set(topic.id, { ...current, saving: false });
        return next;
      });
    }
  }
  const writable = topic.status === 'packaging' || topic.status === 'editing';
  const report = qualityGate(draft, topic);
  const included = new Set(draft.trimmedBody.split('\n'));
  const source = snapshot.cases.find(item => item.id === topic.sourceViralId);
  const evidenceUrl = source?.url ?? topic.evidenceUrl;
  function append(text: string) {
    updateBody({ trimmedBody: [draft.trimmedBody, text].filter(Boolean).join('\n') });
  }
  async function review() {
    const requested = revision.current;
    const text = draft.rawBody;
    const result = await act({ action: 'ai_assist', data: { task: 'trim_paragraphs', topicId: topic.id, text } });
    if (requested !== revision.current) throw new Error('原稿已改动，已丢弃旧建议。请按当前原稿重新请求。');
    const rows = parseParagraphReview(result, text);
    setReviews(new Map(rows.map(row => [row.line, row])));
  }
  return <>
    <TopicContext topic={topic} />
    <section className="payoff-bar"><small>唯一爽点 · 已锁定</small><strong>{topic.singlePayoff}</strong></section>
    <Feedback task={task} />
    {pending && <p className="muted" role="status">正文尚未保存。切页或切换选题会保留输入，刷新或关闭窗口前请保存。</p>}
    {past && <details className="paper">
      <summary>查看历史正文 · 当前 v{saved.version}</summary>
      <Field label="历史版本"><select value={past.id} onChange={e => setHistoryId(e.target.value)}>
        {history.map(s => <option key={s.id} value={s.id}>v{s.version} · {new Date(s.updatedAt).toLocaleString()} · {s.qaPassed ? '当时已通过' : '当时未通过'}</option>)}
      </select></Field>
      <div className="editor-columns">
        <div><h3>原稿</h3><p className="history-body">{past.rawBody || '未填写'}</p></div>
        <div><h3>精简稿</h3><p className="history-body">{past.trimmedBody || '未填写'}</p></div>
      </div>
      {writable && <>
        <p className="muted">{pending ? '请先保存当前输入，再载入旧稿。' : '仅载入两栏正文，保留最新开场、标题和封面。保存时另建版本并重新检查。'}</p>
        <button disabled={task.pending || !!pending} onClick={() => {
          revision.current++;
          setReviews(new Map());
          setSplit('');
          updateBody(bodyOnly(past));
        }}>载入 v{past.version} 正文到编辑区</button>
      </>}
    </details>}
    {writable ? <PiNotice source="script" /> : <p className="notice">当前阶段只读。只有包装或精修阶段可以保存脚本。</p>}
    <div className="toolbar">
      {writable && <button disabled={task.pending || !draft.rawBody.trim()} onClick={() => void task.run(review, '')}>请求 Pi 精简建议</button>}
      <strong>压缩 {draft.rawBody.trim() ? (report.trimRatio * 100).toFixed(1) + '%' : '—'}</strong>
      <span className="muted">目标删去 30%–50% · 估算 {report.estimatedSeconds.toFixed(1)} 秒</span>
    </div>
    <div className="editor-columns">
      <section className="paper">
        <h2>原稿 · 保留证据</h2>
        <Field label="完整原稿" hint={writable ? '每行一段。改动原稿会清除逐段建议，已采纳的文字仍会保留。' : undefined}>
          <textarea rows={9} readOnly={!writable} value={draft.rawBody} onChange={e => {
            revision.current++;
            setReviews(new Map());
            updateBody({ rawBody: e.target.value });
          }} />
        </Field>
      </section>
      <section className="paper">
        <h2>精简稿 · 只留一个爽点</h2>
        <Field label="口语精简稿"><textarea rows={9} readOnly={!writable} value={draft.trimmedBody} onChange={e => updateBody({ trimmedBody: e.target.value })} /></Field>
        <h3>即时质量提示</h3>
        {report.issues.map((issue, i) => <p key={i} className={issue.severity === 'error' ? 'risk' : 'warning'}>{issue.message}{issue.suggestion ? ' · ' + issue.suggestion : ''}</p>)}
        {!report.issues.length && <p>规则检查通过。仍需核对事实、媒体和平台声明。</p>}
        {writable && <button className="primary" disabled={task.pending || pending?.saving || !draft.rawBody.trim()} onClick={() => void task.run(save, draft.trimmedBody.trim() ? '脚本已保存，质量结论以服务端检查为准。' : '原稿已暂存，补全精简稿后再质检。')}>{draft.trimmedBody.trim() ? '保存精修版本' : '暂存原稿'}</button>}
      </section>
    </div>
    {writable && draft.rawBody.trim() && <section className="paper">
      <h2>逐段对照</h2>
      <p className="muted" role="status">{reviews.size ? '建议已返回。逐段核对事实，按点击顺序追加到精简稿，不会覆盖手改内容。' : '长句和书面语在本地标出。请求 Pi 后可查看偏题提示和逐段改写。'}</p>
      {draft.rawBody.split('\n').map((line, index) => line.trim() && <Paragraph key={index} line={index + 1} original={line} review={reviews.get(index + 1)} included={included} append={append} split={() => {
        setSplit(line);
        setSplitTitle(line.trim());
        setSplitPayoff('');
      }} />)}
    </section>}
    {split && <section className="paper">
      <h2>将段落拆为新选题</h2>
      <blockquote>{split}</blockquote>
      <form onSubmit={e => {
        e.preventDefault();
        void task.run(async () => {
          await act({ action: 'save_topic', data: {
            title: splitTitle, singlePayoff: splitPayoff, evidenceUrl, sourceViralId: topic.sourceViralId,
            contentFormat: topic.contentFormat, status: 'idea', priority: topic.priority, scheduledDate: null, targetPlatforms: topic.targetPlatforms
          } });
          setSplit('');
        }, '已加入灵感池，原稿未改动。');
      }}><fieldset disabled={task.pending}>
        <Field label="新选题名称"><input required value={splitTitle} onChange={e => setSplitTitle(e.target.value)} /></Field>
        <Field label="新选题唯一爽点"><input required maxLength={25} value={splitPayoff} onChange={e => setSplitPayoff(e.target.value)} /></Field>
        <p className="path">请核对继承的来源是否支持新选题：{evidenceUrl}</p>
        <div className="actions"><button className="primary">创建独立选题</button><button type="button" onClick={() => setSplit('')}>取消</button></div>
      </fieldset></form>
    </section>}
  </>;
}
export default function Editor() {
  const { snapshot, selectedId } = useWorkspace();
  const topic = snapshot.topics.find(t => t.id === selectedId);
  return <><PageHeading title="删废话精修" description="左边保留原意，右边只留下观众真正需要的一件事。" /><TopicPicker />{topic ? <Edit key={topic.id} topic={topic} /> : <Empty title="先选择要精修的选题">包装保存后才能展开正文编辑。请在上方选择选题。</Empty>}</>;
}
