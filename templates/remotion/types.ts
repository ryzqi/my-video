/** 模板层的类型：只包含渲染真正需要的字段，与流水线内部结构解耦。 */

export interface StoryboardDisplay {
  headline: string;
  subtitle?: string;
  body_lines?: string[];
  price_text?: string;
  billing_note?: string;
  limitations?: string[];
  fit_in?: string[];
  fit_out?: string[];
  release_state_note?: string;
  source_line?: string;
  badge?: string;
  illustrative_label?: string;
  /** 数字卡的大数字，例如「13 种」「$49」。 */
  stat_value?: string;
  /** 数字卡的单位/对象，例如「编程语言」「每月」。 */
  stat_label?: string;
  /** 数字卡的补充说明。 */
  stat_note?: string;
  /** 步骤卡：2–3 条短步骤。 */
  steps?: string[];
  /** 终端卡：要展示的命令行，1–4 条，不朗读。 */
  code_lines?: string[];
}

export interface StoryboardSceneView {
  clip?: { path: string; in_s: number; out_s: number; focus: {x:number;y:number;width:number;height:number} };
  scene_id: string;
  template: string;
  asset_ids: string[];
  voice_segment_id: string;
  min_duration_s: number;
  asset_kind?: 'real_ui' | 'illustrative';
  /** 不填则按模板自动选；填了就固定用这套色。 */
  tone?: 'auto' | 'dark' | 'paper' | 'accent';
  /** 只对截图特写生效：截长图从上往下、从下往上或不动。 */
  scroll?: 'down' | 'up' | 'none';
  display: StoryboardDisplay;
}

export interface StoryboardCanvasView {
  video: { width: number; height: number; fps: number };
  card: { width: number; height: number };
  safe_area_top_px: number;
  safe_area_bottom_px: number;
  safe_area_right_px: number;
  min_body_font_px: number;
  max_chars_per_line: number;
  max_lines_per_screen: number;
}

export interface StoryboardView {
  canvas: StoryboardCanvasView;
  scenes: StoryboardSceneView[];
}

export interface CaptionTokenView {
  text: string;
  start_s: number;
  end_s: number;
}

export interface CaptionSceneView {
  scene_id: string;
  voice_segment_id: string;
  approved_text: string;
  audio_path: string;
  audio_duration_s?: number;
  speech_end_s?: number;
  start_s: number;
  end_s: number;
  tokens: CaptionTokenView[];
}

export interface CaptionsView {
  video: { width: number; height: number; fps: number };
  font: { family: string; file: string };
  scenes: CaptionSceneView[];
  total_duration_s: number;
}

export interface FactCardView {
  core_purpose: string;
  price: { price_text: string; billing_basis: string; currency?: string | null };
  free_limits?: string[];
  availability: { countries_regions_text: string };
  features: { text: string; release_state: string }[];
}

export interface AssetView {
  asset_id: string;
  kind: string;
  file: string;
  is_illustrative: boolean;
}

export interface DisclosureView {
  /** 首屏透明度提示文案（例如「AI 配音」）。它是我们的透明措施，不宣称能替代平台声明。 */
  ai_badge: string;
  statement: string;
  range_disclaimer: string;
  verified_at: string;
  sources: string[];
  price_recheck_note?: string;
}
