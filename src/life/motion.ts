/** Offline illustration compositor: bounded geometry, deterministic easing, no browser or model dependency. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CANVAS_HEIGHT, CANVAS_WIDTH, type CanvasLayer, type LifeCanvas } from './canvas.ts';
import { LIFE_MOBILE } from './mobile-layout.ts';
import type { LifeVideoLook } from './creative-direction.ts';

import { proofKey } from './proof-images.ts';
import { LIFE_LAYOUTS, LIFE_PROPS, layoutUnits, proofViewport, type LifePanel } from './visual-contract.ts';
export { LIFE_LAYOUTS, LIFE_PROPS } from './visual-contract.ts';
type Layout = typeof LIFE_LAYOUTS[number];
type Prop = typeof LIFE_PROPS[number];
export interface LifeVisual {
  layout: Layout;
  prop: Prop;
  labels?: string[];
  panels?: LifePanel[];
  canvas?: LifeCanvas;
  /** Computed after wrapping, never accepted from editorial JSON. */
  studioPoster?: boolean;
  followSteps?: boolean;
}
type Colour = string;
type Palette = { paper: Colour; ink: Colour; soft: Colour; field: Colour; line: Colour; punch: Colour; accent: Colour; white: Colour };
export const LIFE_PALETTES: readonly Palette[] = [
  { paper: 'F6EDD8', ink: '183632', soft: '49615B', field: 'E2EDCC', line: 'C9D3B0', punch: 'EE7758', accent: 'B8D16C', white: 'FFF9ED' },
  { paper: 'E9EEF6', ink: '212A49', soft: '535E78', field: 'DBE4F4', line: 'B8C8E5', punch: 'FF8267', accent: 'AFC6F0', white: 'FAFCFF' },
  { paper: 'F8EDDD', ink: '432B27', soft: '6E544C', field: 'F0D9CA', line: 'DFC4B2', punch: 'E66B58', accent: 'F1BD75', white: 'FFF9EF' },
  { paper: 'F4F0E6', ink: '26263A', soft: '524F61', field: 'E5DEEB', line: 'C8C1CF', punch: 'E77850', accent: 'BDB5DF', white: 'FFFBF4' },
];
const byProp: Record<Prop, 0 | 1 | 2 | 3> = {
  phone: 1, screen: 1, document: 0, photo: 3, chat: 2, receipt: 0, clock: 1, calendar: 2, bag: 0, book: 3,
};
// Media palettes are tuned for ink/background contrast, not chosen randomly by episode ID.
const lookPalettes: Record<LifeVideoLook, Palette> = {
  documentary: {paper:'F1EBDE', ink:'253633', soft:'4D615A', field:'DDE1D0', line:'C9CEBB', punch:'AB472A', accent:'E1C876', white:'FFFCF3'},
  'proof-board': {paper:'E4EDF0', ink:'18323F', soft:'395968', field:'D5E3E8', line:'C0D1D5', punch:'C55431', accent:'AEDAC9', white:'FAFFFF'},
  'kinetic-type': {paper:'F3EBDC', ink:'232135', soft:'534965', field:'E4DCEE', line:'D0C5D8', punch:'6948C0', accent:'F6BF52', white:'FFF9F0'},
  studio: {paper:'EFE8E1', ink:'302834', soft:'625065', field:'EADBD6', line:'CDBFC9', punch:'F29776', accent:'C4ADF0', white:'FFFAF6'},
  workflow: {paper:'EBEFEA', ink:'1D373A', soft:'416059', field:'DBE8E1', line:'B7CCC5', punch:'1A7661', accent:'BADA89', white:'FBFFFB'},
};
export const lifePaletteFor = (prop: Prop, look?: LifeVideoLook): Palette => look ? lookPalettes[look] : LIFE_PALETTES[byProp[prop]]!;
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

export interface RegisteredSurface { dx: number; dy: number; beat?: number; length: number }
export interface Layer {
  canvasLayer?: CanvasLayer;
  file: string; before?: string; x: number; y: number; dx: number; dy: number; delay: number; length: number; drift: number;
  beat?: number; surface?: RegisteredSurface; wipe?: {width: number; height: number; axis?: 'x' | 'y'};
  track?: readonly {x: number; y: number; beat: number}[];
  /** Row offsets relative to the final pose; never moves a glyph or a verified image. */
  readingOffsets?: readonly number[];
}
export interface LifeMotion {
  look?: LifeVideoLook; background: string; hero: Layer; prop: Prop; palette: Palette; layers: Layer[];
  labelSlots: { x: number; y: number; beat: number; surface?: RegisteredSurface }[];
  textSlots: {canvasLayer?: CanvasLayer; text: string; x: number; y: number; size: number; color: Colour; beat?: number; weight?: number; surface?: RegisteredSurface}[];
  /** Authored type lives on a registered surface; never move the sheet separately from the glyphs. */
  fixedSurface: boolean;
  evidenceReady: boolean;
}
const motion = (file: string, x: number, y: number, dx = 0, dy = -40, delay = 0, length = .56, drift = 0, beat?: number): Layer =>
  ({file, x, y, dx, dy, delay, length, drift, beat});

/** FFmpeg expressions receive numbers selected by code, never editorial text. */
export function eased(clock: string, delay: number, length: number): string {
  return `pow(1-clip((${clock}-${delay.toFixed(3)})/${length.toFixed(3)},0,1),3)`;
}

/** Each incoming sentence owns just its own transition. Use the local clip clock so
 * uneven speech and extra sentences cannot shift or replay earlier emphasis. */
export function readingShift(offsets: readonly number[], cue: number, cueSeconds: number): string {
  if (cue === 0) return String(offsets[0]);
  if (cue >= offsets.length) return '0';
  const start = offsets[cue - 1]!, end = offsets[cue]!;
  const u = `clip(t/${Math.min(.34, cueSeconds * .5).toFixed(4)},0,1)`;
  return `${start}+(${end-start})*${u}*${u}*(3-2*${u})`;
}

function readingBand(a: Art, x: number, y: number, width: number, height: number, p: Palette,
  look?: LifeVideoLook, moving = false) {
  const sharp = look === 'kinetic-type' || look === 'documentary';
  a.box(x, y, width, height, sharp ? 0 : 8, p.accent, moving ? .83 : .47);
  if (moving) {
    a.box(x, y, 6, height, sharp ? 0 : 3, p.punch);
    // The margin tab is attached to the reading strip, not to a guessed button.
    a.line([x+width-8,y+8],[x+width-8,y+height-8],2,p.ink,.35);
  }
}

/** Only an identical authored stage can survive a shot change; never carry stale values into a new claim. */
export function sameEvidenceStage(previous: LifeVisual | undefined, current: LifeVisual): boolean {
  return !!previous?.panels?.length && !!current.panels?.length && previous.prop === current.prop && previous.layout === current.layout
    && JSON.stringify(previous.panels) === JSON.stringify(current.panels)
    && JSON.stringify(previous.labels ?? []) === JSON.stringify(current.labels ?? []);
}

/** One registered transform for surface, crop and glyphs. Short cues settle before they end.
 * This is a shot entrance, not camera drift or an inferred simulation of a tool operation. */
export function surfaceTiming(surface: RegisteredSurface, enterAt: (beat: number) => number, duration: number) {
  const delay = surface.beat === undefined ? 0 : enterAt(surface.beat);
  const hold = Math.min(.10, duration * .15);
  return {delay, length: Math.max(1 / 30, Math.min(surface.length, duration - delay - hold))};
}
export function surfaceTransform(surface: RegisteredSurface, clock: string, enterAt: (beat: number) => number, duration: number) {
  const {delay,length} = surfaceTiming(surface,enterAt,duration);
  const u = `clip((${clock}-${delay.toFixed(3)})/${length.toFixed(3)},0,1)`;
  // Smoothstep is bounded with zero velocity at both ends; never overshoot small text/crop margins.
  const remaining = `(1-${u}*${u}*(3-2*${u}))`;
  return {x:`${surface.dx}*${remaining}`,y:`${surface.dy}*${remaining}`,alpha:u};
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

export async function prepareLifeBackdrop(work: string, p: Palette, look?: LifeVideoLook, withCaption = true, poster = false): Promise<string> {
  const bg = new Art(W, H);
  bg.paper(p.paper, p.white, p.field);
  if (poster) {
    // Asymmetric colour blocks outside the reading area. The image itself stays uncropped.
    bg.disc(1040,55,318,p.accent);
    bg.disc(1040,55,220,p.paper);
    bg.disc(89,44,102,p.punch);
    bg.box(0,973,W,H-973,0,p.ink);
    bg.box(0,973,72,210,0,p.punch);
    bg.box(72,973,10,210,0,p.accent);
    bg.line([116,1117],[858,1117],2,p.line,.55);
    bg.disc(964,1728,253,p.accent);
    bg.disc(964,1728,178,p.ink);
    bg.line([-25,1820],[316,1668],100,p.punch);
    if (withCaption) bg.box(caption.x,caption.y,caption.width,caption.height,24,p.white);
  } else if (look === 'documentary') {
    // A clipped broadsheet edge, binding stitches and a fine double rule. The evidence itself stays untouched.
    bg.box(72, 160, 830, 1400, 0, p.white, .58);
    bg.line([92,170],[92,1530],2,p.soft,.28);
    for (let y=311; y<1450; y+=115) bg.line([78,y],[101,y],2,p.ink,.33);
    bg.line([120,279],[852,279],3,p.ink); bg.line([120,287],[852,287],1.5,p.soft);
  } else if (look === 'proof-board') {
    // A registration grid, not a chart: no invented scales, quantities or implied winner.
    for (let x=80; x<W; x+=64) bg.line([x,0],[x,H],1,p.soft,.12);
    for (let y=74; y<H; y+=64) bg.line([0,y],[W,y],1,p.soft,.12);
    for (const x of [94,892]) for (const y of [293,1065]) {
      bg.line([x-10,y],[x+10,y],2,p.soft); bg.line([x,y-10],[x,y+10],2,p.soft);
    }
    bg.line([120,279],[852,279],2,p.soft,.55);
  } else if (look === 'kinetic-type') {
    // Print-poster geometry: the purple margin and misregistered ink live outside the reading lanes.
    bg.box(0,0,65,H,0,p.punch); bg.box(67,0,9,H,0,p.ink);
    bg.line([910,222],[1150,391],43,p.accent); bg.line([930,272],[1168,441],12,p.ink);
    bg.line([120,280],[318,280],12,p.ink); bg.line([325,280],[457,280],12,p.punch);
    bg.box(120,1055,733,5,0,p.ink); bg.box(775,1041,77,14,0,p.accent);
  } else if (look === 'studio') {
    // Give the work the first half of the screen. The headline follows the image, like a catalogue caption.
    bg.box(0,292,W,470,0,p.ink); bg.box(0,751,W,11,0,p.punch);
    for (const x of [92,888]) for(let y=328;y<740;y+=40) bg.box(x,y,10,16,2,p.white,.58);
    bg.line([120,831],[852,831],2,p.soft,.62);
  } else if (look === 'workflow') {
    // A routed margin and an input/output bench rather than another page of stacked cards.
    bg.box(75,185,9,1290,4,p.line); bg.disc(79,250,10,p.punch); bg.disc(79,1061,10,p.ink);
    bg.box(100,533,777,447,24,p.field); bg.line([120,279],[852,279],3,p.soft,.40);
    for (let x=127; x<849; x+=18) bg.disc(x,1057,1.8,p.soft,.55);
  } else {
    bg.disc(643,835,530,p.white,.21); bg.disc(979,920,453,p.field,.30); bg.disc(969,1622,364,p.field,.16);
    for(let i=0; i<6; i++) bg.line([878,665+i*20],[1040,819+i*20],2,p.soft,.085);
    bg.line([120,280],[852,280],2,p.soft,.28);
  }
  bg.disc(129,246,look==='proof-board'?5:9,p.punch);
  if (withCaption && !poster) bg.box(caption.x,caption.y,caption.width,caption.height,look==='kinetic-type'?3:24,p.ink);
  const file = poster ? (withCaption ? 'studio.pam' : 'studio-cover.pam') : (withCaption ? 'life-paper.pam' : 'life-cover-paper.pam');
  await bg.save(join(work, file));
  return file;
}

export async function canvasBackdrop(work: string, color: string, withCaption = true) {
  const plate = new Art(W,H);
  plate.box(0,0,W,H,0,color);
  if (withCaption) plate.box(caption.x,caption.y,caption.width,caption.height,18,'171C22');
  const file = `canvas-${color}-${withCaption ? 'video' : 'cover'}.pam`;
  await plate.save(join(work,file));
  return file;
}

// 几何层由远及近，文字在最上层，由同一组坐标带着移动。图片只能引用已通过验证的文件。
async function canvasMotion(work: string, prefix: string, canvas: LifeCanvas, prop: Prop, palette: Palette,
  background: string, verified: ReadonlyMap<string,string>): Promise<LifeMotion> {
  const layers: Layer[] = [], textSlots: LifeMotion['textSlots'] = [];
  for (const [i,layer] of canvas.layers.entries()) {
    let art: Art | undefined;
    for (const cmd of layer.draw) {
      const [kind,x,y] = cmd;
      if (kind === 'text') {
        textSlots.push({canvasLayer:layer,x:safe.left+x,y:safe.top+y,size:cmd[3],color:cmd[4],text:cmd[5]});
      } else if (kind === 'image') {
        const file = verified.get(proofKey(cmd[5],cmd[3],cmd[4]));
        if (!file) throw new Error('canvas 裁片未经校验');
        layers.push({...motion(file,safe.left+x,safe.top+y,0,0),canvasLayer:layer});
      } else {
        art ??= new Art(CANVAS_WIDTH,CANVAS_HEIGHT);
        if (kind === 'line') art.line([x,y],[cmd[3],cmd[4]],cmd[5],cmd[6]);
        if (kind === 'disc') art.disc(x,y,cmd[3],cmd[4]);
        if (kind === 'box') art.box(x,y,cmd[3],cmd[4],cmd[5],cmd[6]);
      }
    }
    if (art) {
      const file = `${prefix}-layer-${i}.pam`;
      await art.save(join(work,file));
      layers.push({...motion(file,safe.left,safe.top,0,0),canvasLayer:layer});
    }
  }
  return {background,prop,palette,layers,hero:layers[0]!,textSlots,labelSlots:[],fixedSurface:true,evidenceReady:true};
}

export async function prepareMotion(work: string, prefix: string, visual: LifeVisual, p: Palette, background: string, opening = false, verified: ReadonlyMap<string, string> = new Map(), look?: LifeVideoLook): Promise<LifeMotion> {
  if (visual.canvas) return canvasMotion(work,prefix,visual.canvas,visual.prop,p,background,verified);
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
  const imageLayer = (panel: LifePanel, port: {width: number; height: number}, x: number, y: number, beat?: number): Layer => {
    const crop = (sha: string) => {
      const file = verified.get(proofKey(sha, port.width, port.height));
      if (!file) throw new Error('裁片未经验证，不能用文字或图标代替');
      return file;
    };
    const layer = motion(crop(panel.image_sha256!), x, y, 0, 0, 0, .2, 0, beat);
    if (panel.before_sha256) layer.before = crop(panel.before_sha256);
    return layer;
  };
  if (visual.studioPoster && visual.panels) {
    const port = proofViewport(visual.layout, 1, true);
    const top = visual.layout === 'compare' ? 486 : visual.layout === 'moment' ? 296 : 424;
    for (const [i, panel] of visual.panels.entries()) {
      const x = 116 + i * 380;
      layers.push(imageLayer(panel, port, x, top));
      textSlots.push({text:panel.title,x,y:1012,size:31,color:p.accent,weight:1},
        {text:panel.lines[0]!,x,y:1068,size:panel.focus === 0 ? 42 : 38,color:p.white,weight:1,beat:opening ? undefined : i});
    }
    for (let i = 0; i < count; i++) labelSlots.push({x:298 + i * 380, y:441, beat:i});
  } else if (look === 'documentary' && visual.layout === 'compare' && visual.panels?.length === 2
      && visual.panels.every(panel => !panel.image_sha256)) {
    // Two source excerpts on one reading axis. Never stack proof images into differently sized viewports.
    const rows = Math.max(...visual.panels.map(panel=>panel.lines.length));
    const lineY = (line: number) => rows === 1 ? 95 : rows === 2 ? 55 + line * 78 : 39 + line * 55;
    for (const [i,panel] of visual.panels.entries()) {
      const y = 548 + i * 218, beat = !opening && i === 1 ? 1 : undefined;
      const surface: RegisteredSurface | undefined = opening ? undefined : {dx:0,dy:18,beat,length:.38};
      const layerStart = layers.length, textStart = textSlots.length;
      const strip = await art(`excerpt-${i}`,728,197,a => {
        a.box(3,6,724,189,3,p.ink,.11); a.box(0,0,723,189,1,p.white);
        a.line([14,12],[14,175],2,p.punch,.7); a.line([286,20],[286,169],1,p.line);
        if (panel.focus !== undefined && panel.lines.length > 1)
          readingBand(a,302,lineY(panel.focus)-23,395,46,p,look);
        for(let j=0;j<rows-1;j++) a.line([305,lineY(j)+29],[701,lineY(j)+29],1,p.line);
      });
      layers.push(motion(strip,124,y,0,0,0,.2,0,beat));
      textSlots.push({text:panel.title,x:150,y:y+57,size:30,color:p.ink,beat,weight:1});
      panel.lines.forEach((text,j) => textSlots.push({text,x:437,y:y+lineY(j),size:panel.focus===j?42:35,
        color:panel.focus !== undefined && panel.focus !== j ? p.soft : p.ink,beat,weight:panel.focus===j?2:1}));
      if (panel.focus !== undefined) {
        const sw = 374, sh = 10;
        const underline=await art(`excerpt-stroke-${i}`,sw,sh,a => {
          a.line([2,5],[sw-3,3],3.5,p.punch); a.line([6,8],[sw*.59,7],1,p.punch,.60);
        });
        layers.push({...motion(underline,434,y+lineY(panel.focus)+23,0,0,.03,.38,0,i),wipe:{width:sw,height:sh}});
      }
      for (const layer of layers.slice(layerStart)) layer.surface = surface;
      for (const text of textSlots.slice(textStart)) text.surface = surface;
      labelSlots.push({x:265,y:y+123,beat:i,surface});
    }
  } else if (visual.panels) {
    const narrow = visual.layout === 'compare' || visual.layout === 'steps';
    const w = narrow ? 344 : 728, y = 548, h = 424;
    const centers: number[][] = [];
    for (const [i, panel] of visual.panels.entries()) {
      const layerStart = layers.length, textStart = textSlots.length;
      const x = visual.layout === 'steps' && look !== 'workflow' ? 514 : 124 + i * 392;
      // The same y grid on both sides makes a field comparison honest even for asymmetric samples.
      const rows = visual.layout === 'compare' ? Math.max(...visual.panels.map(v => v.lines.length)) : panel.lines.length;
      const port = proofViewport(visual.layout, rows);
      const lineY = (j: number) => panel.image_sha256 ? 80 + port.height + 31 + j * 49
        : rows === 1 ? 236 : rows === 2 ? 186 + j * 103 : 151 + j * 89;
      const bandWidth = w - 44, bandHeight = panel.image_sha256 ? 44 : 66;
      centers.push(panel.lines.map((_, j) => lineY(j)));
      const isFilm = look === 'studio' || (!look && visual.prop === 'photo');
      const isWindow = !look && (visual.prop === 'screen' || visual.prop === 'phone');
      const isPaper = look === 'documentary' || (!look && ['document','receipt','book','calendar'].includes(visual.prop));
      const headerColour = isFilm || isWindow || look === 'proof-board' ? p.white : p.ink;
      const card = await art(`panel-${i}`, w, h, a => {
        const edge = w - 6;
        if (look !== 'kinetic-type') a.box(5, 8, edge, h - 10, 13, p.ink, .11);
        if (look === 'proof-board') {
          a.box(0,0,edge,h-8,3,p.ink);
          a.box(3,66,edge-6,h-78,1,p.white);
          for(let k=16;k<edge-12;k+=16) a.line([k,h-16],[k,h-(k%32?20:25)],1,p.soft,.5);
        } else if (look === 'kinetic-type') {
          a.box(0,0,edge,75,0,p.accent);
          a.box(0,75,edge,5,0,p.ink); a.box(0,h-17,edge,7,0,p.ink);
        } else if (look === 'workflow') {
          a.box(0,0,edge,h-9,23,p.white);
          a.box(9,10,edge-18,59,15,p.field); a.disc(edge-25,39,5,p.punch);
        } else if (isFilm) {
          // A contact-print mount: actual authored values sit inside the unbranded viewing aperture.
          a.box(0, 0, edge, h - 9, 10, p.ink);
          a.box(10, 75, edge - 20, h - 121, 3, p.white);
          for (let k = 18; k < edge - 14; k += 29) a.box(k, h - 32, 13, 7, 2, p.paper, .68);
          a.disc(edge - 22, 39, 4.5, p.punch);
        } else if (isWindow) {
          a.box(0, 0, edge, h - 9, 18, p.ink);
          a.box(4, 77, edge - 8, h - 91, 13, p.white);
          a.box(4, 71, edge - 8, 24, 0, p.white);
          for (let k = 0; k < 3; k++) a.disc(edge - 42 + k * 10, 39, 2.8, p.white, .72);
        } else if (isPaper) {
          a.box(0, 0, edge, h - 15, 5, p.white);
          a.line([19, 16], [19, h - 30], 2, p.punch, .52);
          a.line([29, 78], [edge - 20, 78], 2, p.ink, .66);
          if (visual.prop === 'receipt') {
            for (let k = 35; k < edge - 24; k += 18) a.line([k, h - 39], [k + 7, h - 39], 2, p.soft, .65);
          } else {
            a.line([edge - 27, 13], [edge - 13, 27], 2, p.ink, .36);
            a.line([edge - 27, 13], [edge - 27, 27], 2, p.ink, .36);
            a.line([edge - 27, 27], [edge - 13, 27], 2, p.ink, .36);
          }
        } else {
          a.box(0, 0, edge, h - 9, visual.prop === 'chat' ? 31 : 13, p.white);
          a.box(0, 12, 7, 53, 3, p.punch);
          a.line([28, 78], [edge - 25, 78], 2, p.line);
        }
        if (panel.image_sha256) {
          // Same viewfinder and orientation for each approved crop. No drawing in the image area.
          a.box(21, 77, port.width + 6, port.height + 6, 4, p.line);
          a.box(24, 80, port.width, port.height, 0, p.white);
        }
        for (let j = 0; j + 1 < panel.lines.length; j++) {
          const y = lineY(j) + (panel.image_sha256 ? 25 : 44);
          a.line([28, y], [edge - 24, y], 1.5, p.line, .78);
        }
        // Keep context legible and approved pixels untinted. Kinetic type already
        // paints its own solid swash, so it does not need a second backdrop.
        if (look && look !== 'kinetic-type' && panel.lines.length > 1 && panel.focus !== undefined && !panel.focus_path)
          readingBand(a,21,lineY(panel.focus)-bandHeight/2,bandWidth,bandHeight,p,look);
      });
      // Both opening conditions are already readable before narration. Later comparisons can stage the second side.
      const beat = !opening && !visual.panels.some(p => p.before_sha256) && visual.layout === 'compare' && i === 1 ? 1 : undefined;
      // Finish entry before the first reading shift, even on a minimum .2 s sentence.
      const surface: RegisteredSurface | undefined = opening || visual.panels.some(p => p.before_sha256) ? undefined : {dx:visual.layout==='compare'?(i?-18:18):0,
        dy:visual.layout==='compare'?0:18,beat,length:panel.focus_path ? .15 : .38};
      layers.push(motion(card, x, y, 0, 0, 0, .2, 0, beat));
      if (panel.image_sha256) {
        layers.push(imageLayer(panel, port, x + 24, y + 80, beat));
      }
      textSlots.push({text: panel.title, x: x + 32, y: y + 40, size: 30, color: headerColour, beat, weight: 1});
      for (const [j, text] of panel.lines.entries()) {
        const max = narrow ? 8 : 16;
        const fitsLarge = layoutUnits(text) <= max * .73;
        const emphasized = panel.focus_path ? panel.focus_path.includes(j) : panel.focus === j;
        const size = narrow ? (fitsLarge && emphasized ? (panel.image_sha256 ? 39 : 46) : 34)
          : (fitsLarge && emphasized ? (panel.image_sha256 ? 43 : 55) : 40);
        const color = panel.focus !== undefined && !emphasized ? p.soft : p.ink;
        textSlots.push({text, x: x + 32, y: y + lineY(j), size, color, beat, weight: emphasized ? 2 : 1});
      }
      if (panel.focus_path && panel.focus !== undefined) {
        const target = lineY(panel.focus);
        const file = await art('reading-band',bandWidth,bandHeight,a => readingBand(a,0,0,bandWidth,bandHeight,p,look,true));
        layers.push({...motion(file,x+21,y+target-bandHeight/2,0,0),
          readingOffsets: panel.focus_path.map(row => lineY(row) - target)});
      } else if (panel.focus !== undefined) {
        // An annotation follows the spoken comparison/condition; it never covers or moves the text.
        const mw = w - 44, mh = panel.image_sha256 ? 44 : 62;
        const focusBeat = visual.layout === 'compare' ? i : visual.layout === 'explain' ? 1 : 0;
        if (look === 'studio' || look === 'proof-board') {
          // Film aperture closes vertically; a proof comparator registers matching rows from the sides.
          // Neither effect translates the document, the image it contains or any authored wording.
          const film = look === 'studio';
          const ph = film && panel.image_sha256 ? port.height + 8 : mh;
          const pw = film && panel.image_sha256 ? port.width + 8 : mw;
          const fx = x + (film && panel.image_sha256 ? 20 : 21);
          const fy = y + (film && panel.image_sha256 ? 76 : lineY(panel.focus) - mh/2);
          for (const side of [0,1] as const) {
            const sw = film ? pw : 14, sh = film ? 14 : ph;
            const mark = await art(`panel-register-${i}-${side}`,sw,sh,a => {
              if (film) {
                const cy = side === 0 ? 2 : sh-3;
                for (const cx of [2,sw-3]) {
                  a.line([cx,cy],[cx+(cx===2?11:-11),cy],3,p.punch);
                  a.line([cx,cy],[cx,cy+(side===0?10:-10)],3,p.punch);
                }
              } else {
                const cx = side === 0 ? 2 : sw-3;
                a.line([cx,2],[cx,sh-3],2.5,p.punch);
                for (const cy of [2,sh-3]) a.line([cx,cy],[cx+(side===0?9:-9),cy],2.5,p.punch);
              }
            });
            layers.push(motion(mark,fx+(!film&&side?pw-sw:0),fy+(film&&side?ph-sh:0),
              film?0:(side?10:-10),film?(side?8:-8):0,0,.29,0,focusBeat));
          }
        } else {
          const file = await art(`panel-mark-${i}`, mw, mh, a => {
            if (look === 'documentary') {
              a.line([4,mh-7],[mw-5,mh-10],4,p.punch); a.line([6,mh-3],[mw*.61,mh-5],1.5,p.punch,.58);
            } else if (look === 'workflow') {
              a.box(0,3,5,mh-6,2,p.punch); a.line([12,mh-4],[mw-3,mh-4],2,p.punch,.46);
            } else {
              a.box(0,1,mw,mh-2,look==='kinetic-type'?0:isFilm?2:6,p.accent,.72);
              a.box(0,6,5,mh-12,2,p.punch);
            }
          });
          layers.push({...motion(file, x + 21, y + lineY(panel.focus) - mh / 2, 0, 0, .04, .31, 0, focusBeat), wipe: {width: mw, height: mh}});
        }
      }
      for (const layer of layers.slice(layerStart)) layer.surface = surface;
      for (const text of textSlots.slice(textStart)) text.surface = surface;
    }
    if (visual.layout === 'compare' && visual.panels[0]?.focus !== undefined
      && visual.panels[0].focus === visual.panels[1]?.focus) {
      // Align corresponding fields without claiming either side wins.
      const mark = await art('registration', 38, 18, a => {
        a.line([2, 9], [36, 9], 2.5, p.soft);
        a.line([2, 4], [2, 14], 3, p.soft); a.line([36, 4], [36, 14], 3, p.soft);
      });
      layers.push(motion(mark, 473, y + centers[0]![visual.panels[0].focus]! - 9, 0, 0, .04, .23, 0, 1));
    }
    if (visual.layout === 'steps') {
      for (let i = 0; i < count; i++) {
        const node = await art(`step-${i}`, 344, 104, a => {
          a.disc(29, 49, 21, i === count - 1 ? p.punch : p.accent);
          for (let dot = 0; dot <= i; dot++) a.disc(29 + (dot - i / 2) * 8, 49, 2.6, p.ink);
          a.line([66, 80], [321, 80], 2, p.soft, .24);
        });
        const y = 584 + i * 120;
        const nodeX=look === 'workflow' ? 514 : 122;
        layers.push(motion(node, nodeX, y, 0, 19, 0, .39, 0, i));
        labelSlots.push({x: nodeX + 195, y: y + 49, beat: i});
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
  // Motion is attached to a task object, not an episode-wide pulse loop. The marker moves only when the narrated action changes.
  if ((look === 'workflow' || visual.followSteps) && visual.layout === 'steps' && labelSlots.length >= 2) {
    const x = labelSlots[0]!.x - 195 + 16;
    const file = await art('route-cursor', 26, 26, a => {
      a.disc(13,13,12.5,p.ink); a.disc(13,13,7.5,p.accent); a.disc(13,13,3.2,p.ink);
    });
    const track = labelSlots.map(slot => ({x, y:slot.y - 13, beat:slot.beat}));
    for (let i=1;i<track.length;i++) {
      const start=track[i-1]!, end=track[i]!, h=Math.round(end.y-start.y-42);
      if(h<=0) continue;
      const trace=await art(`route-trace-${i}`,4,h,a=>a.line([2,0],[2,h],2.5,p.punch,.70));
      layers.push({...motion(trace,x+11,start.y+34,0,0,0,.32,0,end.beat),wipe:{width:4,height:h,axis:'y'}});
    }
    layers.push({...motion(file,x,track.at(-1)!.y,0,0,0,.32),track});
  }
  if (look === 'studio' && !visual.studioPoster) {
    // Move an entire registered surface, its crop, annotations and glyphs together.
    for (const layer of layers) {
      layer.y -= 220;
      if (layer.track) layer.track = layer.track.map(stop => ({...stop,y:stop.y-220}));
    }
    for (const slot of [...labelSlots,...textSlots]) slot.y -= 220;
  }
  return {look, background, palette:p, layers, labelSlots, textSlots, hero:layers[0]!, prop:visual.prop, fixedSurface:!!visual.panels,evidenceReady:opening&&!!visual.panels};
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
export const LIFE_MOTION_RENDERER = 'evidence-reading-v7';
