import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectRoot } from '../../src/lib/fsx.ts';
import { exportLifeDelivery } from '../../src/life/delivery.ts';
import { LIFE_NOTE_FILES } from '../../src/life/note.ts';

const cwd = projectRoot();
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/life/cli.ts', ...args], {cwd, encoding:'utf8', windowsHide:true});
const load = async (path: string) => JSON.parse(await readFile(join(cwd, 'tests/life', path), 'utf8'));
const scratch = join(cwd,'.scratch');

test('creator board separates independent demand, editorial approval and visual proof before synthesis', async t => {
  await mkdir(scratch,{recursive:true});
  const dir = await mkdtemp(join(scratch,'creator-board-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const board = await load('board.creator.json'), episode = await load('episode.creator.json');
  const topic = board.topics[0], now = new Date().toISOString();
  topic.practice.community.published_at = topic.practice.community.observed_at = topic.solution.resource.checked_at = now;
  for (const s of topic.observations) s.signal_at = s.observed_at = now;
  const file = join(dir,'board.json'), draft = join(dir,'episode.json');
  const malformed = structuredClone(board);
  malformed.topics[0].depth.explanation.proof_kind = 'recorded-result';
  malformed.topics[0].decision.fact_basis = Array(5).fill(topic.decision.fact_basis[0]);
  await writeFile(file, JSON.stringify(malformed));
  const errors = cli('select','--board',file);
  assert.equal(errors.status,1);
  assert.match(errors.stderr,/proof_kind.*documented-rule.*recorded-contrast/);
  assert.match(errors.stderr,/fact_basis.*1–4/);
  const lead = {id:topic.id,task:topic.practice.task,community:topic.practice.community};
  await writeFile(file,JSON.stringify({schema_version:'7.0.0',topics:[],leads:[lead]}));
  const discovery = cli('select','--board',file);
  assert.equal(discovery.status,2,discovery.stderr);
  const pool = JSON.parse(discovery.stdout);
  assert.equal(pool.candidate_pool[0].id,topic.id);
  assert.equal(pool.shortlist.length,0);
  assert.equal(pool.candidate_pool[0].selection_brief.evidence_level,'L0');
  await writeFile(file,JSON.stringify({schema_version:'7.0.0',topics:[],leads:[{...lead,community:{...lead.community,published_at:'2020-01-01T00:00:00Z'}}]}));
  assert.match(cli('select','--board',file).stderr,/14 日/);
  const select = async (patch: object, status: number) => {
    await writeFile(file, JSON.stringify({...board,topics:[{...topic,...patch}]}));
    const result = cli('select','--board',file);
    assert.equal(result.status,status,result.stderr);
    return JSON.parse(result.stdout);
  };
  const source = topic.observations[0];
  for (const observations of [[],[{...source,market:'global'}],[{...source,origin:topic.practice.community.origin}],
    [{...source,url:topic.practice.community.url}],[{...source,role:'discovery'}],
    [{...source,url:topic.solution.resource.official_url}],[{...source,url:topic.gap.references[0].url}],
    [{...source,signal_at:'2020-01-01T00:00:00Z'}]]) {
    const held = await select({observations},2);
    assert.equal(held.shortlist.length,0);
    assert.equal(held.candidate_pool[0].selection_brief.evidence_level,'L0');
  }
  assert.equal(cli('direction','--board',file,'--id',topic.id).status,1);
  await writeFile(draft, JSON.stringify(episode));
  const check = () => cli('check','--episode',draft,'--board',file);
  assert.equal(check().status,1);
  assert.equal((await select({gap:{...topic.gap,references:[]}},2)).candidate_pool.length,1);
  assert.equal((await select({gap:{...topic.gap,references:[{url:topic.solution.resource.official_url,observation:'只有项目资料不能当作同题原作'}]}},2)).candidate_pool.length,1);
  assert.equal((await select({verification:{...topic.verification,cost:'unknown'}},2)).candidate_pool.length,1);
  const missingCost = structuredClone(topic.solution);
  delete missingCost.resource.cost;
  assert.equal((await select({solution:missingCost},2)).candidate_pool.length,1);
  assert.equal((await select({verification:{...topic.verification,facts:'pending'}},2)).candidate_pool.length,1);
  assert.equal((await select({verification:{...topic.verification,demonstration:'fabricated'}},2)).rows[0].disposition,'rejected');
  assert.equal((await select({review_flags:['financial_advice']},2)).review_queue.length,1);
  const good = (await select({},0)).shortlist[0];
  assert.equal(good.selection_brief.evidence_level,'L1');
  assert.equal(good.selection_brief.decision,'greenlight');
  assert.equal(good.score,Object.values<number>(good.editorial_score).reduce((a,b)=>a+b,0));
  assert.ok(good.score<=100 && good.score>0);
  assert.deepEqual((await select({sponsor:'x',revenue:999999},0)).shortlist[0],good);
  const checked = check();
  assert.equal(checked.status,0,checked.stderr);
  assert.equal(JSON.parse(checked.stdout).decision,'preflight_passed');
  const example = JSON.parse(checked.stdout).evidence_map.find((item:{beat:string})=>item.beat==='example');
  assert.ok(example.note_pages.includes(4));
  assert.ok(example.source_urls.length);
  assert.ok(example.visual_proof);
  assert.ok(!('publish_checklist' in JSON.parse(checked.stdout)));
  const invalid = structuredClone(episode);
  delete invalid.scenes[1].visual_action;
  delete invalid.scenes[2].visual_action;
  delete invalid.copy.xhs.claim_ids;
  await writeFile(draft,JSON.stringify(invalid));
  assert.match(check().stderr,/scenes\[1\].visual_action[\s\S]*scenes\[2\].visual_action[\s\S]*copy.xhs.claim_ids/);
  for (const change of [{end_state:episode.scenes[0].visual_action.start_state},
    {visual_type:'screen-demo'}, {visual_proof:'完全不存在于画面的按钮'}]) {
    const broken = structuredClone(episode);
    Object.assign(broken.scenes[0].visual_action,change);
    await writeFile(draft,JSON.stringify(broken));
    assert.match(check().stderr,/visual_action/);
  }
  await writeFile(draft,JSON.stringify(episode));
  const v = {...topic.verification,result_url:topic.decision.fact_basis[0].url};
  assert.equal((await select({verification:v},0)).shortlist[0].selection_brief.evidence_level,'L1');
  const mechanism = {...v,result_excerpt:'分辨率和噪声等会影响 OCR'};
  assert.equal((await select({verification:mechanism},0)).shortlist[0].selection_brief.evidence_level,'L1');
  await select({verification:{...mechanism,input_excerpt:mechanism.result_excerpt}},2);
  const verified = {...v,result_url:'https://fixtures.example.org/ocr',input_excerpt:'模拟输入为原始归还通知图',result_excerpt:'模拟读出 RETURN BY FRIDAY'};
  const finding = `${verified.input_excerpt}，${verified.result_excerpt}`;
  const decision = {...topic.decision,fact_basis:[...topic.decision.fact_basis,{url:verified.result_url,finding}]};
  await select({verification:{...verified,result_excerpt:'没有依据的成功结果'},decision},2);
  await select({verification:{...verified,input_excerpt:'换成另外一张未记录的图片'},decision},2);
  assert.equal((await select({verification:verified,decision},0)).shortlist[0].selection_brief.evidence_level,'L2');
  assert.match(check().stderr,/结果出处/);
  const paired = structuredClone(episode);
  paired.sources.push({...episode.sources[0],id:'result',title:'夹具模拟操作报告',url:verified.result_url,excerpt:verified.input_excerpt});
  paired.claims.push({id:'demo',zh:finding,source_ids:['result']});
  paired.scenes[3].claim_ids.push('demo');
  paired.xhs_cards[3].claim_ids.push('demo');
  await writeFile(draft,JSON.stringify(paired));
  assert.match(check().stderr,/结果出处/);
  paired.sources[1].excerpt = finding;
  await writeFile(draft,JSON.stringify(paired));
  const l2 = check();
  assert.equal(l2.status,0,l2.stderr);
  const other = structuredClone(topic);
  other.id = 'lower'; other.topic += '对照'; other.premise_key = 'other';
  other.practice.community.url = 'https://www.reddit.com/r/fixtures/comments/aabb22/other/';
  other.observations = [source];
  await writeFile(file, JSON.stringify({...board,topics:[other,topic]}));
  const ranked = JSON.parse(cli('select','--board',file).stdout).shortlist;
  assert.deepEqual(ranked.map((r:{id:string})=>r.id),[topic.id,'lower']);
  assert.ok(ranked[0].score>ranked[1].score);
});

test('isolated automatic local handoff, legacy records, observed metrics, edits, experiments and commercial reporting', async t => {
  await mkdir(scratch,{recursive:true});
  const dir = await mkdtemp(join(scratch,'creator-operations-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const run = (...args:string[])=>spawnSync(process.execPath,['src/life/cli.ts',...args],{cwd:dir,encoding:'utf8',windowsHide:true});
  for (const path of ['src/life','src/lib','assembled/video','assembled/note','output']) await mkdir(join(dir,path),{recursive:true});
  for (const file of ['lib/fsx.ts',...(await readdir(join(cwd,'src/life'))).filter(f=>f.endsWith('.ts')).map(f=>`life/${f}`)]) {
    await writeFile(join(dir,'src',file),await readFile(join(cwd,'src',file)));
  }
  const episode = await load('episode.creator.json');
  const content_id = episode.id, platform = 'xhs';
  const assembled = join(dir,'assembled');
  for (const name of ['video/video.mp4','video/cover.jpg','video/captions.srt','video/copy.md',...[...LIFE_NOTE_FILES,'笔记.md'].map(s=>`note/${s}`)]) {
    await writeFile(join(assembled,name),'fixture bytes for hash only');
  }
  await writeFile(join(assembled,'editorial.json'),JSON.stringify(episode));
  const practice = (await load('board.creator.json')).topics[0].practice;
  await writeFile(join(assembled,'selection.json'),JSON.stringify({board_version:'7.0.0',practice,selection_brief:{content_pillar:'pitfall'}}));
  await exportLifeDelivery({assembled,id:content_id,outputDir:join(dir,'output'),state:'exported_not_published',date:'2026-12-04'});
  const verified = run('verify','--id',content_id);
  assert.equal(verified.status,0,verified.stderr);
  const handoff = JSON.parse(verified.stdout);
  assert.equal(handoff.status,'verified_export_not_published');
  assert.equal(handoff.files,12);
  assert.equal(handoff.source_url,practice.community.url);
  const folder = join('output','2026-12-04',content_id);
  assert.deepEqual(handoff.public_files,{
    douyin:['封面.jpg','成片.mp4','发布素材.md'].map(name=>join(folder,'抖音',name)),
    xhs:[...LIFE_NOTE_FILES,'笔记.md'].map(name=>join(folder,'小红书',name)),
  });
  assert.doesNotMatch(verified.stdout,/pending|confirmed|publish_checklist/);
  const args = ['publish-check','--id',content_id,'--platform',platform];
  const first = run(...args);
  assert.equal(first.status,0,first.stderr);
  assert.doesNotMatch(first.stdout,/pending|confirmed|instruction/);
  assert.deepEqual(JSON.parse(first.stdout).public_files,handoff.public_files.xhs);
  assert.equal(run('publish-check','--id',content_id,'--platform','unknown').status,1);
  const record = {content_id,platform,delivery_sha256:JSON.parse(first.stdout).delivery_sha256,
    checks:{factual_claims_verified:'confirmed',source_attribution_checked:'confirmed',copyright_checked:'confirmed',
      privacy_checked:'confirmed',ai_content_disclosure:'pending',sponsored_content_disclosure:'confirmed',platform_native_format_checked:'confirmed'},
    relationships:['own-product'],disclosure:'笔记开头标注自有模板'};
  await writeFile(join(dir,'review.json'),JSON.stringify(record));
  assert.equal(run(...args,'--record','review.json').status,2);
  record.checks.ai_content_disclosure = 'confirmed';
  await writeFile(join(dir,'review.json'),JSON.stringify(record));
  assert.equal(run(...args,'--record','review.json').status,0);
  const post_url = 'https://www.xiaohongshu.com/explore/fixture';
  const published_at = '2026-12-01T09:00:00Z', observed_at='2026-12-02T09:00:00Z';
  const metric = {schema_version:'1.0.0',content_id,platform,post_url,published_at,observed_at,
    metrics:{impressions:100,open_rate:0.2,views:20,saves:3},context:{source:'后台',definition:'累计',denominators:{open_rate:'曝光'}}};
  await writeFile(join(dir,'snapshot.json'),JSON.stringify(metric));
  const add = run('metrics','add','--record','snapshot.json');
  assert.equal(add.status,0,add.stderr);
  assert.equal(run('metrics','add','--record','snapshot.json').status,1);
  assert.equal(JSON.parse(run('metrics','report').stdout).groups[0].content_pillar,'pitfall');
  const data = {
    schema_version:'1.0.0',
    edits:[{content_id,platform,field:'title',ai_draft:'一键提取，太好用。',human_edited:episode.copy.xhs.title,
      reason:'把赞美换成能搜到的任务词',human_confirmed:true}],
    comments:[{content_id,platform,id:'q1',category:'question',topic:'原图',summary:'找不到原图怎么办',observed_at,post_url}],
    experiments:[{id:'e1',platform,variable:'cover',hypothesis:'任务词更易识别',a:'任务词',b:'工具名',metric:'open_rate',
      posts:[{content_id,variant:'a',traffic_source:'搜索'}]}],
    commercial:[{id:'sale-01',content_id,platform,relationship:'own-product',partner:'自有',offer:'模板',test_scope:'仅演示',
      evidence:'内部对账记录1',disclosure:record.disclosure,attribution:'单独订单',revenue_minor:2000,currency:'CNY',conversions:1}],
  };
  const build = async (value:unknown,out='report')=>{
    await writeFile(join(dir,'desk.json'),JSON.stringify(value));
    return run('creator','report','--record','desk.json','--out',out);
  };
  const plan = JSON.parse(await readFile(join(cwd,'config/life.creator.example.json'),'utf8'));
  assert.equal(JSON.parse((await build(plan,'plan')).stdout).experiments,12);
  assert.match((await build(plan,'output/private')).stderr,/公开交付/);
  data.experiments.push({...data.experiments[0]!,id:'e2',metric:'save_rate'});
  const done = await build(data);
  assert.equal(done.status,0,done.stderr);
  const report = JSON.parse(await readFile(join(dir,'report','creator-report.json'),'utf8'));
  assert.equal(report.experiments[0].posts[0].checkpoints['24h'].value,0.2);
  assert.equal(report.experiments[0].posts[0].checkpoints['7d'],undefined);
  assert.equal(report.experiments[1].posts[0].checkpoints['24h'].value,0.15);
  assert.equal(report.feedback.next_topics[0].topic,'原图');
  assert.equal(report.commercial.totals[0].revenue_minor,2000);
  assert.match(await readFile(join(dir,'report','style-profile.md'),'utf8'),/能搜到的任务词/);
  const feedback = await readFile(join(dir,'report','editorial-feedback.json'),'utf8');
  assert.match(feedback,/找不到原图怎么办/);
  assert.doesNotMatch(feedback,/revenue|内部对账|商业|own-product/);
  const questions = [...data.comments,...['q2','q3'].map(id=>({...data.comments[0]!,id,topic:'核对行号',summary:'如何确认是同一行'}))];
  const commercialComments = ['purchase_intent','feature_request'].map(category=>
    ({...data.comments[0]!,id:category.replace('_','-'),category,summary:'模板购买或产品功能'}));
  assert.equal((await build({...data,comments:questions},'questions')).status,0);
  assert.equal((await build({...data,comments:[...questions,...commercialComments]},'mixed')).status,0);
  assert.equal(await readFile(join(dir,'mixed','editorial-feedback.json'),'utf8'),
    await readFile(join(dir,'questions','editorial-feedback.json'),'utf8'));
  assert.match(await readFile(join(dir,'mixed','creator-report.json'),'utf8'),/模板购买或产品功能/);
  assert.equal((await build(data)).status,1);
  assert.match((await build({...data,edits:[{...data.edits[0],human_confirmed:false}]},'bad')).stderr,/人工/);
  assert.match((await build({...data,commercial:[...data.commercial,...data.commercial]},'bad')).stderr,/重复/);
  assert.match((await build({...data,comments:[{...data.comments[0],platform:'douyin'}]},'bad')).stderr,/发布记录/);
  assert.match((await build({...data,commercial:[{...data.commercial[0],disclosure:''}]},'bad')).stderr,/disclosure/);
  assert.equal(run('verify','--id',content_id).status,0);
  await writeFile(join(dir,folder,'抖音','成片.mp4'),'tampered');
  assert.equal(run('verify','--id',content_id).status,1);
  assert.match(run(...args).stderr,/哈希/);
});
