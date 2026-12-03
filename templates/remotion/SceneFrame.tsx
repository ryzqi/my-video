import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { EmphasisText } from './Emphasis';
import {
  FONT_FALLBACK,
  MOTION,
  TYPE,
  VIDEO,
  mixColor,
  sceneBackground,
  scenePalette,
  type ScenePalette,
} from './theme';
import type { AssetView, StoryboardDisplay, StoryboardSceneView } from './types';

/**
 * 分镜只描述「讲什么」，这一层决定「怎么讲」。
 *
 * 每个模板有自己的构图与动效，分镜不填自由参数；这样既能在没有自由参数的情况下
 * 保持确定性，也能避免每条片都长成同一张深色幻灯片。
 */

const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const progress = (frame: number, start: number, duration: number): number =>
  Math.min(1, Math.max(0, (frame - start) / Math.max(1, duration)));

const easeOut = (value: number): number => 1 - Math.pow(1 - value, 3);

const charCount = (text: string): number => [...text].length;

/** 标题按字数缩字号，避免中文标题在 1080 宽上折成难看的孤字。 */
const headlineSize = (text: string, base: number): number => {
  const length = charCount(text);
  const factor = length <= 6 ? 1 : length <= 9 ? 0.93 : length <= 12 ? 0.82 : 0.72;
  return Math.round(base * factor);
};

type EntranceMode = 'rise' | 'slide' | 'settle' | 'none';

const entranceFor = (template: string, sceneIndex: number): EntranceMode => {
  // 第一场直接完整出现：钩子首帧必须先让人看懂，不能先空半秒再揭示。
  if (sceneIndex === 0) return 'none';
  switch (template) {
    case 'hook':
      return 'rise';
    case 'statement':
      return 'settle';
    case 'stat':
    case 'screenshot-grid':
    case 'title-cards':
      return 'settle';
    case 'steps':
      return 'slide';
    case 'terminal':
    case 'screenshot-focus':
      return 'none';
    case 'cta':
      return 'rise';
    default:
      return sceneIndex % 3 === 0 ? 'rise' : sceneIndex % 3 === 1 ? 'slide' : 'settle';
  }
};

const useEntrance = (mode: EntranceMode): CSSProperties => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (mode === 'none') return { opacity: 1 };
  const value = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 120, mass: 0.7 },
    durationInFrames: MOTION.enterFrames,
  });
  if (mode === 'slide') {
    return {
      opacity: Math.min(1, value * 1.3),
      transform: `translateX(${interpolate(value, [0, 1], [-MOTION.enterTranslateX, 0])}px)`,
    };
  }
  if (mode === 'settle') {
    return {
      opacity: Math.min(1, value * 1.3),
      transform: `scale(${interpolate(value, [0, 1], [MOTION.enterScaleFrom, 1])})`,
    };
  }
  return {
    opacity: Math.min(1, value * 1.3),
    transform: `translateY(${interpolate(value, [0, 1], [MOTION.enterTranslateY, 0])}px)`,
  };
};

const useCamera = (template: string, enabled = true): CSSProperties => {
  const frame = useCurrentFrame();
  if (!enabled) return {};
  const t = easeOut(progress(frame, 0, MOTION.cameraFrames));
  const from =
    template === 'hook'
      ? 1.035
      : template === 'statement'
        ? 1.02
        : template === 'stat'
          ? 1.015
          : template === 'screenshot-focus'
            ? MOTION.cameraOutScale
            : 1;
  const to = template === 'screenshot-focus' ? 1 : MOTION.driftScale;
  const scale = interpolate(t, [0, 1], [from, to]);
  const panX = template === 'statement' ? interpolate(t, [0, 1], [-10, 10]) : 0;
  return { transform: `translateX(${panX}px) scale(${scale})` };
};

const SceneBackground = ({
  template,
  palette,
  isCard,
}: {
  template: string;
  palette: ScenePalette;
  isCard: boolean;
}) => {
  const frame = useCurrentFrame();
  const drift = progress(frame, 0, 160);
  const glowX = 22 + drift * 12;
  const glowY = 18 + drift * 8;
  const ringOpacity = palette.isLight ? 0.14 : 0.16;

  return (
    <>
      <AbsoluteFill style={{ background: sceneBackground(template, palette) }} />
      <AbsoluteFill
        style={{
          background: `radial-gradient(${isCard ? 880 : 1100}px 760px at ${glowX}% ${glowY}%, ${mixColor(
            palette.accent,
            palette.bg,
            0.55,
          )}66 0%, transparent 64%)`,
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(760px 620px at 86% 92%, ${
            palette.isLight ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.045)'
          } 0%, transparent 62%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${palette.grid} 1px, transparent 1px), linear-gradient(90deg, ${palette.grid} 1px, transparent 1px)`,
          backgroundSize: isCard ? '64px 64px' : '72px 72px',
          opacity: palette.isLight ? 0.85 : 0.7,
          WebkitMaskImage: 'radial-gradient(ellipse 90% 70% at 50% 40%, #000 20%, transparent 78%)',
          maskImage: 'radial-gradient(ellipse 90% 70% at 50% 40%, #000 20%, transparent 78%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: isCard ? 860 : 1180,
          height: isCard ? 860 : 1180,
          right: isCard ? -360 : -430,
          top: isCard ? 280 : 430,
          borderRadius: '50%',
          border: `2px dashed ${palette.accent}`,
          opacity: ringOpacity,
          transform: `rotate(${frame * 0.12}deg)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: isCard ? 430 : 560,
          height: isCard ? 430 : 560,
          right: isCard ? -80 : -120,
          top: isCard ? 480 : 700,
          borderRadius: '50%',
          border: `1px solid ${palette.accent}`,
          opacity: ringOpacity * 0.8,
        }}
      />
    </>
  );
};

const Wipe = ({ template, palette }: { template: string; palette: ScenePalette }) => {
  const frame = useCurrentFrame();
  if (!['statement', 'cta', 'hook'].includes(template)) return null;
  if (frame > MOTION.wipeFrames + 2) return null;
  const x = interpolate(frame, [0, MOTION.wipeFrames], [-MOTION.wipeWidth, 1180], CLAMP);
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          top: -120,
          bottom: -120,
          width: MOTION.wipeWidth,
          background: palette.isLight ? '#ffffff' : palette.accent,
          opacity: palette.isLight ? 0.45 : 0.22,
          transform: `translateX(${x}px) skewX(-14deg)`,
        }}
      />
    </div>
  );
};

const Label = ({
  children,
  palette,
  tone = 'accent',
}: {
  children: ReactNode;
  palette: ScenePalette;
  tone?: 'accent' | 'quiet';
}) => {
  const color = tone === 'accent' ? palette.accent : palette.textDim;
  return (
    <div
      style={{
        alignSelf: 'flex-start',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 20px',
        borderRadius: 999,
        border: `1px solid ${color}`,
        background: palette.isLight ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.04)',
        color,
        fontSize: TYPE.labelPx,
        fontWeight: 700,
        letterSpacing: '0.04em',
        lineHeight: 1,
      }}
    >
      <span style={{ width: 10, height: 10, borderRadius: '50%', background: color }} />
      {children}
    </div>
  );
};

const Headline = ({
  text,
  size,
  color,
  palette,
  weight = 900,
  lineHeight = 1.04,
  letterSpacing = '-0.03em',
  maxWidth,
}: {
  text: string;
  size: number;
  color?: string;
  palette: ScenePalette;
  weight?: number;
  lineHeight?: number;
  letterSpacing?: string;
  maxWidth?: number;
}) => (
  <div
    style={{
      fontSize: size,
      lineHeight,
      fontWeight: weight,
      letterSpacing,
      color: color ?? palette.text,
      maxWidth,
      textWrap: 'balance',
    }}
  >
    <EmphasisText text={text} fontFamily={FONT_FALLBACK} emphasisColor={palette.accent} color={color ?? palette.text} />
  </div>
);

const Body = ({
  lines,
  palette,
  size,
}: {
  lines: string[];
  palette: ScenePalette;
  size: number;
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
    {lines.map((line, index) => (
      <div
        key={`${index}-${line}`}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 18,
          fontSize: size,
          lineHeight: 1.34,
          color: palette.textDim,
          fontWeight: 500,
        }}
      >
        <span
          style={{
            flex: '0 0 auto',
            width: 10,
            height: 10,
            marginTop: Math.round(size * 0.46),
            borderRadius: 2,
            background: index === 0 ? palette.accent : palette.border,
          }}
        />
        <span>{line}</span>
      </div>
    ))}
  </div>
);

const SourceLine = ({ text, palette, size }: { text: string; palette: ScenePalette; size: number }) => (
  <div
    style={{
      marginTop: 10,
      paddingTop: 18,
      borderTop: `1px solid ${palette.border}`,
      display: 'flex',
      alignItems: 'center',
      gap: 14,
      fontSize: size,
      color: palette.textDim,
      lineHeight: 1.3,
    }}
  >
    <span style={{ width: 26, height: 2, background: palette.accent, flex: '0 0 auto' }} />
    <span>{text}</span>
  </div>
);

const Img = ({
  asset,
  maxHeight,
  palette,
  rounded = 20,
  contain = true,
  style,
}: {
  asset: AssetView;
  maxHeight: number;
  palette: ScenePalette;
  rounded?: number;
  contain?: boolean;
  style?: CSSProperties;
}) => {
  const frame = useCurrentFrame();
  const scale = interpolate(progress(frame, 0, 24), [0, 1], [0.97, 1]);
  return (
    <div
      style={{
        width: '100%',
        borderRadius: rounded,
        overflow: 'hidden',
        border: `1px solid ${palette.border}`,
        background: palette.isLight ? '#ffffff' : '#0a0e14',
        boxShadow: '0 30px 80px rgba(0,0,0,0.35)',
        ...style,
      }}
    >
      <img
        src={staticFile(asset.file)}
        alt=""
        style={{
          width: '100%',
          maxHeight,
          objectFit: contain ? 'contain' : 'cover',
          objectPosition: 'top center',
          display: 'block',
          transform: `scale(${scale})`,
        }}
      />
    </div>
  );
};

const TiltedShot = ({
  asset,
  width,
  rotate,
  top,
  left,
  height,
}: {
  asset: AssetView;
  width: number;
  rotate: number;
  top: number;
  left: number;
  height: number;
}) => {
  const frame = useCurrentFrame();
  const float = interpolate(progress(frame, 0, 150), [0, 1], [0, -14]);
  return (
    <div
      style={{
        position: 'absolute',
        top: top + float,
        left,
        width,
        borderRadius: 18,
        overflow: 'hidden',
        border: '1px solid rgba(255,255,255,0.2)',
        background: '#0a0e14',
        boxShadow: '0 30px 90px rgba(0,0,0,0.45)',
        transform: `rotate(${rotate}deg)`,
      }}
    >
      <img
        src={staticFile(asset.file)}
        alt=""
        style={{ width: '100%', height, objectFit: 'cover', objectPosition: 'top center', display: 'block' }}
      />
      <div
        style={{
          position: 'absolute',
          left: 14,
          bottom: 12,
          padding: '4px 10px',
          borderRadius: 6,
          background: 'rgba(6,10,16,0.7)',
          color: '#c9d4e2',
          fontSize: 20,
        }}
      >
        官方界面
      </div>
    </div>
  );
};

const AbstractRings = ({ palette, isCard }: { palette: ScenePalette; isCard: boolean }) => {
  const frame = useCurrentFrame();
  const size = isCard ? 500 : 640;
  return (
    <div style={{ position: 'absolute', right: isCard ? -120 : -150, bottom: isCard ? -80 : -40, width: size, height: size }}>
      {[0, 1, 2].map((index) => {
        const pulse = 1 + Math.sin((frame + index * 12) / 22) * 0.012;
        return (
          <div
            key={index}
            style={{
              position: 'absolute',
              inset: index * 52,
              borderRadius: '50%',
              border: `${3 - index * 0.6}px solid ${palette.accent}`,
              opacity: 0.32 - index * 0.07,
              transform: `scale(${pulse})`,
            }}
          />
        );
      })}
      <div
        style={{
          position: 'absolute',
          width: 26,
          height: 26,
          borderRadius: '50%',
          background: palette.accent,
          left: '50%',
          top: '50%',
          transform: 'translate(-50%,-50%)',
          boxShadow: `0 0 60px ${palette.accent}`,
        }}
      />
    </div>
  );
};

const countText = (text: string, frame: number, animate: boolean): string => {
  if (!animate) return text;
  const match = text.match(/^([^\d]*)(\d[\d,]*)(.*)$/);
  if (!match) return text;
  const [, prefix, raw, suffix] = match;
  const target = Number(raw.replace(/,/g, ''));
  const t = easeOut(progress(frame, 2, MOTION.countFrames));
  const value = Math.round(target * t);
  const formatted = raw.includes(',') ? value.toLocaleString('en-US') : String(value);
  return `${prefix}${formatted}${suffix}`;
};

interface LayoutProps {
  scene: StoryboardSceneView;
  display: StoryboardDisplay;
  assets: AssetView[];
  palette: ScenePalette;
  sceneIndex: number;
  isCard: boolean;
  scale: number;
}

const Layout = ({ scene, display, assets, palette, sceneIndex, isCard, scale }: LayoutProps) => {
  const frame = useCurrentFrame();
  const first = assets[0];
  const headline = display.headline ?? '';
  const subtitle = display.subtitle ?? '';
  const body = display.body_lines ?? [];
  const sourceLine = display.source_line ?? '';
  const baseHeadline = headlineSize(headline, TYPE.headlineVideo * scale);
  const baseBody = Math.round(TYPE.bodyVideo * scale);
  const gap = isCard ? 24 : 34;

  switch (scene.template) {
    case 'hook': {
      const hero = headlineSize(headline, TYPE.headlineHero * scale);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap, minHeight: isCard ? 900 : 0, justifyContent: 'center' }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={hero} palette={palette} lineHeight={1.0} letterSpacing="-0.04em" maxWidth={isCard ? 820 : 900} />
          {subtitle ? (
            <div style={{ fontSize: Math.round(56 * scale), lineHeight: 1.3, fontWeight: 650, color: palette.text, opacity: 0.92, maxWidth: 840 }}>
              {subtitle}
            </div>
          ) : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginTop: 4 }}>
            <div style={{ height: 8, width: 150, borderRadius: 4, background: palette.accent }} />
            <div style={{ fontSize: Math.round(30 * scale), color: palette.textDim, letterSpacing: '0.14em', fontWeight: 600 }}>
              {String(sceneIndex + 1).padStart(2, '0')} / 本片
            </div>
          </div>
          {first ? <TiltedShot asset={first} width={isCard ? 560 : 640} rotate={-4} top={isCard ? 700 : 1100} left={isCard ? 250 : 250} height={isCard ? 300 : 360} /> : <AbstractRings palette={palette} isCard={isCard} />}
        </div>
      );
    }

    case 'statement': {
      const size = headlineSize(headline, TYPE.headlineStatement * scale);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 28 : 38, justifyContent: 'center', minHeight: isCard ? 880 : 0 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={size} palette={palette} lineHeight={0.98} letterSpacing="-0.045em" maxWidth={isCard ? 850 : 920} />
          {subtitle ? (
            <div style={{ fontSize: Math.round(54 * scale), lineHeight: 1.32, color: palette.text, opacity: 0.78, fontWeight: 550, maxWidth: 820 }}>
              {subtitle}
            </div>
          ) : null}
          {body.length ? <Body lines={body} palette={palette} size={baseBody} /> : null}
          <div style={{ height: 10, width: 220, background: palette.accent, borderRadius: 5 }} />
        </div>
      );
    }

    case 'stat': {
      const stat = countText(display.stat_value ?? '', frame, !isCard);
      const statSize = headlineSize(stat, TYPE.statVideo * scale);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 24 : 32, justifyContent: 'center', minHeight: isCard ? 880 : 0 }}>
          {headline ? <Label palette={palette} tone="quiet">{headline}</Label> : null}
          <div
            style={{
              fontSize: statSize,
              fontWeight: 950,
              lineHeight: 0.92,
              letterSpacing: '-0.055em',
              color: palette.accent,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {stat}
          </div>
          {display.stat_label ? (
            <div style={{ fontSize: Math.round(66 * scale), fontWeight: 750, lineHeight: 1.16, color: palette.text }}>
              {display.stat_label}
            </div>
          ) : null}
          {display.stat_note ? (
            <div style={{ fontSize: Math.round(42 * scale), lineHeight: 1.34, color: palette.textDim, fontWeight: 500 }}>{display.stat_note}</div>
          ) : null}
          {body.length ? <Body lines={body} palette={palette} size={baseBody} /> : null}
        </div>
      );
    }

    case 'steps': {
      const steps = display.steps ?? [];
      const stepSize = Math.round(52 * scale);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 24 : 32 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={headlineSize(headline, 92 * scale)} palette={palette} />
          {subtitle ? <div style={{ fontSize: Math.round(42 * scale), color: palette.textDim, lineHeight: 1.3 }}>{subtitle}</div> : null}
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: isCard ? 26 : 34, marginTop: 16 }}>
            <div
              style={{
                position: 'absolute',
                left: 32,
                top: 12,
                bottom: 12,
                width: 2,
                background: palette.border,
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: 32,
                top: 12,
                width: 2,
                height: isCard ? '100%' : `${Math.min(1, progress(frame, 8, 34)) * 100}%`,
                background: palette.accent,
              }}
            />
            {steps.map((step, index) => {
              const p = isCard ? 1 : easeOut(progress(frame, 8 + index * 5, 16));
              return (
                <div
                  key={`${index}-${step}`}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 24,
                    opacity: p,
                    transform: `translateY(${(1 - p) * 22}px)`,
                  }}
                >
                  <div
                    style={{
                      flex: '0 0 auto',
                      width: 64,
                      height: 64,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: index === 0 ? palette.accent : palette.card,
                      color: index === 0 ? (palette.isLight ? '#ffffff' : '#06101a') : palette.text,
                      border: `2px solid ${index === 0 ? palette.accent : palette.border}`,
                      fontSize: 32,
                      fontWeight: 800,
                      zIndex: 1,
                    }}
                  >
                    {index + 1}
                  </div>
                  <div style={{ fontSize: stepSize, fontWeight: 650, lineHeight: 1.24, color: palette.text }}>{step}</div>
                </div>
              );
            })}
          </div>
          {body.length ? <Body lines={body} palette={palette} size={Math.round(40 * scale)} /> : null}
          {sourceLine ? <SourceLine text={sourceLine} palette={palette} size={Math.round(TYPE.labelPx * scale)} /> : null}
        </div>
      );
    }

    case 'screenshot-focus': {
      if (!first) {
        return <Headline text={headline || '缺少截图'} size={baseHeadline} palette={palette} />;
      }
      if (isCard) {
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
            <Headline text={headline} size={headlineSize(headline, 82 * scale)} palette={palette} />
            <Img asset={first} maxHeight={780} palette={palette} contain />
            {body.length ? <Body lines={body} palette={palette} size={Math.round(40 * scale)} /> : null}
          </div>
        );
      }
      const pan = progress(frame, 30, 120);
      const scrollTravel = scene.scroll === 'up' ? -220 * (1 - pan) : scene.scroll === 'none' ? 0 : -220 * pan;
      const zoom = interpolate(pan, [0, 1], [1.03, 1.075]);
      const shot = staticFile(first.file);
      return (
        <div style={{ position: 'absolute', inset: 0 }}>
          <div style={{ position: 'absolute', inset: '300px 168px 590px 64px', overflow: 'hidden', background: '#05080c' }}>
            {/* 宽图不再用 cover 硬裁两侧：模糊底填满画面，主图按宽度完整显示并上下平移。 */}
            <div
              style={{
                position: 'absolute',
                inset: -40,
                backgroundImage: `url(${shot})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: 'blur(30px) brightness(0.38) saturate(0.9)',
                transform: `scale(${1.08 + pan * 0.03})`,
              }}
            />
            <img
              src={shot}
              alt=""
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: '100%',
                height: 'auto',
                transform: `translateY(${scrollTravel}px) scale(${zoom})`,
                transformOrigin: '50% 18%',
                maskImage: 'linear-gradient(180deg, #000 0%, #000 78%, rgba(0,0,0,0.75) 88%, transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(180deg, #000 0%, #000 78%, rgba(0,0,0,0.75) 88%, transparent 100%)',
              }}
            />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'linear-gradient(180deg, rgba(4,8,12,0.55) 0%, rgba(4,8,12,0.04) 16%, rgba(4,8,12,0.08) 40%, rgba(5,8,12,0.86) 66%, #05080c 78%, #05080c 100%)',
              }}
            />
            <div style={{ position: 'absolute', left: 64, right: 64, bottom: 56, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 26, letterSpacing: '0.14em', color: 'rgba(255,255,255,0.58)', fontWeight: 600 }}>官方界面 · 真实截图</div>
              <Headline text={headline} size={headlineSize(headline, 78)} color="#ffffff" palette={palette} letterSpacing="-0.03em" />
              {body[0] ? (
                <div style={{ fontSize: 42, lineHeight: 1.3, color: 'rgba(255,255,255,0.86)', fontWeight: 500, textShadow: '0 2px 12px rgba(0,0,0,0.55)' }}>
                  {body[0]}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    case 'screenshot-grid': {
      const shots = assets.slice(0, 3);
      if (!shots.length) {
        return <Headline text={headline || '缺少截图'} size={baseHeadline} palette={palette} />;
      }
      return (
        <div style={{ position: 'relative', minHeight: isCard ? 940 : 0, height: isCard ? undefined : '100%', display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {display.badge ? <Label palette={palette} tone="quiet">{display.badge}</Label> : null}
              <Headline text={headline} size={headlineSize(headline, 82 * scale)} palette={palette} />
            </div>
            <div style={{ fontSize: 28, color: palette.textDim, letterSpacing: '0.14em', whiteSpace: 'nowrap' }}>官方界面</div>
          </div>
          <div style={{ position: 'relative', flex: 1, minHeight: isCard ? 640 : 0 }}>
            {shots.map((shot, index) => {
              const layouts =
                shots.length === 2
                  ? [
                      { width: '76%', left: '0%', top: '2%', rotate: -3, z: 3 },
                      { width: '64%', left: '34%', top: '40%', rotate: 2.5, z: 2 },
                    ]
                  : [
                      { width: '72%', left: '0%', top: '4%', rotate: -3, z: 3 },
                      { width: '62%', left: '34%', top: '30%', rotate: 2.5, z: 2 },
                      { width: '48%', left: '10%', top: '62%', rotate: -1.5, z: 1 },
                    ];
              const layout = layouts[index];
              const float = Math.sin(frame / 34 + index) * 6;
              return (
                <div
                  key={shot.asset_id}
                  style={{
                    position: 'absolute',
                    width: layout.width,
                    left: layout.left,
                    top: `calc(${layout.top} + ${float}px)`,
                    zIndex: layout.z,
                    borderRadius: 18,
                    overflow: 'hidden',
                    border: '1px solid rgba(255,255,255,0.18)',
                    boxShadow: '0 26px 70px rgba(0,0,0,0.45)',
                    background: '#0a0e14',
                    transform: `rotate(${layout.rotate}deg)`,
                  }}
                >
                  <img
                    src={staticFile(shot.file)}
                    alt=""
                    style={{ width: '100%', height: isCard ? 300 : 380, objectFit: 'cover', objectPosition: 'top center', display: 'block' }}
                  />
                </div>
              );
            })}
          </div>
          {body.length ? <Body lines={body} palette={palette} size={Math.round(38 * scale)} /> : null}
        </div>
      );
    }

    case 'terminal': {
      const lines = display.code_lines ?? [];
      const total = lines.reduce((sum, line) => sum + charCount(line), 0);
      const revealed = isCard ? total : Math.floor(easeOut(progress(frame, 4, MOTION.typeFrames)) * total);
      let used = 0;
      const visible = lines.map((line) => {
        const length = charCount(line);
        const slice = Math.max(0, Math.min(length, revealed - used));
        used += length;
        return [...line].slice(0, slice).join('');
      });
      const done = revealed >= total;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={headlineSize(headline, 88 * scale)} palette={palette} />
          <div
            style={{
              borderRadius: 22,
              overflow: 'hidden',
              border: `1px solid ${palette.border}`,
              background: '#05080b',
              boxShadow: '0 30px 80px rgba(0,0,0,0.45)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 24px', background: 'rgba(255,255,255,0.06)' }}>
              {['#ff5f57', '#febc2e', '#28c840'].map((color) => (
                <span key={color} style={{ width: 14, height: 14, borderRadius: '50%', background: color }} />
              ))}
              <span style={{ marginLeft: 12, fontFamily: MONO, fontSize: 24, color: '#8b949e' }}>{display.badge ?? '终端'}</span>
            </div>
            <div style={{ padding: isCard ? '32px 30px' : '38px 34px', minHeight: isCard ? 260 : 300, display: 'flex', flexDirection: 'column', gap: 18 }}>
              {visible.map((line, index) => (
                <div key={index} style={{ display: 'flex', gap: 14, fontFamily: MONO, fontSize: Math.round(34 * scale), lineHeight: 1.4, color: '#d9e2ec' }}>
                  <span style={{ color: palette.accent, flex: '0 0 auto' }}>›</span>
                  <span style={{ wordBreak: 'break-all' }}>{line}</span>
                </div>
              ))}
              <span
                style={{
                  width: 14,
                  height: Math.round(34 * scale),
                  background: done || frame % 20 < 10 ? palette.accent : 'transparent',
                  display: 'inline-block',
                  marginLeft: 32,
                }}
              />
            </div>
          </div>
          {body.length ? <Body lines={body} palette={palette} size={Math.round(40 * scale)} /> : null}
          {sourceLine ? <SourceLine text={sourceLine} palette={palette} size={Math.round(TYPE.labelPx * scale)} /> : null}
        </div>
      );
    }

    case 'cta': {
      const size = headlineSize(headline, TYPE.headlineHero * scale);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 26 : 36, justifyContent: 'center', minHeight: isCard ? 900 : 0 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={size} palette={palette} lineHeight={1.0} letterSpacing="-0.045em" />
          {subtitle ? <div style={{ fontSize: Math.round(54 * scale), fontWeight: 650, lineHeight: 1.3, color: palette.text }}>{subtitle}</div> : null}
          {body.length ? <Body lines={body} palette={palette} size={Math.round(44 * scale)} /> : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginTop: 10 }}>
            <svg width={isCard ? 74 : 88} height={isCard ? 74 : 88} viewBox="0 0 88 88" fill="none">
              <circle cx="44" cy="44" r="42" stroke={palette.accent} strokeWidth="2" />
              <path d="M30 44H58M48 34L58 44L48 54" stroke={palette.accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {sourceLine ? <div style={{ fontSize: Math.round(34 * scale), lineHeight: 1.3, color: palette.textDim, fontWeight: 550 }}>{sourceLine}</div> : null}
          </div>
        </div>
      );
    }

    case 'pricing-card': {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 24 : 30 }}>
          <Label palette={palette}>费用与门槛</Label>
          <Headline text={headline} size={headlineSize(headline, 84 * scale)} palette={palette} />
          <div
            style={{
              borderRadius: 24,
              border: `1px solid ${palette.accent}`,
              background: palette.isLight ? 'rgba(255,255,255,0.55)' : mixColor(palette.accent, palette.bg, 0.86),
              padding: isCard ? '28px 28px' : '34px 32px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div style={{ fontSize: Math.round(TYPE.priceVideo * scale), fontWeight: 950, lineHeight: 1, letterSpacing: '-0.05em', color: palette.price }}>
              {display.price_text ?? ''}
            </div>
            {display.billing_note ? (
              <div style={{ fontSize: Math.round(34 * scale), lineHeight: 1.3, color: palette.textDim, fontWeight: 550 }}>{display.billing_note}</div>
            ) : null}
          </div>
          {display.limitations?.length ? (
            <div
              style={{
                borderRadius: 18,
                border: `1px solid ${palette.border}`,
                padding: isCard ? '20px 24px' : '24px 26px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              {display.limitations.map((line, index) => (
                <div key={`${index}-${line}`} style={{ display: 'flex', gap: 12, fontSize: Math.round(36 * scale), lineHeight: 1.32, color: palette.text }}>
                  <span style={{ color: palette.danger, fontWeight: 800 }}>!</span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
          ) : null}
          {body.length ? <Body lines={body} palette={palette} size={Math.round(38 * scale)} /> : null}
        </div>
      );
    }

    case 'fit-card': {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 22 : 28 }}>
          <Label palette={palette}>选择判断</Label>
          <Headline text={headline} size={headlineSize(headline, 84 * scale)} palette={palette} />
          <div style={{ display: 'flex', gap: 18 }}>
            {[
              { title: '适合', lines: display.fit_in ?? [], color: palette.ok, mark: '✓' },
              { title: '不适合', lines: display.fit_out ?? [], color: palette.danger, mark: '×' },
            ].map((column) => (
              <div
                key={column.title}
                style={{
                  flex: 1,
                  borderRadius: 20,
                  border: `1px solid ${column.color}`,
                  background: palette.isLight ? mixColor(column.color, '#ffffff', 0.9) : mixColor(column.color, palette.bg, 0.88),
                  padding: isCard ? '20px 20px' : '24px 22px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: column.color, fontSize: 34, fontWeight: 800 }}>
                  <span style={{ width: 30, height: 30, borderRadius: '50%', border: `2px solid ${column.color}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                    {column.mark}
                  </span>
                  {column.title}
                </div>
                {column.lines.map((line, index) => (
                  <div key={`${index}-${line}`} style={{ fontSize: Math.round(38 * scale), lineHeight: 1.32, color: palette.text, fontWeight: 550 }}>
                    {line}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {display.release_state_note ? <div style={{ fontSize: Math.round(34 * scale), lineHeight: 1.3, color: palette.textDim }}>{display.release_state_note}</div> : null}
        </div>
      );
    }

    case 'source-card': {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 24 : 30 }}>
          <Label palette={palette} tone="quiet">来源与核验</Label>
          <Headline text={headline} size={headlineSize(headline, 92 * scale)} palette={palette} />
          {subtitle ? <div style={{ fontSize: Math.round(44 * scale), lineHeight: 1.3, color: palette.textDim }}>{subtitle}</div> : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 6 }}>
            {(body.length ? body : [sourceLine]).filter(Boolean).map((line, index) => (
              <div
                key={`${index}-${line}`}
                style={{
                  display: 'flex',
                  gap: 16,
                  alignItems: 'baseline',
                  padding: isCard ? '18px 20px' : '20px 22px',
                  borderRadius: 14,
                  border: `1px solid ${palette.border}`,
                  background: palette.isLight ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.035)',
                }}
              >
                <span style={{ color: palette.accent, fontFamily: MONO, fontSize: 24 }}>{String(index + 1).padStart(2, '0')}</span>
                <span style={{ fontSize: Math.round(38 * scale), lineHeight: 1.3, color: palette.text }}>{line}</span>
              </div>
            ))}
          </div>
          {sourceLine && body.length ? <SourceLine text={sourceLine} palette={palette} size={Math.round(TYPE.labelPx * scale)} /> : null}
        </div>
      );
    }

    case 'ui-screenshot': {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 22 : 28 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : <Label palette={palette} tone="quiet">官方界面</Label>}
          <Headline text={headline} size={headlineSize(headline, 82 * scale)} palette={palette} />
          {first ? <Img asset={first} maxHeight={isCard ? 680 : 780} palette={palette} contain /> : null}
          {body.length ? <Body lines={body} palette={palette} size={Math.round(40 * scale)} /> : null}
        </div>
      );
    }

    case 'diagram': {
      const illustrative = scene.asset_kind === 'illustrative' || first?.is_illustrative;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 22 : 28 }}>
          {illustrative ? <Label palette={palette} tone="quiet">{display.illustrative_label ?? '示意图'}</Label> : null}
          <Headline text={headline} size={headlineSize(headline, 82 * scale)} palette={palette} />
          {first ? <Img asset={first} maxHeight={isCard ? 700 : 800} palette={palette} contain /> : null}
          {body.length ? <Body lines={body} palette={palette} size={Math.round(40 * scale)} /> : null}
          {sourceLine ? <SourceLine text={sourceLine} palette={palette} size={Math.round(TYPE.labelPx * scale)} /> : null}
        </div>
      );
    }

    case 'title-cards': {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 26 : 34, justifyContent: 'center', minHeight: isCard ? 900 : 0 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={headlineSize(headline, 124 * scale)} palette={palette} lineHeight={0.98} letterSpacing="-0.05em" />
          {subtitle ? <div style={{ fontSize: Math.round(52 * scale), color: palette.textDim, lineHeight: 1.3 }}>{subtitle}</div> : null}
          {body.length ? <Body lines={body} palette={palette} size={Math.round(42 * scale)} /> : null}
        </div>
      );
    }

    case 'feature-card':
    default: {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isCard ? 24 : 30 }}>
          {display.badge ? <Label palette={palette}>{display.badge}</Label> : null}
          <Headline text={headline} size={baseHeadline} palette={palette} />
          {subtitle ? <div style={{ fontSize: Math.round(TYPE.subtitleVideo * scale * 0.9), color: palette.textDim, lineHeight: 1.3 }}>{subtitle}</div> : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {body.map((line, index) => {
              const frameIn = isCard ? 1 : progress(frame, index * 5, 14);
              return (
                <div
                  key={`${index}-${line}`}
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 20,
                    padding: isCard ? '16px 20px' : '20px 22px',
                    borderRadius: 16,
                    border: `1px solid ${index === 0 ? palette.accent : palette.border}`,
                    background: index === 0
                      ? palette.isLight
                        ? mixColor(palette.accent, '#ffffff', 0.86)
                        : mixColor(palette.accent, palette.bg, 0.88)
                      : palette.isLight
                        ? 'rgba(255,255,255,0.42)'
                        : 'rgba(255,255,255,0.03)',
                    opacity: 0.55 + 0.45 * frameIn,
                    transform: `translateY(${(1 - frameIn) * 16}px)`,
                  }}
                >
                  <span style={{ fontFamily: MONO, fontSize: Math.round(24 * scale), color: palette.accent, flex: '0 0 auto' }}>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span style={{ fontSize: baseBody, lineHeight: 1.3, color: palette.text, fontWeight: 550 }}>{line}</span>
                </div>
              );
            })}
          </div>
          {first && body.length <= 2 ? <Img asset={first} maxHeight={isCard ? 400 : 460} palette={palette} contain /> : null}
          {sourceLine ? <SourceLine text={sourceLine} palette={palette} size={Math.round(TYPE.labelPx * scale)} /> : null}
        </div>
      );
    }
  }
};

export const SceneFrame = ({
  scene,
  asset,
  assets,
  sceneIndex,
  variant = 'video',
  fontFamily,
}: {
  scene: StoryboardSceneView;
  asset?: AssetView;
  assets?: AssetView[];
  sceneIndex: number;
  variant?: 'video' | 'card';
  fontFamily?: string;
}) => {
  const isCard = variant === 'card';
  const palette = scenePalette(scene.template, scene.tone, sceneIndex);
  const allAssets = assets ?? (asset ? [asset] : []);
  // 场景只使用自己引用的素材；asset_ids 为空时不要拿全片第一张图凑数。
  const assetList = scene.asset_ids.length
    ? scene.asset_ids
        .map((id) => allAssets.find((item) => item.asset_id === id))
        .filter((item): item is AssetView => Boolean(item))
    : asset
      ? [asset]
      : [];
  const entrance = useEntrance(entranceFor(scene.template, isCard ? 0 : sceneIndex));
  const camera = useCamera(scene.template, !isCard);
  const scale = isCard ? 0.9 : 1;
  const bleed = !isCard && scene.template === 'screenshot-focus';

  return (
    <AbsoluteFill style={{ overflow: 'hidden', fontFamily: fontFamily ?? FONT_FALLBACK }}>
      <SceneBackground template={scene.template} palette={palette} isCard={isCard} />
      {!isCard ? <Wipe template={scene.template} palette={palette} /> : null}
      <AbsoluteFill style={{ ...camera, transformOrigin: '50% 45%' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            padding: bleed ? 0 : isCard ? '140px 72px 160px' : `${VIDEO.safeTop + 50}px ${VIDEO.safeRight}px ${VIDEO.safeBottom + VIDEO.captionHeight + 40}px ${VIDEO.safeLeft}px`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            ...entrance,
          }}
        >
          <Layout
            scene={scene}
            display={scene.display}
            assets={assetList}
            palette={palette}
            sceneIndex={sceneIndex}
            isCard={isCard}
            scale={scale}
          />
        </div>
      </AbsoluteFill>
      {!isCard ? (
        <div
          style={{
            position: 'absolute',
            top: VIDEO.safeTop + 24,
            right: VIDEO.safeRight,
            padding: '6px 14px',
            borderRadius: 999,
            background: palette.isLight ? 'rgba(255,255,255,0.6)' : 'rgba(6,10,16,0.5)',
            border: `1px solid ${palette.border}`,
            color: palette.textDim,
            fontSize: 26,
            letterSpacing: '0.12em',
            fontWeight: 600,
          }}
        >
          {String(sceneIndex + 1).padStart(2, '0')}
        </div>
      ) : null}
      <AbsoluteFill style={{ pointerEvents: 'none', boxShadow: `inset 0 0 140px 0 ${palette.isLight ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.32)'}` }} />
    </AbsoluteFill>
  );
};
