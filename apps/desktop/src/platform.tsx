import { createContext, useContext, useEffect, useState } from 'react';
import { platformFailureMessage, type PlatformRequest } from '../../../packages/schema/src/platform';
import { getPlatformData, nativeDesktop } from './api';
import { platformLabel } from './ui';

export function usePlatformController() {
  const [state, setState] = useState<Awaited<ReturnType<typeof getPlatformData>>>();
  const [busy, setBusy] = useState<PlatformRequest['action'] | null>(nativeDesktop() ? 'read' : null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!nativeDesktop()) return;
    const timer = setTimeout(() => void execute({ action: 'read' }), 0);
    return () => clearTimeout(timer);
  }, []);
  async function execute(request: PlatformRequest) {
    setBusy(request.action); setError('');
    try {
      const reply = await getPlatformData(request);
      setState(reply);
    }
    catch (e) { setError(e instanceof Error ? e.message : typeof e === 'string' ? e : '暂时无法连接平台，请稍后再试。'); }
    finally { setBusy(null); }
  }
  return { ...state, busy, error, execute };
}
export const PlatformContext = createContext<(ReturnType<typeof usePlatformController> & { collecting: boolean }) | null>(null);
export function usePlatforms() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('平台服务未加载');
  return ctx;
}
export function PlatformNotice({ syncBlocked }: { syncBlocked?: boolean }) {
  const { data, busy, error, execute } = usePlatforms();
  const pending = data?.pending;
  if (error) return <p className="notice danger" role="alert">{error} <button disabled={!!busy} onClick={() => void execute({ action: 'read' })}>重读本地记录</button></p>;
  if (busy && busy !== 'read') return <p className="notice" role="status">{busy === 'search' ? '正在搜索两端作品…' : busy === 'sync' ? '正在同步两个账号…' : '正在继续读取…'} 可切页浏览。</p>;
  if (syncBlocked) return null;
  if (pending) return <div className="notice" role="alert">请检查 ego lite 中的{platformLabel(pending.platform)}页面。完成登录或验证后继续。 <button onClick={() => void execute({ action: 'resume' })}>已完成，继续</button></div>;
  if (data && !data.closed) return <p className="notice danger" role="alert">{platformFailureMessage(data.failure)}已保留读到的记录。请检查浏览器。</p>;
  return null;
}
