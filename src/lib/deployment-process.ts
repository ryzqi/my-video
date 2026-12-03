import { spawn } from 'node:child_process';
import { isAbsolute, join, relative, sep } from 'node:path';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { at, ensureDir } from './fsx.ts';
import { sharedHome } from './scratch.ts';

/** 未显式指定临时目录时的默认位置：项目内 `.scratch/shared/tmp`，不落到系统 TEMP。 */
const scratchRootDefault = (): string => at('.scratch', 'shared');

export interface Execution { code: number; output: string; timedOut: boolean }

/**
 * 安装步骤的运行环境：只保留系统必需变量，不继承 API 密钥、cookie、代理认证或用户 Git 配置。
 * TEMP/HOME 一律指向本次 run 的临时目录与项目内共享 home（见 lib/scratch.ts），
 * 这样 npm/git 的缓存与临时文件不会散落到系统临时目录或用户目录。不是 OS 沙箱。
 */
export function deploymentEnv(home: string, temp?: string, extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','PATHEXT','COMSPEC','PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  // 代理只透传「没有内嵌账号密码」的地址：直连 github.com 被拦的机器（本机实测）没有它就无法 clone
  // 固定提交。带 userinfo 的代理值视为凭据，既不透传也不记日志；值本身从不写进计划、日志或截图。
  for (const key of ['HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy']) {
    const value = process.env[key];
    if (!value) continue;
    let parsed: URL | null = null;
    try { parsed = new URL(value); } catch { parsed = null; }
    if (parsed === null || /^https?:$/.test(parsed.protocol) === false) continue;
    if (parsed.username || parsed.password) continue;
    env[key] = value;
  }
  const scratch = temp ?? join(home, '.tmp');
  // 只屏蔽用户级 Git 配置（代理、insteadOf、凭据助手都可能干扰固定提交获取）。
  // 系统级配置必须保留：Windows 版 Git 的 TLS 后端与 CA 包就在系统配置里，屏蔽后
  // schannel 走吊销检查会在受限网络下直接失败（本机实测 CRYPT_E_REVOCATION_OFFLINE），
  // 固定提交就取不下来。系统配置属于 Git 分发本身，不含用户凭据；凭据与钩子仍由
  // 调用方的 `-c credential.helper=` / `-c core.hooksPath=` 关掉。
  return {...env, HOME:home, USERPROFILE:home, TMP:scratch, TEMP:scratch, TMPDIR:scratch,
    // 安装下载缓存属于本次现场；保留项目共用模型/浏览器，不把依赖包留在共享 HOME。
    npm_config_cache:join(scratch, 'cache', 'npm'), PIP_CACHE_DIR:join(scratch, 'cache', 'pip'),
    UV_CACHE_DIR:join(scratch, 'cache', 'uv'), XDG_CACHE_HOME:join(scratch, 'cache'),
    GIT_CONFIG_GLOBAL:process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'Never', PYTHONNOUSERSITE:'1', PIP_CONFIG_FILE:process.platform === 'win32' ? 'NUL' : '/dev/null', ...extra};
}
function findBootstrapTool(tool: 'git' | 'uv'): string | null {
  const name = process.platform === 'win32' ? `${tool}.exe` : tool;
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    const candidate = join(dir.replace(/^"|"$/g,''), name);
    if (existsSync(candidate)) return realpathSync(candidate);
  }
  return null;
}
export function findGit(): string {
  const path=findBootstrapTool('git');
  if (!path) throw new Error('未找到 Git，请先安装 Git；程序不做全局安装');
  return path;
}

/** 宿主只允许既有 Node/Git/uv/系统脚本解释器；其余程序必须属于当前 run 工作区。
 * 此范围检查不替代精确安装计划审批，也不将第三方代码变成 OS 沙箱。
 */
export function assertDeploymentExecutable(command: string, cwd: string): string {
  if (!isAbsolute(command)) throw new Error('必须显式提供已审阅的可执行文件绝对路径');
  const executable=realpathSync(command);
  if (!statSync(executable).isFile()) throw new Error('可执行路径不是文件');
  const systemShell=process.platform==='win32' ? join(process.env.SystemRoot ?? 'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe') : '/bin/sh';
  const host=[realpathSync(process.execPath),findBootstrapTool('git'),findBootstrapTool('uv'),existsSync(systemShell)?realpathSync(systemShell):null];
  if (host.includes(executable)) return executable;
  const base=realpathSync(at('workspaces'));
  const relCwd=relative(base,realpathSync(cwd));
  const parts=relCwd.split(sep);
  if (isAbsolute(relCwd)||relCwd.startsWith('..')||parts.length<2) throw new Error('执行目录不在当前安装工作区');
  const runRoot=realpathSync(join(base,parts[0]!,parts[1]!));
  const relCommand=relative(runRoot,executable);
  if (!relCommand||relCommand.startsWith('..')||isAbsolute(relCommand)) throw new Error('拒绝宿主任意程序；只允许 Node/Git/uv/系统脚本解释器或本 run 内工具');
  return executable;
}
/** shell:false；超时/输出过大杀整个进程树，避免留下安装后台进程。 */
export function execute(command: string, args: string[], cwd: string, timeoutMs: number, options: {home?: string; temp?: string; env?: NodeJS.ProcessEnv} = {}): Promise<Execution> {
  const executable=assertDeploymentExecutable(command,cwd);
  const home = options.home ?? sharedHome();
  const temp = options.temp ?? join(scratchRootDefault(), 'tmp');
  return (async () => {
    await ensureDir(home);
    await ensureDir(temp);
    return new Promise<Execution>((resolve,reject) => {
    const child = spawn(executable,args,{cwd,env:deploymentEnv(home,temp,options.env),shell:false,windowsHide:true,detached:process.platform !== 'win32'});
    let output = '', timedOut = false, exceeded = false;
    const stop = (): void => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        const killer = spawn(join(process.env.SystemRoot ?? 'C:/Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false});
        killer.on('error', () => child.kill());
      } else {
        try { process.kill(-child.pid,'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    };
    const timer = setTimeout(() => { timedOut = true; stop(); },timeoutMs);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    const collect = (data: string): void => {
      if (exceeded) return;
      output += data;
      if (Buffer.byteLength(output) > 2_000_000) { exceeded = true; output = output.slice(0,1_000_000) + '\n[输出超过上限，执行已中止]'; stop(); }
    };
    child.stdout.on('data',collect); child.stderr.on('data',collect);
    child.on('error', error => {clearTimeout(timer);reject(error);});
    child.on('close', code => {clearTimeout(timer);resolve({code:exceeded || timedOut ? -1 : code ?? -1,output,timedOut});});
    });
  })();
}
