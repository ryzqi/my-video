import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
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

test('accepts a localized bilingual fixture and preserves the evidence references', () => {
  const draft = validateLifeEditorial(fixture());
  assert.deepEqual(draft, fixture());
  assert.doesNotThrow(() => assertLifePublicationAllowed(draft));
  assert.match(draft.versions.en.scenes[2]!.headline, /ounce/);
  assert.match(draft.versions.zh.scenes[2]!.headline, /每百克/);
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

test('requires all claim IDs in both localizations and rejects Chinese copied to English', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => {
    for (const scene of draft.versions.en.scenes) scene.claim_ids = [];
  })), /中英必须覆盖同一组事实/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.versions.en.scenes[0]!.claim_ids = ['made-up']; })), /未知事实/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.versions.en.scenes = draft.versions.zh.scenes; })), /独立英文/);
});

test('keeps platform copy separate and catches unsupported percentages in claims, scenes and metadata', () => {
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.copy.xhs.title = draft.copy.douyin.title.replace('？', '。');
  })), /各需独立/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.claims[0]!.zh += '提升６５％。'; })), /百分比 65%/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.versions.en.scenes[0]!.narration += ' Save 20 percent.'; })), /百分比 20%/);
  assert.throws(() => validateLifeEditorial(edited(draft => { draft.copy.youtube.desc += ' You save 20%.'; })), /百分比 20%/);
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
    for (const version of Object.values(draft.versions)) {
      version.scenes = version.scenes.filter((_, i) => [0, 2, 4].includes(i))
        .map(({ narration, headline, detail, claim_ids }) => ({ narration, headline, detail, claim_ids }));
    }
  });
  assert.doesNotThrow(() => validateLifeEditorial(legacy));
  assert.throws(() => assertLifeNarrativeReady(legacy), /5–10 镜/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.versions.en.scenes[0]!.beat; })), /缺少 beat/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.en.scenes[1]!.beat = 'example';
  })), /顺序应为/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.en.scenes[2]!.claim_ids = [];
  })), /机制解释至少绑定/);
});

test('production reads clear, advancing transitions and rejects unrelated or generic openings and endings', () => {
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.versions.en.scenes[2]!.bridge; })), /bridge/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.en.scenes[1]!.bridge = draft.versions.en.scenes[2]!.bridge!;
  })), /不得重复/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.zh.scenes[0]!.narration = '大家好，今天我们来说说怎么购物。';
  })), /用具体处境/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.en.scenes.at(-1)!.narration = 'Thanks for watching this video today.';
  })), /可执行/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => {
    draft.versions.zh.scenes[0]!.visual!.prop = 'clock';
  })), /开场道具/);
});

test('visible scene briefs are bounded and cannot introduce invented evidence', () => {
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.versions.en.scenes[0]!.visual; })), /缺少 visual/);
  assert.throws(() => assertLifeNarrativeReady(edited(draft => { delete draft.versions.en.scenes[0]!.visual!.labels; })), /真实、可读/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.versions.en.scenes[0]!.visual!.labels = ['$4.00'];
  })), /必须有 2–2 项/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.versions.zh.scenes[0]!.visual!.labels = ['一个有九字的长标签', '另一个'];
  })), /8 个显示单位/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.versions.zh.scenes[0]!.visual!.labels = ['降低50%', '另一个'];
  })), /百分比 50%/);
  assert.throws(() => validateLifeEditorial(edited(draft => {
    draft.versions.en.scenes[0]!.visual!.labels = ['便宜', '$6.40'];
  })), /目标语言/);
});
