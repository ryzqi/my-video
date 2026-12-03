import type { CaptionSceneView } from './types.ts';
import { captionPages } from '../../src/lib/caption-pages.ts';
import { COLORS, FONT_FALLBACK, TYPE, VIDEO } from './theme.ts';

export interface CaptionProps {
  scene: CaptionSceneView;
  localSeconds: number;
  fontFamily: string;
  accent?: string;
}

/** 逐词高亮；字幕始终位于独立的底部安全区域。 */
export const Caption: React.FC<CaptionProps> = ({ scene, localSeconds, fontFamily, accent = COLORS.accent }) => {
  const pages = captionPages(scene.tokens, VIDEO.captionChars);
  const page = pages.find((tokens, index) => {
    const start = index === 0 ? 0 : tokens[0]?.start_s;
    const end = pages[index + 1]?.[0]?.start_s ?? scene.end_s - scene.start_s;
    return start !== undefined && localSeconds >= start && localSeconds < end;
  });
  if (!page) return null;
  return (
    <div data-video-caption style={{ position: 'absolute', left: VIDEO.safeLeft, right: VIDEO.safeRight, bottom: VIDEO.safeBottom, height: VIDEO.captionHeight, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4 }}>
      <div style={{ maxWidth: '100%', background: 'rgba(8,12,18,.9)', borderRadius: 16, padding: '12px 22px', fontFamily: `${fontFamily}, ${FONT_FALLBACK}`, fontSize: TYPE.captionVideo, lineHeight: 1.25, color: '#ffffff', textAlign: 'center', fontWeight: 600, textShadow: '0 2px 8px #000' }}>
        {page.map((token, index) => {
          const active = localSeconds >= token.start_s && localSeconds < token.end_s;
          let color = localSeconds >= token.end_s ? '#fff' : '#b8c1ce';
          if (active) color = accent;
          return <span key={index} style={{ color, fontWeight: active ? 800 : 600 }}>{token.text}</span>;
        })}
      </div>
    </div>
  );
};

/** 保留低干扰的合成提示，避免挡住产品界面。 */
export const DisclosureBadge: React.FC<{ text: string; fontFamily: string }> = ({ text, fontFamily }) => (
  <div style={{ position: 'absolute', bottom: VIDEO.safeBottom + VIDEO.captionHeight + 4, left: VIDEO.safeLeft, fontFamily: `${fontFamily}, ${FONT_FALLBACK}`, fontSize: 24, color: '#b8c1ce', background: 'rgba(8,12,18,.84)', borderRadius: 8, padding: '4px 12px', zIndex: 5 }}>{text}</div>
);
