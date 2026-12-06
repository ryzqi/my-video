/**
 * 事实的产物落点（provenance）。
 *
 * 落点从产物**派生**：脚本行引用、分镜场景引用各算一次落点；
 * 已核验但本片确实没用到的，在 facts 里写 `unused_reason` 说明原因。
 * 不要求人工逐条维护 `facts.claims[].used_in`（那是记账，不是证据）。
 */

import type { Assets, Script, Storyboard } from './artifacts.ts';

export interface ClaimUsage {
  /** claim_id → 形如 `script:L03` / `storyboard:S03` 的落点列表（按产物顺序去重）。 */
  byClaim: Map<string, string[]>;
}

export function deriveClaimUsage(script: Script, storyboard: Storyboard, assets: Assets): ClaimUsage {
  const byClaim = new Map<string, string[]>();
  const add = (claimId: string, where: string): void => {
    const list = byClaim.get(claimId);
    if (!list) byClaim.set(claimId, [where]);
    else if (!list.includes(where)) list.push(where);
  };

  for (const line of script.lines) {
    for (const claimId of line.claim_ids ?? []) add(claimId, `script:${line.line_id}`);
  }
  for (const scene of storyboard.scenes) {
    for (const claimId of scene.claim_ids) add(claimId, `storyboard:${scene.scene_id}`);
  }
  // 素材目前不挂 claim_id；保留参数是为了以后素材带事实依据时直接接进同一条派生链。
  void assets;
  return { byClaim };
}

export const usageOf = (usage: ClaimUsage, claimId: string): string[] => usage.byClaim.get(claimId) ?? [];
