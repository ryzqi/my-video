/** Offline illustration compositor: bounded geometry, deterministic easing, no browser or model dependency. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIFE_MOBILE } from './mobile-layout.ts';

export const LIFE_LAYOUTS = ['moment', 'compare', 'explain', 'steps', 'resolve'] as const;
export const LIFE_PROPS = ['phone', 'receipt', 'clock', 'calendar', 'chat', 'bag', 'book'] as const;
type Layout = typeof LIFE_LAYOUTS[number];
type Prop = typeof LIFE_PROPS[number];
export interface LifeVisual {
  layout: Layout;
  prop: Prop;
  labels?: string[];
}
type Colour = string;
type Palette = { paper: Colour; ink: Colour; soft: Colour; field: Colour; line: Colour; punch: Colour; accent: Colour; white: Colour };
export const LIFE_PALETTES: readonly Palette[] = [
  { paper: 'F6EDD8', ink: '183632', soft: '49615B', field: 'E2EDCC', line: 'C9D3B0', punch: 'EE7758', accent: 'B8D16C', white: 'FFF9ED' },
  { paper: 'E9EEF6', ink: '212A49', soft: '535E78', field: 'DBE4F4', line: 'B8C8E5', punch: 'FF8267', accent: 'AFC6F0', white: 'FAFCFF' },
  { paper: 'F8EDDD', ink: '432B27', soft: '6E544C', field: 'F0D9CA', line: 'DFC4B2', punch: 'E66B58', accent: 'F1BD75', white: 'FFF9EF' },
  { paper: 'F0EBF5', ink: '352A48', soft: '625870', field: 'E4DAF0', line: 'D3C2E8', punch: 'E57664', accent: 'C3AEE4', white: 'FFF9FF' },
];
const { width: W, height: H, safe, caption } = LIFE_MOBILE;
const rgb = (hex: Colour) => [0, 2, 4].map(o => Number.parseInt(hex.slice(o, o + 2), 16));
type Point = [number, number];
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Small original raster illustrations. Shape-edge coverage is captured in alpha, not jagged masks. */
class Art {
  private readonly pixels: Buffer;
  private readonly w: number;
  private readonly h: number;
  constructor(w: number, h: number) { this.w = w; this.h = h; this.pixels = Buffer.alloc(w * h * 4); }
  private fill(x0: number, y0: number, x1: number, y1: number, hex: Colour, dist: (x: number, y: number) => number, opacity = 1) {
    const [r, g, b] = rgb(hex) as [number, number, number];
    for (let y = Math.max(0, Math.floor(y0) - 1); y < Math.min(this.h, Math.ceil(y1) + 1); y++) {
      for (let x = Math.max(0, Math.floor(x0) - 1); x < Math.min(this.w, Math.ceil(x1) + 1); x++) {
        const src = clamp(.75 - dist(x + .5, y + .5)) * opacity;
        if (src <= 0) continue;
        const p = (y * this.w + x) * 4;
        const old = this.pixels[p + 3]! / 255 * (1 - src), out = src + old;
        this.pixels[p] = Math.round((r * src + this.pixels[p]! * old) / out);
        this.pixels[p + 1] = Math.round((g * src + this.pixels[p + 1]! * old) / out);
        this.pixels[p + 2] = Math.round((b * src + this.pixels[p + 2]! * old) / out);
        this.pixels[p + 3] = Math.round(out * 255);
      }
    }
  }
  box(x: number, y: number, w: number, h: number, radius: number, hex: Colour, opacity = 1) {
    const r = Math.min(radius, w / 2, h / 2);
    this.fill(x, y, x + w, y + h, hex, (px, py) => {
      const a = Math.abs(px - (x + w / 2)) - (w / 2 - r);
      const b = Math.abs(py - (y + h / 2)) - (h / 2 - r);
      return Math.hypot(Math.max(0, a), Math.max(0, b)) + Math.min(Math.max(a, b), 0) - r;
    }, opacity);
  }
  disc(x: number, y: number, r: number, hex: Colour, opacity = 1) {
    this.fill(x - r, y - r, x + r, y + r, hex, (px, py) => Math.hypot(px - x, py - y) - r, opacity);
  }
  line(a: Point, b: Point, width: number, hex: Colour, opacity = 1) {
    const dx = b[0] - a[0], dy = b[1] - a[1], r = width / 2;
    this.fill(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r,
      hex, (px, py) => {
        const t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1));
        return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy) - r;
      }, opacity);
  }
  async save(file: string) {
    await writeFile(file, Buffer.concat([Buffer.from(`P7\nWIDTH ${this.w}\nHEIGHT ${this.h}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`), this.pixels]));
  }
}

function propPicture(art: Art, prop: Prop, p: Palette, paper: Colour) {
  const {ink, soft, line, accent, punch, white} = p;
  art.disc(172, 172, 150, paper);
  art.disc(172, 172, 135, white, .55);
  art.disc(284, 258, 17, punch);
  art.line([44, 86], [68, 86], 4, ink);
  art.line([56, 74], [56, 98], 4, ink);
  const box = (x: number, y: number, w: number, h: number, r: number, c: Colour) => art.box(x, y, w, h, r, c);
  if (prop === 'phone') {
    box(116, 72, 148, 236, 24, line); box(99, 53, 148, 236, 24, ink);
    box(108, 63, 130, 215, 18, white); box(146, 75, 55, 9, 5, ink);
    box(122, 111, 102, 61, 10, accent); box(134, 128, 72, 7, 4, ink);
    box(134, 146, 51, 7, 4, soft); box(124, 194, 99, 10, 4, line);
    box(124, 218, 70, 10, 4, line); box(148, 252, 49, 7, 4, ink);
  } else if (prop === 'receipt') {
    box(108, 73, 153, 204, 17, line); box(93, 58, 153, 204, 16, ink);
    box(99, 64, 141, 192, 12, white); box(117, 90, 73, 11, 4, ink);
    for (const [i, n] of [91, 78, 91].entries()) {
      box(117, 125 + i * 22, n, 7, 4, line); art.disc(218, 128 + i * 22, 4, soft);
    }
    for (let x = 114; x < 221; x += 12) art.disc(x, 194, 2, soft);
    box(117, 211, 104, 22, 9, punch);
    box(130, 219, 60, 6, 3, ink);
  } else if (prop === 'clock') {
    art.disc(182, 184, 111, line); art.disc(165, 166, 111, ink); art.disc(165, 166, 102, white);
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      art.disc(165 + Math.sin(a) * 84, 166 + Math.cos(a) * 84, i % 3 === 0 ? 5 : 3, ink);
    }
    art.line([165, 166], [159, 108], 11, ink);
    art.line([165, 166], [204, 194], 10, punch);
    art.disc(165, 166, 11, accent);
  } else if (prop === 'calendar') {
    box(80, 98, 198, 178, 22, line); box(67, 83, 198, 178, 22, ink);
    box(74, 90, 184, 164, 16, white); box(74, 90, 184, 50, 12, accent);
    for (const x of [103, 214]) box(x, 64, 14, 50, 7, ink);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++)
      art.disc(103 + x * 31, 164 + y * 30, x === 3 && y === 1 ? 12 : 5, x === 3 && y === 1 ? punch : line);
  } else if (prop === 'chat') {
    box(99, 156, 175, 91, 26, ink); box(105, 162, 163, 79, 22, accent);
    art.line([225, 222], [247, 258], 17, ink); art.line([225, 222], [244, 251], 10, accent);
    box(62, 88, 174, 90, 27, ink); box(68, 94, 162, 78, 23, white);
    art.line([105, 154], [89, 186], 14, ink); art.line([105, 152], [91, 179], 7, white);
    for (let x = 105; x <= 190; x += 38) art.disc(x, 133, 8, x === 143 ? punch : ink);
  } else if (prop === 'bag') {
    art.disc(171, 126, 54, ink); art.disc(171, 126, 45, paper);
    box(77, 119, 199, 156, 34, line); box(63, 106, 199, 156, 34, ink);
    box(70, 113, 185, 142, 28, accent);
    box(102, 173, 119, 43, 15, white); box(125, 189, 73, 10, 5, ink);
    for (const x of [117, 213]) art.disc(x, 137, 7, ink);
  } else {
    box(86, 86, 182, 200, 21, line); box(72, 68, 181, 201, 20, ink);
    box(79, 75, 167, 186, 15, accent); box(85, 78, 27, 180, 8, soft);
    box(118, 111, 101, 62, 8, white); box(132, 128, 70, 7, 4, ink); box(132, 149, 49, 7, 4, soft);
    box(115, 236, 127, 17, 7, white);
  }
}

export interface Layer { file: string; x: number; y: number; dx: number; dy: number; delay: number; length: number; drift: number }
export interface LifeMotion { background: string; hero: Layer; prop: Prop; palette: Palette; layers: Layer[]; labelSlots: { x: number; y: number; delay: number }[] }
const motion = (file: string, x: number, y: number, dx = 0, dy = -40, delay = 0, length = .56, drift = 0): Layer =>
  ({file, x, y, dx, dy, delay, length, drift});

/** FFmpeg expressions receive numbers selected by code, never editorial text. */
export function eased(clock: string, delay: number, length: number): string {
  return `pow(1-clip((${clock}-${delay.toFixed(3)})/${length.toFixed(3)},0,1),3)`;
}

export async function prepareMotion(work: string, prefix: string, visual: LifeVisual, palette: Palette): Promise<LifeMotion> {
  const p = palette;
  const bg = new Art(W, H);
  bg.box(0, 0, W, H, 0, p.paper);
  const fieldY = 500;
  // One full-bleed illustrated set, not a different panel or slide chrome per shot.
  bg.disc(785, 826, 533, p.field, .68);
  bg.disc(302, 876, 439, p.field, .63);
  bg.disc(1031, 1022, 376, p.accent, .10);
  for (let y = 562; y < 1180; y += 43) {
    for (let x = 0; x < W; x += 43) bg.disc(x, y, 2, p.soft, .14);
  }
  bg.line([0, 1228], [W, 1228], 3, p.soft, .20);
  // Decorative artwork may bleed behind the UI; readable graphics do not.
  bg.disc(934, 1588, 408, p.field, .24);
  bg.disc(126, 245, 7, p.punch);
  bg.box(caption.x, caption.y, caption.width, caption.height, 32, p.ink);
  bg.box(caption.x + 12, caption.y + 32, 4, 80, 2, p.accent);
  const background = `${prefix}-paper.pam`;
  await bg.save(join(work, background));
  const hero = new Art(344, 344);
  propPicture(hero, visual.prop, p, p.accent);
  const prop = `${prefix}-prop.pam`;
  await hero.save(join(work, prop));
  const token = new Art(144, 144);
  token.disc(72, 78, 64, p.ink, .43);
  token.disc(70, 68, 63, p.punch);
  token.disc(70, 68, 53, p.white, .36);
  if (visual.layout === 'resolve') {
    token.line([40, 69], [61, 89], 12, p.ink); token.line([61, 89], [100, 48], 12, p.ink);
  } else {
    token.line([41, 68], [101, 68], 11, p.ink);
    token.line([77, 44], [101, 68], 11, p.ink); token.line([77, 92], [101, 68], 11, p.ink);
  }
  const stamp = `${prefix}-stamp.pam`;
  await token.save(join(work, stamp));
  const labelSlots: LifeMotion['labelSlots'] = [];
  const layers: Layer[] = [];
  if (visual.layout === 'compare') {
    // Dedicated split panel: two competing options enter from opposite directions.
    const second = new Art(344, 344);
    propPicture(second, visual.prop, p, p.punch);
    const other = `${prefix}-second.pam`;
    await second.save(join(work, other));
    layers.push(motion(prop, 116, fieldY + 120, 54, 0, .02, .44), motion(other, 514, fieldY + 120, -54, 0, .2, .5),
      motion(stamp, 402, fieldY + 219, 0, 44, .39, .46));
    labelSlots.push({x: 288, y: fieldY + 518, delay: .19}, {x: 686, y: fieldY + 518, delay: .39});
  } else if (visual.layout === 'steps') {
    const count = visual.labels?.length ?? 3;
    layers.push(motion(prop, 514, fieldY + 137, -28, -48, .04, .63, 6));
    for (let i = 0; i < count; i++) {
      const chip = new Art(376, 94);
      chip.box(5, 7, 364, 82, 36, p.line);
      chip.box(0, 0, 364, 82, 36, p.white);
      chip.disc(43, 41, 29, i === count - 1 ? p.punch : p.accent);
      for (let dot = 0; dot <= i; dot++) chip.disc(43 + (dot - i / 2) * 12, 41, 4, p.ink);
      const file = `${prefix}-step-${i}.pam`;
      await chip.save(join(work, file));
      const y = fieldY + 154 + i * 111, delay = i * .19 + .11;
      layers.push(motion(file, 116, y, 28, -12, delay, .48));
      labelSlots.push({x: 343, y: y + 41, delay});
    }
  } else {
    const centered = visual.layout === 'resolve';
    const explain = visual.layout === 'explain';
    if (explain) {
      // The callout slides towards the object; its transparent centre leaves the mechanism visible.
      const callout = new Art(262, 92);
      callout.box(0, 0, 255, 86, 26, p.punch, .36);
      callout.line([17, 26], [17, 15], 6, p.ink); callout.line([17, 15], [41, 15], 6, p.ink);
      callout.line([215, 68], [238, 68], 6, p.ink); callout.line([238, 68], [238, 56], 6, p.ink);
      const mark = `${prefix}-focus.pam`;
      await callout.save(join(work, mark));
      layers.push(motion(prop, 333, fieldY + 103, 54, -43, 0, .57, 8),
        motion(mark, 366, fieldY + 305, 147, -35, .24, .59), motion(stamp, 645, fieldY + 283, 57, -34, .33, .53));
    } else {
      layers.push(motion(prop, centered ? 306 : 333, fieldY + (centered ? 113 : 103), 0, centered ? 54 : -43, 0, .57, centered ? 0 : 8),
        motion(stamp, centered ? 610 : 626, fieldY + 302, 57, -34, .27, .53));
    }
    labelSlots.push(...[0, 1].map(i => ({x: (visual.labels?.length === 2 ? 286 + i * 387 : 475), y: fieldY + 538, delay: i * .16 + .22})));
  }
  return {background, palette, layers, labelSlots, hero: layers[0]!, prop: visual.prop};
}


export async function prepareCoverArt(file: string, prop: Prop, palette: Palette): Promise<void> {
  const scene = new Art(344, 344);
  propPicture(scene, prop, palette, palette.accent);
  await scene.save(file);
}

/** Subject continuity is separate from captions and shot changes. The same prop retains
 * its exact previous pose; a different prop is staged as an explicit visual handoff. */
const BRIDGE_SECONDS = .62;
export function bridgeEase(clock: string): string {
  const u = `clip(${clock}/${BRIDGE_SECONDS},0,1)`;
  return `(1-${u}*${u}*(3-2*${u}))`;
}
export function heroPose(layer: Layer, time: number, from?: Point): Point {
  const ease = 1 - clamp((time - layer.delay) / layer.length);
  const u = clamp(time / BRIDGE_SECONDS), remaining = 1 - u * u * (3 - 2 * u);
  return from
    ? [layer.x + (from[0] - layer.x) * remaining, layer.y + (from[1] - layer.y) * remaining]
    : [layer.x + layer.dx * ease ** 3, layer.y + layer.dy * ease ** 3 + layer.drift * Math.sin(time * 2.7) * (1 - ease ** 3)];
}
export type HeroBridge = { kind: 'match' | 'handoff'; from: Point; outgoing?: Layer };
export function bridgeHero(previous: LifeMotion, current: LifeMotion, last: Point): HeroBridge {
  return previous.prop === current.prop
    ? { kind: 'match', from: last }
    : { kind: 'handoff', from: [safe.right, current.hero.y + 30], outgoing: { ...previous.hero, x: last[0], y: last[1] } };
}
export const LIFE_MOTION_RENDERER = 'continuous-hero-mobile-v2';
