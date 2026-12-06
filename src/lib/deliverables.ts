/**
 * 产物目录 `output/`：只放交付给人工的最终成片（视频）。按 UTC 日期分一层目录，
 * 文件名带 content_id 与 run_id，能唯一回指 `runs/<content_id>/<run_id>/` 的过程账本。
 *
 * 为什么独立于 runs/：runs/ 是过程记录（可增长、不清理、按阶段留中间产物），
 * output/ 是交付面（只放能直接发出去的东西）。视频放在 output/ 后，
 * run 目录里仍保留 render_report.json（记录 video_path 与哈希）与封面 / 图卡，
 * 审批的哈希绑定按 output/ 里的文件计算，所以「产物变了批准自动失效」照旧成立。
 */

import { at } from './fsx.ts';

export const DELIVERABLES_DIR = 'output';

/** run_id 形如 20261029T094708Z-67b8a4；取其中的 UTC 日期作为分目录名（YYYY-MM-DD）。 */
export const runDateSegment = (runId: string): string => {
  const match = /^(\d{4})(\d{2})(\d{2})T/.exec(runId);
  if (!match) throw new Error(`run_id 格式不认识（期望 YYYYMMDDTHHMMSSZ-xxxxxx）: ${runId}`);
  return `${match[1]}-${match[2]}-${match[3]}`;
};

/** 项目根相对的成片路径，例如 output/2026-10-29/selftest-fixture-20261029T094708Z-67b8a4.mp4 */
export const deliverableVideoPath = (contentId: string, runId: string): string =>
  `${DELIVERABLES_DIR}/${runDateSegment(runId)}/${contentId}-${runId}.mp4`;

/** `output/...` 开头的路径属于产物目录（项目根相对），其余路径属于 run 目录。 */
export const isDeliverablePath = (relPath: string): boolean =>
  relPath.split('\\').join('/').startsWith(`${DELIVERABLES_DIR}/`);

/** 产物目录里的文件走项目根解析，不拼到 run 目录下。 */
export const deliverableAbs = (relPath: string): string => at(relPath);
