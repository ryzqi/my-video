/** 站点/App 主体：离线核验记录 + 教程绑定；不打开真实页面，不证明任何真实网站可用。 */
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanupTestRuns } from '../helpers/cleanup.ts';
import { RunContext } from '../../src/lib/run.ts';
import { at, ensureDir, readJson, writeJson, writeText } from '../../src/lib/fsx.ts';
import { sha256File, sha256Text } from '../../src/lib/hash.ts';
import { evaluateDiscovery } from '../../src/stages/discovery.ts';
import { renderSiteTutorialMarkdown, siteSourceFiles, validateVerification, validateTutorial, deliveryStage } from '../../src/stages/delivery.ts';
import { loadSiteCheck } from '../../src/stages/site-check.ts';
import { extractReadable } from '../../src/lib/readable.ts';
import type { CandidateBoard } from '../../src/lib/candidates.ts';
import type { DiscoveryPolicy, Screening, Tutorial } from '../../src/lib/workflow.ts';

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ctx = await RunContext.create(`wf-site-${process.pid}-${Date.now()}`, 'dev');
let checks = 0;
const passed = (name: string): void => { checks++; console.log(`✓ SITE-TEST ${name}`); };
const throws = async (run: () => Promise<unknown>, pattern: RegExp, name: string): Promise<void> => {
  await assert.rejects(run, pattern);
  passed(name);
};

try {
  const appCopy = '用中文描述照片的修改需求，选择参考图片并阅读使用条件。'.repeat(12);
  const appPage = extractReadable(`<html><head><title>应用首页</title></head><body><main><div>${appCopy}</div><button>登录</button></main><footer><article>版权信息</article></footer><script>hiddenInternalToken</script><style>.privateStyle{}</style></body></html>`, 'https://example.test/');
  assert.ok(appPage.text.includes(appCopy));
  assert.ok(!appPage.text.includes('hiddenInternalToken'));
  assert.ok(!appPage.markdown.includes('privateStyle'));
  assert.ok(extractReadable('<html><body>页面不存在</body></html>', 'https://example.test/missing').text.length < 200);
  passed('应用首页短文章回退到干净正文，脚本样式不进入证据，短错误页仍保持短正文');
  const time = new Date().toISOString();
  const today = time.slice(0, 10);
  const scanId = `scan-${today}t010000z`;
  const subject = { subject_id: 'site:topai.tools/t/nextbeing', kind: 'site' as const, name: 'NextBeing', url: 'https://topai.tools/t/nextbeing' };
  const discovery = ctx.abs('discovery');
  const phHtml = '<html>offline feed</html>';
  await ensureDir(join(discovery, 'capture'));
  await writeText(join(discovery, 'capture/producthunt-daily.html'), phHtml);
  const evidencePath = 'evidence/nextbeing.txt';
  await ensureDir(join(discovery, 'evidence'));
  await writeText(join(discovery, evidencePath), '证据：一句话生成演示文稿，免费功能可用');
  await writeJson(join(discovery, 'sources.json'), {
    schema_version: '1.0.0', scan_id: scanId, scanned_at: time,
    producer: { stage: 'scan', executor: 'tests/site', executor_version: '1.0.0', mode: 'dev' },
    scope: { layers: ['discovery'], source_ids: ['producthunt-daily'], per_layer_limit: null },
    sources: [{ source_id: 'producthunt-daily', layer: 'discovery', name: 'Product Hunt 最新', url: 'https://www.producthunt.com/feed', status: 'ok', html_path: 'capture/producthunt-daily.html', html_hash: sha256Text(phHtml) }],
    failures: [], note: '离线站点主体夹具，不代表真实榜单',
  });
  const board: CandidateBoard = {
    schema_version: '1.1.0', scan_id: scanId, retrieved_at: time, merge: 'round_robin', max_candidates: 30,
    sources: [{ source_id: 'producthunt-daily', name: 'Product Hunt 最新', url: 'https://www.producthunt.com/feed', priority: 1, status: 'ok', items: 1 }],
    candidates: [{ rank: 1, ...subject, description: '用一句话生成可编辑的演示文稿', source_id: 'producthunt-daily', source_rank: 1, rank_basis: 'producthunt-daily 第 1 位' }],
    note: '离线候选板夹具',
  };
  const policy: DiscoveryPolicy = { schema_version: '1.1.0', selection_mode: 'public_compare', require_mainland_china: true, allow_paid_ai_core: false, allow_documented_verification: false, allow_paid_prerequisite: false, allow_developer_tool: false };
  const screening: Screening = {
    schema_version: '1.3.0', scan_id: scanId, note: '离线审阅夹具',
    items: [{ subject_id: subject.subject_id, kind: 'site', name: subject.name, url: subject.url, public_use: 'yes', mainland_china: 'yes', free_core: 'yes', verifiable: 'yes',
      reason: '面向大众的网页工具，免费功能可直接用', conditions: '免费功能够用，进阶功能另行付费',
      comparison: {audience:'做演示文稿的读者',everyday_task:'制作演示文稿',audience_breadth:3,ease_of_use:3,rationale:'官方页面说明免费功能'},
      evidence: [{ path: evidencePath, sha256: sha256Text('证据：一句话生成演示文稿，免费功能可用'), url: 'https://topai.tools/t/nextbeing', retrieved_at: time, excerpt: '证据：一句话生成演示文稿，免费功能可用' }] }],
  };
  await writeJson(join(discovery, 'candidates.json'), board);
  await writeJson(join(discovery, 'screening.json'), screening);
  const selection = await evaluateDiscovery(discovery, policy);
  assert.equal(selection.chosen_subject?.subject_id, subject.subject_id);
  await writeJson(join(discovery, 'selection.json'), selection);
  await ctx.writeJson('selection.json', selection);

  // 页面核验记录：两页（官网 + 定价），文本与截图都带真实哈希。
  const pageOf = async (id: string, role: 'official_site' | 'pricing', title: string, text: string, observations: string[]) => {
    const textPath = `site-check/${id}.txt`, pngPath = `site-check/${id}.png`;
    await writeText(ctx.abs(textPath), text);
    await writeFile(ctx.abs(pngPath), PNG_1PX);
    return { page_id: id, role, url: `https://topai.tools/t/nextbeing${role === 'pricing' ? '#pricing' : ''}`, final_url: `https://topai.tools/t/nextbeing${role === 'pricing' ? '#pricing' : ''}`,
      http_status: 200, title, text_path: textPath, text_sha256: await sha256File(ctx.abs(textPath)),
      screenshot_path: pngPath, screenshot_sha256: await sha256File(ctx.abs(pngPath)), text_chars: text.length, observations };
  };
  const limitations = ['只打开公开页面，未登录、未付费，登录后的功能未核验', '页面会变，哈希对不上即视为页面已更新'];
  await ctx.writeJson('site_check.json', {
    schema_version: '1.0.0', content_id: ctx.contentId, subject, status: 'passed', checked_at: time,
    environment: { engine: 'chromium（playwright-core）', viewport: '1280x800', platform: 'win32', user_agent: 'Mozilla/5.0 (fixture)' },
    pages: [
      await pageOf('official-site', 'official_site', 'NextBeing — 用一句话生成演示文稿', '把一句话变成可编辑的演示文稿。免费试用。', ['提到「免费」2 次', '有登录入口']),
      await pageOf('pricing', 'pricing', 'NextBeing 定价', '免费版每月 3 份；专业版 $12/月。', ['出现价格「$12/月」1 次']),
    ],
    limitations,
  });
  const inputDoc = {
    schema_version: '1.0.0', content_id: ctx.contentId, provided_by: 'operator', provided_at: time, scan_id: scanId, subject,
    tool: { name: subject.name, product_domain: 'topai.tools', official_site: subject.url },
    pages: [{ id: 'official-site', url: subject.url, role: 'official_site' }, { id: 'pricing', url: `${subject.url}#pricing`, role: 'pricing' }],
    scenario_tag: '其他',
  } as never;
  // 生产里 input.json 在 input/<content_id>/（RunContext 读取处），run 内另有一份供交付依据使用。
  await ensureDir(at('input', ctx.contentId));
  await writeJson(at('input', ctx.contentId, 'input.json'), inputDoc);
  await ctx.writeJson('input/input.json', inputDoc);

  const verification = await validateVerification(ctx);
  assert.equal(verification.kind, 'site');
  assert.equal(verification.tutorial, null);
  await assert.rejects(() => validateTutorial(ctx), /教程为按需材料/);
  passed('站点介绍只需真实页面核验，无教程也通过；教程预览仍须主动编写');

  const tutorial: Tutorial = {
    schema_version: '1.0.0', content_id: ctx.contentId, title: 'NextBeing 免费把一句话变成演示文稿',
    introduction: 'NextBeing 是一个网页工具，输入一句话就能生成可编辑的演示文稿。',
    prerequisites: ['能上网的浏览器，桌面端或手机都行', '要长期保存文件时需要一个免费账号'],
    reader_guide: { preparation: '先打开官方页面确认服务正常。', launch: '直接在浏览器里输入一句话生成文稿。', verification: '看到生成的文稿页面就说明可用。', next_steps: '需要更多份数时再看定价页。' },
    steps: [
      { step_id: 'official-site', explanation: '打开官方页面，确认页面能打开、能看到输入框。' },
      { step_id: 'pricing', explanation: '打开定价页，确认免费额度和付费档位。' },
    ],
    troubleshooting: [], limitations: [...limitations, '本教程未登录、未付费，登录后的功能与真实生成效果未核验'],
  };
  await ctx.writeJson('tutorial.json', tutorial);

  const loaded = await loadSiteCheck(ctx);
  assert.equal(loaded.pages.length, 2);
  const bundle = await validateTutorial(ctx);
  assert.equal(bundle.kind, 'site');
  passed('站点主体的教程与页面核验记录一一绑定');

  const markdown = renderSiteTutorialMarkdown(bundle.kind === 'site' ? bundle.tutorial : tutorial, loaded, ctx.deliverableVideo());
  assert.ok(markdown.includes('> 选题：site:topai.tools/t/nextbeing'));
  assert.ok(markdown.includes('> 已核验页面：https://topai.tools/t/nextbeing'));
  assert.ok(markdown.includes('> 主体商店/入口地址（本次未逐页打开）：https://topai.tools/t/nextbeing'));
  assert.ok(markdown.includes('本次页面核验记录'));
  assert.ok(markdown.includes('本次未发生报错'));
  assert.ok(markdown.includes('只打开公开页面，未登录、未付费'), '限制要写进交付教程');
  assert.ok(!/npm install|pip install|docker compose/.test(markdown), '站点主体教程不能写安装命令');
  passed('站点教程渲染：选题行、页面核验记录与限制都在，没有安装命令');

  const sources = siteSourceFiles(selection);
  assert.ok(sources.includes('site_check.json') && sources.includes('discovery/candidates.json') && !sources.includes('install_plan.json'));
  assert.ok(sources.includes('facts.json') && sources.includes('captions.json'), '视频链路的依据也要进站点交付记录');
  assert.ok(sources.length >= 10, `站点交付依据至少 10 项，实际 ${sources.length} 项`);
  passed('站点交付依据只含选题、教程与页面核验，不含安装计划');

  // 页面覆盖、排错、限制、状态、主体五处都要能拦住。
  await ctx.writeJson('tutorial.json', { ...tutorial, steps: [tutorial.steps[0]!] });
  await throws(() => validateTutorial(ctx), /没有覆盖本次打开的页面/, '教程漏掉已打开页面即阻断');
  await ctx.writeJson('tutorial.json', { ...tutorial, steps: [...tutorial.steps, { step_id: 'ghost', explanation: '不存在的页面' }] });
  await throws(() => validateTutorial(ctx), /没有打开的页面/, '教程写了未打开的页面即阻断');
  await ctx.writeJson('tutorial.json', { ...tutorial, troubleshooting: [{ failed_step_id: 'official-site', cause: '网络问题', fix_step_ids: ['official-site'], resolution: '重试后能打开' }] });
  await throws(() => validateTutorial(ctx), /本次未发生报错就留空/, '没有命令记录时不能编造排错条目');
  await ctx.writeJson('tutorial.json', { ...tutorial, limitations: ['页面会变，哈希对不上即视为页面已更新'] });
  await throws(() => validateTutorial(ctx), /逐条包含页面核验的实际限制/, '漏写页面核验的限制即阻断');
  const goodCheck = await readJson(ctx.abs('site_check.json'));
  await ctx.writeJson('site_check.json', { ...(goodCheck as Record<string, unknown>), status: 'failed' });
  await throws(() => validateTutorial(ctx), /页面核验未通过/, '页面核验失败不能交付');
  await ctx.writeJson('site_check.json', { ...(goodCheck as Record<string, unknown>), subject: { ...subject, subject_id: 'site:example.org' } });
  await throws(() => validateTutorial(ctx), /不是本次入选主体/, '核验记录主体与入选主体不一致即阻断');
  await ctx.writeJson('site_check.json', goodCheck);
  await ctx.writeJson('tutorial.json', tutorial);

  // 截图被替换后哈希对不上，页面核验记录不再可信。
  const page = loaded.pages[0]!;
  await writeFile(ctx.abs(page.screenshot_path), Buffer.from('not a png'));
  await throws(() => loadSiteCheck(ctx), /截图|哈希/, '截图被替换即阻断');
  await writeFile(ctx.abs(page.screenshot_path), PNG_1PX);
  await validateTutorial(ctx);
  passed('恢复真实截图后重新通过（哈希绑定真实生效）');

  // 真实调用交付/清理实现，所有页面、视频与 QA 都明确为离线夹具。
  await ctx.writeJson('script.json', {
    schema_version: '1.0.0', content_id: ctx.contentId, generated_at: time,
    producer: { stage: 'script', executor: 'tests/site', executor_version: '1.0.0', mode: 'dev' }, template: 'single_tool',
    lines: ['看一段离线演示', '检查标题交付', '检查现场清理'].map((text, i) => ({ line_id: `L0${i + 1}`, text, origin: 'editorial' })),
    title_candidates: { douyin: ['离线演示：检查标题交付', '演示文稿页面核验夹具', '视频标题清理流程测试'], xiaohongshu: ['离线夹具：标题交付检查', '演示文稿页面记录检查', '仅视频与标题的流程测试'] },
    range_disclaimer: '离线夹具，不代表真实服务可用。', ai_disclosure: { used_ai_generation: true, statement: '离线合成夹具' },
  });
  await ctx.writeJson('facts.json', {
    schema_version: '1.0.0', content_id: ctx.contentId, generated_at: time,
    producer: { stage: 'facts', executor: 'tests/site', executor_version: '1.0.0', mode: 'dev' },
    tool: { name: subject.name, product_domain: 'topai.tools', official_site: subject.url },
    fact_card: { core_purpose: '离线夹具，不验证真实服务', features: [], price: { price_text: '尚未确认', billing_basis: 'unconfirmed', claim_ids: ['C01'] }, availability: { countries_regions_text: '尚未确认', billing_currencies: [], verdict_on_china_mainland: 'unknown', claim_ids: [] } },
    claims: [{ claim_id: 'C01', text: '离线夹具未确认价格', claim_type: 'official_statement', verification_method: 'document_review', status: 'unconfirmed', evidence_level: 'unknown' }],
  });
  for (const file of ['storyboard.json', 'captions.json', 'voice_index.json']) await ctx.writeJson(file, { fixture: true });
  await ctx.writeJson('assets.json', { items: [] });
  await writeText(at(ctx.deliverableVideo()), 'offline video bytes, not a playable production video');
  await ctx.writeJson('qa.json', {
    schema_version: '1.0.0', content_id: ctx.contentId, generated_at: time,
    producer: { stage: 'qa', executor: 'tests/site', executor_version: '1.0.0', mode: 'dev' },
    assertions: [{ id: 'WF-99', group: 'provenance', statement: '离线夹具哈希完整', expected: '一致', actual: '一致', status: 'pass' }],
    summary: { total: 1, passed: 1, failed: 0, blocked: 0, overall: 'pass' }, hash_bindings: Object.fromEntries(['production_hash','script_hash','storyboard_hash','facts_hash','assets_manifest_hash','captions_hash','video_hash'].map(key => [key, '0'.repeat(64)])),
  });
  await throws(() => deliveryStage(ctx), /editorial_review|ENOENT|契约/, '伪造 QA pass 和不可播放的测试字节不能绕过自动媒体检查');
  passed('交付会重新检查生产契约，旧版离线 QA 声明不能产生成功交付');
  console.log(`\n站点/App 主体 ${checks} 项通过（离线核验记录夹具；未打开真实页面，不代表任何真实网站可用）`);
} finally {
  await cleanupTestRuns([ctx]);
  await rm(at('workspaces', ctx.contentId), { recursive: true, force: true });
  await rm(at('input', ctx.contentId), { recursive: true, force: true });
}
