import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { COLORS, EMPHASIS_TOKEN_PATTERN, FONT_FALLBACK, MOTION } from './theme.ts';

export interface EmphasisTextProps {
  text: string;
  fontFamily: string;
  /** 关键 token 的颜色；不给就沿用普通文字色。 */
  emphasisColor?: string;
  /** 普通文字颜色。 */
  color?: string;
  /** 该元素出现后多少帧开始弹出强调（默认 0 = 场景起手）。 */
  delayInFrames?: number;
  /** 是否对关键 token 做放大弹出。图卡是静帧，应传 false。 */
  pop?: boolean;
}

/**
 * 把一段文字按「关键 token」切开：金额、数字、百分比与拉丁缩写单独渲染，
 * 出现时做一次短促的放大弹出（spring 有一点回弹，不做无限脉冲）。
 *
 * 只改呈现，不改内容：渲染出来的文字与 storyboard 给的原文逐字一致。
 */
export const EmphasisText: React.FC<EmphasisTextProps> = ({
  text,
  fontFamily,
  emphasisColor,
  color,
  delayInFrames = 0,
  pop = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = pop
    ? spring({
        frame: frame - delayInFrames,
        fps,
        config: { damping: 12, mass: 0.5, stiffness: 180 },
        durationInFrames: MOTION.emphasisFrames,
      })
    : 0;
  const scale = pop ? interpolate(progress, [0, 1], [1, MOTION.emphasisScale]) : 1;
  const parts = splitEmphasis(text);
  const stack = `${fontFamily}, ${FONT_FALLBACK}`;

  return (
    <>
      {parts.map((part, index) =>
        part.key ? (
          <span
            key={`${part.text}-${index}`}
            style={{
              display: 'inline-block',
              fontFamily: stack,
              color: emphasisColor ?? COLORS.price,
              fontWeight: 800,
              transform: `scale(${scale.toFixed(4)})`,
              transformOrigin: 'center bottom',
            }}
          >
            {part.text}
          </span>
        ) : (
          <span key={`${part.text}-${index}`} style={{ fontFamily: stack, color }}>
            {part.text}
          </span>
        ),
      )}
    </>
  );
};

/** 供测试与审核页引用的纯函数：切分只依赖文本，与帧无关。 */
export const splitEmphasis = (text: string): { text: string; key: boolean }[] => {
  const parts: { text: string; key: boolean }[] = [];
  let cursor = 0;
  const re = new RegExp(EMPHASIS_TOKEN_PATTERN.source, 'g');
  for (const match of text.matchAll(re)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push({ text: text.slice(cursor, start), key: false });
    parts.push({ text: match[0], key: true });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), key: false });
  return parts;
};
