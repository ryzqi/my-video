import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {alternateNoteCover, preparePrintCover} from '../../src/life/note-cover.ts';
import {prepareLifeNote} from '../../src/life/note.ts';
import type {LifeNoteCard} from '../../src/life/editorial.ts';
import type {LifeVisual} from '../../src/life/motion.ts';
import {proofKey} from '../../src/life/proof-images.ts';
import {proofViewport} from '../../src/life/visual-contract.ts';

const {xhs_cards: cards} = JSON.parse(await readFile(new URL('../life-editorial/screenshot-ocr.json', import.meta.url), 'utf8')) as {xhs_cards: LifeNoteCard[]};
const layouts = ['split-proof', 'field-guide', 'type-poster', 'contact-sheet'] as const;
const request = (work: string, layout: typeof layouts[number]) => ({
  layout, work, prefix: layout, page: prepareLifeNote(cards, layout)[0]!, compare: cards[1]!, example: cards[3]!,
  files: new Map<string,string>(), propFile: 'prop.pam',
});

test('note cover resolution respects the chosen art direction without overwriting a manual edition', () => {
  for (const chosen of layouts) {
    assert.equal(prepareLifeNote(cards,chosen)[0]!.cover_layout, chosen);
    assert.notEqual(alternateNoteCover(chosen), chosen);
    const custom = structuredClone(cards); custom[0]!.cover_layout = 'illustration-first';
    assert.equal(prepareLifeNote(custom,chosen)[0]!.cover_layout, 'illustration-first');
    assert.ok(prepareLifeNote(cards,chosen).slice(1).every(page => !Object.hasOwn(page,'cover_layout')));
  }
});

// Ignore pigment: compare the edges of large masses in an identical normalized grid.
function geometry(plate: Buffer) {
  const data = plate.subarray(plate.indexOf(Buffer.from('255\n')) + 4);
  const pixel = (x: number,y: number) => data.readUIntBE((1080*y+x)*3,3);
  const edges = new Set<number>();
  for (let y=20;y<1440;y+=40) for (let x=20;x<1080;x+=40) {
    if (x>=40 && pixel(x,y)!==pixel(x-40,y)) edges.add((y*1080+x)*2);
    if (y>=40 && pixel(x,y)!==pixel(x,y-40)) edges.add((y*1080+x)*2+1);
  }
  return edges;
}
test('same topic, copy and prop have four independently composed print plates without a colour signal', async t => {
  const work = await mkdtemp(join(tmpdir(),'life-note-plate-')); t.after(()=>rm(work,{recursive:true,force:true}));
  const silhouettes: Set<number>[] = [];
  for (const layout of layouts) {
    const req=request(work,layout), plan=await preparePrintCover(req);
    const actual=await Promise.all([...plan.graph.matchAll(/textfile=([\w-]+\.txt)/g)].map(m=>readFile(join(work,m[1]!),'utf8')));
    for (const line of [...req.page.headline,...req.page.detail]) assert.ok(actual.includes(line), `${layout} omitted authored line`);
    if(layout==='field-guide'||layout==='split-proof') for (const term of cards[1]!.items.map(i=>i.label)) assert.ok(actual.includes(term));
    if(layout==='contact-sheet') assert.ok(actual.includes(cards[3]!.items[0]!.label));
    silhouettes.push(geometry(await readFile(join(work,plan.inputArgs[1]!))));
  }
  for (let i=0;i<silhouettes.length;i++) for (const other of silhouettes.slice(i+1)) {
    const one=silhouettes[i]!, shared=[...one].filter(p=>other.has(p)).length;
    assert.ok(shared/new Set([...one,...other]).size < .55,'a recolour or plate with the same geometry is not a different composition');
  }
});
test('print A/B specimens use equal-size verified images and labels belonging to those images', async t => {
  const work=await mkdtemp(join(tmpdir(),'life-note-crops-')); t.after(()=>rm(work,{recursive:true,force:true}));
  const hashes=['a'.repeat(64),'b'.repeat(64)];
  const visual: LifeVisual={layout:'compare',prop:'photo',labels:['原例输入','原例输出'],
    panels:hashes.map((image_sha256,i)=>({image_sha256,title:'原例',lines:[String(i)]}))};
  const v=proofViewport('compare',1);
  const files=new Map(hashes.map((sha,i)=>[proofKey(sha,v.width,v.height),`verified-${i}.pam`]));
  for(const layout of ['split-proof','contact-sheet'] as const) {
    const plan=await preparePrintCover({...request(work,layout),visual,files});
    assert.deepEqual(plan.inputArgs.filter(x=>x.endsWith('.pam')),['verified-0.pam','verified-1.pam']);
    const scales=[...plan.graph.matchAll(/scale=(\d+:\d+):force_original_aspect_ratio=decrease/g)].map(m=>m[1]);
    assert.equal(scales.length,2); assert.equal(scales[0],scales[1]);
    const labels=await Promise.all([...plan.graph.matchAll(/textfile=([\w-]+\.txt)/g)].map(m=>readFile(join(work,m[1]!),'utf8')));
    assert.ok(labels.includes('原例输入') && labels.includes('原例输出'));
    assert.ok(!labels.includes(cards[1]!.items[0]!.label),'do not attach another example’s label to a proof crop');
  }
  await assert.rejects(preparePrintCover({...request(work,'split-proof'),visual}), /缺少已校验/);
});
