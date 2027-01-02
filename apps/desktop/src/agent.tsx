import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AGENT_STAGE_LABELS } from '../../../packages/schema/src/agent';
import { getAgentState, nativeDesktop, resumeAgent } from './api';
import { usePlatforms } from './platform';
import { platforms, verificationMessage } from '../../../packages/schema/src/platform';
import './agent.css';

export function useAgentController() {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAgentState>>>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef<ReturnType<typeof getAgentState> | null>(null);
  const latest = useRef<typeof data>(undefined);
  const refresh = useCallback(() => {
    if (!inFlight.current) {
      inFlight.current = getAgentState(latest.current).then(next => {
        latest.current = next;
        setData(next); setError('');
        return next;
      }).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        throw reason;
      }).finally(() => { inFlight.current = null; });
    }
    return inFlight.current;
  }, []);
  const poll = useCallback(() => {
    if (!document.hidden) void refresh().catch(() => { /* refresh 已报告错误 */ });
  }, [refresh]);
  useEffect(() => {
    poll();
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [poll]);
  const interval = data?.active || pending ? 1500 : error || !data ? 4000 : 15000;
  useEffect(() => {
    // 后台停止轮询，切回窗口立即检查版本。
    const timer = window.setInterval(poll, interval);
    return () => clearInterval(timer);
  }, [interval, poll]);
  const active = pending || (data ? data.active : nativeDesktop());
  async function resume(finish = false) {
    if (active) return;
    setPending(true); setError('');
    try { await resumeAgent(finish); await inFlight.current; await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPending(false); }
  }
  const run = data?.workspace.run;
  const syncBlocked = data?.enabled && (run?.status === 'failed' || run?.status === 'needs_human')
    && run.steps.some(step => step.stage === 'sync' && step.status === 'blocked');
  return { data, active, error, resume, refresh, syncBlocked };
}
export const AgentContext = createContext<ReturnType<typeof useAgentController> | null>(null);
export function useAgent() {
  const context = useContext(AgentContext);
  if (!context) throw new Error('Agent 工作区尚未加载。');
  return context;
}
export function AgentProgress() {
  const { data, active, error, resume, syncBlocked } = useAgent();
  const sites = usePlatforms();
  const run = data?.workspace.run;
  const cache = sites.data;
  const syncedAfterPause = syncBlocked && run && cache?.closed && platforms.every(site => {
    const report = cache.accounts[site];
    return cache.synced?.includes(site) && report?.source === 'sync' && report.works !== null && report.capturedAt > run.updatedAt;
  });
  const syncNotice = syncBlocked && cache?.pending ? verificationMessage(cache.pending.platform)
    : syncedAfterPause ? '暂停后已单独同步抖音和小红书。点「继续任务」会重新同步并复盘。' : '';
  const trends = data?.workspace.trends;
  const monitoring = active && (trends?.status === 'collecting' || trends?.status === 'analyzing') && run?.steps.find(s => s.stage === 'trends')?.status !== 'running';
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const startedAt = monitoring ? trends?.attemptedAt : run?.startedAt;
  const elapsed = startedAt ? Math.max(0, Math.floor((clock - Date.parse(startedAt)) / 1000)) : 0;
  const blocked = !active && (run?.status === 'needs_human' || run?.status === 'failed');
  const steps = run && <ol className="agent-steps">{run.steps.map(step => <li key={step.stage} data-state={step.status} aria-current={step.status === 'running' ? 'step' : undefined}>
    <span aria-hidden="true">{step.status === 'done' ? '✓' : step.status === 'skipped' ? '—' : step.status === 'blocked' ? '!' : '·'}</span>
    {AGENT_STAGE_LABELS[step.stage]}<small>{step.status === 'done' ? '已完成' : step.status === 'skipped' ? '本轮跳过' : step.status === 'running' ? '执行中' : step.status === 'blocked' ? '待处理' : '等待'}</small>
  </li>)}</ol>;
  return <section className="agent-progress" data-active={active} data-blocked={blocked} aria-label="Agent 全流程任务">
    <div className="agent-status-line">
      <div><h2>{active ? monitoring ? 'Agent 正在监控热点' : 'Agent 正在处理今日任务' : blocked ? run.delivery?.prepublish ? '本地已交付，预发布待核对' : '任务暂停，需要你处理' : run?.status === 'completed' ? '今日任务已完成' : 'Agent 创作工作流'}</h2>
        <p role={blocked || error || data?.error ? 'alert' : 'status'}>{error || data?.error || (active ? '请勿关闭软件。可以切页查看资料，任务会在后台继续。' : syncNotice || run?.message || (nativeDesktop() ? '浏览器连接和采集 Agent 尚未启用，请在设置中核对。' : '桌面版打开后自动同步、复盘、拆解、建题，并按今日目标制作。'))}</p></div>
      {active && run && <time aria-label="任务已用时">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</time>}
      {blocked && !run?.productionStarted && !run?.productionReviewId && <button className="primary" disabled={!!sites.busy} onClick={() => void resume()}>继续任务</button>}
      {blocked && (run?.productionStarted || run?.productionReviewId) && <button onClick={() => void resume(true)}>已核对，结束本轮</button>}
    </div>
    {active && run && <p className="agent-current-task" role="status">{monitoring ? '正在更新热点并判断取证方向，请勿关闭软件。' : run.message}</p>}
    {(active || blocked) && steps}
    {run && <details><summary>执行记录{run.updatedAt && ' · ' + new Date(run.updatedAt).toLocaleString('zh-CN')}</summary>
      {!active && !blocked && steps}
      {run.steps.map(step => <p key={step.stage}><strong>{AGENT_STAGE_LABELS[step.stage]}</strong>　{step.detail || '等待前一步完成'}</p>)}
    </details>}
  </section>;
}
