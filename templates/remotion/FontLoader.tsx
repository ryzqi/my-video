import { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';

export interface FontLoaderProps {
  family: string;
  /** 相对 publicDir 的字体路径，例如 fonts/NotoSansSC-VF.ttf */
  file: string;
}

/**
 * 在渲染前把字体真正加载进浏览器；加载失败直接让渲染失败，
 * 不能用回退字体悄悄渲出一版错版式。
 */
export const FontLoader: React.FC<FontLoaderProps> = ({ family, file }) => {
  const [handle] = useState(() => delayRender(`加载中文字体 ${family}`));

  useEffect(() => {
    let cancelled = false;
    const face = new FontFace(family, `url(${staticFile(file)})`, { style: 'normal', weight: '100 900' });
    face
      .load()
      .then((loaded) => {
        if (cancelled) return;
        document.fonts.add(loaded);
        continueRender(handle);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        cancelRender(err instanceof Error ? err : new Error(`字体加载失败: ${file}`));
      });
    return () => {
      cancelled = true;
    };
  }, [family, file, handle]);

  return null;
};
