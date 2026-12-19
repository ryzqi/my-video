/** Native 3:4 print covers. Decorative marks are original; every example/caption is from this edition.
 * No SVG delegate, browser, remote art, automatic claim generation, or video-frame capture. */
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {LifeNoteCard, LifeNoteCoverLayout} from './editorial.ts';
import {draw, wrap, writeTextLines} from './media.ts';
import type {LifeVisual} from './motion.ts';
import {proofKey} from './proof-images.ts';
import {LIFE_BRAND, layoutUnits, proofViewport} from './visual-contract.ts';

type PrintCover = Exclude<LifeNoteCoverLayout, 'headline-first' | 'illustration-first'>;
type PrintPage = {headline: string[]; detail: string[]};
type Point = readonly [number, number];
type Slot = {text: string; x: number; y: number; size: number; ink: string; strong?: boolean};
type ImageSlot = {file: string; x: number; y: number; w: number; h: number};
const W = 1080, H = 1440;
export const alternateNoteCover = (selected: LifeNoteCoverLayout): LifeNoteCoverLayout => ({
  'headline-first': 'illustration-first', 'illustration-first': 'headline-first',
  'split-proof': 'field-guide', 'field-guide': 'type-poster', 'type-poster': 'split-proof', 'contact-sheet': 'split-proof',
} as const)[selected];

/** Small opaque print plate. All coordinates and paint values originate here, never in a draft. */
class Plate {
  private readonly pixels: Buffer;
  private readonly colours = new Map<string, Buffer>();
  constructor(colour: string) {this.pixels = Buffer.alloc(W * H * 3, this.rgb(colour));}
  private rgb(c: string) {
    const cached = this.colours.get(c);
    if (cached) return cached;
    const bytes = Buffer.from(c, 'hex'); this.colours.set(c, bytes); return bytes;
  }
  private span(left: number, right: number, y: number, c: string) {
    if (y < 0 || y >= H) return;
    const x0 = Math.max(0, Math.ceil(left)), x1 = Math.min(W, Math.ceil(right));
    if (x1 > x0) this.pixels.fill(this.rgb(c), 3 * (y * W + x0), 3 * (y * W + x1));
  }
  rect(x: number, y: number, w: number, h: number, c: string) {
    for (let row = Math.max(0, Math.ceil(y)); row < Math.min(H, y + h); row++) this.span(x, x + w, row, c);
  }
  poly(points: readonly Point[], c: string) {
    const ys = points.map(p => p[1]);
    for (let row = Math.max(0, Math.floor(Math.min(...ys))); row < Math.min(H, Math.max(...ys)); row++) {
      const y = row + .5, edges: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i]!, b = points[(i + 1) % points.length]!;
        if ((a[1] <= y && y < b[1]) || (b[1] <= y && y < a[1])) edges.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      edges.sort((a, b) => a - b);
      for (let i = 0; i + 1 < edges.length; i += 2) this.span(edges[i]!, edges[i + 1]!, row, c);
    }
  }
  disc(x: number, y: number, r: number, c: string) {
    for (let row = Math.max(0, Math.ceil(y - r)); row < Math.min(H, y + r); row++) {
      const half = Math.sqrt(Math.max(0, r * r - (row + .5 - y) ** 2)); this.span(x - half, x + half, row, c);
    }
  }
  crop(x: number, y: number, w: number, h: number, colour: string) {
    for (const [xx, yy, dx, dy] of [[x,y,1,1],[x+w,y,-1,1],[x,y+h,1,-1],[x+w,y+h,-1,-1]]) {
      this.rect(dx < 0 ? xx - 28 : xx, yy, 29, 3, colour);
      this.rect(xx, dy < 0 ? yy - 28 : yy, 3, 29, colour);
    }
  }
  async save(path: string) {await writeFile(path, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), this.pixels]));}
}

/** Resolves a real, permission-checked crop by the same key and viewport as the video.
 * A caption never comes from a different item than the image it captions. */
function specimenImages(visual: LifeVisual | undefined, files: Map<string, string>) {
  if (!visual?.panels?.some(p => p.image_sha256)) return [];
  const {width, height} = proofViewport(visual.layout, Math.max(...visual.panels.map(panel => panel.lines.length)));
  return visual.panels.map((panel, i) => {
    const file = panel.image_sha256 && files.get(proofKey(panel.image_sha256, width, height));
    if (!file) throw new Error('小红书封面缺少已校验的实操裁片，不能静默改画示意');
    return {file, caption: visual.layout === 'compare' ? visual.labels?.[i] ?? panel.title : panel.title};
  });
}

export async function preparePrintCover(input: {layout: PrintCover; work: string; prefix: string; page: PrintPage;
  compare: LifeNoteCard; example: LifeNoteCard; visual?: LifeVisual; files: Map<string, string>; propFile: string}) {
  const {layout, work, page, prefix, compare} = input;
  const real = specimenImages(input.visual, input.files);
  const images: ImageSlot[] = [], slots: Slot[] = [];
  const label = (text: string, x: number, y: number, size: number, ink: string, strong = false) =>
    slots.push({text, x, y, size, ink, strong});
  const block = (lines: string[], x: number, y: number, maxSize: number, width: number, leading: number, ink: string, strong = false) => {
    // Conservative width, including hanging punctuation. No untrusted strings enter the FFmpeg graph.
    const size = Math.min(maxSize, Math.floor(width / Math.max(1, ...lines.map(layoutUnits))));
    lines.forEach((line, row) => label(line, x, y + row * leading, size, ink, strong));
  };
  const title = (x: number, y: number, size: number, width: number, step: number, ink: string) =>
    block(page.headline, x, y, size, width, step, ink, true);
  const deck = (x: number, y: number, width: number, ink: string) => block(page.detail, x, y, 43, width, 55, ink);
  const art = (file: string, x: number, y: number, w: number, h: number) => images.push({file,x,y,w,h});
  const brand = LIFE_BRAND;
  let plate: Plate;

  if (layout === 'split-proof') {
    // A print spread, not a phone frame. A/B slots have identical geometry and no winner stamp.
    const ink = '172F34', cream = 'FBF5E8', blue = 'D6E9E7', apricot = 'F6D7BD';
    plate = new Plate(cream);
    plate.rect(72, 82, 60, 32, ink); plate.rect(102, 82, 30, 32, 'E78A59');
    label(brand, 156, 83, 29, ink); label('A / B', 875, 75, 43, ink, true);
    plate.rect(72, 149, 936, 4, ink);
    title(72, 223, 91, 936, 107, ink); deck(76, 469, 927, ink);
    const paired = real.length === 2;
    if (!paired && compare.items.length !== 2) throw new Error('双栏封面需要图文对照页已有的两项比较');
    for (let i = 0; i < 2; i++) {
      const x = 72 + i * 480, item = compare.items[i]!;
      plate.rect(x, 708, 456, 509, i ? apricot : blue);
      label(i ? 'B' : 'A', x + 26, 739, 74, ink, true);
      plate.rect(x + 28, 855, 400, 3, ink);
      if (paired) {
        art(real[i]!.file, x + 32, 881, 392, 175);
        block(wrap(real[i]!.caption, 13, layoutUnits, true), x + 28, 1092, 38, 400, 45, ink, true);
      } else {
        block(wrap(item.label, 12, layoutUnits, true), x + 28, 891, 43, 400, 50, ink, true);
        block(wrap(item.text, 13, layoutUnits, true), x + 28, 1018, 32, 399, 42, ink);
      }
    }
    plate.rect(72, 1289, 936, 3, ink); label('01 / 05', 838, 1321, 36, ink);
  } else if (layout === 'field-guide') {
    // An offset, tabbed paper folio. Its checklist quotes labels from the authored comparison page.
    const ink = '233E34', paper = 'FCF5DF', desk = '2B5346', brass = 'E4C16A';
    plate = new Plate(desk);
    plate.poly([[73,173],[73,94],[317,94],[357,134],[505,134],[505,230],[73,230]], brass);
    label('实操手记', 106, 108, 38, ink, true);
    plate.rect(107, 184, 892, 1118, '17382C');
    plate.poly([[75,161],[936,161],[1005,230],[1005,1279],[75,1279]], paper);
    plate.poly([[936,161],[936,230],[1005,230]], 'D7C8A1');
    for (const y of [292, 635, 997]) {plate.disc(98, y, 9, desk);}
    label(brand, 148, 222, 30, ink);
    plate.rect(147, 292, 741, 3, ink);
    title(145, 357, 84, 795, 100, ink); deck(147, 608, 791, ink);
    plate.rect(147, 830, 756, 4, ink); label('先分清', 146, 873, 34, ink, true);
    compare.items.slice(0, 2).forEach((item, i) => {
      const y = 981 + i * 96;
      plate.rect(150, y+8, 34, 34, desk); plate.rect(155, y+13, 24, 24, paper);
      block([item.label], 215, y, 44, 664, 52, ink);
      plate.rect(147, y+67, 756, 2, 'C5C6A7');
    });
    label('01 / 05', 837, 1341, 38, paper);
  } else if (layout === 'type-poster') {
    // Open typographic poster: the headline is the hero, not a decorated copy of the prop.
    const dark = '292341', lemon = 'F5E88C', white = 'FFF9EC', pink = 'EBA1AD';
    plate = new Plate(dark);
    // Oversize right-facing chevron cropped by the edge of the sheet.
    plate.poly([[590,-60],[763,-60],[1070,195],[795,419],[622,419],[898,196]], pink);
    plate.poly([[830,-70],[1004,-70],[1240,128],[1220,280],[1048,280],[1080,226]], '8C82AE');
    label(brand, 72, 96, 33, white);
    plate.rect(74, 165, 152, 5, white);
    plate.poly([[0,475],[1080,401],[1080,838],[0,910]], lemon);
    const available = 939;
    title(70, page.headline.length === 1 ? 600 : 497, 120, available, 122, dark);
    plate.rect(73, 972, 16, 155, pink); deck(117, 974, 886, white);
    plate.rect(72, 1278, 936, 3, '8C82AE'); label('01 / 05', 835, 1329, 38, white);
  } else {
    // Contact print with film edges and an independent caption rail; use approved crops when present.
    const film = '213339', mat = '314950', paper = 'F4EDE2', mint = 'B9D9C4';
    plate = new Plate(film);
    for (let x = 73; x < 975; x += 69) {plate.rect(x, 65, 32, 18, mint); plate.rect(x, 770, 32, 16, mint);}
    label(brand, 102, 135, 32, paper);
    const n = Math.min(real.length, 2);
    if (n === 2) {
      for (let i = 0; i < 2; i++) {
        const x = 86 + i * 466;
        plate.rect(x, 222, 441, 339, mat); plate.crop(x+9, 231, 423, 321, mint);
        art(real[i]!.file, x+21, 248, 399, 286);
        block(wrap(real[i]!.caption,13,layoutUnits,true), x+8, 605, 36, 429, 46, paper);
      }
    } else {
      plate.rect(85, 216, 910, 494, mat); plate.crop(111, 240, 856, 443, mint);
      if (n) {
        art(real[0]!.file, 152, 249, 777, 360);
        block([real[0]!.caption], 141, 636, 30, 801, 35, paper);
      } else {
        // Without an approved photo, print an authored worked example, not a fake screenshot.
        const example = input.example.items[0];
        if (!example) throw new Error('接触印样封面需要图文例子页已有的操作例子');
        art(input.propFile, 121, 291, 355, 345); plate.rect(500, 275, 3, 371, mint);
        block(wrap(example.label, 11, layoutUnits, true), 542, 299, 45, 382, 54, paper, true);
        block(wrap(example.text, 13, layoutUnits, true), 542, 445, 32, 380, 43, mint);
      }
    }
    plate.rect(0, 823, 1080, 617, paper); plate.rect(71, 887, 90, 13, film);
    title(71, 935, 83, 937, 92, film);
    deck(76, page.headline.length === 1 ? 1085 : 1152, 931, film);
    label('01 / 05', 844, 1350, 34, film);
  }

  const bg = prefix + '-plate.ppm'; await plate.save(join(work, bg));
  const files = await writeTextLines(work, prefix + '-ink', slots.map(s => s.text));
  const graph: string[] = [];
  let base = '0:v';
  for (let i = 0; i < images.length; i++) {
    const s = images[i]!;
    graph.push(`[${i+1}:v]format=rgba,scale=${s.w}:${s.h}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[art${i}]`,
      `[${base}][art${i}]overlay=${s.x}+(${s.w}-w)/2:${s.y}+(${s.h}-h)/2[stock${i}]`);
    base = 'stock' + i;
  }
  graph.push(`[${base}]` + slots.map((s,i) => draw(files[i]!,s.size,s.x,s.y,s.ink,0,
    `:borderw=${s.strong ? 2 : 1}:bordercolor=0x${s.ink}`)).join(',') + ',setsar=1[out]');
  return {inputArgs: [bg, ...images.map(s => s.file)].flatMap(file => ['-i',file]), graph: graph.join(';')};
}
