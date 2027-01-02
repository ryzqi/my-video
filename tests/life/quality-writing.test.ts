import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { entryDraftProblems, entryPlanProblems, type LifeEntryPlan } from '../../src/life/attention.ts';
import type { LifeEditorial } from '../../src/life/editorial.ts';
import { reviewLifeWriting } from '../../src/life/writing.ts';

const root = new URL('../../', import.meta.url);
const fixture = async (): Promise<LifeEditorial> => JSON.parse(await readFile(new URL('tests/life-editorial/screenshot-ocr.json', root), 'utf8'));
const entry: LifeEntryPlan = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0].entry;

test('an extra stakes beat cannot delay the spoken payoff until the third scene', async () => {
  const draft = await fixture();
  draft.scenes[0]!.narration = entry.douyin.opening + '。';
  draft.scenes.splice(2, 0, {...draft.scenes[1]!, narration: entry.douyin.early_payoff + '。'});
  assert.match(entryDraftProblems(entry, draft).join(), /须在前两镜说出/);
  draft.scenes[1]!.narration += entry.douyin.early_payoff;
  assert.deepEqual(entryDraftProblems(entry, draft), []);
});

test('neither platform may pay off its opener with a standalone efficiency slogan', () => {
  const d = structuredClone(entry);
  d.douyin.early_payoff = '大幅提升效率';
  assert.match(entryPlanProblems(d).join(), /能指认/);
  const x = structuredClone(entry);
  x.xhs.page2_payoff = '一键解决问题';
  assert.match(entryPlanProblems(x).join(), /能指认/);
  assert.deepEqual(entryPlanProblems(entry), []);
});

test('distinguishes placeholder-only comparisons from concrete equal or empty results', async () => {
  const draft = await fixture();
  const example = draft.scenes.find(s => s.beat === 'example')!;
  const visual = example.visual!;
  const issue = () => reviewLifeWriting(draft).issues.filter(i => i.code === 'empty_example').map(i => i.path);
  assert.deepEqual(issue(), []);
  visual.labels = ['处理前', '处理后'];
  visual.panels = [{title: '使用前', lines: ['输入示例']}, {title: '使用后', lines: ['没有读出文字']}];
  assert.deepEqual(issue(), ['scenes[3].visual.panels[0]']);
  const textOnly = visual.panels[0]!;
  visual.panels[0] = Object.assign({}, textOnly, {image_sha256: 'not-a-hash'});
  assert.deepEqual(issue(), ['scenes[3].visual.panels[0]']);
  visual.panels[0] = Object.assign({}, textOnly, {image_sha256: 'a'.repeat(64)});
  assert.deepEqual(issue(), []); // the media layer verifies the crop separately
  visual.panels[0] = textOnly;
  visual.panels[0]!.lines = ['没有读出文字'];
  assert.deepEqual(issue(), []); // two equal observed values are not an editorial error
  delete visual.panels;
  assert.deepEqual(issue(), ['scenes[3].visual.labels']);
  visual.labels = ['无返回文字', '读到星期五'];
  assert.deepEqual(issue(), []);
  const card = draft.xhs_cards![3]!;
  card.items[1] = {label: '优化后', text: '结果展示'};
  assert.deepEqual(issue(), ['xhs_cards[3].items[1]']);
  card.items[1]!.text = '星期没有识别出来。';
  assert.deepEqual(issue(), []);
});

test('withheld solutions fail, but a complete answer and a real follow-up do not', async () => {
  const draft = await fixture();
  const fix = '把星期与原图对一遍。';
  draft.scenes[1]!.detail = '关注后才能领完整教程';
  draft.copy.douyin.body = fix + '点赞过一千再公布方法。';
  draft.xhs_cards![4]!.items[1]!.text = '先关注我才能解锁后续步骤。';
  const issues = reviewLifeWriting(draft).issues.filter(i => i.code === 'withheld_answer');
  assert.deepEqual(issues.map(i => i.path).sort(), ['copy.douyin.body', 'scenes[1].detail', 'xhs_cards[4].items[1].text']);
  assert.ok(issues.every(i => i.level === 'error'));
  for (const statement of ['先关注再领提示词。', '评论区回复识字领取完整提示词。', '评论区留言后发给你模板。', '评论区扣1领资料。', '想要提示词的评论区留言。', '私信我领取模板。']) {
    draft.copy.douyin.body = fix + statement;
    assert.ok(reviewLifeWriting(draft).issues.some(i => i.path === 'copy.douyin.body' && i.code === 'withheld_answer'), statement);
  }
  for (const statement of [
    '确认星期后，再留意通知里的门牌号。',
    '不要相信“点赞过千再公布方法”。普通版就能打开图片。',
    '关注门牌号最后一位，模糊时请对方发文字。',
    '提示词写在正文里，可以直接复制。评论区可反馈日期是否仍然认错。',
    '不要用评论区回复换取提示词。完整步骤已经放在正文。',
    '评论区留言反馈模板是否能正常打开。模板参数已经写在正文。',
    '私信功能需要在账号设置里打开。',
  ]) {
    draft.copy.douyin.body = fix + statement;
    assert.ok(!reviewLifeWriting(draft).issues.some(i => i.path === 'copy.douyin.body' && i.code === 'withheld_answer'));
  }
});

test('release check and production paths block withheld answers before TTS or board lookup', async () => {
  const cwd = process.cwd();
  await mkdir(join(cwd, '.scratch'), {recursive: true});
  const dir = await mkdtemp(join(cwd, '.scratch', 'quality-writing-'));
  try {
    const draft = await fixture();
    draft.copy.douyin.body += '关注我才能领完整教程。';
    const episode = join(dir, 'episode.json');
    await writeFile(episode, JSON.stringify(draft));
    const run = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], {cwd, encoding:'utf8'});
    const r = run('check', '--episode', episode);
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.equal(JSON.parse(r.stdout).decision, 'revise_writing');
    for (const mode of ['preview', 'run']) {
      const result = run(mode, '--episode', episode, '--board', 'missing-board.json', '--config', 'missing-tts.json');
      assert.equal(result.status, 1);
      assert.match(result.stderr, /copy\.douyin\.body：不要用互动换取/);
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('the hook desk routes by evidence, and recent lenses cannot turn a report into proof', async () => {
  const {planLifeHooks} = await import('../../src/life/attention.ts');
  const topic = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0];
  topic.practice.community.kind = 'pitfall';
  const proof = planLifeHooks(topic);
  assert.equal(proof.mode, 'pitfall');
  assert.equal(proof.douyin[0]!.id, 'same-input');
  assert.equal(proof.xhs[0]!.id, 'input-pair');
  assert.equal(proof.douyin.length, 2);
  assert.notDeepEqual(proof.douyin.map(b => b.ask), proof.xhs.map(b => b.ask));
  assert.ok(proof.douyin[0]!.anchors.includes(topic.depth.explanation.discriminator));
  const varied = planLifeHooks(topic, [{douyin: proof.douyin[0]!.id, xhs: proof.xhs[0]!.id}]);
  assert.notEqual(varied.douyin[0]!.id, proof.douyin[0]!.id);
  assert.notEqual(varied.xhs[0]!.id, proof.xhs[0]!.id);
  assert.deepEqual(new Set(varied.eligible.douyin), new Set(proof.eligible.douyin));
  delete topic.practice.test;
  topic.decision.model = '比较两种设备上的两份独立文档';
  topic.depth.explanation.discriminator = '新旧任务的纸张和拍摄条件不一致';
  const unlike = planLifeHooks(topic);
  assert.ok(!unlike.eligible.douyin.includes('same-input'));
  assert.ok(unlike.eligible.xhs.includes('input-pair')); // a documented pair, not the same input
  topic.depth.explanation.proof_kind = 'observed-association';
  topic.practice.community.kind = 'discovery';
  topic.format = 'demo';
  const share = planLifeHooks(topic);
  assert.equal(share.mode, 'share');
  assert.equal(share.douyin[0]!.id, 'one-move');
  assert.equal(share.xhs[0]!.id, 'pocket-steps');
  assert.ok(!share.eligible.douyin.includes('same-input') && !share.eligible.xhs.includes('input-pair'));
  topic.format = 'diagram';
  assert.equal(planLifeHooks(topic).douyin[0]!.id, 'two-conditions');
  topic.decision.options[1].action = topic.decision.options[0].action;
  assert.ok(!planLifeHooks(topic).eligible.xhs.includes('decision-table'));
  assert.equal(planLifeHooks(topic, [], 'pitfall').mode, 'share'); // board's actual discovery takes precedence
  delete topic.practice.community;
  assert.equal(planLifeHooks(topic, [], 'pitfall').mode, 'pitfall');
});

test('declared hook choices are platform-specific and optional; a visual look cannot be a free-text prompt', async () => {
  const {validateLifeEditorial} = await import('../../src/life/editorial.ts');
  const old = await fixture();
  assert.ok(!Object.hasOwn(validateLifeEditorial(old), 'hook_lenses'));
  assert.ok(!Object.hasOwn(validateLifeEditorial(old), 'video_look'));
  const parsed = validateLifeEditorial({...old, video_look:'workflow', hook_lenses:{douyin:'symptom-remedy', xhs:'repair-card'}});
  assert.deepEqual(parsed.hook_lenses, {douyin:'symptom-remedy', xhs:'repair-card'});
  assert.equal(parsed.video_look, 'workflow');
  assert.throws(() => validateLifeEditorial({...old, video_look:'unimplemented-effect'}), /video_look/);
  assert.throws(() => validateLifeEditorial({...old, hook_lenses:{douyin:'repair-card', xhs:'pocket-steps'}}), /hook_lenses.douyin/);
  assert.throws(() => validateLifeEditorial({...old, hook_lenses:{douyin:'symptom-remedy'}}), /hook_lenses.xhs/);
});

test('a concrete question can open a video; a hype-only opener, third-party anecdote or copied intro cannot', async () => {
  const draft = await fixture();
  draft.scenes[0]!.narration = '还在逐字抄通知上的门牌号吗？先找原图再识字。';
  assert.deepEqual(reviewLifeWriting(draft).issues, []);
  draft.scenes[0]!.narration = '这款AI工具太强了，谁用谁知道。';
  draft.copy.douyin.title = '今天给大家分享一个宝藏工具';
  draft.xhs_cards![0]!.detail = '有人在Reddit上发帖说自己抄错了门牌。';
  const intro = '通知截图要提取地址，先拿清楚的原图。识别之后，还要比对门牌号和星期。';
  draft.copy.douyin.body = intro + '只剩小图时，请发送者发文字。';
  draft.copy.xhs.body = intro + '相册里找到图片，先辨认数字有没有糊在一起。能读清时，选中地址复制到备忘录。再把复制的数字和图片逐位看。模糊处不猜，回原消息找清楚的版本。';
  const issues = reviewLifeWriting(draft).issues;
  assert.deepEqual(issues.filter(i => i.code === 'formulaic_hook').map(i => i.path), ['scenes[0].narration', 'copy.douyin.title']);
  assert.ok(issues.some(i => i.code === 'source_process' && i.path === 'xhs_cards[0].detail'));
  assert.ok(issues.some(i => i.code === 'copy_intro_echo' && i.level === 'error'));
  draft.copy.xhs.body = '通知截图要提取地址，先拿清楚的原图。把日期与门牌分成两项来核对。';
  assert.ok(!reviewLifeWriting(draft).issues.some(i => i.code === 'copy_intro_echo'));
});

test('writer handoff keeps board anchors and platform jobs separate without inventing public copy', async () => {
  const {planLifeHooks} = await import('../../src/life/attention.ts');
  const topic = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0];
  const original = structuredClone(topic);
  const brief = planLifeHooks(topic).writing_brief;
  assert.deepEqual(topic, original);
  assert.deepEqual(brief.promise.subject, {field:'practice.subject', text:topic.practice.subject});
  assert.deepEqual(brief.edit_pass.opening.anchors[1], {field: 'angle.first_frame', text: topic.angle.first_frame});
  assert.equal(brief.edit_pass.middle.anchors[0]!.text, topic.decision.hinge);
  assert.equal(brief.edit_pass.save.anchors.at(-1)!.text, topic.solution.fallback);
  assert.equal(brief.speech[0]!.anchors[0]!.text, topic.entry.douyin.opening);
  assert.equal(brief.speech[1]!.anchors[1]!.text, topic.solution.first_step);
  for (const [field, anchor] of Object.entries(brief.audience_value)) {
    if (typeof anchor !== 'object') continue;
    const original = anchor.field.split('.').reduce((value: any, key: string) => value[key], topic);
    assert.equal(anchor.text, original, field);
  }
  await readFile(new URL(brief.audience_value.reference, root), 'utf8');
  assert.equal(brief.xhs_note.search_term, topic.entry.xhs.search_term);
  assert.equal(brief.xhs_note.branches[0]!.when, topic.decision.options[0].when);
  assert.equal(brief.xhs_note.branches[0]!.field, 'decision.options[0]');
  assert.notEqual(brief.douyin_post.job, brief.xhs_note.job);
  assert.match(brief.evidence_boundary.rule, /未本机测试不得称亲测/);
  delete topic.practice.test;
  topic.depth.explanation.proof_kind = 'observed-association';
  assert.equal(planLifeHooks(topic).writing_brief.evidence_boundary.proof_kind, 'observed-association');
  const copy = planLifeHooks(topic).writing_brief;
  copy.xhs_note.branches[0]!.action = 'do not mutate source';
  assert.equal(topic.decision.options[0].action, original.decision.options[0].action);
});

test('only-pointer post bodies fail; real instructions can still refer to the video or picture', async () => {
  const draft = await fixture();
  const pointers = () => reviewLifeWriting(draft).issues.filter(i => i.code === 'pointer_only_body');
  for (const body of ['详细步骤见视频。', '具体方法都在视频里。照着视频里的步骤操作即可。', '操作方法请看图片。']) {
    draft.copy.douyin.body = body;
    assert.deepEqual(pointers().map(i => i.path), ['copy.douyin.body'], body);
  }
  for (const body of [
    '在相册打开通知原图，选中文字后复制。视频里展示了具体位置。',
    '看视频时字幕太小，先把播放器放大。',
    '不要只看图，复制后把号码和原图对一遍。',
    '图里的编号前面有零，导入时把编号列设成文本。',
  ]) {
    draft.copy.douyin.body = body;
    assert.deepEqual(pointers(), [], body);
  }
  draft.copy.xhs.body = '完整操作步骤在视频中。';
  assert.deepEqual(pointers().map(i => i.path), ['copy.xhs.body']);
});

test('dense narration is advisory, respects sentence boundaries, and does not shorten names or alter source text', async () => {
  const draft = await fixture();
  const original = draft.scenes[0]!.narration;
  draft.scenes[0]!.narration = '回到通知所在的原始消息找到没有经过聊天压缩的清晰图片并且确认右下角日期和门牌号码能够区分以后再打开相册里的文字识别功能选择需要复制的内容然后把复制出的号码与图片上的原字逐位核对。';
  const before = draft.scenes[0]!.narration;
  const dense = reviewLifeWriting(draft).issues.filter(i => i.code === 'dense_narration');
  assert.deepEqual(dense.map(i => [i.path,i.level]), [['scenes[0].narration', 'suggestion']]);
  assert.equal(draft.scenes[0]!.narration, before);
  draft.scenes[0]!.narration = original.repeat(4);
  assert.deepEqual(reviewLifeWriting(draft).issues.filter(i => i.code === 'dense_narration'), []);
});

test('direction command includes the writing handoff and check blocks pointer-only copy before production', async () => {
  const cwd = process.cwd();
  await mkdir(join(cwd, '.scratch'), {recursive:true});
  const dir = await mkdtemp(join(cwd, '.scratch', 'writer-brief-'));
  try {
    const board = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8'));
    delete board.topics[0].practice.test;
    board.topics[0].practice.community.published_at = board.topics[0].practice.community.observed_at = new Date().toISOString();
    const boardPath = join(dir, 'board.json');
    await writeFile(boardPath, JSON.stringify(board));
    const run = (...args:string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], {cwd,encoding:'utf8'});
    const direction = run('direction', '--board', boardPath, '--id', board.topics[0].id);
    assert.equal(direction.status, 0, direction.stderr);
    const brief = JSON.parse(direction.stdout).hooks.writing_brief;
    assert.equal(brief.promise.subject.text, board.topics[0].practice.subject);
    const pass = brief.edit_pass.humanizer;
    assert.deepEqual(pass.references, [
      '.pi/reference-library/humanizer/SKILL.md',
      '.pi/reference-library/humanizer-zh/skills/humanizer-zh/SKILL.md',
    ]);
    for (const path of pass.references) await readFile(join(cwd, path), 'utf8');
    assert.match(pass.job, /口播.*抖音正文.*五页图文.*小红书笔记/);
    assert.match(pass.job, /确定程度/);
    const draft = await fixture();
    draft.copy.douyin.body = '具体操作方法请看视频。';
    const path = join(dir,'episode.json');
    await writeFile(path,JSON.stringify(draft));
    const result = run('check','--episode',path);
    assert.equal(result.status,2,result.stdout + result.stderr);
    assert.ok(JSON.parse(result.stdout).writing.issues.some((i:{code:string})=>i.code === 'pointer_only_body'));
    const production = run('run','--episode',path,'--board','missing-board.json','--config','missing-tts.json');
    assert.match(production.stderr,/正文只有/);
    draft.copy.douyin.body = '先找通知原图再复制地址。评论区回复识字领取完整提示词。';
    await writeFile(path,JSON.stringify(draft));
    const gated = run('check','--episode',path);
    assert.equal(gated.status,2,gated.stdout + gated.stderr);
    assert.ok(JSON.parse(gated.stdout).writing.issues.some((i:{code:string})=>i.code === 'withheld_answer'));
    const blocked = run('run','--episode',path,'--board','missing-board.json','--config','missing-tts.json');
    assert.match(blocked.stderr,/不要用点赞或关注解锁答案|不要用互动换取/);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

test('copy review distinguishes full-screen narration echoes and overbroad leads from valid short payoffs or scoped fees', async () => {
  const draft = await fixture();
  const scene = draft.scenes[0]!;
  scene.narration = '先把群里压缩过的图片换成那张能看清日期的原图。再核对星期。';
  scene.detail = '先把群里压缩过的图片换成那张能看清日期的原图';
  draft.copy.douyin.title = '所有图片都支持，一键识字';
  draft.copy.xhs.title = '免费版可导出三次：通知图片识字';
  const issues = () => reviewLifeWriting(draft).issues.filter(i =>
    i.code === 'duplicated_screen_message' || i.code === 'blanket_opening_claim');
  assert.deepEqual(issues().map(i => [i.path, i.level]), [['scenes[0].detail', 'suggestion'], ['copy.douyin.title', 'suggestion']]);
  scene.detail = '日期看得清，再核对星期';
  draft.copy.douyin.title = '通知上的日期看不清？先找清晰原图';
  assert.deepEqual(issues(), []);
});

test('xiaohongshu-skills integration exposes first-3s, title/cover, single-payoff, and cut-fluff gates in writing_brief', async () => {
  const {planLifeHooks} = await import('../../src/life/attention.ts');
  const topic = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0];
  const brief = planLifeHooks(topic).writing_brief;
  assert.deepEqual(brief.audience_value.audience, {field:'solution.fit', text:topic.solution.fit});
  assert.match(brief.first_3s_gate.rule, /前3秒/);
  assert.deepEqual(brief.audience_value.useful_result, {field:'angle.reveal', text:topic.angle.reveal});
  assert.match(brief.edit_pass.cut_fluff.job, /30%–50%/);
  for (const ref of [
    ...brief.first_3s_gate.references,
    ...brief.title_cover_gate.references,
    ...brief.edit_pass.cut_fluff.references,
    ...brief.edit_pass.xiaohongshu_skills.references,
  ]) {
    await readFile(new URL(ref, root), 'utf8');
  }
});

test('advisory lints catch throat-clearing filler, multi-payoff bloat, slow openings, and cover/title duplication without breaking crisp drafts', async () => {
  const draft = await fixture();
  assert.deepEqual(reviewLifeWriting(draft).issues, []);
  draft.scenes[0]!.narration = '接下来我们来看一下在聊天软件里收到很长通知截图的时候为什么直接识字经常容易出错。';
  draft.scenes[0]!.headline = '为什么你直接截聊天缩略图识字总是认错门牌号';
  draft.scenes[1]!.narration = '它不仅能提取文字，还能自动翻译，甚至能帮你做会议纪要。';
  draft.xhs_cards![0]!.headline = '截图文字怎么复制？先找回原图';
  draft.copy.xhs.title = '截图文字怎么复制？先找回原图';
  const codes = new Set(reviewLifeWriting(draft).issues.map(i => i.code));
  for (const expected of ['filler_throat_clearing', 'opening_too_slow', 'cover_headline_too_long', 'multi_payoff_bloat', 'title_cover_duplicate'] as const) {
    assert.ok(codes.has(expected), `expected advisory issue: ${expected}`);
  }
  assert.ok(reviewLifeWriting(draft).issues.every(i => i.level === 'suggestion'));
});

test('douyin-skills integration exposes dual-platform differentiation, compliance gate, and verified reference files', async () => {
  const {planLifeHooks} = await import('../../src/life/attention.ts');
  const topic = JSON.parse(await readFile(new URL('tests/life/board.example.json', root), 'utf8')).topics[0];
  const brief = planLifeHooks(topic).writing_brief;
  assert.match(brief.platform_differentiation.douyin, /项目上限 ≤5/);
  assert.match(brief.platform_differentiation.xhs, /5 张独立 3:4/);
  assert.match(brief.edit_pass.douyin_skills.job, /项目上限 ≤5/);
  assert.match(brief.edit_pass.compliance_gate.job, /时间\+功效/);
  for (const ref of [
    ...brief.first_3s_gate.references,
    ...brief.edit_pass.douyin_skills.references,
    ...brief.edit_pass.compliance_gate.references,
  ]) {
    await readFile(new URL(ref, root), 'utf8');
  }
});

test('douyin advisory lints flag expression and topic risks without treating script length as predicted retention', async () => {
  const draft = await fixture();
  draft.scenes.push(
    {...draft.scenes[1]!, narration: '如果图片太糊就不要直接识字，因为压缩会把数字粘在一起，先回原消息拿清晰原图再复制到备忘录里逐位核对门牌号。'.repeat(2)},
    {...draft.scenes[1]!, narration: '如果图片太糊就不要直接识字，因为压缩会把数字粘在一起，先回原消息拿清晰原图再复制到备忘录里逐位核对门牌号。'.repeat(2)},
    {...draft.scenes[1]!, narration: '如果图片太糊就不要直接识字，因为压缩会把数字粘在一起，先回原消息拿清晰原图再复制到备忘录里逐位核对门牌号。'.repeat(2)},
  );
  assert.deepEqual(reviewLifeWriting(draft).issues, []);
  draft.scenes[0]!.narration = '在当今时代，这套方法7天内彻底解决识别报错，显著提升效率。';
  draft.copy.douyin.topics = ['AI工具', '效率工具', '截图识字', '办公技巧', '实用方法', 'AI工具'];
  const issues = reviewLifeWriting(draft).issues;
  const codes = new Set(issues.map(i => i.code));
  for (const expected of ['compliance_risk', 'ai_taste_phrasing', 'douyin_topic_cap', 'topic_duplicate'] as const) {
    assert.ok(codes.has(expected), `expected advisory issue: ${expected}`);
  }
  assert.ok(issues.every(i => i.level === 'suggestion'));
});
