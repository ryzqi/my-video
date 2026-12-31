export type RecipePlatform = 'douyin' | 'xiaohongshu';
export type DiscoveryRoute = 'keyword' | 'creator_discovery' | 'watch_rising' | 'trending';
export type RecipeStage = 'discover' | 'draft' | 'metrics';
export interface RecipeContract {
  id: string;
  platform: RecipePlatform;
  space: 'niche-radar' | 'dy-creator' | 'xhs-creator';
  stage: RecipeStage;
  route: DiscoveryRoute | null;
  verified: false;
  connected: false;
}
export interface RecipeManifest {
  contractVersion: 1;
  verified: false;
  officialVersion: null;
  entrypoint: 'ego-browser nodejs -e';
  mode: 'draft_confirm';
  stopBeforePublish: true;
  humanExitCode: 2;
  spaces: ['niche-radar', 'dy-creator', 'xhs-creator'];
  rateLimit: { concurrency: 1; minIntervalMs: number; maxItemsPerRun: number };
  deduplication: ['platform', 'platformItemId'];
  requiredEvidenceFields: ['platform', 'platformItemId', 'url', 'publishedAt', 'capturedAt'];
  recipes: RecipeContract[];
}
function record(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('需要对象');
  for (const key of Object.keys(input)) if (!keys.includes(key)) throw new Error(`不允许字段 ${key}`);
  return Object.fromEntries(Object.entries(input));
}
function literal<const T extends string | number | boolean | null>(input: unknown, expected: T): T {
  if (input !== expected) throw new Error(`必须为 ${String(expected)}`);
  return expected;
}
function text(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || input.length > 2000) throw new Error('需要非空短文本');
  return input;
}
function platform(input: unknown): RecipePlatform {
  if (input !== 'douyin' && input !== 'xiaohongshu') throw new Error('平台字段必须为 douyin / xiaohongshu');
  return input;
}
function stage(input: unknown): RecipeStage {
  if (input !== 'discover' && input !== 'draft' && input !== 'metrics') throw new Error('任务阶段无效');
  return input;
}
function route(input: unknown): DiscoveryRoute | null {
  if (input === null || input === 'keyword' || input === 'creator_discovery' || input === 'watch_rising' || input === 'trending') return input;
  throw new Error('发现路线无效');
}
function positiveInteger(input: unknown, maximum: number): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1 || input > maximum) throw new Error('rateLimit 需要合理正整数');
  return input;
}
function exactList(input: unknown, expected: readonly string[]): void {
  if (!Array.isArray(input) || input.length !== expected.length || !input.every((value, index) => value === expected[index])) throw new Error('固定合同字段不匹配');
}
export function parseRecipeManifest(input: unknown): RecipeManifest {
  const row = record(input, ['contractVersion', 'verified', 'officialVersion', 'entrypoint', 'mode', 'stopBeforePublish', 'humanExitCode', 'spaces', 'rateLimit', 'deduplication', 'requiredEvidenceFields', 'recipes']);
  const limit = record(row.rateLimit, ['concurrency', 'minIntervalMs', 'maxItemsPerRun']);
  exactList(row.spaces, ['niche-radar', 'dy-creator', 'xhs-creator']);
  exactList(row.deduplication, ['platform', 'platformItemId']);
  exactList(row.requiredEvidenceFields, ['platform', 'platformItemId', 'url', 'publishedAt', 'capturedAt']);
  if (!Array.isArray(row.recipes) || row.recipes.length > 100) throw new Error('recipes 需要有限数组');
  const ids = new Set<string>();
  const recipes = row.recipes.map((input: unknown): RecipeContract => {
    const item = record(input, ['id', 'platform', 'space', 'stage', 'route', 'verified', 'connected']);
    const id = text(item.id);
    if (ids.has(id)) throw new Error('配方 ID 重复');
    ids.add(id);
    const currentPlatform = platform(item.platform);
    const currentStage = stage(item.stage);
    const currentRoute = route(item.route);
    const space = currentStage === 'discover' ? 'niche-radar' : currentPlatform === 'douyin' ? 'dy-creator' : 'xhs-creator';
    literal(item.space, space);
    if ((currentStage === 'discover') !== (currentRoute !== null)) throw new Error('仅 discover 阶段需要发现路线');
    return { id, platform: currentPlatform, space, stage: currentStage, route: currentRoute, verified: literal(item.verified, false), connected: literal(item.connected, false) };
  });
  return {
    contractVersion: literal(row.contractVersion, 1), verified: literal(row.verified, false), officialVersion: literal(row.officialVersion, null),
    entrypoint: literal(row.entrypoint, 'ego-browser nodejs -e'), mode: literal(row.mode, 'draft_confirm'),
    stopBeforePublish: literal(row.stopBeforePublish, true), humanExitCode: literal(row.humanExitCode, 2),
    spaces: ['niche-radar', 'dy-creator', 'xhs-creator'],
    rateLimit: { concurrency: literal(limit.concurrency, 1), minIntervalMs: positiveInteger(limit.minIntervalMs, 3600000), maxItemsPerRun: positiveInteger(limit.maxItemsPerRun, 100) },
    deduplication: ['platform', 'platformItemId'], requiredEvidenceFields: ['platform', 'platformItemId', 'url', 'publishedAt', 'capturedAt'], recipes,
  };
}
function date(input: unknown): string {
  const value = text(input);
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/u.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value.slice(0, 10)) throw new Error('日期字段无效；需要真实日期或 UTC ISO 时间');
  return value;
}
/** 仅核验声明合同并报告阻塞；没有 JS 参数、命令执行或浏览器 API。 */
export function inspectRecipe(manifest: unknown, selectors: unknown, request: unknown): { status: 'Blocked'; exitCode: 2; reason: string; recipeId?: string } {
  try {
    const config = parseRecipeManifest(manifest);
    const selection = record(selectors, ['contractVersion', 'verified', 'officialVersion', 'selectors']);
    literal(selection.contractVersion, 1); literal(selection.verified, false); literal(selection.officialVersion, null);
    record(selection.selectors, []);
    const task = record(request, ['recipeId', 'platform', 'stage', 'date']);
    const recipeId = text(task.recipeId);
    const recipe = config.recipes.find(item => item.id === recipeId);
    if (!recipe) throw new Error('未知配方');
    if (platform(task.platform) !== recipe.platform || stage(task.stage) !== recipe.stage) throw new Error('请求平台/阶段与配方不符');
    date(task.date);
    return { status: 'Blocked', exitCode: 2, recipeId, reason: '程序文件自检不代表平台配方已核验（verified:false）；操作 API 与页面选择器未接通，未执行浏览器操作。' };
  } catch (error) {
    return { status: 'Blocked', exitCode: 2, reason: `合同输入无效：${error instanceof Error ? error.message : '无法解析'}；未执行任何操作。` };
  }
}
