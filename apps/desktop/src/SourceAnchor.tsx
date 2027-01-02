import { useState } from 'react';
import { nativeDesktop, openSource } from './api';
export function SourceAnchor({ url, children }: { url: string; children: React.ReactNode }) {
  const [error, setError] = useState(false);
  return <><a href={url} target="_blank" rel="noreferrer noopener" onClick={event => {
    if (!nativeDesktop()) return;
    event.preventDefault(); void openSource(url).catch(() => setError(true));
  }}>{children}</a>{error && <small role="alert">无法打开，请复制原作地址：{url}</small>}</>;
}
