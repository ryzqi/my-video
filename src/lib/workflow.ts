/** Trending → 视频＋标题交付流程的类型视图；运行时边界仍由 schemas 校验。 */
import type { SubjectKind } from './candidates.ts';

export interface Evidence { path: string; sha256: string; url: string; retrieved_at: string; excerpt: string }
/** 验证范围：executed=读者侧命令都在本机跑过；documented=核心步骤需要本机没有的设备/系统，只做能做的包级校验，其余逐条绑定官方资料。 */
export type VerificationScope = 'executed' | 'documented';
/** 记录在 run 内的官方安装资料：URL＋获取时间＋原文哈希＋摘录，给未执行的步骤做依据。 */
export interface DocumentedSource { doc_id: string; url: string; retrieved_at: string; path: string; sha256: string; excerpt: string }
export interface Trending {
  schema_version: string; scan_id: string; retrieved_at: string; source_url: string; period: 'daily'; note: string;
  repositories: { rank: number; repository: string; url: string; description: string | null; stars_today: number }[];
}
export type Tri = 'yes' | 'no' | 'unknown';

/** 大众工具的比较依据；评分口径由 topic-screen 说明，程序只排序，不判断语义。 */
export interface PublicComparison {
  audience: string; everyday_task: string;
  audience_breadth: 1 | 2 | 3; ease_of_use: 1 | 2 | 3;
  rationale: string;
}

/** 候选审阅的一行：仓库候选带 repository，站点/App 候选带 subject_id + kind（二选一，见 schema）。 */
export interface ScreeningItem {
  repository?: string; subject_id?: string; kind?: SubjectKind; name?: string; url?: string;
  public_use: Tri; mainland_china: Tri; open_source?: Tri; free_core: Tri; verifiable: Tri;
  reason: string; conditions: string; evidence: Evidence[];
  comparison?: PublicComparison;
}

export interface Screening {
  schema_version: '1.3.0'; scan_id: string; note?: string;
  items: ScreeningItem[];
}
interface PublicDiscoveryPolicy {
  schema_version: '1.1.0'; allow_paid_ai_core?: boolean;
  /** 是否要求确认中国大陆核心使用路径；关闭时保留实际地区记录但不据此阻断。 */
  require_mainland_china: boolean;
  /** 用户明确授权：本机没有的设备步骤允许只按官方资料交付，教程须标明未在本机验证。 */
  allow_documented_verification?: boolean;
  /** 用户明确授权：核心前提可能是付费平台账号（如 Apple 开发者计划）时，免费条件按实际记录并写进教程与视频。 */
  allow_paid_prerequisite?: boolean;
  /** 用户明确授权：面向开发流程的工具/库/基础设施不再按大众用途淘汰，public_use 仍按实际记录。 */
  allow_developer_tool?: boolean;
  /** 用户明确指定候选板主体：只做这一项，其余跳过并记原因；指定项仍须满足本次有效规则。 */
  operator_pick?: string;
  /** 指定选题的授权说明（谁、何时、为什么），写进 selection 的 notes 留档。 */
  operator_pick_note?: string;
}
export type DiscoveryPolicy = PublicDiscoveryPolicy & { selection_mode: 'public_compare' };
export interface ChosenSubject { subject_id: string; kind: SubjectKind; name: string; url: string }

export interface Selection {
  schema_version: '1.3.0'; scan_id: string; evaluated_at: string;
  candidates_hash: string; screening_hash: string;
  policy: DiscoveryPolicy; chosen_repository: string | null; chosen_subject?: ChosenSubject;
  previous_day_hash?: string; history_hash?: string;
  source_coverage?: { source_id: string; status: 'ok' | 'failed' | 'skipped'; candidates: number; reviewed: number; qualified: number }[];
  items: {
    repository?: string; subject_id?: string; kind?: SubjectKind; name?: string; url?: string;
    eligible: boolean;
    reasons: string[]; notes?: string[];
    comparison?: PublicComparison; comparison_rank?: number;
  }[];
}
export interface RepositoryRecord {
  schema_version: '1.0.0'; content_id: string; repository: string; commit: string; workspace: string;
  readme_path: string; readme_sha256: string; readme_url: string; captured_at: string;
}
export interface Translation {
  schema_version: '1.0.0'; content_id: string; source_sha256: string;
  sections: { source: string; zh: string }[];
}
export interface InstallPlan {
  schema_version: '1.0.0'; content_id: string; commit: string; reviewed_by: string; reviewed_at: string;
  risk_review: string; prerequisites: string[]; limitations: string[];
  steps: {
    id: string; kind: 'probe' | 'install' | 'fix' | 'verify' | 'one_click';
    executable: string; args: string[]; cwd: string; timeout_ms: number;
    expected_exit: number; expected_output: string; explanation: string; resolves: string[];
  }[];
  one_click: { path: string; sha256: string; step_id: string };
  /** 验证范围；缺省 executed。documented 时必须给出 documented_sources，教程也要标同一范围并写清未在本机验证。 */
  verification_scope?: VerificationScope;
  documented_sources?: DocumentedSource[];
  /** 可选：计划依赖的构件。执行器会先按 URL+sha256 预取到项目内缓存，并通过 ARTIFACT_DIR 暴露给步骤
   *  （目录里的文件名就是这里的 id）。 */
  artifacts?: {
    id: string; url: string; sha256: string; bytes: number;
    /** 可选：构件所在发布页的更新方式。rolling=同名文件会被重新构建覆盖（如 git-release 开发构建），
     *  tagged=带版本 tag 的发布构件，stable=长期不变的地址。读者能否长期下载取决于这一项。 */
    stability?: 'rolling' | 'tagged' | 'stable';
  }[];
}
export interface Installation {
  schema_version: '1.0.0'; content_id: string; test_record_id: string; plan_hash: string; commands_hash?: string; commit: string;
  started_at: string; finished_at: string; environment: { platform: string; release: string; arch: string; node: string };
  step_hashes?: Record<string, string>;
  attempts: {
    step_id: string; kind: InstallPlan['steps'][number]['kind']; command: string; args: string[]; cwd: string;
    started_at: string; finished_at: string; exit_code: number; matched: boolean; timed_out: boolean;
    log_path: string; log_sha256: string; screenshot_path: string; screenshot_sha256: string;
  }[];
  status: 'passed' | 'blocked';
  /** 同一 run 里重试时记录：第几次、哪些步骤沿用、清空了哪些半成品。 */
  retry?: { attempt: number; reused_steps: string[]; cleared_paths: string[]; history?: Installation['attempts']; history_complete?: boolean };
}
export interface Delivery {
  schema_version: '1.0.0'; content_id: string; generated_at: string; status: 'passed';
  artifacts: Record<string,string>; sources: Record<string,string>;
  /** 交付时对计划里构件 URL 的回源探测结果：读者拿不拿得到这份构件，不能只靠本地缓存证明。 */
  artifact_probe?: ArtifactProbe[];
}
export interface ArtifactProbe {
  id: string; url: string; sha256: string; bytes: number;
  status: number; content_length: number | null; reachable: boolean; checked_at: string;
}
export interface PruneRecord {
  schema_version: '1.0.0'; content_id: string; run_id: string; pruned_at: string;
  trigger: 'delivery' | 'manual';
  removed: { path: string; run_id: string; bytes: number }[];
  kept: { run_id: string; reason: string }[];
}
export interface Cleanup {
  schema_version: '1.0.0'; content_id: string; run_id: string; cleaned_at: string;
  delivery_hash: string; qa_hash: string;
  deleted: { path: string; kind: 'workspace' | 'run' | 'scan' | 'input' | 'scratch' | 'cache'; removed: boolean }[];
  retained: string[]; purged_cache: string[]; note: string;
}
export interface Tutorial {
  schema_version: '1.0.0'; content_id: string; title: string; introduction: string; prerequisites: string[];
  reader_guide: { preparation: string; launch: string; verification: string; next_steps: string };
  steps: { step_id: string; explanation: string }[];
  verification_scope?: VerificationScope;
  /** documented 范围下读者侧的官方步骤：只写计划 documented_sources 里的资料，不覆盖本机执行记录。 */
  documented_steps?: { step_id: string; explanation: string; doc_id: string }[];
  inherit_plan_notes?: boolean;
  troubleshooting: { failed_step_id: string; cause: string; fix_step_ids: string[]; resolution: string; failed_log_path?: string }[];
  limitations: string[];
}
