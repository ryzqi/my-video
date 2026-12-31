import { useState } from 'react';
import { latestScripts } from '../cadence';
import type { PublishJob, PublishJobInput } from '../../../../packages/schema/src/index';
import { Empty, Feedback, Field, PageHeading, platformLabel } from '../ui';
import { useTask, useWorkspace } from '../workspace';
const labels: Record<PublishJob['status'], string> = {
  pending: '待准备',
  running: '填表中',
  awaiting_confirmation: '待人工终审',
  needs_human: '需要人工接管 / 检查登录',
  failed: '准备失败',
  published: '已手工登记真发'
};
function Receipt({
  job
}: {
  job: PublishJob;
}) {
  const {
    act
  } = useWorkspace();
  const task = useTask();
  const [id, setId] = useState('');
  const [date, setDate] = useState('');
  const [confirmed, confirm] = useState(false);
  return <details><summary>登记已在平台真正发布的收据</summary><p>这里仅登记事实，不会触发平台发布。请在平台人工完成发布后填写。</p><Feedback task={task} /><form onSubmit={e => {
      e.preventDefault();
      void task.run(() => act({
        action: 'record_publication',
        data: {
          id: job.id,
          platformPostId: id,
          publishedAt: new Date(date).toISOString()
        }
      }), '真实发布收据已登记。');
    }}><fieldset disabled={task.pending}><Field label="平台真实作品 ID"><input required value={id} onChange={e => setId(e.target.value)} /></Field><Field label="实际发布时间（本地时间）"><input required type="datetime-local" value={date} onChange={e => setDate(e.target.value)} /></Field><label className="check"><input required type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />我已在平台核实作品公开发布</label><button disabled={!confirmed}>登记真发收据</button></fieldset></form></details>;
}
export default function Publisher() {
  const {
    snapshot,
    act
  } = useWorkspace();
  const task = useTask();
  const [scriptId, setScriptId] = useState('');
  const [platform, setPlatform] = useState<PublishJobInput['platform']>('douyin');
  const [paths, setPaths] = useState('');
  const [cover, setCover] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState('');
  const [declaration, setDeclaration] = useState('');
  const [scheduled, setScheduled] = useState('');
  const [consent, setConsent] = useState(false);
  const canPrepare = snapshot.settings.browserEnabled;
  const latest = latestScripts(snapshot.scripts);
  const choices = snapshot.topics.flatMap(topic => {
    const script = latest.get(topic.id);
    return script && (topic.status === 'production' || topic.status === 'publish_pending') ? [{ title: topic.title, script }] : [];
  });
  const script = choices.find(c => c.script.id === scriptId)?.script;
  function choose(id: string, p = platform) {
    setConsent(false);
    setScriptId(id);
    const found = choices.find(c => c.script.id === id)?.script;
    setTitle(found ? p === 'douyin' ? found.dyTitle : found.xhsTitle : '');
    setBody(found?.trimmedBody ?? '');
  }
  return <><PageHeading title="填表与人工终审" description="只为最新定稿创建本地任务。加入队列不会触发发布。" /><div className="notice safety">{canPrepare ? <><strong>不会自动点击「发布」</strong><p>准备填表可能打开已配置的发布工具并上传本地素材；遇到未登录、验证码或配方失效，将停止并交还人工。</p></> : <><strong>自动填表未接通</strong><p>当前只能在本地整理素材和文案。请到对应平台手动发布，核实作品公开可见后，在下方登记真实收据。</p></>}</div><Feedback task={task} /><section className="paper"><h2>将本地成品加入队列</h2>{!choices.length ? <Empty title="尚无可选脚本">先保存包装和精修正文。通过质检后，在选题排期中推进到封装成片或待终审，再添加媒体。</Empty> : <form onSubmit={e => {
        e.preventDefault();
        void task.run(async () => {
          await act({
            action: 'save_publish_job',
            data: {
              scriptId,
              platform,
              mediaPaths: paths.split('\n').map(p => p.trim()).filter(Boolean),
              coverPath: cover,
              payload: {
                title,
                body,
                hashtags: tags.split(/[#，,\s]+/).filter(Boolean),
                declaration
              },
              scheduledAt: scheduled ? new Date(scheduled).toISOString() : null,
              mode: 'draft_confirm'
            }
          });
          setConsent(false);
        });
      }}><fieldset disabled={task.pending}><div className="form-grid"><Field label="已保存的脚本"><select required value={scriptId} onChange={e => choose(e.target.value)}><option value="">选择最新定稿</option>{choices.map(({ title, script: s }) => <option key={s.id} value={s.id}>{title} · v{s.version} · {s.qaPassed ? '质检通过' : '质检未通过'}</option>)}</select></Field><Field label="发布平台"><select value={platform} onChange={e => {
                const p = e.target.value;
                if (p === 'douyin' || p === 'xiaohongshu') {
                  setPlatform(p);
                  choose(scriptId, p);
                }
              }}><option value="douyin">抖音 · dy-creator</option><option value="xiaohongshu">小红书 · xhs-creator</option></select></Field><Field label="本地媒体绝对路径" hint="每行一个文件，图文按行排序。文件须在项目根目录内，入队后显示项目相对路径。"><textarea required rows={4} placeholder={'G:\\mmm\\output\\成片.mp4'} value={paths} onChange={e => setPaths(e.target.value)} /></Field><Field label="本地封面绝对路径"><input required value={cover} onChange={e => setCover(e.target.value)} /></Field><Field label="发布标题"><input required value={title} onChange={e => setTitle(e.target.value)} /></Field><Field label="话题" hint="空格、逗号或 # 分隔"><input value={tags} onChange={e => setTags(e.target.value)} /></Field><Field label="发布正文"><textarea required rows={6} value={body} onChange={e => setBody(e.target.value)} /></Field><Field label="平台声明与说明"><textarea rows={3} value={declaration} onChange={e => setDeclaration(e.target.value)} /></Field><Field label="计划时间（可留空，不自动发布）"><input type="datetime-local" value={scheduled} onChange={e => setScheduled(e.target.value)} /></Field></div>{script && !script.qaPassed && <p className="risk">该脚本尚未通过质检，不能创建发布任务。请返回精修页修复规则问题。</p>}<label className="check"><input required type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />我已核对媒体、标题、声明，知道此队列仅准备填表与终审</label><button className="primary" disabled={!script?.qaPassed || !consent}>加入待填表队列</button></fieldset></form>}</section><section className="paper"><h2>实际发布任务</h2>{!snapshot.publishJobs.length ? <Empty title="还没有排队的成品">填写上方真实媒体路径并通过质检后，创建第一条任务。</Empty> : snapshot.publishJobs.filter(j => j.mode === 'draft_confirm').map(job => <article key={job.id} className="job-row long-item"><div className="section-head"><h3>{job.payload.title}</h3><span className="tag">{platformLabel(job.platform)} · {labels[job.status]}</span></div><details><summary>核对排期、素材与文案</summary><p>任务 ID：{job.id}</p><p>计划时间：{job.scheduledAt ? new Date(job.scheduledAt).toLocaleString() : '未排期'}（不自动发布）</p><p className="path">媒体：{job.mediaPaths.join('\n')}</p><p className="path">封面：{job.coverPath}</p><p className="path">{job.payload.body}</p><p>话题：{job.payload.hashtags.join(' · ') || '未填'}</p><p>平台声明：{job.payload.declaration || '未填'}</p></details>{job.errorLog && <p className={job.status === 'published' ? 'muted' : 'notice danger'}>{job.errorLog.replace(/^manual_publication: /u, '')}</p>}{job.screenshotPath && <p className="path">终审留证：{job.screenshotPath}</p>}{job.status === 'published' ? <p>真发 ID：{job.platformPostId} · {job.publishedAt}</p> : <>{['pending', 'failed', 'needs_human'].includes(job.status) && <button disabled={!canPrepare || task.pending} onClick={() => void task.run(() => act({
            action: 'prepare_publish',
            data: {
              jobId: job.id
            }
          }), '准备请求已返回，请核对任务状态并在平台人工终审。')}>准备填表并停在终审</button>}{['pending', 'failed', 'needs_human', 'awaiting_confirmation'].includes(job.status) && <Receipt job={job} />}</>}</article>)}</section></>;
}
