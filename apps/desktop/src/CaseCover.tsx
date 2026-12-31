import { useEffect, useState } from 'react';
import { caseCoverUrl } from './api';
export function CaseCover({
  caseId,
  frame,
  title
}: {
  caseId: string;
  frame?: number;
  title: string;
}) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setUrl('');
    setError('');
    setLoaded(false);
    void caseCoverUrl(caseId, frame).then(value => {
      if (!cancelled) setUrl(value);
    }).catch(() => {
      if (!cancelled) setError('无法读取案例图片，请检查文件与媒体服务。');
    });
    return () => {
      cancelled = true;
    };
  }, [caseId, frame]);
  return <div className="case-cover">{url && !error && <img src={url} alt={frame === undefined ? `已入库原作封面：${title}` : `${title} · 首帧 ${frame + 1}`} loading="lazy" onLoad={() => setLoaded(true)} onError={() => setError('案例图片不可用，请检查本地文件或重新巡检。')} />}<span className="cover-state" role="status">{error || (!loaded ? '正在读取案例图片…' : '')}</span></div>;
}
