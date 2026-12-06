/** 集合成片的哈希绑定。qa.json 依赖它：产物一改，页面上的结论就不再对应同一批字节。 */

import { manifestHash, sha256File } from './hash.ts';
import { at, pathExists, readJson } from './fsx.ts';
import { inside } from './workflow-io.ts';
import type { Captions } from './artifacts.ts';
import type { Timeline, AudioMix } from './production.ts';
import type { Assets } from './artifacts.ts';
import type { RunContext } from './run.ts';

export interface HashBindingsView {
  production_hash: string;
  script_hash: string;
  /**
   * 分镜也要绑：屏上文字与推荐措辞都直接来自 storyboard.json。
   * 不绑它就会出现「改了分镜但没重渲 → 其余五项都没变 → 页面上的结论仍看着一致」。
   */
  storyboard_hash: string;
  facts_hash: string;
  assets_manifest_hash: string;
  captions_hash: string;
  video_hash: string;
}

const readFileHash = async (ctx: RunContext, relPath: string): Promise<string> => {
  const abs = ctx.artifactAbs(relPath);
  if (!(await pathExists(abs))) {
    throw new Error(`缺少产物 ${relPath}：哈希绑定不完整，不能生成审批记录`);
  }
  return sha256File(abs);
};

export async function computeBindings(ctx: RunContext): Promise<HashBindingsView> {
  const assets = await readJson<Assets>(ctx.abs('assets.json'));
  const files: Record<string,string> = {};
  const productionFiles = ['recording_plan.json','recordings.json','timeline.json','audio_mix.json','editorial_review.json','media_check.json'];
  for (const file of productionFiles) files[file]=await pathExists(ctx.abs(file))?await sha256File(await inside(ctx.dir,file)):'#missing';
  for (const name of ['production.json','voice.md','pipeline.json','fonts.json']) files[`config/${name}`]=await sha256File(at('config',name));
  for (const asset of assets.items) files[asset.file]=await pathExists(ctx.abs(asset.file))?await sha256File(await inside(ctx.dir,asset.file)):'#missing';
  const captions=await readJson<Captions>(ctx.abs('captions.json'));
  for (const scene of captions.scenes) files[scene.audio_path]=await pathExists(ctx.abs(scene.audio_path))?await sha256File(await inside(ctx.dir,scene.audio_path)):'#missing';
  if(await pathExists(ctx.abs('timeline.json'))){const timeline=await readJson<Timeline>(ctx.abs('timeline.json'));for(const scene of timeline.scenes){if(scene.clip)files[scene.clip.path]=await pathExists(ctx.abs(scene.clip.path))?await sha256File(await inside(ctx.dir,scene.clip.path)):'#missing';}}
  if(await ctx.exists('audio_mix.json')){const mix=await readJson<AudioMix>(ctx.abs('audio_mix.json'));for(const file of [mix.path,mix.bgm.path,mix.sfx_path])files[file]=await sha256File(await inside(ctx.dir,file));}
  return {
    production_hash: manifestHash(files),
    script_hash: await readFileHash(ctx, 'script.json'),
    storyboard_hash: await readFileHash(ctx, 'storyboard.json'),
    facts_hash: await readFileHash(ctx, 'facts.json'),
    assets_manifest_hash: manifestHash(assets.items),
    captions_hash: await readFileHash(ctx, 'captions.json'),
    video_hash: await readFileHash(ctx, ctx.deliverableVideo()),
  };
}

export const bindingsEqual = (a: HashBindingsView, b: HashBindingsView): boolean => manifestHash(a) === manifestHash(b);

export const describeBindingsDiff = (a: HashBindingsView, b: HashBindingsView): string[] => {
  const diffs: string[] = [];
  for (const key of Object.keys(a) as (keyof HashBindingsView)[]) {
    if (a[key] !== b[key]) diffs.push(`${key}: ${a[key].slice(0, 12)} → ${b[key].slice(0, 12)}`);
  }
  return diffs;
};
