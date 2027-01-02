/**
 * 自检夹具（fixture）：只用来验证流水线本身能不能跑通。
 *
 * 它不含任何真实产品信息 —— 工具名、功能、价格全部是占位文本，
 * 且 content_id 以 `selftest` 开头：它只用于回归，不是可交付内容。
 */

import { solidPng } from '../lib/png.ts';
import { ensureDir, writeJson, writeText, at } from '../lib/fsx.ts';
import { sha256Text, sha256File } from '../lib/hash.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import type {
  Assets,
  Brief,
  CaptureEvidence,
  Facts,
  Script,
  Storyboard,
  ToolInput,
} from '../lib/artifacts.ts';

export const FIXTURE_CONTENT_ID = 'selftest-fixture';
export const FIXTURE_TOOL_NAME = '示例工具（自检夹具）';

const PAGE_ID = 'official';
const SNAPSHOT_HTML = `capture/snapshots/${PAGE_ID}.html`;
const SNAPSHOT_TEXT = `capture/text/${PAGE_ID}.txt`;
const SNAPSHOT_MARKDOWN = `capture/markdown/${PAGE_ID}.md`;

const FIXTURE_PAGE_TEXT = `# ${FIXTURE_TOOL_NAME}

${FIXTURE_TOOL_NAME}是一款把长文档整理成要点的工具。

官方页面写明：支持把长文档整理成要点。

官方页面写明：支持导出为文档格式。

价格页标明：每月 19 美元，免费额度每月 10 次。

官方页面写明：界面提供中文。

可用范围：官方页面写明中国大陆用户可在普通网络下注册并使用核心功能；计费币种为美元。

（本页为流水线自检夹具，全部内容为占位文本，不代表任何真实产品。）
`;

const futureDate = (days: number): string => {
  const date = new Date(Date.now() + days * 86400_000);
  return date.toISOString().slice(0, 10);
};

export const fixtureInput = (): ToolInput => ({
  schema_version: '1.0.0',
  content_id: FIXTURE_CONTENT_ID,
  provided_by: '项目维护者（自检）',
  provided_at: nowIso(),
  tool: {
    name: FIXTURE_TOOL_NAME,
    product_domain: 'selftest.invalid',
    official_site: 'https://selftest.invalid/',
    pricing_url: 'https://selftest.invalid/pricing',
    release_notes_url: null,
    help_center_url: null,
  },
  pages: [
    {
      id: PAGE_ID,
      url: 'https://selftest.invalid/',
      role: 'official_site',
      note: '自检夹具：不是真实抓取，由 selftest 直接写入本地快照。',
    },
  ],
  human_notes: '自检夹具，仅用于验证流水线各阶段能否连通。',
  scenario_tag: '整理笔记',
  test_records: [],
});

export const fixturePronunciation = (): { entries: { token: string; read_as: string }[] } => ({
  entries: [
    { token: '19', read_as: '十九' },
    { token: '10', read_as: '十' },
  ],
});

/** 写入夹具的输入文件与证据快照，并返回 evidence / facts / script / storyboard / assets / brief。 */
export async function writeFixture(ctx: RunContext): Promise<{
  evidence: CaptureEvidence;
  facts: Facts;
  brief: Brief;
  script: Script;
  storyboard: Storyboard;
  assets: Assets;
}> {
  const input = fixtureInput();
  // 只有自检本身需要共享输入；注入用例只写各自 run 内的副本。
  if (ctx.contentId === FIXTURE_CONTENT_ID) {
    await writeJson(at('input', FIXTURE_CONTENT_ID, 'input.json'), input);
    await writeJson(at('input', FIXTURE_CONTENT_ID, 'pronunciation.json'), fixturePronunciation());
  }

  await ensureDir(ctx.abs('capture/snapshots'));
  await ensureDir(ctx.abs('capture/text'));
  await ensureDir(ctx.abs('capture/markdown'));
  await ensureDir(ctx.abs('assets'));
  await writeText(ctx.abs(SNAPSHOT_HTML), `<!doctype html><html><body><pre>${FIXTURE_PAGE_TEXT}</pre></body></html>`);
  await writeText(ctx.abs(SNAPSHOT_TEXT), FIXTURE_PAGE_TEXT);
  await writeText(ctx.abs(SNAPSHOT_MARKDOWN), FIXTURE_PAGE_TEXT);

  const imageResult = await solidPng(ctx.abs('assets/A01.png'), '1c2128', 600, 360);
  if (!imageResult.ok) throw new Error(`夹具图片生成失败：${imageResult.error ?? '未知原因'}`);

  const textHash = sha256Text(FIXTURE_PAGE_TEXT);
  const retrievedAt = nowIso();

  const evidence: CaptureEvidence = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'selftest', executor: 'src/stages/selftest.ts', executor_version: '0.1.0', mode: 'dev' },
    input_hash: sha256Text(JSON.stringify(input)),
    pages: [
      {
        page_id: PAGE_ID,
        role: 'official_site',
        source_id: null,
        layer: 'manual',
        source_url: input.tool.official_site,
        final_url: input.tool.official_site,
        retrieved_at: retrievedAt,
        title: FIXTURE_TOOL_NAME,
        text_path: SNAPSHOT_TEXT,
        content_hash: textHash,
        html_path: SNAPSHOT_HTML,
        html_hash: sha256Text(FIXTURE_PAGE_TEXT),
        markdown_path: SNAPSHOT_MARKDOWN,
        text_chars: FIXTURE_PAGE_TEXT.length,
        injection_markers: [],
        secret_hits: [],
        http_status: 200,
        note: '自检夹具：本地写入，非真实抓取',
      },
    ],
    failures: [],
    note: '自检夹具证据，不用于任何对外内容。',
  };
  await writeJson(ctx.abs('capture/evidence.json'), evidence);

  const claims: Facts['claims'] = [
    {
      claim_id: 'C01',
      text: '该工具支持把长文档整理成要点',
      claim_type: 'official_statement',
      verification_method: 'page_snapshot',
      test_record_id: null,
      source_url: input.tool.official_site,
      final_url: input.tool.official_site,
      evidence_excerpt: '官方页面写明：支持把长文档整理成要点。',
      snapshot_path: SNAPSHOT_TEXT,
      content_hash: textHash,
      retrieved_at: retrievedAt,
      checked_at: retrievedAt,
      status: 'verified',
      evidence_level: 'official',
      recheck_after: futureDate(90),
      used_in: ['script:L02', 'storyboard:S01', 'storyboard:S02', 'storyboard:S05'],
      expected_wording: '根据官方介绍',
    },
    {
      claim_id: 'C02',
      text: '该工具支持导出为文档格式',
      claim_type: 'official_statement',
      verification_method: 'page_snapshot',
      test_record_id: null,
      source_url: input.tool.official_site,
      final_url: input.tool.official_site,
      evidence_excerpt: '官方页面写明：支持导出为文档格式。',
      snapshot_path: SNAPSHOT_TEXT,
      content_hash: textHash,
      retrieved_at: retrievedAt,
      checked_at: retrievedAt,
      status: 'verified',
      evidence_level: 'official',
      recheck_after: futureDate(90),
      used_in: ['script:L03', 'storyboard:S03'],
      expected_wording: '根据官方介绍',
    },
    {
      claim_id: 'C03',
      text: '价格页标明每月 19 美元，免费额度每月 10 次',
      claim_type: 'official_statement',
      verification_method: 'page_snapshot',
      test_record_id: null,
      source_url: input.tool.pricing_url ?? null,
      final_url: input.tool.pricing_url ?? null,
      evidence_excerpt: '价格页标明：每月 19 美元，免费额度每月 10 次。',
      snapshot_path: SNAPSHOT_TEXT,
      content_hash: textHash,
      retrieved_at: retrievedAt,
      checked_at: retrievedAt,
      status: 'verified',
      evidence_level: 'official',
      recheck_after: futureDate(30),
      used_in: ['script:L04', 'storyboard:S04'],
      expected_wording: '价格页写明',
    },
    {
      claim_id: 'C04',
      text: '官方页面写明界面提供中文',
      claim_type: 'official_statement',
      verification_method: 'page_snapshot',
      test_record_id: null,
      source_url: input.tool.official_site,
      final_url: input.tool.official_site,
      evidence_excerpt: '官方页面写明：界面提供中文。',
      snapshot_path: SNAPSHOT_TEXT,
      content_hash: textHash,
      retrieved_at: retrievedAt,
      checked_at: retrievedAt,
      status: 'verified',
      evidence_level: 'official',
      recheck_after: futureDate(90),
      used_in: ['script:L06', 'storyboard:S06'],
      expected_wording: '官方页面写明',
    },
    {
      claim_id: 'C05',
      text: '官方页面写明中国大陆用户可在普通网络下注册并使用核心功能（占位文本）',
      claim_type: 'official_statement',
      verification_method: 'page_snapshot',
      test_record_id: null,
      source_url: input.tool.official_site,
      final_url: input.tool.official_site,
      evidence_excerpt: '官方页面写明中国大陆用户可在普通网络下注册并使用核心功能',
      snapshot_path: SNAPSHOT_TEXT,
      content_hash: textHash,
      retrieved_at: retrievedAt,
      checked_at: retrievedAt,
      status: 'verified',
      evidence_level: 'official',
      recheck_after: futureDate(90),
      unused_reason: '仅用于验证境内可用性检查，不用于本片口播或分镜；全部内容为离线占位文本',
    },
  ];

  const facts: Facts = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'tool-factcheck', executor: 'selftest-fixture', executor_version: '0.1.0', mode: 'dev' },
    tool: {
      name: FIXTURE_TOOL_NAME,
      product_domain: 'selftest.invalid',
      official_site: input.tool.official_site,
      pricing_url: input.tool.pricing_url ?? null,
      release_notes_url: null,
      help_center_url: null,
    },
    fact_card: {
      core_purpose: '把长文档整理成要点（占位文本）',
      features: [
        { text: '把长文档整理成要点', release_state: 'shipped', claim_id: 'C01' },
        { text: '导出为文档格式', release_state: 'shipped', claim_id: 'C02' },
      ],
      price: {
        price_text: '每月 19 美元',
        billing_basis: 'monthly',
        trial_text: null,
        currency: 'USD',
        claim_ids: ['C03'],
      },
      free_limits: ['免费额度每月 10 次'],
      platforms: ['网页'],
      languages: { ui_languages: ['中文'], processing_languages: ['中文'], confirmed_separately: true },
      availability: {
        countries_regions_text: '官方页面写明中国大陆用户可注册并使用核心功能，计费币种为美元（占位文本）',
        billing_currencies: ['USD'],
        source_url: input.tool.official_site,
        verdict_on_china_mainland: 'yes',
        claim_ids: ['C05'],
      },
      account_requirements: ['免费额度需要注册账号'],
      data_handling: '尚未确认',
      recheck: { price_and_quota_due: futureDate(30), feature_ui_availability_due: futureDate(90) },
    },
    claims,
  };

  const brief: Brief = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'topic-selector', executor: 'selftest-fixture', executor_version: '0.1.0', mode: 'dev' },
    score: { scenario_need: 25, new_information: 12, scope_clarity: 12, material_sufficiency: 12, brand_fit: 5, total: 66 },
    scenario_tag: '整理笔记',
    audience: '需要把长资料整理成要点的学生与办公用户（占位）',
    angle: '按"能整理、能导出、费用与额度"三点讲清楚（占位）',
    template: 'single_tool',
    veto_checks: {
      core_feature_has_official_support: true,
      no_fabricated_experience_needed: true,
      scope_statement_available: true,
      ai_label_and_asset_plan_available: true,
      no_absolute_wording_in_plan: true,
      sufficient_legal_material: true,
      concrete_use_case_stateable: true,
    },
    rejected: [],
  };

  const script: Script = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'zh-scriptwriter', executor: 'selftest-fixture', executor_version: '0.1.0', mode: 'dev' },
    template: 'single_tool',
    duration_target_seconds: 40,
    hook_scenario: '把一堆资料整理成汇报（占位）',
    lines: [
      { line_id: 'L01', text: '资料太多，怎么整理？', origin: 'editorial', section: 'hook', kind: 'voice' },
      { line_id: 'L02', text: '这款工具能把长文档整理成要点。', origin: 'claim', claim_ids: ['C01'], section: 'positioning', kind: 'voice' },
      { line_id: 'L03', text: '整理好的结果，还能导出成文档。', origin: 'claim', claim_ids: ['C02'], section: 'feature', kind: 'voice' },
      { line_id: 'L04', text: '每月 19 美元，免费额度每月 10 次。', origin: 'claim', claim_ids: ['C03'], section: 'pricing', kind: 'voice' },
      { line_id: 'L05', text: '想先列好提纲，可以从免费额度试起。', origin: 'editorial', section: 'fit', kind: 'voice' },
      { line_id: 'L06', text: '界面也有中文，先看看是否适合你的资料。', origin: 'claim', claim_ids: ['C04'], section: 'source', kind: 'voice' },
    ],
    title_candidates: {
      // 标题公式：任务关键词（能被搜到）＋ 数字或利益点（值得点开）。
      // 这里同时也是 SC-15 的正面样板，故意写成合格的样子。
      douyin: [
        '一堆资料整理成汇报，先看这 3 个条件',
        '长文档怎么快速变成要点？免费额度每月 10 次',
        '资料整理工具：适合谁、不适合谁，一篇说清',
      ],
      xiaohongshu: [
        '资料整理工具避坑：3 个条件判断要不要用',
        '长文档读成要点：费用、免费额度与门槛',
        '学生和办公族整理资料，先看这 3 点',
      ],
    },
    description_short: '一个把长文档整理成要点的工具，含费用与额度（占位文本）。',
    range_disclaimer: '可用地区、账号、部署和费用以官方说明及本次核验为准。',
    ai_disclosure: {
      used_ai_generation: true,
      statement: '本视频使用 AI 配音；功能与价格来自官方页面。',
      platform_identifier_required: true,
      first_screen_visible_hint: true,
    },
    claims_referenced: ['C01', 'C02', 'C03', 'C04'],
  };

  const storyboard: Storyboard = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'storyboard-planner', executor: 'selftest-fixture', executor_version: '0.1.0', mode: 'dev' },
    canvas: {
      video: { width: 1080, height: 1920, fps: 30 },
      card: { width: 1080, height: 1440 },
      safe_area_top_px: 250,
      safe_area_bottom_px: 430,
      safe_area_right_px: 168,
      min_body_font_px: 40,
      max_chars_per_line: 16,
      max_lines_per_screen: 3,
      max_chars_per_screen: 60,
      min_screen_duration_s: 1.2,
    },
    scenes: [
      {
        scene_id: 'S01',
        template: 'hook',
        claim_ids: ['C01'],
        asset_ids: [],
        voice_segment_id: 'V01',
        min_duration_s: 1.2,
        display: { headline: '示例工具', subtitle: '把长文档读成要点', badge: '整理笔记' },
      },
      {
        scene_id: 'S02',
        template: 'tool-intro',
        claim_ids: ['C01'],
        asset_ids: [],
        voice_segment_id: 'V02',
        min_duration_s: 1.2,
        display: { headline: '它是做什么的', body_lines: ['把长文档读成要点', '适合汇报前的资料整理'] },
      },
      {
        scene_id: 'S03',
        template: 'diagram',
        claim_ids: ['C02'],
        asset_ids: ['A01'],
        voice_segment_id: 'V03',
        min_duration_s: 1.2,
        asset_kind: 'illustrative',
        display: {
          headline: '官方确认的两项能力',
          body_lines: ['把长文档整理成要点', '导出为文档格式'],
          illustrative_label: '示意图（非真实界面）',
        },
      },
      {
        scene_id: 'S04',
        template: 'pricing-card',
        claim_ids: ['C03'],
        asset_ids: [],
        voice_segment_id: 'V04',
        min_duration_s: 1.2,
        display: {
          headline: '费用与条件',
          price_text: '每月 19 美元',
          billing_note: '按月付费（官方价格页）',
          limitations: ['免费额度每月 10 次'],
        },
      },
      {
        scene_id: 'S05',
        template: 'fit-card',
        claim_ids: ['C01'],
        asset_ids: [],
        voice_segment_id: 'V05',
        min_duration_s: 1.2,
        display: {
          headline: '适合谁',
          fit_in: ['资料多、时间紧的学生', '要写汇报的办公用户'],
          fit_out: ['需要复杂排版的场景'],
        },
      },
      {
        scene_id: 'S06',
        template: 'source-card',
        claim_ids: ['C04'],
        asset_ids: [],
        voice_segment_id: 'V06',
        min_duration_s: 1.2,
        display: {
          headline: '核验与范围',
          body_lines: ['界面提供中文（官方页面）'],
          source_line: '来源：官方页面快照 · 可用范围以官方公布的地区与计费方式为准。',
        },
      },
    ],
    tail_silence_policy: 'trim',
  };

  const assets: Assets = {
    schema_version: '1.0.0',
    content_id: FIXTURE_CONTENT_ID,
    generated_at: retrievedAt,
    producer: { stage: 'asset-planner', executor: 'selftest-fixture', executor_version: '0.1.0', mode: 'dev' },
    items: [
      {
        asset_id: 'A01',
        kind: 'original_diagram',
        file: 'assets/A01.png',
        source_url: null,
        retrieved_at: null,
        content_hash: null,
        is_illustrative: true,
        scene_ids: ['S03'],
      },
    ],
  };

  await writeJson(ctx.abs('facts.json'), facts);
  await writeJson(ctx.abs('brief.json'), brief);
  await writeJson(ctx.abs('script.json'), script);
  await writeJson(ctx.abs('storyboard.json'), storyboard);
  await writeJson(ctx.abs('assets.json'), assets);
  await ctx.writeJson('input/input.json', input);
  // 明确的契约测试数据，不是生产审阅；selftest 主体禁止交付。
  await ctx.writeJson('editorial_review.json', {
    schema_version: '2.0.0', content_id: ctx.contentId, reviewed_at: retrievedAt,
    reviewer: 'selftest 契约夹具（不代表生产口播审阅）',
    script_hash: await sha256File(ctx.abs('script.json')), facts_hash: await sha256File(ctx.abs('facts.json')),
    voice_profile_hash: await sha256File(at('config/voice.md')), core_claim_ids: ['C01', 'C02'], humanizer_applied: true,
    checks: { conversational: true, claims_preserved: true, no_fabricated_experience: true, pricing_reconciled: true },
    pricing_comparison: [{ source_url: 'https://selftest.invalid/pricing', quoted_price: '每月 19 美元', billing_basis: 'monthly', resolution: '静态测试数据：免费额度每月 10 次；不是当前真实产品价格。' }], issues: [],
  });
  await ctx.writeJson('recording_plan.json', {
    schema_version: '2.0.0', content_id: ctx.contentId, reviewed_by: 'selftest 契约夹具', reviewed_at: retrievedAt,
    mode: 'documented', limitations: ['离线自检夹具没有真实产品界面，不声称完成产品实测。'], clips: [],
  });

  return { evidence, facts, brief, script, storyboard, assets };
}
