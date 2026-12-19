import { constants } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { LifeNoteCard, LifeNoteCoverLayout } from './editorial.ts';
import { command, projectOutput, chooseFont, draw, writeTextLines, wrap, layoutUnits } from './media.ts';
import { lifePaletteFor, prepareCoverArt, type LifeVisual } from './motion.ts';
import { alternateNoteCover, preparePrintCover } from './note-cover.ts';
import { prepareProofImages } from './proof-images.ts';
import { LIFE_BRAND } from './visual-contract.ts';

export const LIFE_NOTE_FILES = ['01-封面.jpg', '02-对照.jpg', '03-机制.jpg', '04-例子.jpg', '05-行动.jpg'] as const;
const width = 1080, height = 1440;
const tool = (name: string | undefined, fallback: string) => name && /[/\\]/u.test(name) ? resolve(name) : name ?? fallback;
const section = ['要解决什么', '先看条件', '为什么', '照着做', '现在动手'];
const coverPositions = {
  'headline-first': { titleY: 281, detailY: 404, artY: 716 },
  'illustration-first': { titleY: 805, detailY: 928, artY: 260 },
} as const;

export function prepareLifeNote(cards: LifeNoteCard[], routedCover?: LifeNoteCoverLayout) {
  if (!Array.isArray(cards) || cards.length !== LIFE_NOTE_FILES.length) throw new Error('需要独立的 5 页小红书图文 xhs_cards，不从视频自动截图');
  return cards.map(({role, headline, detail, items, cover_layout}, index) => {
    const split = (text: string, units: number, rows: number, field: string) => {
      const lines = wrap(text, units, layoutUnits);
      // Render budgets leave room for CJK closing punctuation, rather than orphaning it on a new line.
      for (let i = 1; i < lines.length; i++) {
        const closing = lines[i]!.match(/^[，。！？；、：）】]+/u)?.[0];
        if (!closing) continue;
        if (layoutUnits(lines[i - 1]! + closing) > units + 1.5) {
          throw new Error(`小红书第 ${index + 1} 页 ${field} 有标点断行，请删减或改写`);
        }
        lines[i - 1] += closing;
        lines[i] = lines[i]!.slice(closing.length);
        if (!lines[i]) { lines.splice(i, 1); i--; }
      }
      if (lines.length < 1 || lines.length > rows) throw new Error(`小红书第 ${index + 1} 页 ${field} 排不下，请缩短文案（最多 ${rows} 行）`);
      return lines;
    };
    return {
      role, ...(role === 'cover' ? {cover_layout: cover_layout ?? routedCover ?? 'headline-first'} : {}),
      headline: split(headline, index === 0 ? 12 : 15, 2, '标题'), detail: split(detail, 24, 3, '说明'),
      items: items.map(item => ({label: split(item.label, 13, 1, '对照标签'), text: split(item.text, 21, 3, '对照说明')})),
    };
  });
}

/** Static paper edition. Authored card text only; no video frames, TTS or browser. */
export async function renderLifeNote(input: {
  cards: LifeNoteCard[]; prop: LifeVisual['prop']; outputDir: string; fontFile?: string; ffmpeg?: string; ffprobe?: string;
  compareCovers?: boolean; coverLayout?: LifeNoteCoverLayout; coverVisual?: LifeVisual;
}) {
  const cards = prepareLifeNote(input.cards, input.coverLayout);
  const coverLayout = cards[0]!.cover_layout ?? 'headline-first';
  const alternateLayout = alternateNoteCover(coverLayout);
  const alternateName = `封面备选-${alternateLayout}.jpg`;
  const pages = cards.map((page, index) => ({page, index, name: String(LIFE_NOTE_FILES[index]!)}));
  if (input.compareCovers) {
    pages.push({page: {...cards[0]!, cover_layout: alternateLayout}, index: 0, name: alternateName});
  }
  const dst = await projectOutput(input.outputDir);
  const work = await mkdtemp(join(dst, '.note-'));
  const created: string[] = [];
  try {
    const font = await chooseFont('zh-CN', input.fontFile);
    await copyFile(font, join(work, 'font.bin'));
    const ffmpeg = tool(input.ffmpeg, 'ffmpeg'), ffprobe = tool(input.ffprobe, 'ffprobe');
    const p = lifePaletteFor(input.prop);
    await prepareCoverArt(join(work, 'prop.pam'), input.prop, p);
    const needsCrops = pages.some(({page}) => page.cover_layout === 'split-proof' || page.cover_layout === 'contact-sheet');
    const files = needsCrops && input.coverVisual ? await prepareProofImages(work, [input.coverVisual], ffmpeg, command) : new Map<string,string>();
    const [brand] = await writeTextLines(work, 'brand', [LIFE_BRAND]);
    const box = (x: number, y: number, w: number, h: number, fill: string) =>
      `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x${fill}:t=fill`;
    for (const [renderIndex, {page, index, name}] of pages.entries()) {
      let inputArgs: string[], graph: string;
      const layout = page.cover_layout;
      if (layout && layout !== 'headline-first' && layout !== 'illustration-first') {
        ({inputArgs, graph} = await preparePrintCover({layout, work, prefix: `n${renderIndex}`, page,
          compare: input.cards[1]!, example: input.cards[3]!, visual: needsCrops && (layout === 'split-proof' || layout === 'contact-sheet') ? input.coverVisual : undefined, files, propFile: 'prop.pam'}));
      } else {
        const cover = layout ? coverPositions[layout] : undefined;
        const tagColor = index === 0 || index === 4 ? p.accent : p.punch;
        const prefix = `n${renderIndex}`;
        const labels = await writeTextLines(work, `${prefix}-labels`, [section[index]!, `0${index + 1} / 05`]);
        const title = await writeTextLines(work, `${prefix}-title`, page.headline);
        const deck = await writeTextLines(work, `${prefix}-deck`, page.detail);
        const filters = [
          box(85, 101, 13, 42, tagColor), box(85, 158, 909, 2, p.line), box(85, 1294, 909, 2, p.line),
          draw(brand!, 29, 120, 109, p.soft), draw(labels[0]!, 30, 86, 204, p.soft),
          draw(labels[1]!, 29, 878, 1328, p.soft),
          ...title.map((file, row) => draw(file, cover ? 72 : 59, 85, (cover?.titleY ?? 281) + row * 90, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`)),
          ...deck.map((file, row) => draw(file, 39, 89, (cover?.detailY ?? 404) + (title.length - 1) * 80 + row * 52, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`)),
        ];
        // A comparison can be read across at a glance only if both complete
        // answers fit. Never reduce the font or silently drop a condition to fit.
        const columns = page.role === 'compare' ? input.cards[index]!.items.map(item =>
          wrap(item.text, 11, layoutUnits)) : [];
        const paired = columns.length === 2 && page.items.every((item, j) =>
          layoutUnits(item.label[0]!) <= 11 && columns[j]!.length <= 5 &&
          columns[j]!.every(line => layoutUnits(line) <= 11 && !/^[，。！？；、：）】]/u.test(line)));
        const ordinals = page.role === 'action'
          ? await writeTextLines(work, `${prefix}-ordinals`, ['01', '02'])
          : [];
        for (const [j, item] of page.items.entries()) {
          const y = 702 + j * 272;
          const label = (await writeTextLines(work, `${prefix}-i${j}-label`, item.label))[0]!;
          const rows = await writeTextLines(work, `${prefix}-i${j}-body`, paired ? columns[j]! : item.text);
          const accent = j === 0 ? p.accent : p.punch;
          if (paired) {
            const x = 86 + 466 * j;
            filters.push(box(x, 702, 442, 425, j === 0 ? p.field : p.white), box(x, 702, 442, 7, accent),
              draw(label, 35, x + 25, 751, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`),
              box(x + 25, 815, 392, 2, p.line),
              ...rows.map((file, n) => draw(file, 34, x + 25, 854 + n * 45, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`)));
            continue;
          }
          if (page.role === 'action') {
            filters.push(box(86, y, 908, 243, j === 0 ? p.field : p.white),
              box(86, y, 103, 243, accent), draw(ordinals[j]!, 31, 114, y + 34, p.ink));
          } else if (page.role === 'example') {
            filters.push(box(86, y, 908, 243, p.white), box(86, y, 908, 4, p.line), box(106, y + 31, 9, 35, accent));
          } else if (page.role === 'compare') {
            filters.push(box(86, y, 908, 243, j === 0 ? p.field : p.white), box(106, y + 31, 9, 35, accent));
          } else {
            // The mechanism reads down through a shared spine, rather than two
            // detached cards. Both authored explanations remain in place.
            if (j === 0) filters.push(box(109, 753, 3, 266, p.line));
            filters.push(box(102, y + 38, 17, 17, accent), box(136, y, 858, 2, p.line));
          }
          const textX = page.role === 'action' ? 211 : 137;
          const bodySize = page.role === 'action' ? 35 : 40;
          filters.push(draw(label, 39, textX, y + 29, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`),
            ...rows.map((file, n) => draw(file, bodySize, textX + 2, y + 94 + n * 49, p.ink, 0, `:borderw=1:bordercolor=0x${p.ink}`)));
        }
        if (cover) filters.push(box(85, cover.artY, 909, 515, p.field));
        graph = cover
          ? `[0:v]${filters.join(',')}[base];[1:v]scale=485:485[prop];[base][prop]overlay=298:${cover.artY + 14}[out]`
          : `[0:v]${filters.join(',')}[out]`;
        inputArgs = ['-f', 'lavfi', '-i', `color=c=0x${p.paper}:s=${width}x${height}`, ...(cover ? ['-i','prop.pam'] : [])];
      }
      await command(ffmpeg, ['-v', 'error', '-filter_complex_threads', '1', ...inputArgs, '-filter_complex', graph, '-map', '[out]', '-frames:v', '1',
        '-c:v', 'mjpeg', '-threads', '1', '-q:v', '2', name], work);
      const output = JSON.parse(await command(ffprobe, ['-v','error','-select_streams','v:0','-show_entries',
        'stream=codec_name,width,height','-of','json', name], work)) as { streams?: {codec_name: string; width: number; height: number}[] };
      const stream = output.streams?.[0];
      if (stream?.codec_name !== 'mjpeg' || stream.width !== width || stream.height !== height) throw new Error('小红书图文图片规格失败：' + name);
      const target = join(dst, name);
      await copyFile(join(work, name), target, constants.COPYFILE_EXCL);
      created.push(target);
    }
    return {
      images: created.slice(0, LIFE_NOTE_FILES.length),
      coverLayout,
      ...(input.compareCovers ? {alternateCover: {layout: alternateLayout, image: join(dst, alternateName)}} : {}),
    };
  } catch (err) {
    await Promise.all(created.map(file => rm(file, {force: true})));
    throw err;
  } finally {
    await rm(work, {recursive: true, force: true});
  }
}
