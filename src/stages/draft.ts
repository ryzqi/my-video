/** 一次导入已编写的内容合同；不生成事实、批准或执行第三方代码。 */
import { resolve } from 'node:path';
import { at, pathExists, readJson, toRelative } from '../lib/fsx.ts';
import { assertContract, assertPublic, inside } from '../lib/workflow-io.ts';
import type { RunContext } from '../lib/run.ts';
import { titleDirectory } from '../lib/final-delivery.ts';
import type { Installation, InstallPlan } from '../lib/workflow.ts';
import { planCommandsHash } from './deployment.ts';
import { sha256File } from '../lib/hash.ts';

export const DRAFT_ARTIFACTS = ['facts', 'brief', 'script', 'editorial_review', 'recording_plan', 'storyboard', 'assets', 'tutorial', 'translation', 'install_plan'] as const;
export type DraftArtifact = typeof DRAFT_ARTIFACTS[number];
interface DraftBundle {
  schema_version: '1.0.0';
  content_id: string;
  artifacts: Partial<Record<DraftArtifact, unknown>>;
}

async function validateDraft(ctx: RunContext, name: DraftArtifact, value: unknown, replace: boolean): Promise<void> {
  if (await ctx.exists('final_delivery.json') || await pathExists(at(titleDirectory(ctx.deliverableVideo())))) throw new Error('已交付内容不可覆盖，请新建 run');
  const target = `${name}.json`;
  if (await ctx.exists(target) && !replace) throw new Error(`${target} 已存在；检查修改范围后用 --replace 显式替换`);
  await assertContract(name, value);
  await assertPublic(JSON.stringify(value));
  if (!value || typeof value !== 'object' || !('content_id' in value) || value.content_id !== ctx.contentId) throw new Error('草稿 content_id 与 run 不符');
  if (!['translation', 'install_plan'].includes(name) || !await ctx.exists('installation.json')) return;
  const installation = await readJson<Installation>(ctx.abs('installation.json'));
  if (installation.status !== 'passed') return;
  if (name === 'translation') throw new Error('已通过安装后不能修改译文，请新建 run');
  // 此处已通过 Schema；安装成功后仅准许修订不改变执行内容的说明。
  const plan = value as InstallPlan;
  const previous = await readJson<InstallPlan>(ctx.abs(target));
  await assertContract('install_plan', previous);
  if (!installation.commands_hash && await sha256File(ctx.abs(target)) !== installation.plan_hash) throw new Error('旧安装计划与执行记录不符，不能继续修订');
  const commandsHash = installation.commands_hash ?? planCommandsHash(previous);
  if (plan.commit !== installation.commit || planCommandsHash(plan) !== commandsHash) throw new Error('已通过安装后不能修改命令、构件或启动器，请新建 run');
}

async function draftSource(file: string): Promise<string> {
  return inside(at(), toRelative(at(), resolve(at(), file)));
}

export async function importDraft(ctx: RunContext, artifact: string, file: string, replace = false): Promise<void> {
  const name = DRAFT_ARTIFACTS.find(item => item === artifact);
  if (!name) throw new Error(`draft 仅接受内容合同：${DRAFT_ARTIFACTS.join('、')}`);
  const value = await readJson<unknown>(await draftSource(file));
  await validateDraft(ctx, name, value, replace);
  await ctx.writeJson(`${name}.json`, value);
}

/** 全部预检通过后才落盘，任一草稿不合法时保留所有原稿。 */
export async function importDraftBundle(ctx: RunContext, file: string, replace = false): Promise<string[]> {
  const bundle = await readJson<DraftBundle>(await draftSource(file));
  await assertContract('draft_bundle', bundle);
  if (bundle.content_id !== ctx.contentId) throw new Error('草稿包 content_id 与 run 不符');
  const names = DRAFT_ARTIFACTS.filter(name => name in bundle.artifacts);
  for (const name of names) await validateDraft(ctx, name, bundle.artifacts[name], replace);
  for (const name of names) await ctx.writeJson(`${name}.json`, bundle.artifacts[name]);
  return names;
}
