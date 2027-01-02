import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { WorkRequest } from '../../../packages/schema/src/index';
import { parseStudio } from '../../../packages/schema/src/guards';
import { dispatch, nativeDesktop } from './api';
import { WorkspaceContext } from './workspace';
import { AgentContext, AgentProgress, useAgentController } from './agent';
import { PlatformContext, PlatformNotice, usePlatformController } from './platform';
import './styles.css';

const Studio = lazy(() => import('./pages/Studio'));
const Review = lazy(() => import('./pages/Review'));
const Settings = lazy(() => import('./pages/Settings'));
const navigation = [
  { id: 'studio', label: '创作中心', path: 'M3 7q0-3 3-3h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3zM10 8l6 4-6 4z' },
  { id: 'review', label: '数据复盘', path: 'M4 4v16h17M8 16v-5m5 5V6m5 10v-8' },
  { id: 'settings', label: '工作台设置', path: 'M4 7h16M4 17h16M8 4v6m8 4v6' },
] as const;
type Page = typeof navigation[number]['id'];
function initialPage(): Page { return navigation.find(p => p.id === location.hash.slice(1))?.id ?? 'studio'; }
function App() {
  const [page, setPage] = useState<Page>(initialPage);
  const [library, setLibrary] = useState<ReturnType<typeof parseStudio> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [producing, setProducing] = useState(false);
  const agent = useAgentController();
  const platforms = usePlatformController();
  const busy = agent.active || producing || !!platforms.busy;
  const generation = useRef(0);
  const load = useCallback(async () => {
    const version = ++generation.current;
    setLoading(true); setError('');
    try {
      const data = parseStudio(await dispatch({ action: 'studio' }));
      if (version === generation.current) setLibrary(data);
    } catch (reason) { if (version === generation.current) setError(reason instanceof Error ? reason.message : '无法读取本地资料。'); }
    finally { if (version === generation.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); generation.current++; };
  }, [load]);
  useEffect(() => {
    const change = () => { if (!producing && location.hash !== '#main') setPage(initialPage()); };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, [producing]);
  const lastActive = useRef(false);
  useEffect(() => {
    // 首次等待状态不代表执行过任务。只在确认任务结束时刷新资料。
    if (lastActive.current && !agent.active) { void load(); void platforms.execute({ action: 'read' }); }
    lastActive.current = agent.active && !!agent.data;
  }, [agent.active, agent.data, load]);
  function reload() {
    void load();
    void agent.refresh().catch(() => setError('Agent 状态暂时无法刷新。'));
    if (nativeDesktop() && !agent.active && !platforms.busy) void platforms.execute({ action: 'read' });
  }
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  useEffect(() => {
    if (!library || !nativeDesktop()) return;
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('workspace_ready', { active: busy }))
      .catch(() => setError('窗口标题未能同步，请以任务进度为准。'));
  }, [!!library, busy]);
  async function act(request: WorkRequest) {
    if (busy) throw new Error('Agent 正在执行任务，请等待完成。');
    const result = await dispatch(request); await load(); return result;
  }
  return <AgentContext value={agent}><PlatformContext value={{ ...platforms, collecting: agent.active }}><div className="shell">
    <a href="#main" className="skip-link">跳到工作区</a>
    <aside className="sidebar"><div className="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 10v12m5-17v22m5-17v12m5-9v6" /></svg><span>创作工作台</span></div>
      <nav aria-label="工作台" inert={producing}>{navigation.map(item => <a key={item.id} href={'#' + item.id} aria-current={page === item.id ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={item.path} /></svg><span>{item.label}</span></a>)}</nav>
      <p className="sidebar-note">Agent 打理日常创作<br />核对后由你发布</p></aside>
    <div className="workspace"><header className="topbar"><span>{new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date())}</span>
      <div><span className="connection" data-ready={!!library}>{agent.active ? 'Agent 执行中，请勿关闭' : library ? '本地数据已连接' : '等待本地服务'}</span><button disabled={loading} onClick={reload}>{loading ? '正在载入…' : '重新载入'}</button></div></header>
      <main id="main" tabIndex={-1}>{!library && page !== 'review' && <AgentProgress />}{!agent.active && <PlatformNotice syncBlocked={agent.syncBlocked} />}
        {error && <div className="notice danger" role="alert">{error}</div>}
        <Suspense fallback={<p role="status">正在打开工作页…</p>}>
          {page === 'studio' && library ? <Studio library={library} refresh={load} producing={producing} setProducing={setProducing} /> : page === 'review' ? <Review /> : page === 'settings' && library ? <WorkspaceContext value={{ settings: library.settings, act }}><Settings /></WorkspaceContext> : <section className="empty"><h1>正在读取本地工作台</h1></section>}
        </Suspense>
      </main></div>
  </div></PlatformContext></AgentContext>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
