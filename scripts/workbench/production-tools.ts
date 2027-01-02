import { appendFileSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { inside } from '../../packages/workbench-core/src/config.ts';
import { isRecord } from '../../packages/schema/src/guards.ts';
import { recordProductionProgress } from '../../packages/workbench-core/src/production-progress.ts';

const files = ['leads.json', 'topics.json', 'episode.json', 'visual-direction.md'];
const steps = ['sources', 'select', 'direction', 'check', 'layout', 'storyboard', 'run'];
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }], details: {} });
export function webRequestAllowed(name: string, args: Record<string, unknown>) {
  if (name === 'get_search_content') return true;
  if (name === 'web_search') return Object.keys(args).every(key => ['query', 'queries', 'numResults', 'recencyFilter', 'domainFilter', 'objective', 'includeContent'].includes(key));
  if (name !== 'fetch_content' || Object.keys(args).some(key => !['url', 'urls', 'mode'].includes(key))
    || (args.mode !== undefined && args.mode !== 'readable') || (args.urls !== undefined && !Array.isArray(args.urls))) return false;
  const urls = [args.url, ...Array.isArray(args.urls) ? args.urls : []].filter(v => v !== undefined);
  return urls.length > 0 && urls.every(value => {
    if (typeof value !== 'string' || !URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(?:localhost|internal|local)$/i.test(url.hostname);
  });
}

// 在内存中完成全部匹配和格式校验后才写文件。按原文替换，不解释正则或路径。
export function revisedText(source: string, edits: {before: string; after: string}[]) {
  let text = source;
  for (const [index, {before, after}] of edits.entries()) {
    const position = text.indexOf(before);
    if (!before || position < 0 || text.lastIndexOf(before) !== position) {
      throw new Error(`edits[${index}].before 须唯一匹配现有原文，未保存任何修改。请读相应片段并补足上下文。`);
    }
    text = text.slice(0, position) + after + text.slice(position + before.length);
    if (text.length > 300_000) throw new Error('修改后文件过大。');
  }
  return text;
}

// 只比较当前校验实际使用的材料，JSON 缩进不算一次修正。
function revisionKey(paths: string[]) {
  const hash = createHash('sha256');
  for (const path of paths) {
    hash.update(existsSync(path) ? JSON.stringify(JSON.parse(readFileSync(path, 'utf8'))) : 'missing');
    hash.update('\0');
  }
  return hash.digest('hex');
}

function layoutSummary(scene: Record<string, unknown>) {
  const { visual, captions } = scene;
  const canvas = isRecord(visual) ? visual.canvas : null;
  const layers = isRecord(canvas) && Array.isArray(canvas.layers) ? canvas.layers.filter(isRecord) : [];
  const still = layers.length && Array.isArray(captions) ? captions.map((_, i) => i)
    .filter(i => i > 0 && !layers.some(layer => layer.cue === i)) : [];
  return { scene: scene.scene, captions, ...(still.length && { review_static_cues: still }) };
}

export function stepSummary(step: string, data: Record<string, unknown>, id: string) {
  if (step === 'select' && Array.isArray(data.shortlist)) {
    const row = data.shortlist.find(r => isRecord(r) && r.id === id);
    if (isRecord(row)) return { id, selection_brief: row.selection_brief, entry: row.entry, solution: row.solution, topic_overlap: row.topic_overlap };
  }
  if (step === 'direction') return { shot_brief: data.shot_brief, composition: data.composition, hooks: data.hooks,
    writing: '首镜标题、前两镜口播都要含 early_payoff。除第一镜外各镜写 bridge。末镜旁白和行动页都需含 solution.name、first_step、limit。旁白一句最多 48 个显示单位。' };
  if (step === 'check') return { decision: data.decision, writing: data.writing, repeats_opening_of: data.repeats_opening_of };
  if (step === 'layout' && Array.isArray(data.scenes)) return {
    scenes: data.scenes.filter(isRecord).map(layoutSummary), note: data.note,
  };
  if (step === 'storyboard') return { samples: data.samples, scope: data.scope };
  return data;
}

// 只由桌面生产进程显式加载，不向日常 Pi 注册制作工具。
export default function productionTools(pi: ExtensionAPI) {
  const root = process.cwd();
  const id = process.env.WORKBENCH_EPISODE;
  if (!id || !/^pi-\d{8}-[a-f0-9]{8}$/.test(id)) throw new Error('缺少本期制作标识。');
  const directory = inside(root, `input/life/${id}`);
  const board = join(directory, 'topics.json');
  const episode = join(directory, 'episode.json');
  const temp = inside(root, process.env.TEMP ?? '');
  if (!temp.startsWith(join(root, '.scratch/workbench/process-'))) throw new Error('缺少独立样张目录。');
  const commands: Record<string, string[]> = {
    sources: [], select: ['--board', board], direction: ['--board', board, '--id', id],
    check: ['--episode', episode, '--board', board], layout: ['--episode', episode],
    storyboard: ['--episode', episode], run: ['--episode', episode, '--board', board, '--config', 'config/life.cosyvoice.example.json'],
  };
  let completed = -1;
  let started = false;
  // 分阶段记住退稿，改稿不能清掉循环证据。通过该阶段后再释放。
  const rejected = new Map<string, { errors: Map<string, string>; last?: string; returns: number }>();
  let stopReason: 'revision_cycle' | 'repeated_call' | undefined;
  let stalled = 0;
  const reused = new Set<string>();
  const seenCalls = new Set<string>();
  const samples = new Set<string>();
  const unseen = new Set<string>();
  // 仅保留固定动作名、结果和计时。网页、参数、模型推理、身份与错误原文都不写入执行日志。
  const actions = new Map<string, {action: string; key: string}>();
  pi.on('tool_execution_start', event => {
    const args: unknown = event.args;
    const step = isRecord(args) ? args.step : undefined;
    const file = isRecord(args) ? args.file : undefined;
    const action = event.toolName === 'life_step' && typeof step === 'string' && steps.includes(step) ? step
      : event.toolName === 'life_save' && typeof file === 'string' && files.includes(file) ? file
      : ['life_read', 'web_search', 'fetch_content', 'get_search_content'].includes(event.toolName) ? event.toolName : 'invalid';
    actions.set(event.toolCallId, { action, key: JSON.stringify([action, args]) });
  });
  pi.on('tool_execution_end', event => {
    const call = actions.get(event.toolCallId);
    actions.delete(event.toolCallId);
    if (!call) return;
    const {action, key} = call;
    const repeated = reused.delete(event.toolCallId);
    const outcome = repeated ? 'reused' : event.isError ? 'failed' : 'ok';
    if (repeated || seenCalls.has(key)) stalled++;
    else { stalled = 0; seenCalls.add(key); }
    if (stalled >= 4) stopReason ??= 'repeated_call';
    appendFileSync(join(directory, 'activity.jsonl'), JSON.stringify({
      at: new Date().toISOString(), action, outcome, durationMs: Math.round(event.durationMs ?? 0),
      ...(stopReason ? { reason: stopReason } : event.isError && event.durationMs === undefined && { reason: 'blocked' }),
    }) + '\n', 'utf8');
  });
  // Pi 在有工具返回值时默认继续下一轮，continue: false 不能取消这条默认路径。
  pi.on('turn_end', (_event, ctx) => {
    if (stopReason) ctx.abort();
  });
  pi.on('tool_call', event => {
    if (stopReason || started) return { block: true, terminate: true, reason: started ? '本期已进入合成，禁止重复调用。' : '多次退回相同材料，已停止本轮。' };
    if (!['life_save', 'life_read', 'life_step'].includes(event.toolName) && !webRequestAllowed(event.toolName, event.input)) {
      return { block: true, reason: '仅允许公开网页。fetch_content 只填 url 或 urls，HTTPS 原文，可选 mode="readable"。不提供凭据、本地媒体抓取或代理。' };
    }
  });
  pi.registerTool({
    name: 'life_read', label: '阅读制作参考与样张', executionMode: 'sequential',
    description: '读取项目相对路径：.pi/skills/life-video-pipeline、.pi/reference-library、docs 下的 Markdown，tests/life/{board,episode}.creator.json、config/life.creator.example.json、本期 input 文件和步骤 JSON。样张按 storyboard 返回的 sample 路径逐张读取。长文按字符 offset 续读。',
    parameters: Type.Object({ path: Type.String(), offset: Type.Optional(Type.Integer({ minimum: 0 })) }),
    async execute(_call, { path, offset = 0 }) {
      let file;
      try { file = inside(root, path); }
      catch { throw new Error('路径不存在或超出项目。请用项目相对路径，选题板与稿件示例为 tests/life/board.creator.json、tests/life/episode.creator.json。'); }
      if (samples.has(file)) {
        const bytes = readFileSync(file);
        unseen.delete(file);
        return { content: [{ type: 'image', data: bytes.toString('base64'), mimeType: file.endsWith('.png') ? 'image/png' : 'image/jpeg' }], details: {} };
      }
      const name = relative(root, file).split(sep).join('/');
      const doc = /^(?:\.pi\/(?:skills\/life-video-pipeline|reference-library)|docs)\/.+\.md$/i.test(name);
      const example = /^(?:tests\/life\/(?:episode|board)\.creator|config\/life\.creator\.example)\.json$/.test(name);
      const own = [...files, ...steps.map(step => step + '.json')].some(f => file === join(directory, f));
      if ((!doc && !example && !own) || lstatSync(file).size > 2_000_000) throw new Error('只可阅读制作参考、夹具与本期文件。');
      const text = readFileSync(file, 'utf8');
      return reply(text.slice(offset, offset + 28000) + (text.length > offset + 28000 ? `\n未完，offset=${offset + 28000}` : ''));
    },
  });
  pi.registerTool({
    name: 'life_save', label: '保存本期稿件', executionMode: 'sequential',
    description: `仅保存到 input/life/${id}/。file 取 leads.json、topics.json、episode.json、visual-direction.md。新文件用 content 全文，修改优先用 edits 数组按顺序将唯一原文 before 替换为 after。两者只选一项。选题和稿件 ID 固定为 ${id}。`,
    parameters: Type.Object({ file: Type.String(), content: Type.Optional(Type.String({ minLength: 1, maxLength: 300000 })),
      edits: Type.Optional(Type.Array(Type.Object({before: Type.String({minLength:1}), after: Type.String()}), {minItems:1, maxItems:64})) }),
    async execute(call, { file, content: full, edits }) {
      if (started || !files.includes(file) || (full === undefined) === (edits === undefined)) throw new Error('稿件已锁定或参数不符。请指定本期文件及 content 或 edits。');
      const target = join(directory, file);
      if (existsSync(target) && !lstatSync(target).isFile()) throw new Error('目标不是普通文件。');
      const previous = existsSync(target) ? readFileSync(target, 'utf8') : undefined;
      const content = edits && previous !== undefined ? revisedText(previous, edits) : full;
      if (!content?.trim()) throw new Error('新文件需要完整且非空的 content。');
      let unchanged = previous === content;
      if (file.endsWith('.json')) {
        const data: unknown = JSON.parse(content);
        if (!isRecord(data) || (file === 'episode.json' ? data.id !== id : data.schema_version !== '7.0.0')) throw new Error('只接受 7.0.0 板或本期 ID 的文稿。');
        if (previous) unchanged = isDeepStrictEqual(JSON.parse(previous), data);
      }
      if (unchanged) {
        reused.add(call);
        return reply(`${file} 内容未变，保留已完成的检查与样张。下一步 ${steps[completed + 1]}。`);
      }
      writeFileSync(target, content, 'utf8');
      if (file === 'topics.json' || file === 'episode.json') {
        completed = Math.min(completed, file === 'topics.json' ? 0 : 2);
        seenCalls.clear();
        unseen.clear(); samples.clear();
      }
      return reply(relative(root, target));
    },
  });
  pi.registerTool({
    name: 'life_step', label: '执行本期制作步骤', executionMode: 'sequential',
    description: '代替 npm run life。依次调用 sources → select → direction → check → layout → storyboard → run。参数由工作台固定，先保存 leads、topics、episode。读完全部样张并记录 visual-direction.md 后才能单次合成。工作台在 Pi 退出后自动 verify。',
    parameters: Type.Object({ step: Type.String() }),
    async execute(call, { step }, signal) {
      const index = steps.indexOf(step);
      if (started || index < 0 || index > completed + 1) throw new Error(`步骤不可用，请完成 ${steps[completed + 1] ?? '本期制作'}。`);
      if (index <= completed) {
        reused.add(call);
        return reply(`${step} 已通过，未重复执行。需要结果可读 input/life/${id}/${step}.json。下一步 ${steps[completed + 1]}。`);
      }
      const inputs = step === 'select' ? [board] : step === 'check' ? [board, episode] : step === 'layout' ? [episode] : [];
      const key = inputs.length ? revisionKey(inputs) : '';
      const history = rejected.get(step) ?? { errors: new Map<string, string>(), returns: 0, last: undefined };
      const previousError = history.errors.get(key);
      if (previousError) {
        reused.add(call);
        if (history.last !== key && ++history.returns >= 2) stopReason = 'revision_cycle';
        const message = history.last === key ? '材料未变' : '已检查过这版';
        history.last = key;
        throw new Error(`${message}，未重复执行 ${step}。请先用 life_save.edits 修正，证据不足就停止。\n${previousError}`);
      }
      if (process.env.WORKBENCH_PROGRESS === '1' && process.env.WORKBENCH_STARTED_AT) {
        recordProductionProgress(root, id, index <= 1 ? 'research' : index === 2 ? 'writing' : step === 'run' ? 'render' : 'preview', process.env.WORKBENCH_STARTED_AT);
      }
      if (step === 'run') {
        if (!samples.size || unseen.size || !existsSync(join(directory, 'visual-direction.md'))) throw new Error(`请看完样张并记录设计复核：${[...unseen].join('、')}`);
        started = true;
      }
      const reject = (reason: string): never => {
        if (key) {
          history.errors.set(key, reason);
          history.last = key;
          rejected.set(step, history);
          if ([...history.errors.values()].filter(error => error === reason).length >= 3) stopReason = 'revision_cycle';
        }
        throw new Error(reason);
      };
      const out = join(temp, `samples-${randomUUID()}`);
      const args = ['src/life/cli.ts', step, ...commands[step]];
      if (step === 'storyboard') args.push('--out', out);
      const result = await pi.exec(process.execPath, args, { cwd: root, signal, timeout: step === 'run' ? 3600000 : 300000, maxBuffer: 4000000 });
      if (result.code !== 0 || result.killed) {
        if (step === 'select' && result.code === 2 && result.stdout) {
          const rejected: unknown = JSON.parse(result.stdout);
          if (isRecord(rejected) && Array.isArray(rejected.rows)) {
            const row = rejected.rows.find(r => isRecord(r) && r.id === id);
            if (row && Array.isArray(row.reasons)) reject('本期未入围。请对照真实来源修正 topics.json，材料未变化时不要重复 select。缺口为' + row.reasons.join('、'));
          }
        }
        const detail = (result.stderr || result.stdout).slice(-6000);
        if (result.killed || ![1,2].includes(result.code)) throw new Error(`本地步骤中断（${result.code}）。${detail}`);
        reject(`未通过（${result.code}）。请用 life_save.edits 一次修正以下问题。\n${detail}`);
      }
      const data: unknown = JSON.parse(result.stdout);
      if (!isRecord(data)) throw new Error('本地步骤未返回有效数据。');
      if (step === 'select' && (data.schema_version !== '7.0.0' || !Array.isArray(data.shortlist)
        || !data.shortlist.some(row => isRecord(row) && row.id === id && isRecord(row.selection_brief) && ['L1', 'L2'].includes(String(row.selection_brief.evidence_level))))) {
        reject('本期 ID 未进入正式 L1/L2 shortlist，只能为当前选题补充真实证据，证据不足则停止。');
      }
      if (step === 'check' && data.decision !== 'preflight_passed') reject('稿件预检未通过。');
      if (step === 'storyboard') {
        samples.clear(); unseen.clear();
        for (const folder of [out, join(out, '小红书')]) {
          for (const file of readdirSync(folder)) if (/\.(png|jpg)$/.test(file)) {
            const path = inside(out, join(folder, file));
            samples.add(path); unseen.add(path);
          }
        }
        data.samples = [...samples].map(file => relative(root, file));
      }
      const path = join(directory, step + '.json');
      writeFileSync(path, JSON.stringify(data, null, 2), 'utf8');
      rejected.delete(step);
      completed = index;
      const summary = JSON.stringify(stepSummary(step, data, id));
      return { ...reply(`${relative(root, path)} 已保存。${summary.slice(0, 24000)}${summary.length > 24000 ? '（完整结果见文件）' : ''}`), terminate: started };
    },
  });
}
