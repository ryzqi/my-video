/** 读取 config/ 下的固定参数。这些文件是本项目自有配置，不是外部不可信输入。 */

import { readJson, at } from './fsx.ts';
import { validateArtifact } from './schema.ts';
import { loadProductionConfig } from './production.ts';

export type DurationRange = [number, number];

export interface ContentConfig {
  video: { width: 1080; height: 1920; fps: 30 };
  card: { width: 1080; height: 1440 };
  safe_area_top_px: number;
  safe_area_bottom_px: number;
  safe_area_right_px: number;
  min_body_font_px: number;
  max_chars_per_line: number;
  max_lines_per_screen: number;
  max_chars_per_screen: number;
  min_screen_duration_s: number;
  /**
   * 单个场景的时长上限。抖音每 5—8 秒需要一个新信息点，场景挂太久就留不住人；
   * 这只是节奏建议，抄过即 warning，不是阻断项。
   */
  max_scene_duration_s: number;
  max_tail_silence_s: number;
  /**
   * 句首/句尾静音裁剪参数。
   * 裁剪边界用声波测量值，不取对齐模型预测的字末（实测早 0.10—0.50 秒，会切掉最后一个字）。
   */
  audio_trim: {
    threshold_db: number;
    pre_roll_s: number;
    post_roll_s: number;
    fade_ms: number;
    comment?: string;
  };
  /** 实测语速的可接受区间（字/秒，不含标点，按真实说话时长算）。 */
  speech_rate_chars_per_s: { min: number; max: number; comment?: string };
  duration_target_s: DurationRange;
}

export interface VoiceEngineConfig {
  /** 适配器脚本（相对项目根）。统一 job 契约：--job/--device/--fallback，写 tts_result.json。 */
  script: string;
  model: string;
  voice: string;
  sample_rate: number;
  speed: number;
  /** 能否接受朗读文本里的 ⟪拼音⟫ 注音标记；不支持却收到标记时适配器必须报错，不许静默读错。 */
  supports_pinyin_annotation: boolean;
  settings: Record<string, unknown>;
  note?: string;
}

export interface VoiceConfig {
  engine: 'cosyvoice3';
  device_default: 'cpu' | 'cuda';
  device_fallback: 'cpu' | 'cuda';
  engines: { cosyvoice3: VoiceEngineConfig };
  comment?: string;
}

export interface AlignmentConfig {
  engine: string;
  model: string;
  device_default: 'cpu' | 'cuda';
  device_fallback: 'cpu' | 'cuda';
}

export interface CaptureConfig {
  user_agent: string;
  timeout_ms: number;
  min_interval_between_requests_ms: number;
  respect_robots: boolean;
  max_pages_per_run: number;
  browsers_path_env: string;
}

/** 渲染阶段的口径：并发度与 bundle 复用。concurrency=null 表示按本机可用并行度自动取。 */
export interface RenderConfig {
  concurrency: number | null;
  comment?: string;
}

/** 扫描阶段的口径：抓到的正文少于 min_content_chars 就当抓取失败（nginx 错误页实测只有 5 字）。 */
export interface ScanConfig {
  min_content_chars: number;
  comment?: string;
}

export interface ChecksConfig {
  recheck_days: { price_and_quota: number; feature_ui_availability: number };
  price_recheck_before_publish_required: boolean;
  min_topic_score: number;
  /** 仅用于历史 candidate/CR 回归测试。 */
  min_candidates: number;
  /** 开头不能出现的问候／自我介绍词（前 3 秒决定去留）。 */
  hook_self_intro_denylist: string[];
  /** 开头应命中的具体场景／任务词：只讲「很厉害」的抽象开头不算场景。 */
  hook_scene_terms: string[];
  /** 标题应命中的任务／品类关键词（搜索流靠它）。 */
  title_topic_terms: string[];
  /** 标题里的利益／痛点词（数字也算，用正则单独判）。 */
  title_value_terms: string[];
  /** 纯情绪标题词表：没有关键词的标题在搜索场景几乎零价值。 */
  title_pure_emotion_denylist: string[];
  absolute_wording_denylist: string[];
  first_person_claim_denylist: string[];
  /** 视频语法：钩子时长、模板/色调变化与终端命令宽度。只做可判定的下限，不评价审美。 */
  video_grammar: {
    hook_max_duration_s: number;
    min_template_kinds_5_scenes: number;
    min_template_kinds_7_scenes: number;
    min_template_kinds_10_scenes: number;
    max_consecutive_same_template: number;
    min_tone_kinds_5_scenes: number;
    max_code_line_chars: number;
  };
  injection_markers: string[];
  secret_patterns: string[];
}

export interface PipelineConfig {
  schema_version: string;
  content: ContentConfig;
  voice: VoiceConfig;
  alignment: AlignmentConfig;
  capture: CaptureConfig;
  /** 扫描阶段的口径：抓到的正文太短就当失败（错误页/空页不能当线索）。 */
  scan: ScanConfig;
  /** 渲染并发与 bundle 复用口径。 */
  render?: RenderConfig;
  checks: ChecksConfig;
  budget: { currency: string; max_retries_per_stage: number };
}

/** 来源的读取方式：feed=Atom/RSS，json=官方 JSON API，page=需要浏览器渲染的页面。 */
export type SourceKind = 'feed' | 'json' | 'page';
export type SourceParser = 'feed' | 'appinn-feed' | 'appstore' | 'topai' | 'github-trending';

export interface SourceEntry {
  id: string;
  layer: 'discovery';
  name: string;
  url: string;
  kind: SourceKind;
  /** 读取方式不代表页面结构；解析器必须显式登记。 */
  parser: SourceParser;
  focus: string[];
  /** 汇总后的稳定登记顺序，不影响并行抓取或候选资格；完全同条件时作为顺位。 */
  priority?: number;
  /** 该来源最多贡献多少条候选。 */
  limit?: number;
  note?: string;
}

export interface SourcesFile {
  schema_version: string;
  comment?: string;
  /** 所有来源并行获取后完整汇总，不截断全局候选数。 */
  merge: 'all';
  sources: SourceEntry[];
}

/**
 * 数字/版本号的读法规则（落在 config/voice-lexicon.json 的 reading_rules）。
 * 设计目标：能按规则唯一确定的读法一律自动定下来，只把真正歧义的情形交给人。
 */
export interface ReadingRules {
  /** 位数达到这个值的纯数字串（电话、编号）逐位读，不当数值读。 */
  long_digit_run_min: number;
  /**
   * true = 孤立的四位数字（如 2026）在「年份」与「数量」间无法判定，交给人确认；
   * false = 一律按数值读。前面紧跟 年 时始终按年份逐位读，不受此开关影响。
   */
  flag_bare_four_digits: boolean;
  note?: string;
}

export interface VoiceLexicon {
  schema_version: string;
  shorthands: Record<string, { read_as: string; note?: string }>;
  products: Record<string, { read_as: string; note?: string }>;
  versions: Record<string, { read_as: string; note?: string }>;
  /**
   * 数字与版本号的读法规则：能按规则唯一确定读法的自动定下来，只有真正歧义
   * （如同一串既可能是年份也可能是数量）才转给人确认。
   */
  reading_rules: ReadingRules;
  /**
   * 多音字注音（按词定位）：键是词，`char` 是要注音的那个字，
   * `pinyin` 用带声调数字的写法（如 hang2）——人工好核对，也不受输入法全半角影响。
   * 引擎自己的注音语法（CosyVoice3 的 `[h][áng]`、IndexTTS 的 `<行|HANG2>`）由引擎适配器渲染。
   */
  polyphones?: Record<string, { char: string; pinyin: string; note?: string }>;
}

export interface FontRecord {
  id: string;
  family: string;
  file: string;
  usage: string;
  /** 上游发布包的下载地址与取得方式；字体文件哈希用于核对「用到的到底是哪一份字节」。 */
  source_url?: string;
  obtained_from?: string;
  sha256?: string;
  action_required?: string | null;
}

export interface FontsFile {
  schema_version: string;
  status: string;
  fonts: FontRecord[];
}

export async function loadPipelineConfig(): Promise<PipelineConfig> {
  const config = await readJson<PipelineConfig>(at('config', 'pipeline.json'));
  const production = await loadProductionConfig();
  // 兼容内容合同的安全区字段，只从 production.layout 派生，不维护第二份数值。
  config.content.safe_area_top_px = production.layout.top;
  config.content.safe_area_bottom_px = production.layout.bottom;
  config.content.safe_area_right_px = production.layout.right;
  config.checks.video_grammar.hook_max_duration_s = production.narrative.hook_max_seconds;
  if (config.content.video.width !== 1080 || config.content.video.height !== 1920 || config.content.video.fps !== 30) {
    throw new Error('两平台共用视频必须为 1080×1920、30fps（9:16）');
  }
  return config;
}
export async function loadSources(): Promise<SourcesFile> {
  const data = await readJson<unknown>(at('config', 'sources.json'));
  const result = await validateArtifact('sources_config', data);
  if (!result.ok) throw new Error(`config/sources.json 不符合契约：${result.errors.join('；')}`);
  return data as SourcesFile;
}
export const loadVoiceLexicon = (): Promise<VoiceLexicon> =>
  readJson<VoiceLexicon>(at('config', 'voice-lexicon.json'));

/** 取当前引擎的配置。引擎名没登记就报错：不许静默回退到别的引擎。 */
export function selectVoiceEngine(config: PipelineConfig): VoiceEngineConfig {
  if (config.voice.engine !== 'cosyvoice3' || !config.voice.engines?.cosyvoice3) {
    throw new Error('配音需要 config/pipeline.json 中的 CosyVoice3 配置');
  }
  return config.voice.engines.cosyvoice3;
}
export const loadFonts = (): Promise<FontsFile> => readJson<FontsFile>(at('config', 'fonts.json'));

/** 字体文件路径：配置里记的是项目根相对路径；写绝对路径也照旧可用。 */
export const resolveFontFile = (record: FontRecord): string =>
  /^([A-Za-z]:|[\\/])/.test(record.file) ? record.file : at(record.file);

/** 成片与图文卡使用同一套字体：仓库内副本 + sha256，渲染不取系统字体目录。 */
export async function selectRenderFont(): Promise<FontRecord> {
  const fonts = await loadFonts();
  const preferred = fonts.fonts.find((f) => f.family === 'Noto Sans SC') ?? fonts.fonts[0];
  if (!preferred) throw new Error('config/fonts.json 里没有可用字体记录');
  return preferred;
}
