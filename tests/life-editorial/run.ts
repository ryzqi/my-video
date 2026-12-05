import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewLifeWriting } from '../../src/life/writing.ts';
import { assertLifeNarrativeReady, assertLifePublicationAllowed, LIFE_PILLAR_MIX, validateLifeEditorial, type LifeEditorial } from '../../src/life/editorial.ts';

const fixture = (): LifeEditorial => JSON.parse(readFileSync(new URL('./unit-price.json', import.meta.url), 'utf8'));
const edited = (edit: (draft: LifeEditorial) => void): LifeEditorial => {
  const draft = fixture();
  edit(draft);
  return draft;
};

test('keeps four account pillars and treats the mix as a declared editorial target', () => {
  assert.deepEqual(LIFE_PILLAR_MIX, { wealth: 30, health: 25, children: 25, society: 20 });
  for (const pillar of Object.keys(LIFE_PILLAR_MIX) as LifeEditorial['pillar'][]) {
    assert.equal(validateLifeEditorial(edited(draft => { draft.pillar = pillar; })).pillar, pillar);
  }
});

test('accepts a Chinese fixture and preserves the evidence references', () => {
  const draft = validateLifeEditorial(fixture());
  assert.deepEqual(draft, fixture());
  assert.doesNotThrow(() => assertLifePublicationAllowed(draft));
  assert.match(draft.scenes[2]!.headline, /每百克/);
});

test('rejects secondary-only and unknown evidence', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.sources[0]!.kind = 'secondary'; })), /一手来源/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.claims[0]!.source_ids = ['missing']; })), /未知来源/);
});

test('rejects invalid dates, future dates, private and credential-bearing source URLs', () => {
  for (const date of ['2025-02-31', '2100-01-01', '2025-1-2', '2025-01-01T24:00:00Z']) {
    assert.throws(() => validateLifeEditorial(edited(draft => { draft.sources[0]!.accessed_at = date; })), /accessed_at/);
  }
  for (const url of ['https://user:password@nist.gov/secret', 'https://10.2.3.4/secret', 'https://example.org/source', 'https://foo.internal/source']) {
    assert.throws(() => validateLifeEditorial(edited(draft => { draft.sources[0]!.url = url; })), /公开核对/);
  }
  for (const date of ['2025-01-01', '2025-01-01T12:34:56Z', '2025-01-01T12:34:56.321Z']) {
    assert.doesNotThrow(() => validateLifeEditorial(edited(draft => { draft.sources[0]!.accessed_at = date; })));
  }
});

test('requires claim references and rejects extra locale fields', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => {
    for (const scene of draft.scenes) scene.claim_ids = [];
  })), /缺少对事实/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.scenes[0]!.claim_ids = ['made-up']; })), /未知事实/);
  const draft = fixture();
  assert.throws(() => validateLifeEditorial({ ...draft, versions: {} }), /未知字段/);
  assert.throws(() => validateLifeEditorial({ ...draft, copy: { ...draft.copy, third: {} } }), /未知字段/);
});

test('keeps platform copy separate and catches unsupported percentages in claims, scenes and metadata', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.copy.xhs.title = draft.copy.douyin.title.replace('？', '。');
  })), /各需独立/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.claims[0]!.zh += '提升６５％。'; })), /百分比 65%/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.scenes[0]!.narration += ' 可以节省20%。'; })), /百分比 20%/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.copy.xhs.body += ' 可以节省20%。'; })), /百分比 20%/);
});

test('queues sensitive drafts for review but refuses automatic handoff or payload approval', () => {
  const reviewed = edited(draft => {
    draft.pillar = 'health';
    draft.topic = '怎么读体检报告，请勿给出诊断';
    draft.risk = 'review_required';
    draft.risk_factors = ['medical_advice'];
  });
  assert.equal(validateLifeEditorial(reviewed).risk, 'review_required');
  assert.throws(() => assertLifePublicationAllowed(reviewed), /待人工复核/);
  assert.throws(() => assertLifePublicationAllowed({ ...reviewed, approved: true }), /未知字段/);
  assert.throws(() => validateLifeEditorial({ ...reviewed, risk: 'low', risk_factors: [] }), /medical_advice/);
});

test('rejects guaranteed outcomes and false expert framing even when labeled review required', () => {
  for (const topic of ['普通人保证赚钱的方法', '冒充医生介绍健康知识']) {
    assert.throws(() => validateLifeEditorial(edited(draft => {
      draft.topic = topic;
      draft.risk = 'review_required';
      draft.risk_factors = ['unverified_sensitive_claim'];
    })), /不得承诺|不得冒充/);
  }
});

test('production requires complete narrative beats without breaking structural review of old drafts', () => {
  assert.deepEqual(assertLifeNarrativeReady(fixture()), fixture());
  const legacy = edited(draft => {
    draft.scenes = draft.scenes.filter((_, i) => [0, 2, 4].includes(i))
      .map(({ narration, headline, detail, claim_ids }) => ({ narration, headline, detail, claim_ids }));
  });
  assert.doesNotThrow(() => validateLifeEditorial(legacy));
  assert.throws(() => assertLifeNarrativeReady(legacy), /5–10 镜/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.scenes[0]!.beat; })), /缺少 beat/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes[1]!.beat = 'example';
  })), /顺序应为/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes[0]!.claim_ids = draft.scenes[2]!.claim_ids;
    draft.scenes[2]!.claim_ids = [];
  })), /机制解释至少绑定/);
});

test('production reads clear, advancing transitions and rejects unrelated or generic openings and endings', () => {
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.scenes[2]!.bridge; })), /bridge/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes[1]!.bridge = draft.scenes[2]!.bridge!;
  })), /不得重复/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes[0]!.narration = '大家好，今天我们来说说怎么购物。';
  })), /用具体处境/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes.at(-1)!.narration = '谢谢观看，下期记得点赞。';
  })), /可执行/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.scenes[0]!.visual!.prop = 'clock';
  })), /开场道具/);
});

test('visible scene briefs are bounded and cannot introduce invented evidence', () => {
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.scenes[0]!.visual; })), /缺少 visual/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.scenes[0]!.visual!.labels; })), /真实、可读/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.scenes[0]!.visual!.labels = ['十二元'];
  })), /必须有 2–2 项/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.scenes[0]!.visual!.labels = ['一个有九字的长标签', '另一个'];
  })), /8 个显示单位/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.scenes[0]!.visual!.labels = ['降低50%', '另一个'];
  })), /百分比 50%/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.scenes[0]!.narration = 'Not written for a Chinese-speaking audience.';
  })), /未检测到中文/);
});

test('copy desk differentiates reused prose from shared objects, facts and examples', () => {
  const update = edited(draft => {
    draft.copy.xhs.body = '这两袋先算成 100 克，再想想哪袋自己吃得完。这里的价格仅供计算示例。';
    draft.copy.douyin.body = '把这两袋先算成 100 克，再想想哪袋自己吃得完。这里的价格仅供计算示例。';
  });
  assert.deepEqual(reviewLifeWriting(fixture()).issues, []);
  const issues = reviewLifeWriting(update).issues;
  assert.ok(issues.some(issue => issue.path === 'copy.xhs.body' && issue.code === 'copy_near_duplicate' && issue.level === 'error'));
  update.copy.xhs.body = '净含量看包装背面。举例：12 元 300 克，换成每 100 克就是 4 元。先算出来，再按自己这周吃多少选。';
  assert.ok(!reviewLifeWriting(update).issues.some(issue => issue.code === 'copy_near_duplicate'));
});

test('copy desk locates template openings, pasted narration, title echoes and empty engagement asks', () => {
  const draft = edited(d => {
    d.scenes[0]!.narration = '一定要看到最后，你就知道该买哪袋了。';
    d.scenes.at(-1)!.narration += '点个关注。';
    d.copy.douyin.title = '后悔没早知道，燕麦居然要这么选';
    d.copy.xhs.body = d.scenes[1]!.narration;
  });
  assert.deepEqual(reviewLifeWriting(draft).issues.map(({path, code, level}) => [path, code, level]), [
    ['scenes[0].narration', 'formulaic_hook', 'error'],
    ['copy.douyin.title', 'formulaic_hook', 'error'],
    ['copy.xhs.body', 'pasted_narration', 'error'],
    ['scenes[4].narration', 'engagement_bait', 'error'],
  ]);
  const quoted = edited(d => {
    d.copy.douyin.body = d.copy.douyin.title + '。别被“后悔没早知道”式的标题影响，先看看净含量。';
    d.scenes[1]!.narration = '值得注意的是，价签没写每百克。';
    d.scenes[2]!.narration = '值得注意的是，计算时要用同一单位。';
  });
  assert.deepEqual(reviewLifeWriting(quoted).issues.map(({code, level}) => [code, level]), [
    ['repeat_title', 'suggestion'], ['repeated_transition', 'suggestion'],
  ]);
});

test('writing guidance points at the actual vendored Chinese editing skill', () => {
  const guide = readFileSync(new URL('../../.pi/skills/life-video-pipeline/references/skill-routing.md', import.meta.url), 'utf8');
  const path = guide.match(/\x60(humanizer-zh\/[^`]*\/SKILL\.md)\x60/u)?.[1];
  assert.ok(path);
  assert.match(readFileSync(new URL(`../../.pi/reference-library/${path}`, import.meta.url), 'utf8'), /Humanizer-zh/i);
});

test('platform headline length is checked before rendering and before handoff', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.copy.douyin.title = '燕'.repeat(31);
  })), /copy.douyin.title/);
});

test('image notes validate independent reading order and attach claims to the mechanism', () => {
  assert.equal(validateLifeEditorial(fixture()).xhs_cards?.length, 5);
  assert.throws(() => validateLifeEditorial(edited(d => { d.xhs_cards![1]!.role = 'action'; })), /xhs_cards\[1\].role/);
  assert.throws(() => validateLifeEditorial(edited(d => { d.xhs_cards![2]!.claim_ids = []; })), /xhs_cards\[2\].claim_ids/);
  assert.throws(() => validateLifeEditorial(edited(d => { d.xhs_cards![4]!.items[0]!.text = '这样做能减少50%的开销。'; })), /百分比/);
  assert.throws(() => validateLifeEditorial(edited(d => { d.xhs_cards![4]!.items[0]!.text = '自行停药就能改善状态。'; })), /风险标记/);
});

test('local publishing copy still checks platform tags and rejects off-platform solicitation', () => {
  for (const platform of ['douyin','xhs'] as const) {
    assert.throws(() => validateLifeEditorial(edited(d => {
      d.copy[platform].body += ' 私信我领资料。';
    })), /站外导流/);
    assert.throws(() => validateLifeEditorial(edited(d => {
      d.copy[platform].topics = ['超市 购物'];
    })), /话题是单个标签/);
  }
  assert.throws(() => validateLifeEditorial(edited(d => {
    d.copy.douyin.topics = ['燕麦比价','购物','粮食','饮食','超市','消费'];
  })), /copy.douyin.topics/);
});
