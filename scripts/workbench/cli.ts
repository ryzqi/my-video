import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { workResponse } from '../../packages/workbench-core/src/response.ts';
import { readJsonInput } from '../../packages/workbench-core/src/json-input.ts';
import { inside } from '../../packages/workbench-core/src/config.ts';

const project = fileURLToPath(new URL('../../', import.meta.url));
const root = inside(project, process.env.WORKBENCH_ROOT ?? project);
let runtime: WorkbenchRuntime | undefined;
const result = await workResponse(async () => {
  const [command = 'snapshot', argument, frame] = process.argv.slice(2);
  // 桌面从文件读取进度，任务结束时只需要开关状态。独立 CLI 保留完整回执。
  const receipt = (value: { enabled: boolean }) => argument === '--status-only' ? { enabled: value.enabled } : value;
  if (command === '--editorial-brief') {
    const { readEditorialContext } = await import('../../packages/workbench-core/src/creator-agent.ts');
    const { productionBrief } = await import('../../packages/workbench-core/src/agent-brief.ts');
    return productionBrief(readEditorialContext(root));
  }
  if (command === '--trends-refresh' || command === '--trends-retry') {
    const { refreshDesktopTrends } = await import('../../packages/workbench-core/src/agent-runtime.ts');
    return receipt(await refreshDesktopTrends(root, process.env.WORKBENCH_AGENT_PROFILE, command === '--trends-retry'));
  }
  if (command === '--agent-finish') {
    const { finishCreatorRun } = await import('../../packages/workbench-core/src/creator-agent.ts');
    return receipt(finishCreatorRun(root));
  }
  if (command === '--agent-startup' || command === '--agent-resume') {
    const { runDesktopAgent } = await import('../../packages/workbench-core/src/agent-runtime.ts');
    return receipt(await runDesktopAgent(root, command === '--agent-startup' ? 'startup' : 'resume', process.env.WORKBENCH_AGENT_PROFILE));
  }
  if (command === '--platform-data') {
    const { platformData } = await import('../../packages/workbench-core/src/platform.ts');
    return platformData(root, await readJsonInput(process.stdin));
  }
  if (command === '--produce') {
    const { produce } = await import('../../packages/workbench-core/src/production.ts');
    return produce(root, await readJsonInput(process.stdin), process.env.WORKBENCH_PRODUCTION_PROFILE);
  }
  const { WorkbenchRuntime } = await import('../../packages/workbench-core/src/runtime.ts');
  runtime = new WorkbenchRuntime(root);
  if (command === '--media') {
    const image = runtime.caseMedia(argument, frame);
    return 'data:' + image.mime + ';base64,' + image.bytes.toString('base64');
  }
  let input: unknown;
  if (command === '--request') {
    input = await readJsonInput(process.stdin);
  } else if (command === 'request' && argument) input = JSON.parse(readFileSync(inside(root, argument), 'utf8'));
  else if (command === 'snapshot') input = { action: 'snapshot' };
  else throw new Error('用法：npm run workbench -- snapshot | request G:/mmm/请求.json。桌面内部使用 --request 读取 stdin。');
  return runtime.execute(input);
});
if (runtime) await runtime.close();
process.stdout.write(JSON.stringify(result) + '\n');
if (!result.ok) process.exitCode = result.code ?? 1;
