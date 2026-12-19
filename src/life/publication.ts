import { createHash } from 'node:crypto';
import type { LifeDelivery } from './delivery.ts';
import { checkFields, choice, line } from './records.ts';
import { LIFE_METRIC_PLATFORMS } from './metrics.ts';

const items = ['factual_claims_verified','source_attribution_checked','copyright_checked','privacy_checked',
  'ai_content_disclosure','sponsored_content_disclosure','platform_native_format_checked'] as const;
export const relationships = ['sponsor','affiliate','sample','own-product','service'] as const;

export function deliveryDigest(delivery: LifeDelivery) {
  return createHash('sha256').update(JSON.stringify(delivery.hashes)).digest('hex');
}

/** Operator attestations refer to one exact export. They cannot change a delivery receipt or publish it. */
export function reviewPublication(delivery: LifeDelivery, channel: string, raw?: unknown) {
  if (delivery.state !== 'exported_not_published') throw new Error('预览不能作为正式交付核对');
  const platform = choice(channel, LIFE_METRIC_PLATFORMS, 'platform');
  const delivery_sha256 = deliveryDigest(delivery);
  const record = {content_id:delivery.id,platform,delivery_sha256,checks:Object.fromEntries(items.map(key => [key,'pending'])),
    relationships: new Array<string>(),disclosure:''};
  if (raw !== undefined) {
    const doc = checkFields(raw,'发布核对',Object.keys(record));
    if (doc.content_id !== delivery.id || doc.platform !== platform || doc.delivery_sha256 !== delivery_sha256) {
      throw new Error('核对记录与作品、平台或交付哈希不匹配');
    }
    const checks = checkFields(doc.checks,'checks',items);
    for (const key of items) record.checks[key] = choice(checks[key],['pending','confirmed'] as const,key);
    if (!Array.isArray(doc.relationships)) throw new Error('relationships 需逐项核实商业关系');
    record.relationships = doc.relationships.map(value => choice(value,[...relationships,'none'] as const,'relationships'));
    if (new Set(record.relationships).size !== record.relationships.length ||
      (record.relationships.includes('none') && record.relationships.length !== 1)) throw new Error('商业关系重复或冲突');
    if (record.checks.sponsored_content_disclosure === 'confirmed' && !record.relationships.length) {
      throw new Error('核实商业披露时请显式填写关系或 none');
    }
    if (doc.disclosure !== '') record.disclosure = line(doc.disclosure,'disclosure',300);
    if (record.checks.sponsored_content_disclosure === 'confirmed' && !record.relationships.includes('none') && !record.disclosure) {
      throw new Error('有商业关系须记录具体公开披露方式');
    }
  }
  const pending = items.filter(key => record.checks[key] !== 'confirmed');
  return {record,pending,status:pending.length ? 'pending_operator_review' : 'operator_confirmed_not_published',
    instruction:platform === 'douyin' ? '在抖音发布界面完成 AI 声明、适用的商业声明并核对竖版视频和独立封面。'
      : '在小红书发布界面完成 AI 声明、适用的商业声明并核对五张图顺序及笔记。'};
}
