import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chooseLifeCreativeDirection, openingEcho, readRecentLifeDirections, type RecentLifeDirection } from '../../src/life/creative-direction.ts';
import type { LifeEditorial, LifeVisualBrief } from '../../src/life/editorial.ts';

const episode = (prop: LifeVisualBrief['prop'], layout: LifeVisualBrief['layout'] = 'moment'): Pick<LifeEditorial, 'id' | 'scenes' | 'video_look' | 'xhs_cards'> => ({
  id: 'new',
  scenes: [{ narration: '', headline: '', claim_ids: [], visual: { prop, layout } }],
  xhs_cards: [
    {role: 'cover', headline: '', detail: '', items: [], claim_ids: []},
    {role: 'compare', headline: '', detail: '', items: [{label: '一', text: '甲'}, {label: '二', text: '乙'}], claim_ids: []},
  ],
});

test('task evidence routes to distinct video composition and independently authored native cover', () => {
  for (const [prop, layout, expected, note] of [
    ['photo', 'moment', 'studio', 'contact-sheet'], ['receipt', 'compare', 'proof-board', 'split-proof'],
    ['document', 'explain', 'documentary', 'field-guide'], ['screen', 'steps', 'workflow', 'field-guide'],
    ['clock', 'moment', 'kinetic-type', 'type-poster'],
  ] as const) {
    const result = chooseLifeCreativeDirection(episode(prop, layout));
    assert.equal(result.videoLook, expected);
    assert.equal(result.noteCover, note);
  }
  const explicit = episode('photo');
  explicit.video_look = 'workflow';
  explicit.xhs_cards![0]!.cover_layout = 'headline-first';
  assert.deepEqual([chooseLifeCreativeDirection(explicit).videoLook, chooseLifeCreativeDirection(explicit).noteCover], ['workflow', 'headline-first']);
});

test('prior completed routes break plausible ties without promoting unavailable proof styles', () => {
  const previous: RecentLifeDirection = {id: 'old', signature: {videoLook: 'documentary', noteCover: 'field-guide'},
    firstLine: '截图识字时先换回没有压缩的原图，别重打。'};
  assert.equal(chooseLifeCreativeDirection(episode('document'), [previous]).videoLook, 'kinetic-type');
  assert.equal(chooseLifeCreativeDirection(episode('document'), [{...previous,id:'new'}]).videoLook, 'documentary');
  assert.equal(openingEcho('截图识字时先换回没有压缩的原图。别急', [previous]), 'old');
  assert.equal(openingEcho('截图识字', [previous]), undefined);
});

test('history reads only completed local receipt-bearing episodes, not preview, symlink or missing receipt', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'life-creative-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const date = '2026-12-09';
  const meta = join(folder, date, '.life');
  for (const [id, status, selected_at] of [
    ['good', 'exported_not_published', '2026-12-09T03:00:00Z'], ['older', 'exported_not_published', '2026-12-09T02:00:00Z'],
    ['preview', 'preview_not_publishable', '2026-12-09T04:00:00Z'], ['partial', '', '2026-12-09T04:00:00Z'],
  ]) {
    await mkdir(join(meta, id!), {recursive: true});
    if (status) await writeFile(join(meta, id!, 'receipt.json'), JSON.stringify({state:status,id,date}));
    await writeFile(join(meta, id!, 'selection.json'), JSON.stringify({selected_at, creative_direction:{
      videoLook: 'studio', noteCover: 'contact-sheet', firstLine: '原图和缩略图要分开看', hooks: {douyin:'a',xhs:'b'},
    }}));
  }
  if (process.platform !== 'win32') await symlink(join(meta, 'good'), join(meta,'linked'), 'dir');
  const recent = await readRecentLifeDirections(folder, 'new');
  assert.deepEqual(recent.map(item => item.id), ['good', 'older']);
  assert.deepEqual(recent[0]?.hooks, {douyin:'a',xhs:'b'});
  assert.deepEqual((await readRecentLifeDirections(folder, 'good')).map(item=>item.id), ['older']);
});
