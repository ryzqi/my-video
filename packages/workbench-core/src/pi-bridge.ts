import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { isRecord } from '../../schema/src/guards.ts';
import { inside, localDirectory, type RuntimeConfig } from './config.ts';
import { localEnvironment, stopTree } from './process.ts';

/** RPC 只能按 LF 分帧；合法 JSON 字符串内的 U+2028/U+2029 不能当换行。 */
export class JsonlDecoder {
  private buffer = '';
  feed(chunk: string): unknown[] {
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > 4_000_000) throw new Error('Pi RPC 单条消息过大。');
    const records: unknown[] = []; let index: number;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/u, ''); this.buffer = this.buffer.slice(index + 1);
      if (line.trim()) records.push(JSON.parse(line));
    }
    return records;
  }
}
interface PiProcess {
  child: ChildProcessWithoutNullStreams;
  closed: Promise<void>;
  exited: boolean;
  listener?: (record: unknown) => void;
  fail?: (error: Error) => void;
}
export class PiBridge {
  private generation: PiProcess | undefined;
  private closing: Promise<void> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private readonly config: RuntimeConfig;
  private readonly idleMs: number;
  constructor(config: RuntimeConfig, idleMs = 300_000) { this.config = config; this.idleMs = idleMs; }
  private start(): PiProcess {
    if (this.generation) return this.generation;
    if (!this.config.piProvider || !this.config.piModel) throw new Error('Blocked: 先在 config/workbench.local.json 配置 piProvider / piModel，并向项目内 .workbench/pi 提供授权；未调用付费模型。');
    const root = this.config.rootDir;
    const node = inside(root, '.tools/node/node.exe');
    const cli = inside(root, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
    const temporary = localDirectory(root, `.scratch/workbench/pi-${randomUUID()}`);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(node, [
        cli, '--mode', 'rpc', '--no-session', '--no-context-files', '--system-prompt', '你是中文内容编辑，只根据本次提供的材料和要求给出可核对的文字建议。',
        '--no-tools', '--no-mcp', '--no-extensions', '--no-skills', '--no-prompt-templates', '--no-themes',
        '--agent-dir', localDirectory(root, '.workbench/pi'), '--provider', this.config.piProvider, '--model', this.config.piModel,
      ], { cwd: root, env: localEnvironment(root, temporary, { NODE_DISABLE_COMPILE_CACHE: '1' }), shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe' });
    } catch (error) {
      rmSync(inside(root, temporary), { recursive: true, force: true });
      throw error;
    }
    const closed = new Promise<void>(resolve => {
      child.once('close', () => {
        generation.exited = true;
        generation.fail?.(new Error('Pi 在任务完成前退出，请核对本地授权和模型配置。'));
        resolve();
      });
    }).finally(() => { rmSync(inside(root, temporary), { recursive: true, force: true }); });
    const generation: PiProcess = { child, closed, exited: false };
    this.generation = generation;
    // 闲置时也可能退出；清理失败留给 close/prompt 返回，不能成为未处理的 rejection。
    void closed.catch(() => {});
    const decoder = new JsonlDecoder();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      try { for (const record of decoder.feed(chunk)) generation.listener?.(record); }
      catch { generation.fail?.(new Error('Pi RPC 响应不是有效 JSONL，已停止本次任务。')); }
    });
    // 持续排空诊断流，但不把可能含账号信息的诊断写入数据库或公开 UI。
    child.stderr.resume();
    child.stdin.on('error', () => { generation.fail?.(new Error('Pi RPC 输入已关闭，请重试。')); });
    child.once('error', () => { generation.fail?.(new Error('Pi 启动失败，请检查项目内依赖与模型配置。')); });
    return generation;
  }
  async prompt(message: string): Promise<string> {
    if (this.busy) throw new Error('AI 任务正在运行，请等待完成。');
    this.busy = true; clearTimeout(this.idleTimer);
    try {
      // busy 在首次 await 前占用；关闭中的旧代仍拥有进程和工作目录。
      if (this.closing) await this.closing;
      if (this.generation && (this.generation.exited || this.generation.child.exitCode !== null || this.generation.child.signalCode !== null || this.generation.child.killed)) await this.close();
      // 只复用进程，不复用上一轮的内存会话。
      let resetId = this.generation ? randomUUID() : undefined;
      const generation = this.start();
      const child = generation.child;
      const result = await new Promise<string>((resolve, reject) => {
        const id = randomUUID(); let output = ''; let accepted = false; let settled = false; let endedWithError = false; let complete = false;
        const finish = (error?: Error) => {
          if (complete) return; complete = true; clearTimeout(timeout); generation.listener = undefined; generation.fail = undefined;
          if (error) reject(error); else if (!output.trim()) reject(new Error('模型未返回可用正文，请检查授权、额度和内容。')); else resolve(output.trim());
        };
        const timeout = setTimeout(() => { finish(new Error('AI 任务超过 3 分钟，已终止；未保存不完整建议。')); }, 180_000);
        const send = (command: object) => {
          child.stdin.write(`${JSON.stringify(command)}\n`, error => { if (error) finish(new Error('发送 Pi 请求失败。')); });
        };
        const prompt = { id, type: 'prompt', message };
        generation.fail = finish;
        generation.listener = record => {
          if (!isRecord(record)) return;
          if (resetId) {
            if (record.type !== 'response' || record.id !== resetId) return;
            if (record.command !== 'new_session' || record.success !== true || !isRecord(record.data) || record.data.cancelled !== false) {
              finish(new Error('Pi 未确认新会话，本次材料未发送。')); return;
            }
            resetId = undefined;
            send(prompt);
            return;
          }
          if (record.type === 'response' && record.id === id) {
            if (record.success !== true) { finish(new Error('Pi 未接受请求，请核对本地模型和授权配置。')); return; }
            if (isRecord(record.data) && record.data.disposition === 'handled') { finish(new Error('请求被扩展处理但未产生模型任务；未伪造 AI 结果。')); return; }
            accepted = true;
          }
          if (record.type === 'message_update' && isRecord(record.assistantMessageEvent) && record.assistantMessageEvent.type === 'text_delta' && typeof record.assistantMessageEvent.delta === 'string') output += record.assistantMessageEvent.delta;
          if (record.type === 'message_end' && isRecord(record.message) && record.message.role === 'assistant') {
            if (record.message.stopReason === 'error' || record.message.stopReason === 'aborted') endedWithError = true;
            if (Array.isArray(record.message.content)) output = record.message.content.filter(isRecord).filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');
          }
          if (output.length > 200_000) { finish(new Error('AI 建议过长，已停止任务。')); return; }
          if (record.type === 'agent_settled') settled = true;
          if (accepted && settled) finish(endedWithError ? new Error('模型任务失败或被中止，未将部分文字冒充完整结果。') : undefined);
        };
        send(resetId ? { id: resetId, type: 'new_session' } : prompt);
      });
      if (this.closing) await this.closing;
      else if (generation.exited || child.exitCode !== null || child.signalCode !== null) await this.close();
      return result;
    } catch (error) {
      // 错误结果也属于资源事务；调用方解锁前必须确认旧代退出并清理。
      await this.close();
      throw error;
    } finally {
      this.busy = false;
      if (this.generation && !this.closing) {
        this.idleTimer = setTimeout(() => { void this.close().catch(() => { /* 保留失败的 closing，阻断后续任务。 */ }); }, this.idleMs);
        this.idleTimer.unref();
      }
    }
  }
  close(): Promise<void> {
    clearTimeout(this.idleTimer);
    if (this.closing) return this.closing;
    const generation = this.generation;
    if (!generation) return Promise.resolve();
    this.closing = (async () => {
      const child = generation.child;
      generation.fail?.(new Error('AI 会话已关闭。'));
      if (!generation.exited) child.stdin.end();
      await new Promise<void>((resolve, reject) => {
        const clean = () => { clearTimeout(grace); clearTimeout(deadline); };
        const grace = setTimeout(() => {
          try { stopTree(child); } catch (error) { clean(); reject(error); }
        }, 2000);
        const deadline = setTimeout(() => {
          clean(); reject(new Error('无法确认 Pi 进程退出，已阻断新任务；请检查本地进程后重启工作台。'));
        }, 7000);
        // taskkill 启动成功、exitCode 或 killed 都不代表 stdio 已关闭。
        generation.closed.then(() => { clean(); resolve(); }, error => { clean(); reject(error); });
      });
      this.generation = undefined;
      this.closing = undefined;
    })();
    return this.closing;
  }
}
