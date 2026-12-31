import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { WorkRequest, WorkspaceSnapshot } from '../../../packages/schema/src/index';
import { parseWorkspaceSnapshot, readSnapshotPages } from '../../../packages/schema/src/guards';
import { dispatch } from './api';
import { WorkspaceContext, type EditorBodies } from './workspace';
import './styles.css';
const pages = {
  radar: lazy(() => import('./pages/Radar')),
  topics: lazy(() => import('./pages/Topics')),
  hooks: lazy(() => import('./pages/HookLab')),
  editor: lazy(() => import('./pages/Editor')),
  publisher: lazy(() => import('./pages/Publisher')),
  warroom: lazy(() => import('./pages/Warroom')),
  settings: lazy(() => import('./pages/Settings'))
};
type Page = keyof typeof pages;
const navigation: [Page, string, string][] = [['radar', '发现雷达', 'M4 12a8 8 0 1 0 8-8v8l6-6M12 8a4 4 0 1 0 4 4'], ['topics', '选题排期', 'M4 5h16v15H4zM4 10h16M9 10v10M15 10v10'], ['hooks', '开场与封面', 'M4 4h16v16H4zM8 8h8M8 12h5M8 16h8'], ['editor', '删废话精修', 'm5 16 11-11 3 3L8 19H5zM4 22h16'], ['publisher', '填表与终审', 'M5 4h14v17H5zM8 9h8M8 13h8m-8 4 2 2 5-5'], ['warroom', '数据复盘', 'M4 4v16h17M8 16v-5m5 5V6m5 10v-8'], ['settings', '工作台设置', 'M4 7h16M4 17h16M8 4v6m8 4v6']];
function initialPage(): Page {
  const hash = location.hash.slice(1);
  return navigation.find(([id]) => id === hash)?.[0] ?? 'radar';
}
function App() {
  const [page, setPage] = useState<Page>(initialPage);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedId, select] = useState('');
  const [editorBodies, setEditorBodies] = useState<EditorBodies>(() => new Map());
  const hasDraft = editorBodies.size > 0;
  useEffect(() => {
    if (!snapshot || !('__TAURI_INTERNALS__' in window)) return;
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('workspace_ready', { dirty: hasDraft }))
      .catch(() => setError('窗口标题未能同步，请以正文保存提示为准。'));
  }, [snapshot, hasDraft]);
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDraft]);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    const next = '__TAURI_INTERNALS__' in window
      ? await readSnapshotPages(data => dispatch({ action: 'snapshot_page', data }))
      : parseWorkspaceSnapshot(await dispatch({ action: 'snapshot' }));
    if (generation.current === version) setSnapshot(next);
  }, []);
  async function load() {
    setLoading(true);
    setError('');
    try {
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取本地数据');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    const change = () => {
      if (location.hash !== '#main') setPage(initialPage());
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  async function act(request: WorkRequest) {
    let result: unknown;
    try {
      result = await dispatch(request);
    } catch (error) {
      try {
        await refresh();
      } catch {/* 保留原始操作错误；用户可手动重新载入。 */}
      throw error;
    }
    try {
      await refresh();
    } catch {
      throw new Error('操作已返回，但刷新数据失败。请点击右上角重新载入，核对结果后再操作，避免重复保存。');
    }
    return result;
  }
  function navigate(target: string) {
    const match = navigation.find(([id]) => id === target);
    if (match) {
      location.hash = target;
      setPage(match[0]);
    }
  }
  const CurrentPage = pages[page];
  return <div className="shell"><a href="#main" className="skip-link">跳到工作区</a><aside className="sidebar"><div className="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 5h20v22H6zM11 11h10M11 16h10M11 21h5" /></svg><span>创作<br /><b>工作台</b></span></div><nav aria-label="工作台">{navigation.map(([id, label, path]) => <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg><span>{label}</span></a>)}</nav><p className="sidebar-note">本地资料 · 人工终审<br />不自动点击发布</p></aside><div className="workspace"><header className="topbar"><span>普通人的内容编辑室</span><div><span className="connection">{snapshot ? '本地数据已连接' : '等待本地服务'}</span><button onClick={() => void load()} disabled={loading}>{loading ? '正在载入…' : '重新载入'}</button></div></header><main id="main" tabIndex={-1}>{error && <div className="notice danger" role="alert">{error}<p>请检查本地服务是否已启动；修复后点击「重新载入」。不会使用演示数据替代。</p></div>}{snapshot ? <WorkspaceContext value={{
          snapshot,
          editorBodies,
          setEditorBodies,
          selectedId,
          select,
          navigate,
          act
        }}><Suspense fallback={<p role="status">正在打开工作页…</p>}><CurrentPage /></Suspense></WorkspaceContext> : <section className="empty"><h1>{loading ? '正在读取本地工作台' : '连接本地资料库'}</h1><p>连接成功后，从配置赛道种子或新建选题开始。所有内容保存在本地，不自动发布。</p></section>}</main></div></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
