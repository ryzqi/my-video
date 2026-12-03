/** 六阶段生产契约：内容核验、真实媒体与自动质量检查。 */
import { at, readJson } from './fsx.ts';
import { assertContract } from './workflow-io.ts';

export interface ProductionConfig {
  schema_version: '2.0.0';
  media: { ffmpeg: string; ffprobe: string; timeout_seconds: number };
  narrative: { max_features: number; max_sentence_chars: number; max_pricing_lines: number; hook_max_seconds: number; max_caption_chars: number };
  layout: { top: number; bottom: number; right: number; left: number; caption_height: number };
  audio: { sample_rate: number; target_lufs: number; true_peak_dbtp: number; tolerance_lu: number; bgm_gain_db: number; ducking_ratio: number; sfx_gain_db: number; max_scene_gap_s: number };
}
export async function loadProductionConfig(): Promise<ProductionConfig> {
  const config = await readJson<unknown>(at('config/production.json'));
  await assertContract('production_config', config);
  return config as ProductionConfig;
}
export type CaptureAction = { type: 'hover' | 'click'; selector: string; hold_ms: number } | { type: 'scroll'; pixels: number; hold_ms: number } | { type: 'wait'; hold_ms: number };
export interface RecordingPlan {
  schema_version: '2.0.0'; content_id: string; reviewed_by: string; reviewed_at: string;
  mode: 'interactive' | 'documented'; limitations: string[];
  clips: { clip_id: string; url: string; viewport: { width: number; height: number }; focus_selector: string; actions: CaptureAction[]; max_seconds: number }[];
}
export interface Recording {
  clip_id: string; source_url: string; retrieved_at: string; path: string; sha256: string;
  screenshot_path: string; screenshot_sha256: string; source_fps: number; duration_s: number;
  width: number; height: number; plan_hash: string;
}
export interface Recordings { schema_version: '2.0.0'; content_id: string; plan_hash: string; mode: 'interactive' | 'documented'; limitations: string[]; clips: Recording[] }
export interface SceneClip { clip_id: string; in_s: number; out_s: number; focus: { x: number; y: number; width: number; height: number } }
export interface Timeline {
  schema_version: '2.0.0'; content_id: string; fps: number; duration_s: number;
  input_hashes: Record<string, string>;
  scenes: { scene_id: string; from_frame: number; duration_frames: number; audio_path: string; audio_sha256: string; speech_end_s: number; clip: (SceneClip & { path: string; sha256: string; source_fps: number }) | null; sfx: boolean }[];
}
export interface AudioMix {
  schema_version: '2.0.0'; content_id: string; timeline_hash: string; config_hash: string;
  path: string; sha256: string; duration_s: number; integrated_lufs: number; true_peak_dbtp: number;
  bgm: { kind: 'original-procedural'; path: string; sha256: string; license: 'CC0-1.0' };
  sfx_path: string; sfx_sha256: string; processing: string[];
}
export interface EditorialReview {
  schema_version: '2.0.0'; content_id: string; reviewed_at: string; reviewer: string;
  script_hash: string; facts_hash: string; voice_profile_hash: string;
  core_claim_ids: string[]; humanizer_applied: boolean;
  checks: { conversational: boolean; claims_preserved: boolean; no_fabricated_experience: boolean; pricing_reconciled: boolean };
  pricing_comparison: { source_url: string; quoted_price: string; billing_basis: string; resolution: string }[];
  issues: string[];
}
