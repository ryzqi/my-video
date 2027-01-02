import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { inside, localDirectory } from './config.ts';

// mkdir 的原子性覆盖同项目内的多个服务实例与多个进程。
export function acquireJobLock(rootDir: string, scope: 'external' | 'workflow' = 'external'): () => void {
  const directory = localDirectory(rootDir, '.workbench');
  const lock = join(directory, scope === 'workflow' ? 'agent-workflow.lock' : 'external-job.lock');
  const ownerFile = join(lock, 'owner.json');
  const token = randomUUID();
  try { mkdirSync(lock); }
  catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
    inside(rootDir, lock);
    let pid: number | undefined;
    try {
      const owner: unknown = JSON.parse(readFileSync(inside(rootDir, ownerFile), 'utf8'));
      if (owner && typeof owner === 'object' && 'pid' in owner && typeof owner.pid === 'number' && Number.isSafeInteger(owner.pid) && owner.pid > 0) pid = owner.pid;
    } catch { /* 元数据未写完或损坏时也不能误删其他进程的锁。 */ }
    let dead = false;
    if (pid !== undefined) {
      try { process.kill(pid, 0); }
      catch (probe) { dead = probe instanceof Error && 'code' in probe && probe.code === 'ESRCH'; }
    }
    if (dead) throw new Error(`Blocked: 外部任务旧锁的进程 ${pid} 已退出；确认无其他任务后，仅手工删除 ${ownerFile} 和空目录 ${lock} 再重试。`);
    throw new Error(`Blocked: 项目外部任务锁已占用${pid ? `（PID ${pid}）` : '（所有者尚未确认）'}；不得清理存活或未知进程的锁。`);
  }
  try { writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, token }), { encoding: 'utf8', flag: 'wx' }); }
  catch (error) { rmdirSync(inside(rootDir, lock)); throw error; }
  let released = false;
  const release = (): void => {
    if (released) return;
    const owner: unknown = JSON.parse(readFileSync(inside(rootDir, ownerFile), 'utf8'));
    if (!owner || typeof owner !== 'object' || !('token' in owner) || owner.token !== token) throw new Error('外部任务锁所有权已变化，拒绝释放。');
    unlinkSync(inside(rootDir, ownerFile));
    rmdirSync(inside(rootDir, lock));
    released = true;
    process.off('exit', onExit);
  };
  const onExit = (): void => { try { release(); } catch { /* 非正常所有权留待人工核验，不扩大删除范围。 */ } };
  process.once('exit', onExit);
  return release;
}
