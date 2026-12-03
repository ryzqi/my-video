/** 视觉样式固定；视频尺寸和安全区从生产配置读取。 */
import pipeline from '../../config/pipeline.json' with { type: 'json' };
import production from '../../config/production.json' with { type: 'json' };

export const COLORS = {
  bg: '#0d1117',
  bgSoft: '#161b22',
  card: '#1c2128',
  border: '#30363d',
  text: '#e6edf3',
  textDim: '#9aa4b2',
  accent: '#4c8dff',
  accentSoft: '#1f3b6d',
  ok: '#3fb950',
  warn: '#d29922',
  danger: '#f85149',
  price: '#ffd166',
};

/**
 * 每个模板一个强调色。相邻场景换色，避免整条片只剩一种蓝绿；
 * 颜色只负责区分信息角色，不承载事实含义。
 */
export const SCENE_ACCENTS: Record<string, string> = {
  hook: '#7ee0d2',
  'tool-intro': '#8ab4ff',
  'feature-card': '#b79cff',
  'pricing-card': '#ffd166',
  'fit-card': '#6ee7a8',
  'source-card': '#9fb3c8',
  'ui-screenshot': '#67e8f9',
  diagram: '#c4b5fd',
  'title-cards': '#ffb86b',
  statement: '#ffb86b',
  stat: '#7ee0d2',
  steps: '#8ab4ff',
  'screenshot-focus': '#67e8f9',
  'screenshot-grid': '#b79cff',
  terminal: '#6ee7a8',
  cta: '#ffd166',
};

/** 暗色场景的底色也按模板区分深浅，避免所有场景像同一张幻灯片。 */
export const DARK_TONES: Record<string, string> = {
  hook: '#0a1220',
  'tool-intro': '#0b1518',
  'feature-card': '#0d1117',
  'pricing-card': '#19160f',
  'fit-card': '#0d1712',
  'source-card': '#151322',
  'ui-screenshot': '#0a1219',
  diagram: '#15131b',
  'title-cards': '#1a1117',
  statement: '#0e1014',
  stat: '#0d161d',
  steps: '#0b121a',
  'screenshot-focus': '#080d13',
  'screenshot-grid': '#0c1118',
  terminal: '#06090c',
  cta: '#0d1727',
};

/** 两平台共用竖屏母版，安全区仅在 production.layout 登记。 */
export const VIDEO = {
  ...pipeline.content.video,
  safeTop: production.layout.top,
  safeBottom: production.layout.bottom,
  safeRight: production.layout.right,
  safeLeft: production.layout.left,
  captionHeight: production.layout.caption_height,
  captionChars: production.narrative.max_caption_chars,
};

/** 图文卡 1080×1440，与视频各自独立，不混用。 */
export const CARD = { ...pipeline.content.card, safeTop: 160, safeBottom: 180, fps: VIDEO.fps };

export const TYPE = {
  minBodyPx: 40,
  headlineVideo: 96,
  headlineHero: 116,
  headlineStatement: 124,
  subtitleVideo: 54,
  bodyVideo: 48,
  captionVideo: 54,
  headlineCard: 84,
  bodyCard: 52,
  priceVideo: 128,
  priceCard: 104,
  statVideo: 260,
  statCard: 168,
  labelPx: 36,
};

/** 中文字体必须用真实字体渲染，不用图片模型「画字」。 */
export const FONT_FALLBACK = 'Noto Sans SC, Source Han Sans SC, sans-serif';

/**
 * 冲击力参数：同样写死在这里，不由每条视频自由决定。
 *
 * 动画只作用于画面，不影响字幕的可读性；字幕在 SceneFrame 之外。
 * 具体场景用哪种入场/镜头由 SceneFrame 按模板决定，分镜不填自由参数。
 */
export const MOTION = {
  /** 镜头从原始尺寸开始。 */
  punchScale: 1,
  /** 入场的微幅推进，避免切镜时文字突然放大。 */
  punchMidScale: 1.008,
  /** 起手推近用时（帧）。10 帧 ≈ 0.33 秒，快到能被看见但不会糊。 */
  punchFrames: 10,
  /** 之后整场缓慢推到的倍数。超过 1.03 会让屏上文字在裁切边缘发虚。 */
  driftScale: 1.018,
  /** 缓慢推近的用时（帧）。 */
  driftFrames: 45,
  /** 起手白闪的不透明度上限：只做一次极短的亮度脉冲，不做持续过曝。 */
  flashOpacity: 0,
  /** 白闪用时（帧）。 */
  flashFrames: 6,
  /** 内容入场：位移（px）、缩放与用时。 */
  enterFrames: 14,
  enterTranslateX: 34,
  enterTranslateY: 30,
  enterScaleFrom: 0.965,
  /** 关键 token 的弹出倍数与用时：一次性强调，停留期间不反复跳动。 */
  emphasisScale: 1.04,
  emphasisFrames: 12,
  /** 镜头推进/拉远的最大倍率。 */
  cameraInScale: 1.055,
  cameraOutScale: 1.075,
  cameraFrames: 110,
  /** 数字滚动用时（帧）。 */
  countFrames: 24,
  /** 直接写在画面上的代码行逐字出现用时（帧）。 */
  typeFrames: 34,
  /** 场景起手擦除遮罩宽度（px）与用时（帧）。 */
  wipeWidth: 260,
  wipeFrames: 11,
};

/** 关键词：金额、数字、百分比、两位以上拉丁缩写会被单独弹出强调。 */
export const EMPHASIS_TOKEN_PATTERN = /[0-9][0-9.,]*\s*(?:%|％|元|块|美元|刀|万|亿|GB|MB|KB|次|天|个月|年)?|[A-Z]{2,}[0-9]*/g;

/** 色调：paper 是浅色纸面，accent 是整屏强调色，dark 是默认暗色。 */
export type SceneTone = 'auto' | 'dark' | 'paper' | 'accent';
export type ResolvedTone = Exclude<SceneTone, 'auto'>;

export interface ScenePalette {
  bg: string;
  bgSoft: string;
  card: string;
  border: string;
  text: string;
  textDim: string;
  accent: string;
  accentSoft: string;
  price: string;
  ok: string;
  danger: string;
  isLight: boolean;
  grid: string;
}

const clamp255 = (value: number): number => Math.max(0, Math.min(255, Math.round(value)));

const parseHex = (hex: string): [number, number, number] => {
  const normalized = hex.replace('#', '');
  const full = normalized.length === 3 ? normalized.split('').map((char) => `${char}${char}`).join('') : normalized;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
};

const toHex = (rgb: [number, number, number]): string =>
  `#${rgb.map((value) => clamp255(value).toString(16).padStart(2, '0')).join('')}`;

/** 把颜色向黑色混合。用于浅色纸面上的强调色，保证文字对比度。 */
export const darken = (hex: string, amount: number): string => {
  const [r, g, b] = parseHex(hex);
  return toHex([r * (1 - amount), g * (1 - amount), b * (1 - amount)]);
};

/** 把颜色向目标色混合。amount=0 保持原色，amount=1 变成目标色。 */
export const mixColor = (hex: string, target: string, amount: number): string => {
  const [r1, g1, b1] = parseHex(hex);
  const [r2, g2, b2] = parseHex(target);
  return toHex([r1 + (r2 - r1) * amount, g1 + (g2 - g1) * amount, b1 + (b2 - b1) * amount]);
};

/** 自动色调：首屏用整屏强调色抓人，中段穿插纸面，避免整条片一个底色。 */
export const resolveTone = (template: string, tone: SceneTone | undefined, sceneIndex: number): ResolvedTone => {
  if (tone === 'dark' || tone === 'paper' || tone === 'accent') return tone;
  switch (template) {
    case 'hook':
    case 'cta':
      return 'accent';
    case 'statement':
      return sceneIndex % 2 === 0 ? 'accent' : 'paper';
    case 'stat':
    case 'fit-card':
    case 'diagram':
      return 'paper';
    case 'steps':
    case 'title-cards':
      return sceneIndex % 2 === 0 ? 'dark' : 'paper';
    default:
      return 'dark';
  }
};

/** 按「暗色/纸面/整屏强调色」解析一套可读的配色。 */
export const scenePalette = (template: string, tone: SceneTone | undefined, sceneIndex: number): ScenePalette => {
  const accent = SCENE_ACCENTS[template] ?? COLORS.accent;
  const resolved = resolveTone(template, tone, sceneIndex);

  if (resolved === 'paper') {
    return {
      bg: '#f3ede2',
      bgSoft: '#e9e0d1',
      card: '#fffaf1',
      border: '#d2c5ae',
      text: '#17130e',
      textDim: '#5d5447',
      accent: darken(accent, 0.52),
      accentSoft: mixColor(accent, '#ffffff', 0.62),
      price: '#a15a06',
      ok: '#18794e',
      danger: '#b42318',
      isLight: true,
      grid: 'rgba(23,19,14,0.075)',
    };
  }

  if (resolved === 'accent') {
    return {
      bg: accent,
      bgSoft: mixColor(accent, '#ffffff', 0.18),
      card: 'rgba(255,255,255,0.58)',
      border: 'rgba(9,15,26,0.22)',
      text: '#09101c',
      textDim: 'rgba(9,16,28,0.68)',
      accent: '#09101c',
      accentSoft: 'rgba(255,255,255,0.34)',
      price: '#09101c',
      ok: '#0b4f34',
      danger: '#7a1010',
      isLight: true,
      grid: 'rgba(9,16,28,0.09)',
    };
  }

  return {
    ...COLORS,
    accent,
    accentSoft: mixColor(accent, COLORS.bg, 0.7),
    isLight: false,
    grid: 'rgba(230,237,243,0.055)',
  };
};

/** 场景暗色底：按模板再分一层深浅，纸面与强调色场景直接用调色板底色。 */
export const sceneBackground = (template: string, palette: ScenePalette): string =>
  palette.isLight ? palette.bg : DARK_TONES[template] ?? COLORS.bg;
