/**
 * JSON Schema 校验（ajv，draft-07）。
 * 字段缺失或校验失败一律 BLOCKED——不允许用默认值或模型推断补全。
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import AjvImport from 'ajv';
import { at } from './fsx.ts';

type JsonSchemaObject = Record<string, unknown>;
type ValidateFn = ((data: unknown) => boolean) & { errors?: unknown[] | null };
// ajv 是以 CJS 发布的，ESM 下 default 互操作拿到的就是构造函数。
const AjvCtor = ((AjvImport as { default?: unknown }).default ?? AjvImport) as new (
  opts: Record<string, unknown>,
) => {
  addSchema: (schema: JsonSchemaObject) => unknown;
  getSchema: (id: string) => ValidateFn | undefined;
  compile: (schema: JsonSchemaObject) => ValidateFn;
};

export const ARTIFACTS = [
  'sources_config', 'production_config', 'media_check', 'draft_bundle', 'recording_plan', 'recordings', 'timeline', 'audio_mix', 'editorial_review',
  'final_delivery', 'delivery', 'cleanup', 'screening', 'selection', 'delivered_history', 'repository', 'translation', 'install_plan', 'installation', 'tutorial', 'discovery_policy',
  'input',
  'scan', 'screen_fetch_request', 'screen_fetch',
  'candidates',
  'site_check',
  'trending',
  'candidate',
  'facts',
  'brief',
  'script',
  'storyboard',
  'assets',
  'voice_index',
  'captions',
  'qa',
  'prune',
  'run',
] as const;

export type ArtifactName = (typeof ARTIFACTS)[number];

const SCHEMA_ID: Record<ArtifactName, string> = {
  sources_config: 'https://gmmm.local/schemas/sources_config.schema.json',
  production_config: 'https://gmmm.local/schemas/production_config.schema.json',
  draft_bundle: 'https://gmmm.local/schemas/draft_bundle.schema.json',
  media_check: 'https://gmmm.local/schemas/media_check.schema.json',
  recording_plan: 'https://gmmm.local/schemas/recording_plan.schema.json',
  recordings: 'https://gmmm.local/schemas/recordings.schema.json',
  timeline: 'https://gmmm.local/schemas/timeline.schema.json',
  audio_mix: 'https://gmmm.local/schemas/audio_mix.schema.json',
  editorial_review: 'https://gmmm.local/schemas/editorial_review.schema.json',
  final_delivery: 'https://gmmm.local/schemas/final_delivery.schema.json',
  delivery: 'https://gmmm.local/schemas/delivery.schema.json',
  cleanup: 'https://gmmm.local/schemas/cleanup.schema.json',
  screening: 'https://gmmm.local/schemas/screening.schema.json',
  selection: 'https://gmmm.local/schemas/selection.schema.json',
  delivered_history: 'https://gmmm.local/schemas/delivered_history.schema.json',
  repository: 'https://gmmm.local/schemas/repository.schema.json',
  translation: 'https://gmmm.local/schemas/translation.schema.json',
  install_plan: 'https://gmmm.local/schemas/install_plan.schema.json',
  installation: 'https://gmmm.local/schemas/installation.schema.json',
  tutorial: 'https://gmmm.local/schemas/tutorial.schema.json',
  discovery_policy: 'https://gmmm.local/schemas/discovery_policy.schema.json',
  input: 'https://gmmm.local/schemas/input.schema.json',
  scan: 'https://gmmm.local/schemas/scan.schema.json',
  screen_fetch_request: 'https://gmmm.local/schemas/screen_fetch_request.schema.json',
  screen_fetch: 'https://gmmm.local/schemas/screen_fetch.schema.json',
  candidates: 'https://gmmm.local/schemas/candidates.schema.json',
  site_check: 'https://gmmm.local/schemas/site_check.schema.json',
  trending: 'https://gmmm.local/schemas/trending.schema.json',
  candidate: 'https://gmmm.local/schemas/candidate.schema.json',
  facts: 'https://gmmm.local/schemas/facts.schema.json',
  brief: 'https://gmmm.local/schemas/brief.schema.json',
  script: 'https://gmmm.local/schemas/script.schema.json',
  storyboard: 'https://gmmm.local/schemas/storyboard.schema.json',
  assets: 'https://gmmm.local/schemas/assets.schema.json',
  voice_index: 'https://gmmm.local/schemas/voice_index.schema.json',
  captions: 'https://gmmm.local/schemas/captions.schema.json',
  qa: 'https://gmmm.local/schemas/qa.schema.json',
  prune: 'https://gmmm.local/schemas/prune.schema.json',
  run: 'https://gmmm.local/schemas/run.schema.json',
};

export type ValidationResult = { ok: true; artifacts: ArtifactName[] } | { ok: false; errors: string[] };

let validators: Map<ArtifactName, ValidateFn> | null = null;

export async function loadValidators(): Promise<Map<ArtifactName, ValidateFn>> {
  if (validators) return validators;
  const dir = at('schemas');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  const ajv = new AjvCtor({ allErrors: true, strict: false, allowUnionTypes: true, verbose: true });
  for (const file of files) {
    const raw = await readFile(join(dir, file), 'utf8');
    let schema: JsonSchemaObject;
    try {
      schema = JSON.parse(raw) as JsonSchemaObject;
    } catch (err) {
      throw new Error(`schemas/${file} 不是合法 JSON：${(err as Error).message}`);
    }
    ajv.addSchema(schema);
  }
  const map = new Map<ArtifactName, ValidateFn>();
  for (const name of ARTIFACTS) {
    const fn = ajv.getSchema(SCHEMA_ID[name]);
    if (!fn) throw new Error(`未注册 schema: ${SCHEMA_ID[name]}`);
    map.set(name, fn);
  }
  validators = map;
  return map;
}

export interface ValidateOutcome {
  artifact: ArtifactName;
  ok: boolean;
  errors: string[];
}

export async function validateArtifact(artifact: ArtifactName, data: unknown): Promise<ValidateOutcome> {
  const map = await loadValidators();
  const fn = map.get(artifact);
  if (!fn) throw new Error(`未知产物: ${artifact}`);
  const ok = fn(data) as boolean;
  if (ok) return { artifact, ok: true, errors: [] };
  const raw = (fn.errors ?? []) as { instancePath?: string; message?: string; keyword?: string }[];
  const errors = raw.slice(0, 40).map((e) => `${e.instancePath || '/'} ${e.keyword ?? ''} ${e.message ?? ''}`.trim());
  return { artifact, ok: false, errors };
}
