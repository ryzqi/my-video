/** Offline illustration compositor: bounded geometry, deterministic easing, no browser or model dependency. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIFE_MOBILE } from './mobile-layout.ts';

import { LIFE_LAYOUTS, LIFE_PROPS, type LifePanel } from './visual-contract.ts';
export { LIFE_LAYOUTS, LIFE_PROPS } from './visual-contract.ts';
type Layout = typeof LIFE_LAYOUTS[number];
type Prop = typeof LIFE_PROPS[number];
export interface LifeVisual {
  layout: Layout;
  prop: Prop;
  labels?: string[];
  panels?: LifePanel[];
}
type Colour = string;
type Palette = { paper: Colour; ink: Colour; soft: Colour; field: Colour; line: Colour; punch: Colour; accent: Colour; white: Colour };
export const LIFE_PALETTES: readonly Palette[] = [
  { paper: 'F6EDD8', ink: '183632', soft: '49615B', field: 'E2EDCC', line: 'C9D3B0', punch: 'EE7758', accent: 'B8D16C', white: 'FFF9ED' },
  { paper: 'E9EEF6', ink: '212A49', soft: '535E78', field: 'DBE4F4', line: 'B8C8E5', punch: 'FF8267', accent: 'AFC6F0', white: 'FAFCFF' },
  { paper: 'F8EDDD', ink: '432B27', soft: '6E544C', field: 'F0D9CA', line: 'DFC4B2', punch: 'E66B58', accent: 'F1BD75', white: 'FFF9EF' },
  { paper: 'F0EBF5', ink: '352A48', soft: '625870', field: 'E4DAF0', line: 'D3C2E8', punch: 'E57664', accent: 'C3AEE4', white: 'FFF9FF' },
];
const byProp: Record<Prop, 0 | 1 | 2 | 3> = {
  phone: 1, screen: 1, document: 0, photo: 3, chat: 2, receipt: 0, clock: 1, calendar: 2, bag: 0, book: 3,
};
export const lifePaletteFor = (prop: Prop): Palette => LIFE_PALETTES[byProp[prop]]!;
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
  /** Seeded, low-frequency ink on paper. A static plate avoids shimmering and visual resets. */
  paper(base: Colour, light: Colour, shade: Colour) {
    const colors = [base, light, shade].map(rgb);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const u = x / this.w, v = y / this.h;
      const glow = .46 * Math.max(0, 1 - Math.hypot((u - .24) * 1.28, (v - .26) * 1.3));
      const falloff = .54 * Math.max(0, 1 - Math.hypot(u - .97, (v - .91) * 1.7));
      const grain = ((Math.imul((x >> 1) + 267, 0x9e3779b1) ^ Math.imul((y >> 1) + 77, 0x85ebca77)) >>> 28) / 15 - .5;
      const pos = (y * this.w + x) * 4;
      for (let k = 0; k < 3; k++) this.pixels[pos + k] = Math.round(colors[0]![k]! * (1 - glow - falloff)
        + colors[1]![k]! * glow + colors[2]![k]! * falloff + grain * 3);
      this.pixels[pos + 3] = 255;
    }
  }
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
  } else if (prop === 'screen') {
    // Unbranded app window: the chosen option is large enough to read on an illustrative card.
    box(67, 102, 240, 163, 21, line); box(49, 83, 240, 163, 21, ink);
    box(56, 90, 226, 149, 15, white); box(56, 90, 226, 28, 8, accent);
    for (const x of [70, 86, 102]) art.disc(x, 104, 3, ink);
    box(71, 132, 56, 91, 7, line); box(141, 133, 103, 8, 4, ink);
    box(141, 155, 116, 32, 8, punch);
    box(151, 167, 76, 7, 4, ink); box(143, 205, 92, 7, 4, soft);
  } else if (prop === 'document') {
    box(100, 68, 174, 238, 17, line); box(83, 49, 174, 238, 17, ink);
    box(90, 56, 160, 224, 11, white);
    box(110, 80, 93, 12, 4, ink); box(110, 108, 108, 8, 4, soft);
    box(108, 143, 124, 23, 6, accent);
    for (const y of [172, 200, 227]) art.line([109, y], [231, y], 3, line);
    art.line([166, 145], [166, 227], 3, ink);
    box(109, 247, 73, 7, 4, soft);
  } else if (prop === 'photo') {
    box(76, 103, 234, 162, 17, line); box(58, 81, 234, 162, 17, ink);
    box(65, 88, 220, 148, 12, white); box(78, 101, 194, 122, 9, accent);
    art.disc(119, 133, 15, punch);
    art.line([93, 190], [140, 151], 6, soft);
    art.line([140, 151], [165, 173], 6, soft);
    art.line([165, 173], [200, 137], 6, ink);
    art.line([200, 137], [252, 185], 6, ink);
    box(147, 183, 110, 27, 7, white); box(157, 194, 75, 6, 3, ink);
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

export interface Layer { file: string; x: number; y: number; dx: number; dy: number; delay: number; length: number; drift: number; beat?: number }
export interface LifeMotion {
  background: string; hero: Layer; prop: Prop; palette: Palette; layers: Layer[];
  labelSlots: { x: number; y: number; beat: number }[];
  textSlots: {text: string; x: number; y: number; size: number; color: Colour; beat: number}[];
}
const motion = (file: string, x: number, y: number, dx = 0, dy = -40, delay = 0, length = .56, drift = 0, beat?: number): Layer =>
  ({file, x, y, dx, dy, delay, length, drift, beat});

/** FFmpeg expressions receive numbers selected by code, never editorial text. */
export function eased(clock: string, delay: number, length: number): string {
  return `pow(1-clip((${clock}-${delay.toFixed(3)})/${length.toFixed(3)},0,1),3)`;
}

/** Reveal the first diagram unit after the subject settles, then follow actual cue starts.
 * Short shots compress to preserve reading time instead of letting a label miss its shot. */
export function diagramBeats(cueFrames: readonly number[], count: number, fps: number): number[] {
  const duration = cueFrames.reduce((a, b) => a + b, 0) / fps;
  const hold = Math.min(.65, duration * .30);
  const end = duration - hold;
  const gap = Math.min(.25, end / Math.max(1, count + 1));
  let previous = 0;
  let cueStart = 0;
  return Array.from({length: count}, (_, i) => {
    if (i > 0) cueStart += (cueFrames[i - 1] ?? 0) / fps;
    // If a later step has no cue of its own, spread over the last cue instead of stacking.
    const readAt = i === 0 ? .18 : i < cueFrames.length ? cueStart + .06 : previous + Math.min(.72, duration * .2);
    previous = Math.max(previous + gap, Math.min(readAt, end - (count - i - 1) * gap));
    return previous;
  });
}

export async function prepareLifeBackdrop(work: string, p: Palette): Promise<string> {
  const bg = new Art(W, H);
  bg.paper(p.paper, p.white, p.field);
  bg.disc(643, 835, 530, p.white, .21);
  bg.disc(979, 920, 453, p.field, .30);
  bg.disc(969, 1622, 364, p.field, .16);
  // Full-bleed decorative marks are low contrast. Nothing outside the safe box is essential.
  for (let i = 0; i < 6; i++) bg.line([878, 665 + i * 20], [1040, 819 + i * 20], 2, p.soft, .085);
  bg.box(caption.x, caption.y, caption.width, caption.height, 27, p.ink);
  const file = 'life-paper.pam';
  await bg.save(join(work, file));
  return file;
}

export async function prepareMotion(work: string, prefix: string, visual: LifeVisual, p: Palette, background: string): Promise<LifeMotion> {
  const hero = new Art(344, 344);
  propPicture(hero, visual.prop, p, p.accent);
  const prop = `${prefix}-prop.pam`;
  await hero.save(join(work, prop));
  const labelSlots: LifeMotion['labelSlots'] = [];
  const textSlots: LifeMotion['textSlots'] = [];
  const layers: Layer[] = [];
  const art = async (id: string, w: number, h: number, paint: (a: Art) => void) => {
    const asset = new Art(w, h), file = `${prefix}-${id}.pam`;
    paint(asset); await asset.save(join(work, file)); return file;
  };
  const count = visual.labels?.length ?? 0;
  if (visual.panels) {
    const narrow = visual.layout === 'compare' || visual.layout === 'steps';
    const w = narrow ? 344 : 728;
    for (const [i, panel] of visual.panels.entries()) {
      const x = visual.layout === 'steps' ? 514 : 124 + i * 392;
      const y = 548, h = 424, size = narrow ? 34 : 40;
      const lineY = (j: number) => 157 + j * 88;
      const card = await art(`panel-${i}`, w, h, a => {
        a.box(4, 8, w - 4, h - 8, 24, p.ink, .08);
        a.box(0, 0, w - 4, h - 8, 24, p.white);
        a.box(0, 0, w - 4, 76, 24, p.field);
        a.box(0, 45, w - 4, 31, 0, p.field);
        a.line([28, 76], [w - 32, 76], 2, p.line);
        for (let j = 0; j < panel.lines.length; j++) {
          if (panel.focus === j) {
            a.box(16, lineY(j) - 32, w - 36, 64, 12, p.accent, .55);
            a.box(16, lineY(j) - 25, 4, 50, 2, p.punch);
          } else if (j < panel.lines.length - 1) a.line([28, lineY(j) + 42], [w - 32, lineY(j) + 42], 1, p.line);
        }
      });
      const beat = visual.layout === 'compare' ? i : 0;
      layers.push(motion(card, x, y, 0, 24, 0, .46, 0, beat));
      textSlots.push({text: panel.title, x: x + 28, y: y + 38, size: 30, color: p.soft, beat});
      panel.lines.forEach((text, j) => textSlots.push({text, x: x + 28, y: y + lineY(j), size, color: p.ink, beat}));
    }
    if (visual.layout === 'steps') {
      for (let i = 0; i < count; i++) {
        const node = await art(`step-${i}`, 344, 104, a => {
          a.disc(29, 49, 21, i === count - 1 ? p.punch : p.accent);
          for (let dot = 0; dot <= i; dot++) a.disc(29 + (dot - i / 2) * 8, 49, 2.6, p.ink);
          a.line([66, 80], [321, 80], 2, p.soft, .24);
        });
        const y = 584 + i * 120;
        layers.push(motion(node, 122, y, 0, 19, 0, .39, 0, i));
        labelSlots.push({x: 317, y: y + 49, beat: i});
      }
    } else {
      labelSlots.push(...Array.from({length: count}, (_, i) => ({x: count === 2 ? 296 + i * 392 : 488, y: 1018, beat: i})));
    }
  } else if (visual.layout === 'compare') {
    const other = await art('second', 344, 344, a => propPicture(a, visual.prop, p, p.punch));
    // A neutral seam, not a giant arrow claiming the second option wins.
    const axis = await art('axis', 36, 313, a => {
      for (let y = 18; y < 290; y += 21) a.disc(18, y, 2.4, p.soft, .56);
      a.disc(18, 149, 14, p.white);
      for (const y of [145, 153]) a.line([12, y], [24, y], 2.8, p.ink);
    });
    layers.push(motion(prop, 116, 615, 52, 13, .02, .46), motion(axis, 469, 629, 0, 18, 0, .35, 0, 1),
      motion(other, 514, 615, 25, 22, 0, .52, 0, 1));
    labelSlots.push({x: 288, y: 1001, beat: 0}, {x: 686, y: 1001, beat: 1});
  } else if (visual.layout === 'steps') {
    layers.push(motion(prop, 514, 638, -24, -29, .04, .54));
    for (let i = 0; i < count; i++) {
      const node = await art(`step-${i}`, 344, 104, a => {
        if (i > 0) a.line([29, 2], [29, 38], 2, p.soft, .43);
        a.disc(29, 49, 21, i === count - 1 ? p.punch : p.accent);
        for (let dot = 0; dot <= i; dot++) a.disc(29 + (dot - i / 2) * 8, 49, 2.6, p.ink);
        a.line([66, 80], [321, 80], 2, p.soft, .24);
      });
      const y = 640 + i * 104;
      layers.push(motion(node, 122, y, 0, 19, 0, .39, 0, i));
      labelSlots.push({x: 317, y: y + 49, beat: i});
    }
  } else {
    const explain = visual.layout === 'explain';
    const resolve = visual.layout === 'resolve';
    const x = explain ? 313 : resolve ? 315 : 276;
    const y = explain ? 599 : resolve ? 612 : 635;
    layers.push(motion(prop, x, y, explain ? 37 : -24, explain ? -30 : 38, 0, .59));
    if (explain) {
      // Highlight an actual detail on each prop (price strip, hands, selected date, etc.).
      const region: Record<Prop, [number, number, number, number]> = {
        phone: [112, 104, 125, 77], screen: [135, 150, 129, 43],
        document: [104, 140, 132, 91], photo: [143, 177, 120, 39], receipt: [106, 201, 125, 45], clock: [141, 92, 93, 121],
        calendar: [172, 171, 55, 47], chat: [94, 108, 110, 49], bag: [93, 163, 138, 61], book: [109, 101, 121, 81],
      };
      const [ax, ay, w, h] = region[visual.prop];
      const mark = await art('focus', w, h, a => {
        a.box(0, 0, w, h, 13, p.punch, .19);
        const len = Math.min(17, Math.floor(h / 4));
        for (const [cx, cy, dx, dy] of [[3, 3, 1, 1], [w - 3, 3, -1, 1], [3, h - 3, 1, -1], [w - 3, h - 3, -1, -1]] as const) {
          a.line([cx, cy + dy * len], [cx, cy], 4, p.ink); a.line([cx, cy], [cx + dx * len, cy], 4, p.ink);
        }
      });
      // Begin after camera/hero settle in a normal-length shot.
      layers.push(motion(mark, x + ax, y + ay, 22, -14, .15, .32, 0, count > 1 ? 1 : 0));
    } else if (resolve) {
      const mark = await art('underline', 262, 36, a => {
        a.line([17, 13], [220, 13], 3, p.soft, .48);
        a.line([100, 13], [154, 13], 5, p.punch);
        a.disc(241, 13, 6, p.accent);
      });
      layers.push(motion(mark, 358, 1021, 0, 11, 0, .40, 0, 0));
    }
    labelSlots.push(...[0, 1].map(i => ({x: count === 2 ? 292 + i * 372 : 488, y: 993, beat: i})));
  }
  return {background, palette: p, layers, labelSlots, textSlots, hero: layers[0]!, prop: visual.prop};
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
export const LIFE_MOTION_RENDERER = 'editorial-illustration-v3';
