/** 从 run 产物生成事实、视频及 QA 自查页。 */

import { toRelative, writeText } from '../lib/fsx.ts';
import { nowIso, type RunContext } from '../lib/run.ts';
import { log } from '../lib/log.ts';
import type { Assets, Brief, CandidateReview, Captions, Facts, Qa, QaAssertion, Script, Storyboard } from '../lib/artifacts.ts';
import { deriveClaimUsage, usageOf } from '../lib/provenance.ts';
import type { RenderReport } from './render.ts';
import { VETO_LABELS } from './checks.ts';

const EXECUTOR = 'src/stages/review.ts';
const EXECUTOR_VERSION = '0.1.0';

const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const clip = (value: string, length = 160): string => (value.length > length ? `${value.slice(0, length)}…` : value);

/** 断言结论 → 徽章样式。用查表代替嵌套三元，未知值退到中性样式。 */
const STATUS_CLASS: Record<string, string> = { pass: 'ok', fail: 'fail', blocked: 'blocked', skipped: 'skip' };
const statusClass = (status: string): string => STATUS_CLASS[status] ?? 'skip';

/** 备注可选：拼出带括号的后缀，避免在模板里再嵌一层三元。 */
const noteSuffix = (note: string | undefined): string => (note ? `（${esc(note)}）` : '');

export interface ReviewInputs {
  facts: Facts;
  /** 选题依据：评分、受众、角度与一票否决清单。 */
  brief: Brief;
  /** 历史事件候选；Trending 生产流程为 null。 */
  candidate: CandidateReview | null;
  script: Script;
  storyboard: Storyboard;
  assets: Assets;
  captions: Captions;
  qa: Qa;
  renderReport: RenderReport;
  runId: string;
  fixture: boolean;
}

export async function reviewStage(ctx: RunContext, inputs: ReviewInputs): Promise<{ htmlPath: string }> {
  const html = renderHtml(ctx, inputs);
  await writeText(ctx.abs('review.html'), html);
  log.ok('review', `自查页面已生成: ${ctx.abs('review.html')}`);
  return { htmlPath: 'review.html' };
}

export function renderHtml(ctx: RunContext, inputs: ReviewInputs): string {
  const { facts, brief, candidate, script, storyboard, assets, captions, qa, renderReport } = inputs;
  const claimUsage = deriveClaimUsage(script, storyboard, assets);
  const warnings = qa.assertions.filter((a) => a.severity === 'warning' && a.status !== 'pass');
  const blockers = qa.assertions.filter((a) => a.status !== 'pass' && a.severity !== 'warning');

  const claimsRows = facts.claims
    .map(
      (claim) => `<tr>
        <td class="mono">${esc(claim.claim_id)}</td>
        <td>${esc(claim.claim_type)}</td>
        <td><span class="pill ${claim.status === 'verified' ? 'ok' : 'fail'}">${esc(claim.status)}</span></td>
        <td>${esc(claim.evidence_level)}</td>
        <td>${esc(claim.text)}</td>
        <td class="excerpt">${esc(clip(claim.evidence_excerpt ?? '', 200))}</td>
        <td>${claim.source_url ? `<a href="${esc(claim.source_url)}" target="_blank" rel="noreferrer">来源</a>` : '—'}</td>
        <td class="mono">${esc(claim.recheck_after ?? '—')}</td>
        <td class="mono small">${esc(usageOf(claimUsage, claim.claim_id).join(', ') || claim.unused_reason || '—')}</td>
      </tr>`,
    )
    .join('');

  const scriptRows = script.lines
    .map(
      (line) => `<tr>
        <td class="mono">${esc(line.line_id)}</td>
        <td>${esc(line.section ?? '—')}</td>
        <td>${esc(line.origin === 'claim' ? '事实陈述' : '原创判断')}</td>
        <td class="mono">${esc((line.claim_ids ?? []).join(' ') || '—')}</td>
        <td>${esc(line.text)}</td>
      </tr>`,
    )
    .join('');

  const sceneBlocks = storyboard.scenes
    .map((scene) => {
      const allFields: [string, string][] = [
        ['headline', scene.display.headline],
        ['subtitle', scene.display.subtitle ?? ''],
        ['body_lines', (scene.display.body_lines ?? []).join(' / ')],
        ['price_text', scene.display.price_text ?? ''],
        ['billing_note', scene.display.billing_note ?? ''],
        ['limitations', (scene.display.limitations ?? []).join(' / ')],
        ['fit_in', (scene.display.fit_in ?? []).join(' / ')],
        ['fit_out', (scene.display.fit_out ?? []).join(' / ')],
        ['release_state_note', scene.display.release_state_note ?? ''],
        ['source_line', scene.display.source_line ?? ''],
        ['stat_value', scene.display.stat_value ?? ''],
        ['stat_label', scene.display.stat_label ?? ''],
        ['stat_note', scene.display.stat_note ?? ''],
        ['steps', (scene.display.steps ?? []).join(' / ')],
        ['code_lines', (scene.display.code_lines ?? []).join(' / ')],
        ['illustrative_label', scene.display.illustrative_label ?? ''],
      ];
      const fields = allFields.filter(([, value]) => value !== '');
      return `<div class="scene">
        <div class="scene-head"><b>${esc(scene.scene_id)}</b> · ${esc(scene.template)} · ${esc(scene.tone ?? 'auto')}/${esc(scene.scroll ?? 'none')} · claim ${esc(scene.claim_ids.join(' '))} · 素材 ${esc(scene.asset_ids.join(' ') || '—')} · 配音 ${esc(scene.voice_segment_id)}${scene.asset_kind ? ` · ${esc(scene.asset_kind)}` : ''}</div>
        <dl>${fields.map(([key, value]) => `<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      </div>`;
    })
    .join('');

  const assetRows = assets.items
    .map(
      (item) => `<tr>
        <td class="mono">${esc(item.asset_id)}</td>
        <td>${esc(item.kind)}</td>
        <td class="mono small">${esc(item.file)}</td>
        <td class="mono small">${esc(item.source_url ?? '—')}</td>
        <td>${item.is_illustrative ? '示意' : '实物'}</td>
        <td class="mono small">${esc(item.scene_ids.join(', ') || '—')}</td>
      </tr>`,
    )
    .join('');

  const captionRows = captions.scenes
    .map(
      (scene) => `<tr>
        <td class="mono">${esc(scene.scene_id)}</td>
        <td class="mono">${esc(scene.voice_segment_id)}</td>
        <td class="num">${scene.start_s.toFixed(2)}–${scene.end_s.toFixed(2)}</td>
        <td class="num">${(scene.audio_duration_s ?? 0).toFixed(2)}</td>
        <td class="num">${(scene.speech_end_s ?? 0).toFixed(2)}</td>
        <td class="num">${(scene.tail_silence_s ?? 0).toFixed(2)}</td>
        <td class="num">${scene.speech_chars ?? '—'}</td>
        <td class="num">${scene.speech_rate_chars_per_s === undefined ? '—' : scene.speech_rate_chars_per_s.toFixed(2)}</td>
        <td>${esc(scene.alignment_source ?? '—')}</td>
        <td>${scene.covered === false ? '<span class="pill fail">未覆盖</span>' : '<span class="pill ok">覆盖</span>'}</td>
        <td>${esc(scene.approved_text)}</td>
      </tr>`,
    )
    .join('');

  const qaRows = qa.assertions
    .map(
      (a: QaAssertion) => `<tr class="${a.severity === 'warning' && a.status !== 'pass' ? 'warn-row' : ''}">
        <td class="mono">${esc(a.id)}</td>
        <td>${esc(a.group)}</td>
        <td>${esc(a.statement)}</td>
        <td>${esc(a.expected)}</td>
        <td>${esc(clip(a.actual, 200))}</td>
        <td><span class="pill ${statusClass(a.status)}">${esc(a.status)}${a.severity === 'warning' ? '（非阻断提示）' : ''}</span></td>
        <td class="excerpt">${esc(clip(a.note ?? '', 160))}</td>
      </tr>`,
    )
    .join('');

  const hashRows = Object.entries(qa.hash_bindings ?? {})
    .map(([key, value]) => `<tr><td class="mono">${esc(key)}</td><td class="mono small">${esc(value)}</td></tr>`)
    .join('');

  const vetoRows = (Object.keys(VETO_LABELS) as (keyof Brief['veto_checks'])[])
    .map((key) => `<li>${brief.veto_checks[key] === true ? '✓' : '✗'} ${esc(VETO_LABELS[key])}</li>`)
    .join('');
  const rejectedRows =
    brief.rejected.length === 0
      ? ''
      : `<table><thead><tr><th>落选候选</th><th>理由</th></tr></thead><tbody>${brief.rejected
          .map((item) => `<tr><td>${esc(item.candidate)}</td><td>${esc(item.reason)}</td></tr>`)
          .join('')}</tbody></table>`;
  const candidateRows =
    candidate === null
      ? ''
      : `<table>
  <thead><tr><th>事件键</th><th>产品</th><th>变化</th><th>线索数</th><th>状态</th></tr></thead>
  <tbody>${candidate.items
    .map(
      (item) => `<tr>
    <td class="mono small">${esc(item.event_key)}</td>
    <td>${esc(item.product_name)}</td>
    <td>${esc(item.change_summary)}</td>
    <td class="num">${item.leads.length}</td>
    <td>${esc(item.status)}</td>
  </tr>`,
    )
    .join('')}</tbody>
</table>`;

  // 成片在产物目录（output/）里，不是 run 目录内的文件：写成相对路径，file:// 打开也能播。
  const videoHref = toRelative(ctx.dir, ctx.artifactAbs(renderReport.video_path));

  const rangeDisclaimer = script.range_disclaimer;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>产物自查页 · ${esc(facts.tool.name)} · ${esc(inputs.runId)}</title>
<style>
  :root { --bg:#0d1117; --panel:#161b22; --border:#30363d; --text:#e6edf3; --dim:#9aa4b2; --accent:#4c8dff; --ok:#3fb950; --warn:#d29922; --fail:#f85149; }
  * { box-sizing: border-box; }
  body { background:var(--bg); color:var(--text); font-family:"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif; margin:0; padding:0 0 80px; line-height:1.6; }
  header { position:sticky; top:0; background:rgba(13,17,23,0.96); border-bottom:1px solid var(--border); padding:16px 32px; backdrop-filter:blur(6px); z-index:10; }
  h1 { font-size:22px; margin:0 0 6px; }
  h2 { font-size:18px; margin:32px 0 12px; border-left:4px solid var(--accent); padding-left:10px; }
  h3 { font-size:15px; margin:20px 0 8px; color:var(--dim); }
  main { padding:0 32px; max-width:1400px; }
  .meta { color:var(--dim); font-size:13px; display:flex; gap:16px; flex-wrap:wrap; }
  .pill { display:inline-block; padding:2px 10px; border-radius:999px; font-size:12px; border:1px solid var(--border); }
  .pill.ok { color:var(--ok); border-color:var(--ok); }
  .pill.fail { color:var(--fail); border-color:var(--fail); }
  .pill.blocked { color:var(--warn); border-color:var(--warn); }
  .pill.skip { color:var(--dim); }
  .banner { border:1px solid var(--border); background:var(--panel); border-radius:10px; padding:14px 18px; margin:18px 0; }
  .banner.warn { border-color:var(--warn); }
  .banner.bad { border-color:var(--fail); }
  table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--border); border-radius:10px; overflow:hidden; font-size:13px; }
  th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--border); vertical-align:top; }
  th { background:#1f242c; color:var(--dim); font-weight:600; white-space:nowrap; }
  tr:last-child td { border-bottom:none; }
  tr.warn-row { background:rgba(210,153,34,0.08); }
  .mono { font-family:ui-monospace,Consolas,monospace; }
  .small { font-size:11px; color:var(--dim); }
  .num { font-variant-numeric:tabular-nums; text-align:right; }
  .excerpt { color:var(--dim); max-width:320px; }
  a { color:var(--accent); }
  video { width:100%; max-width:420px; border-radius:12px; border:1px solid var(--border); background:#000; }
  .grid { display:flex; gap:24px; flex-wrap:wrap; align-items:flex-start; }
  .card { display:block; width:150px; text-decoration:none; color:var(--dim); font-size:11px; }
  .card img { width:150px; border-radius:8px; border:1px solid var(--border); }
  .scene { border:1px solid var(--border); background:var(--panel); border-radius:10px; padding:10px 14px; margin-bottom:10px; }
  .scene-head { font-size:12px; color:var(--dim); margin-bottom:6px; }
  dl { display:grid; grid-template-columns:160px 1fr; gap:2px 12px; margin:0; font-size:13px; }
  dt { color:var(--dim); }
  dd { margin:0; }
  code, pre { font-family:ui-monospace,Consolas,monospace; background:#1f242c; border:1px solid var(--border); border-radius:8px; padding:2px 6px; }
  pre { display:block; padding:12px; overflow-x:auto; }
  .sign { border:1px dashed var(--warn); border-radius:10px; padding:16px 18px; background:rgba(210,153,34,0.07); }
</style>
</head>
<body>
<header>
  <h1>${esc(facts.tool.name)} · 诊断页面${inputs.fixture ? '（自检夹具，不可发布）' : ''}</h1>
  <div class="meta">
    <span>content_id: <code>${esc(facts.content_id)}</code></span>
    <span>run_id: <code>${esc(inputs.runId)}</code></span>
    <span>生成时间: ${esc(nowIso())}</span>
    <span>自动检查: <span class="pill ${statusClass(qa.summary.overall)}">${esc(qa.summary.overall)}</span></span>
  </div>
</header>
<main>

${inputs.fixture ? '<div class="banner warn"><b>自检夹具</b>：占位内容，用于流水线回归。</div>' : ''}
${blockers.length > 0 ? `<div class="banner bad"><b>自动检查未通过（${blockers.length} 项）</b>：这些是能判定的硬问题，先修。<ul>${blockers.map((b) => `<li><code>${esc(b.id)}</code> ${esc(b.statement)} — 期望 ${esc(b.expected)}，实际 ${esc(b.actual)}</li>`).join('')}</ul></div>` : '<div class="banner"><b>自动检查通过</b>：可直接交付视频与两平台文案，无需审片。</div>'}
${warnings.length > 0 ? `<div class="banner warn"><b>非阻断提示（${warnings.length} 项）</b><ul>${warnings.map((w) => `<li><code>${esc(w.id)}</code> ${esc(w.statement)} — ${esc(w.actual)}${noteSuffix(w.note)}</li>`).join('')}</ul></div>` : ''}

<h2>1. 成片与素材</h2>
<div class="grid">
  <div>
    <h3>成片（按需查看）</h3>
    <video controls preload="metadata" src="${esc(videoHref)}"></video>
    <p class="small">${renderReport.frame_count} 帧 · ${renderReport.duration_seconds.toFixed(2)} 秒 · sha256 <span class="mono">${esc(renderReport.video_hash.slice(0, 16))}…</span></p>
    <p class="small">成片：<span class="mono">${esc(renderReport.video_path)}</span></p>
    ${renderReport.cover_path ? `<p class="small">封面：<a href="${esc(renderReport.cover_path)}" target="_blank" rel="noreferrer">${esc(renderReport.cover_path)}</a></p>` : '<p class="small">未请求内部封面。</p>'}
  </div>
  <div>
  </div>
  <div>
    <h3>两个平台文案</h3>
    <p><b>抖音标题候选</b></p>
    <ul>${script.title_candidates.douyin.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    <p><b>小红书标题候选</b></p>
    <ul>${script.title_candidates.xiaohongshu.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    <p class="small">AI 声明：${esc(script.ai_disclosure.statement)}</p>
    <p class="small">范围声明：${esc(rangeDisclaimer)}</p>
  </div>
</div>

<h2>2. 选题依据</h2>
<div class="grid">
  <div>
    <h3>评分（100 分制）</h3>
    <table><tbody>
      <tr><td>场景需求明确</td><td class="num">${brief.score.scenario_need}/30</td></tr>
      <tr><td>有新信息</td><td class="num">${brief.score.new_information}/20</td></tr>
      <tr><td>可用范围与门槛说得清</td><td class="num">${brief.score.scope_clarity}/20</td></tr>
      <tr><td>信息与合法素材充分</td><td class="num">${brief.score.material_sufficiency}/20</td></tr>
      <tr><td>与品牌方向匹配</td><td class="num">${brief.score.brand_fit}/10</td></tr>
      <tr><td><b>合计</b></td><td class="num"><b>${brief.score.total}</b></td></tr>
    </tbody></table>
    <p class="small">评分门槛与判定见第 8 节 BR-01。</p>
  </div>
  <div>
    <h3>场景 / 受众 / 角度</h3>
    <p>场景标签：<b>${esc(brief.scenario_tag)}</b></p>
    <p>受众：${esc(brief.audience)}</p>
    <p>角度：${esc(brief.angle)}</p>
    <p class="small">模板：${esc(brief.template ?? '—')}</p>
  </div>
  <div>
    <h3>一票否决清单</h3>
    <ul>${vetoRows}</ul>
  </div>
</div>
<h3>落选候选与理由</h3>
${rejectedRows || '<p class="small">无</p>'}
<h3>候选清单（candidate.json）</h3>
${candidateRows || '<p class="small">选题见 <a href="selection.json">Trending 选题记录</a> 和榜单快照。</p>'}
<h3>中文部署教程与真实安装</h3>
<p>查看 <a href="readme/README.zh-CN.md">README 中文译文</a>、<a href="install_plan.json">安装计划</a>、<a href="installation.json">真实执行与截图索引</a>、<a href="tutorial.json">教程稿</a>、<a href="final_delivery.json">交付哈希</a>。生成对应产物后运行 delivery-check 复核。</p>

<h2>3. 事实与证据</h2>
<table>
  <thead><tr><th>claim</th><th>类型</th><th>状态</th><th>证据级别</th><th>陈述</th><th>原文片段</th><th>来源</th><th>复查到期</th><th>用在哪</th></tr></thead>
  <tbody>${claimsRows}</tbody>
</table>

<h2>4. 中文脚本</h2>
<table>
  <thead><tr><th>行</th><th>段落</th><th>来源</th><th>claim</th><th>文案</th></tr></thead>
  <tbody>${scriptRows}</tbody>
</table>

<h2>5. 分镜</h2>
${sceneBlocks}

<h2>6. 素材与使用依据</h2>
<table>
  <thead><tr><th>素材</th><th>类型</th><th>文件</th><th>来源</th><th>实物/示意</th><th>用在场景</th></tr></thead>
  <tbody>${assetRows}</tbody>
</table>

<h2>7. 配音与时间轴</h2>
<table>
  <thead><tr><th>场景</th><th>配音段</th><th>成片区间(s)</th><th>音频时长</th><th>说完时刻</th><th>句尾静音</th><th>有效字数</th><th>字/秒</th><th>对齐来源</th><th>覆盖</th><th>批准文本</th></tr></thead>
  <tbody>${captionRows}</tbody>
</table>

<h2>8. 自动检查明细（${qa.summary.total} 项）</h2>
<table>
  <thead><tr><th>编号</th><th>组</th><th>断言</th><th>期望</th><th>实际</th><th>结论</th><th>备注</th></tr></thead>
  <tbody>${qaRows}</tbody>
</table>

<h2>9. 哈希绑定</h2>
<table><thead><tr><th>产物</th><th>sha256</th></tr></thead><tbody>${hashRows}</tbody></table>
<p class="small">哈希绑定本版产物；改动后重新校验。</p>

<p class="small">由 ${esc(EXECUTOR)} ${esc(EXECUTOR_VERSION)} 根据本次 run 产物生成。</p>

</main>
</body>
</html>
`;
}
