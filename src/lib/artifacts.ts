/** 契约的 TypeScript 视图。字段与 schemas/*.schema.json 一一对应；改这里必须同步改 schema。 */

import type { PronunciationEntry } from './text.ts';
import type { ContentConfig } from './config.ts';

export type ClaimType = 'official_statement' | 'editorial_judgment' | 'observed_result';
export type VerificationMethod = 'document_review' | 'page_snapshot' | 'hands_on_test' | 'community_signal';
export type EvidenceLevel = 'official' | 'help_center' | 'community' | 'unknown';
export type ClaimStatus = 'verified' | 'unconfirmed' | 'disputed';
export type ReleaseState = 'shipped' | 'rolling_out' | 'public_preview' | 'waitlist' | 'announced' | 'unknown';
export type ScenarioTag = '阅读资料' | '制作汇报' | '整理笔记' | '处理表格' | '会议邮件' | '求职表达' | '赚钱增收' | '亲子育儿' | '健康生活' | '其他';

export interface Claim {
  claim_id: string;
  text: string;
  claim_type: ClaimType;
  verification_method: VerificationMethod;
  test_record_id: string | null;
  source_url: string | null;
  final_url?: string | null;
  evidence_excerpt: string | null;
  snapshot_path: string | null;
  content_hash: string | null;
  retrieved_at: string | null;
  checked_at: string | null;
  status: ClaimStatus;
  evidence_level: EvidenceLevel;
  recheck_after: string | null;
  /** 可选的补充说明；实际落点由 check/qa 从 script/storyboard/assets 派生。 */
  used_in?: string[];
  /** 已核验但本片没用到时的理由；写了就不需要落点。 */
  unused_reason?: string;
  expected_wording?: string;
}

export interface FactFeature {
  text: string;
  release_state: ReleaseState;
  claim_id: string;
}

export interface FactCard {
  core_purpose: string;
  features: FactFeature[];
  price: {
    price_text: string;
    billing_basis:
      | 'free'
      | 'free_tier_only'
      | 'monthly'
      | 'annual_only'
      | 'annual_equivalent_monthly'
      | 'one_time'
      | 'tiered'
      | 'enterprise_only'
      | 'unconfirmed';
    trial_text?: string | null;
    currency?: string | null;
    claim_ids: string[];
  };
  free_limits?: string[];
  platforms?: string[];
  languages?: {
    ui_languages: string[];
    processing_languages: string[];
    confirmed_separately: boolean;
  };
  availability: {
    countries_regions_text: string;
    billing_currencies: string[];
    source_url?: string | null;
    verdict_on_china_mainland: 'yes' | 'no' | 'unknown';
    claim_ids: string[];
  };
  account_requirements?: string[];
  data_handling?: string;
  recheck?: { price_and_quota_due: string; feature_ui_availability_due: string };
}

export interface Facts {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  tool: {
    name: string;
    product_domain: string;
    official_site: string;
    pricing_url?: string | null;
    release_notes_url?: string | null;
    help_center_url?: string | null;
  };
  fact_card: FactCard;
  claims: Claim[];
  blocked_reasons?: string[];
}

export interface Brief {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  score: {
    scenario_need: number;
    new_information: number;
    scope_clarity: number;
    material_sufficiency: number;
    brand_fit: number;
    total: number;
  };
  scenario_tag: ScenarioTag;
  audience: string;
  angle: string;
  template?: 'single_tool' | 'update' | 'comparison';
  veto_checks: {
    core_feature_has_official_support: boolean;
    no_fabricated_experience_needed: boolean;
    scope_statement_available: boolean;
    ai_label_and_asset_plan_available: boolean;
    no_absolute_wording_in_plan: boolean;
    sufficient_legal_material: boolean;
    concrete_use_case_stateable: boolean;
  };
  rejected: { candidate: string; reason: string }[];
  empty_run_ok?: boolean;
  blocked_reasons?: string[];
}

/**
 * candidate.json 的最小读法：只取检查规则要用的字段。
 * 第一阶段是人工给链接，没有候选清单；此时该文件可以不存在，检查会记成 skipped。
 */
export interface CandidateReview {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  items: {
    event_key: string;
    product_name: string;
    product_domain: string;
    change_summary: string;
    scenario?: string;
    release_state?: string;
    leads: {
      source_id: string;
      layer: 'official' | 'discovery' | 'community' | 'manual';
      url: string;
      fetched_at: string;
      time_triplet?: { published_at: string | null; page_updated_at: string | null; fetched_at: string };
      sponsored?: boolean;
    }[];
    already_covered?: boolean;
    rereleased?: boolean;
    status: 'new' | 'duplicate_lead' | 'stale' | 'rejected';
    reject_reason?: string;
  }[];
  /**
   * 候选初筛结论（topic-screen 写）。可选：用户直接点名工具、没有扫描环节时可以没有。
   * 有就必须与 items 自洽——CR-05 会校验。
   */
  screen?: {
    screened_at: string;
    chosen_event_key: string;
    rejected: { event_key: string; reason: string; hard_veto?: boolean }[];
  };
  blocked_reasons?: string[];
}

export interface ScriptLine {
  line_id: string;
  text: string;
  kind?: 'voice' | 'screen_only';
  origin: 'claim' | 'editorial';
  claim_ids?: string[];
  section?: 'hook' | 'positioning' | 'feature' | 'pricing' | 'fit' | 'source' | 'cta';
}

export interface Script {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  template: 'single_tool' | 'update' | 'comparison';
  duration_target_seconds?: number;
  hook_scenario?: string;
  lines: ScriptLine[];
  title_candidates: { douyin: string[]; xiaohongshu: string[] };
  description_short?: string;
  range_disclaimer: string;
  ai_disclosure: {
    used_ai_generation: true;
    statement: string;
    platform_identifier_required?: true;
    first_screen_visible_hint?: boolean;
  };
  claims_referenced?: string[];
  blocked_reasons?: string[];
}

export type SceneTemplate =
  | 'hook'
  | 'tool-intro'
  | 'feature-card'
  | 'pricing-card'
  | 'fit-card'
  | 'source-card'
  | 'ui-screenshot'
  | 'diagram'
  | 'title-cards'
  | 'statement'
  | 'stat'
  | 'steps'
  | 'screenshot-focus'
  | 'screenshot-grid'
  | 'terminal'
  | 'cta';

/** 画面色调：auto 由模板决定，其余三种固定。 */
export type SceneTone = 'auto' | 'dark' | 'paper' | 'accent';

export interface SceneDisplay {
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
  stat_value?: string;
  stat_label?: string;
  stat_note?: string;
  steps?: string[];
  code_lines?: string[];
}

export interface StoryboardScene {
  clip?: import('./production.ts').SceneClip;
  scene_id: string;
  template: SceneTemplate;
  claim_ids: string[];
  asset_ids: string[];
  voice_segment_id: string;
  min_duration_s: number;
  asset_kind?: 'real_ui' | 'illustrative';
  tone?: SceneTone;
  scroll?: 'down' | 'up' | 'none';
  display: SceneDisplay;
}

/** 画布参数与 config/pipeline.json 的 content 段同源，不在这里重写一遍尺寸与字号阈值。 */
export type StoryboardCanvas = Pick<
  ContentConfig,
  | 'video'
  | 'card'
  | 'safe_area_top_px'
  | 'safe_area_bottom_px'
  | 'safe_area_right_px'
  | 'min_body_font_px'
  | 'max_chars_per_line'
  | 'max_lines_per_screen'
  | 'max_chars_per_screen'
  | 'min_screen_duration_s'
>;

export interface Storyboard {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  canvas: StoryboardCanvas;
  scenes: StoryboardScene[];
  tail_silence_policy: 'trim';
  blocked_reasons?: string[];
}

export interface AssetItem {
  asset_id: string;
  kind: 'official_screenshot' | 'official_recording' | 'original_card' | 'original_diagram' | 'transition' | 'font' | 'audio';
  file: string;
  source_url?: string | null;
  retrieved_at?: string | null;
  content_hash?: string | null;
  is_illustrative: boolean;
  scene_ids: string[];
}

export interface Assets {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  items: AssetItem[];
  manifest_hash_note?: string;
  blocked_reasons?: string[];
}

export interface VoiceSegment {
  voice_segment_id: string;
  line_ids: string[];
  approved_text: string;
  speech_text?: string;
  readings_applied?: PronunciationEntry[];
  audio_path: string;
  audio_duration_s: number;
  speech_duration_s?: number | null;
  rtf?: number | null;
  status: 'ok' | 'redo';
  note?: string;
}

export interface VoiceIndex {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  approved_script_hash?: string;
  lexicon_hash?: string;
  engine: {
    name: string;
    model: string;
    voice: string;
    sample_rate: number;
    speed: number;
    device: 'cpu' | 'cuda';
  };
  segments: VoiceSegment[];
  unknown_tokens?: { token: string; segment_id: string }[];
  blocked_reasons?: string[];
}

export interface CaptionToken {
  text: string;
  start_s: number;
  end_s: number;
}

export interface CaptionScene {
  scene_id: string;
  voice_segment_id: string;
  approved_text: string;
  audio_path: string;
  audio_duration_s?: number;
  speech_start_s?: number;
  speech_end_s?: number;
  /** 成片里真正保留的句尾静音（已裁剪）；这个值受 ≤ max_tail_silence_s 约束。 */
  tail_silence_s?: number;
  /** 原始 TTS 音频的句尾空白：保留下来作为“本地 TTS 会留约 1.2 秒”的证据。 */
  tail_silence_raw_s?: number;
  timeline_start_s?: number;
  start_s: number;
  end_s: number;
  /** 该场景要发音的字数（不含标点）与实测语速；检查阶段会自己重算一遍来核对。 */
  speech_chars?: number;
  speech_rate_chars_per_s?: number;
  alignment_source?: 'forced_alignment' | 'estimated_by_text_length';
  covered?: boolean;
  tokens: CaptionToken[];
}

export interface Captions {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  video: ContentConfig['video'];
  font: { family: string; file: string };
  scenes: CaptionScene[];
  total_duration_s: number;
  checks?: {
    all_lines_covered?: boolean;
    no_duplicate_or_missing_lines?: boolean;
    max_tail_silence_s?: number;
    monotonic?: boolean;
    screen_reading_time_ok?: boolean;
    min_speech_rate_chars_per_s?: number;
    max_speech_rate_chars_per_s?: number;
  };
  blocked_reasons?: string[];
}

export interface QaAssertion {
  id: string;
  group:
    | 'topic'
    | 'facts'
    | 'script'
    | 'assets'
    | 'voice'
    | 'captions'
    | 'video'
    | 'compliance'
    | 'privacy'
    | 'provenance'
    | 'injection';
  statement: string;
  expected: string;
  actual: string;
  status: 'pass' | 'fail' | 'blocked' | 'skipped';
  severity?: 'blocker' | 'warning' | 'info';
  evidence?: string[];
  note?: string;
}

export interface HashBindings {
  production_hash: string;
  script_hash: string;
  /** 分镜的哈希：屏上文字与推荐措辞直接来自 storyboard.json。 */
  storyboard_hash: string;
  facts_hash: string;
  assets_manifest_hash: string;
  captions_hash: string;
  video_hash: string;
}

export interface Qa {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  assertions: QaAssertion[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    blocked: number;
    skipped?: number;
    overall: 'pass' | 'fail' | 'blocked';
  };
  hash_bindings?: HashBindings;
  blocked_reasons?: string[];
}


export interface ToolInputPage {
  id: string;
  url: string;
  role: 'official_site' | 'pricing' | 'release_notes' | 'help_center' | 'other_official';
  source_id?: string;
  note?: string;
}

export interface TestRecord {
  test_record_id: string;
  what: string;
  when: string;
  result: string;
  asset_path: string;
}

export interface ToolInput {
  schema_version: string;
  content_id: string;
  provided_by: string;
  provided_at: string;
  tool: {
    name: string;
    product_domain: string;
    official_site: string;
    pricing_url?: string | null;
    release_notes_url?: string | null;
    help_center_url?: string | null;
  };
  pages: ToolInputPage[];
  /** `new --from-scan <scan_id>` 记下的扫描来源；run 建目录时自动带上那份候选清单。 */
  scan_id?: string;
  /** 选题主体；站点/App 主体不走仓库与安装链路。 */
  subject?: {
    subject_id: string;
    kind: 'repo' | 'site' | 'app';
    name: string;
    url: string;
  };
  human_notes?: string;
  scenario_tag?: ScenarioTag;
  test_records?: TestRecord[];
}

export interface EvidenceEntry {
  page_id: string;
  role: string;
  source_id: string | null;
  layer: 'official' | 'discovery' | 'community' | 'manual';
  source_url: string;
  final_url: string;
  retrieved_at: string;
  title: string;
  /** 可逐字比对的正文快照。claim 的 evidence_excerpt 必须能在本文件里原样找到。 */
  text_path: string;
  /** text_path 文件的 sha256——claim 的 content_hash 必须与之相等。 */
  content_hash: string;
  /** 原始 HTML 快照（允许保存时的取证副本）。 */
  html_path: string;
  html_hash: string;
  /** 供人阅读的 Markdown 版本。 */
  markdown_path: string;
  text_chars: number;
  injection_markers: string[];
  secret_hits: string[];
  http_status: number | null;
  note?: string;
}

export interface CaptureEvidence {
  schema_version: string;
  content_id: string;
  generated_at: string;
  producer: { stage: string; executor: string; executor_version: string; mode: 'dev' | 'prod' };
  input_hash: string;
  pages: EvidenceEntry[];
  failures: { page_id: string; url: string; error: string }[];
  note: string;
}
