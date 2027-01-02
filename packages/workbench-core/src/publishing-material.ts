import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { LIFE_NOTE_FILES, verifyLifeDelivery } from '../../../src/life/delivery.ts';
import { validateLifeEditorial } from '../../../src/life/editorial.ts';
import { deliveryDigest } from '../../../src/life/publication.ts';
import { formatLifePublishingCopy } from '../../../src/life/publishing-copy.ts';
import type { ProductionResult } from '../../schema/src/index.ts';
import { inside } from './config.ts';

// 只读取本期核验清单；发布文案来自结构化稿件，并与公开文件逐字比对。
export async function readPublishingMaterial(root: string, receipt: ProductionResult, digest: unknown, both = true) {
  const delivery = await verifyLifeDelivery(inside(root, 'output'), receipt.id, 'exported_not_published');
  if (digest !== deliveryDigest(delivery)) throw new Error('交付摘要不一致。');
  const path = (key: string) => inside(root, join(delivery.directory, delivery.paths[key]));
  const files = new Set([...receipt.public_files.douyin, ...receipt.public_files.xhs].map(file => file.replaceAll('\\', '/')));
  for (const key of Object.keys(delivery.paths)) {
    if (delivery.paths[key].startsWith(receipt.id + '/')) files.delete(relative(root, path(key)).replaceAll('\\', '/'));
  }
  if (files.size) throw new Error('交付清单与本期文件不一致。');
  const episode = validateLifeEditorial(JSON.parse(readFileSync(path('editorial.json'), 'utf8')));
  if (episode.id !== receipt.id || episode.risk !== 'low') throw new Error('本期稿件不符或尚需人工复核。');
  for (const platform of both ? ['douyin', 'xhs'] as const : ['douyin'] as const) {
    const file = platform === 'douyin' ? 'video/copy.md' : 'note/笔记.md';
    if (formatLifePublishingCopy(platform, episode.copy[platform]) !== readFileSync(path(file), 'utf8')) throw new Error('本期文案与公开发布素材不一致。');
  }
  const copy = (platform: 'douyin' | 'xhs') => ({ title: episode.copy[platform].title,
    caption: episode.copy[platform].body + '\n' + episode.copy[platform].topics.map(tag => '#' + tag).join(' ') });
  return {
    douyin: { video: path('video/video.mp4'), sha256: delivery.hashes['video/video.mp4'], ...copy('douyin') },
    xiaohongshu: { images: LIFE_NOTE_FILES.map(file => path('note/' + file)),
      hashes: LIFE_NOTE_FILES.map(file => delivery.hashes['note/' + file]), ...copy('xhs') },
  };
}
export type PublishingMaterial = Awaited<ReturnType<typeof readPublishingMaterial>>;
