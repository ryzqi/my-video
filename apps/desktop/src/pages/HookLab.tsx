import { bodyOnly, toScriptInput } from '../drafts';
import { useMemo, useState } from 'react';
import { CaseCover } from '../CaseCover';
import type { Platform, ScriptInput, Topic } from '../../../../packages/schema/src/index';
import { blockingIssues, charCount, coverSvg, qualityGate } from '../../../../packages/workbench-core/src/domain';
import { Empty, Feedback, Field, PageHeading, PiNotice, TopicContext, TopicPicker, scriptDraft } from '../ui';
import { useTask, useWorkspace } from '../workspace';
function Lab({
  topic
}: {
  topic: Topic;
}) {
  const {
    snapshot,
    act,
    editorBodies
  } = useWorkspace();
  const saved = snapshot.scripts.filter(s => s.topicId === topic.id).sort((a, b) => b.version - a.version)[0];
  const [packaging, setDraft] = useState<ScriptInput>(() => saved ? toScriptInput(saved) : scriptDraft(topic.id));
  // 切页时正文保存可能仍在进行；包装页不回写打开时的旧正文。
  const draft = saved ? { ...packaging, id: saved.id, ...bodyOnly(saved) } : packaging;
  const savingBody = editorBodies.get(topic.id)?.saving;
  const [platform, setPlatform] = useState<Platform>('douyin');
  const [suggestions, setSuggestions] = useState('');
  const [exported, setExported] = useState('');
  const task = useTask();
  const report = qualityGate(draft, topic);
  const errors = blockingIssues(report, 'editing');
  const svg = coverSvg(draft, platform);
  const image = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const covers = useMemo(() => {
    const blocked = new Set(snapshot.creators.filter(c => c.tier === 'blocked').map(c => c.id));
    const byId = new Map(snapshot.cases.map(c => [c.id, c]));
    const runs = snapshot.crawlRuns.slice().reverse();
    const sourceRun = runs.find(r => r.selectedCases?.some(c => c.caseId === topic.sourceViralId));
    const ids = new Set(runs.filter(r => !sourceRun || r.seedId === sourceRun.seedId).flatMap(r => r.selectedCases?.map(c => c.caseId) ?? []));
    if (!runs.some(r => r.selectedCases)) for (const item of snapshot.cases) ids.add(item.id);
    return [...ids].flatMap(id => {
      const c = byId.get(id);
      return c?.platform === 'xiaohongshu' && c.coverLocalPath && !blocked.has(c.creatorId ?? '') ? [c] : [];
    }).slice(0, 7);
  }, [snapshot, topic.sourceViralId]);
  return <><TopicContext topic={topic} />{!['packaging', 'editing'].includes(topic.status) && <p className="notice">当前阶段不可保存脚本。请在「选题排期」逐级推进至「前 3 秒与封面」后保存包装；后续封装阶段只读已保存版本。</p>}<Feedback task={task} /><div className="lab-layout"><section className="paper"><div className="section-head"><h2>五版开场赛马</h2><button disabled={task.pending} onClick={() => void task.run(async () => {
            const result = await act({
              action: 'ai_assist',
              data: {
                task: 'hooks',
                topicId: topic.id,
                text: `${topic.singlePayoff}\n${draft.rawBody}`
              }
            });
            setSuggestions(typeof result === 'string' ? result : JSON.stringify(result, null, 2) ?? '服务未返回建议，请检查 Pi 配置。');
          }, '建议已返回，请核对事实后手动采纳。')}>请求 Pi 建议</button></div><p className="muted">比较五个不同切口，选一句 1–15 字的开场。可以先写结果，再试试把同一结果改成问题。时长仅为估算。</p><PiNotice source="script" />{Array.from({
          length: 5
        }, (_, i) => <div className="hook-option" key={i}><label className="check"><input type="radio" name="hook" checked={!!draft.hookVariants[i] && draft.chosenHook === draft.hookVariants[i]} disabled={!draft.hookVariants[i]} onChange={() => setDraft({
              ...draft,
              chosenHook: draft.hookVariants[i]
            })} />选用第 {i + 1} 版</label><Field label={`第 ${i + 1} 版开场`}><input value={draft.hookVariants[i] ?? ''} onChange={e => {
              const variants = Array.from({
                length: 5
              }, (_, index) => draft.hookVariants[index] ?? '');
              const chosen = draft.chosenHook === variants[i] && !!variants[i];
              variants[i] = e.target.value;
              setDraft({
                ...draft,
                hookVariants: variants,
                chosenHook: chosen ? e.target.value : draft.chosenHook
              });
            }} /></Field><small>{charCount(draft.hookVariants[i] ?? '')} 字 · 约 {(charCount(draft.hookVariants[i] ?? '') / 4.5).toFixed(1)} 秒（按 4.5 字/秒估算）</small></div>)}{suggestions && <details open><summary>真实服务返回的建议，尚未采纳</summary><pre>{suggestions}</pre></details>}<form onSubmit={e => {
          e.preventDefault();
          void task.run(() => act({
            action: 'save_script',
            data: draft
          }));
        }}><fieldset disabled={task.pending || savingBody || !['packaging', 'editing'].includes(topic.status)}><Field label="首秒画面与花字"><textarea required rows={3} value={draft.firstFrameSpec} onChange={e => setDraft({
                ...draft,
                firstFrameSpec: e.target.value
              })} /></Field><h2>标题与封面互补</h2><Field label="抖音标题"><input required value={draft.dyTitle} onChange={e => setDraft({
                ...draft,
                dyTitle: e.target.value
              })} /></Field><Field label="小红书标题（最多 20 字）"><input required maxLength={20} value={draft.xhsTitle} onChange={e => setDraft({
                ...draft,
                xhsTitle: e.target.value
              })} /></Field><p className="muted">主标 6–12 字，含标点最多 15 个字位；副标仅展示前 19 个字符。</p><Field label="封面主标"><input required value={draft.coverSpec.headline} onChange={e => setDraft({
                ...draft,
                coverSpec: {
                  ...draft.coverSpec,
                  headline: e.target.value
                }
              })} /></Field><Field label="封面副标"><input value={draft.coverSpec.subtitle} onChange={e => setDraft({
                ...draft,
                coverSpec: {
                  ...draft.coverSpec,
                  subtitle: e.target.value
                }
              })} /></Field><Field label="封面主题"><select value={draft.coverSpec.theme} onChange={e => {
                const theme = e.target.value;
                if (theme === 'blue' || theme === 'pink' || theme === 'green') setDraft({
                  ...draft,
                  coverSpec: {
                    ...draft.coverSpec,
                    theme
                  }
                });
              }}><option value="blue">湖蓝大字</option><option value="pink">浅粉对比</option><option value="green">草绿清单</option></select></Field>
          <h3>进入精修前</h3>
          {errors.length ? <ul className="risk">{errors.map((issue, i) => <li key={i}>{issue.message}</li>)}</ul>
            : <p>包装检查通过。可以先保存包装，再回看板推进到精修。</p>}
          {savingBody && <p role="status">正在保存正文，请稍后再保存包装。</p>}
          <button className="primary">保存包装版本</button></fieldset></form></section><aside className="preview-panel"><div className="segmented" aria-label="封面平台"><button aria-pressed={platform === 'douyin'} onClick={() => setPlatform('douyin')}>抖音安全区</button><button aria-pressed={platform === 'xiaohongshu'} onClick={() => setPlatform('xiaohongshu')}>小红书八格</button></div>{platform === 'douyin' ? <div className="phone-preview"><img alt="当前抖音封面 SVG 预览" src={image} /><div className="safe-right">点赞<br />评论<br />收藏<br />分享</div><div className="safe-bottom">底部文案遮挡区<br />关键大字请留在框外</div><div className="safe-top">顶部界面区</div></div> : <div className="cover-grid"><figure><img src={image} alt="本期封面预览" /><figcaption>{draft.xhsTitle || '本期标题待填写'}</figcaption></figure>{Array.from({
            length: 7
          }, (_, i) => <figure className="reference-cover" key={i}>{covers[i] ? <CaseCover caseId={covers[i].id} title={covers[i].title} /> : <div className="cover-placeholder"><strong>尚无真实封面</strong><span>导入证据后对比</span></div>}<figcaption>{covers[i]?.title ?? '不以虚构样图填充'}</figcaption></figure>)}</div>}<div className="paper"><h3>封面导出</h3><p className="muted">当前预览为 SVG；最终导出为 PNG：抖音 1080×1920，小红书 1080×1440。先保存包装，导出使用数据库中的已保存版本。</p><button disabled={task.pending || !saved || saved.coverSpec.headline !== draft.coverSpec.headline || saved.coverSpec.subtitle !== draft.coverSpec.subtitle || saved.coverSpec.theme !== draft.coverSpec.theme || report.issues.some(issue => issue.code === 'cover_length')} onClick={() => saved && void task.run(async () => {
            const result = await act({
              action: 'export_cover',
              data: {
                scriptId: saved.id,
                platform
              }
            });
            if (!result || typeof result !== 'object' || !('path' in result) || typeof result.path !== 'string') throw new Error('未返回有效的 PNG 路径。');
            setExported(result.path);
          }, '封面导出请求已返回，实际路径见返回结果。')}>导出已保存封面</button>{exported && <p className="path" role="status">上次导出：{exported}</p>}<details><summary>即时规则提示（含正文规则）</summary>{report.issues.map((issue, i) => <p key={i} className={issue.severity === 'error' ? 'risk' : 'warning'}>{issue.field}：{issue.message}</p>)}{!report.issues.length && <p>当前规则检查通过，发布仍需人工核对。</p>}</details></div></aside></div></>;
}
export default function HookLab() {
  const {
    snapshot,
    selectedId
  } = useWorkspace();
  const topic = snapshot.topics.find(t => t.id === selectedId);
  return <><PageHeading title="开场与封面实验室" description="先让第一眼说清楚，再开始正文。包装与真实同赛道证据并排检视。" /><TopicPicker />{topic ? <Lab key={topic.id} topic={topic} /> : <Empty title="先选择一个选题">从上方选择已入库选题；空库请先去「选题排期」新建。</Empty>}</>;
}
