import test from 'node:test';
import assert from 'node:assert/strict';
import type { Playbook, Script, Topic } from '../../../../packages/schema/src/index.ts';
import { parsePlaybook, parseScript, parseTopic } from '../../../../packages/workbench-core/src/validation.ts';
import * as drafts from '../drafts.ts';
import { toScriptInput, toTopicInput } from '../drafts.ts';

const savedPlaybook: Playbook = {
  id: 'playbook-saved', publishJobId: 'publish-saved', platform: 'douyin',
  bottleneckStage: '前两秒留存', rootCause: '开场没有展示操作结果', reusableRule: '首屏先展示结果',
  sentiment: 'positive', weight: 1, active: true, createdAt: '2026-12-30T12:00:00.000Z'
};

test('已保存 Playbook 直接回传会被 strict parser 拒绝 createdAt', () => {
  assert.throws(() => parsePlaybook(savedPlaybook), /不允许字段 createdAt/);
});

test('toPlaybookInput 精确提取保存字段，真实已保存规则可编辑内容和权重', () => {
  const original = structuredClone(savedPlaybook);
  const draft = drafts.toPlaybookInput(savedPlaybook);
  assert.notStrictEqual(draft, savedPlaybook);
  assert.deepEqual(Object.keys(draft).sort(), ['id', 'publishJobId', 'platform', 'bottleneckStage', 'rootCause', 'reusableRule', 'sentiment', 'weight', 'active'].sort());
  assert.equal(Object.hasOwn(draft, 'createdAt'), false);
  assert.deepEqual(parsePlaybook(draft), draft);
  draft.bottleneckStage = '五秒留存';
  draft.rootCause = '中段缺少具体操作';
  draft.reusableRule = '接着展示一步操作';
  draft.weight = 2.5;
  const parsed = parsePlaybook(draft);
  assert.deepEqual(parsed, draft);
  assert.equal(parsed.id, savedPlaybook.id);
  assert.equal(parsed.publishJobId, savedPlaybook.publishJobId);
  assert.equal(parsed.reusableRule, '接着展示一步操作');
  assert.equal(parsed.weight, 2.5);
  assert.deepEqual(savedPlaybook, original);
});

test('toPlaybookInput 允许停用已保存规则，不携带 createdAt 或修改原对象', () => {
  const original = structuredClone(savedPlaybook);
  const draft = drafts.toPlaybookInput(savedPlaybook);
  draft.active = false;
  const parsed = parsePlaybook(draft);
  assert.deepEqual(parsed, draft);
  assert.equal(parsed.active, false);
  assert.equal(parsed.id, savedPlaybook.id);
  assert.equal(Object.hasOwn(draft, 'createdAt'), false);
  assert.deepEqual(savedPlaybook, original);
});

const saved: Script = {
  id: 'script-saved', topicId: 'topic-saved', version: 3,
  hookVariants: ['先看这里', '别再重复', '看看差别', '只改一步', '这步省时'], chosenHook: '先看这里',
  firstFrameSpec: '展示对比', coverSpec: { headline: '只改一步就省时', subtitle: '核对条件', theme: 'blue' },
  dyTitle: '只改一步', xhsTitle: '把重复操作省下来', rawBody: '保存原稿', trimmedBody: '保存精简稿',
  gateReport: { passed: true, issues: [], hookChars: 4, bodyChars: 5, trimRatio: 0.4, estimatedSeconds: 2 },
  qaPassed: true, updatedAt: '2026-12-30T12:00:00.000Z'
};
test('toScriptInput 精确提取保存字段，真实 Script 可再次提交 strict parser', () => {
  assert.throws(() => parseScript(saved));
  const draft = toScriptInput(saved);
  assert.deepEqual(Object.keys(draft).sort(), ['id', 'topicId', 'hookVariants', 'chosenHook', 'firstFrameSpec', 'coverSpec', 'dyTitle', 'xhsTitle', 'rawBody', 'trimmedBody'].sort());
  assert.deepEqual(parseScript(draft), draft);
  assert.equal(draft.id, saved.id);
  assert.equal(draft.trimmedBody, saved.trimmedBody);
});
test('恢复正文只列同选题旧稿，不把相同正文、空包装或未选中选题混入', () => {
  const old = { ...saved, id: 'old', version: 1, rawBody: '初稿', trimmedBody: '精简', dyTitle: '旧包装' };
  const list = drafts.previousBodies([saved, old, { ...old, topicId: 'other' },
    { ...old, rawBody: '', trimmedBody: '' }, { ...saved, version: 2 }], saved);
  assert.deepEqual(list, [old]);
  const restored = { ...toScriptInput(saved), ...drafts.bodyOnly(old) };
  assert.deepEqual(restored, { ...toScriptInput(saved), rawBody: '初稿', trimmedBody: '精简' });
  assert.deepEqual(parseScript(restored), restored);
});

test('toScriptInput 的可编辑嵌套字段不修改已保存 Script', () => {
  const draft = toScriptInput(saved);
  draft.hookVariants[0] = '新开场';
  draft.coverSpec.headline = '新的封面';
  assert.equal(saved.hookVariants[0], '先看这里');
  assert.equal(saved.coverSpec.headline, '只改一步就省时');
});


test('toTopicInput 锁定选题可修改排期优先级，不携带 createdAt', () => {
  const topic: Topic = {
    id: 'topic-saved', title: '已有选题', singlePayoff: '减少重复操作', evidenceUrl: 'https://example.org/source',
    sourceViralId: null, contentFormat: 'dual', status: 'editing', priority: 2,
    scheduledDate: null, targetPlatforms: ['douyin', 'xiaohongshu'], createdAt: '2026-12-30T12:00:00.000Z'
  };
  const draft = toTopicInput(topic);
  draft.scheduledDate = '2027-01-02';
  draft.priority = 1;
  assert.deepEqual(Object.keys(draft).sort(), ['id', 'title', 'singlePayoff', 'evidenceUrl', 'sourceViralId', 'contentFormat', 'status', 'priority', 'scheduledDate', 'targetPlatforms'].sort());
  assert.deepEqual(parseTopic(draft), draft);
  assert.equal(draft.title, topic.title);
  assert.equal(draft.status, 'editing');
  assert.equal(topic.scheduledDate, null);
  assert.equal(topic.priority, 2);
});
