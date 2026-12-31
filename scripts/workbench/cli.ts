import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WorkbenchRuntime, workResponse } from '../../packages/workbench-core/src/runtime.ts';
import { readJsonInput } from '../../packages/workbench-core/src/json-input.ts';
import { inside } from '../../packages/workbench-core/src/config.ts';

const project = fileURLToPath(new URL('../../', import.meta.url));
const root = inside(project, process.env.WORKBENCH_ROOT ?? project);
let runtime: WorkbenchRuntime | undefined;
const result = await workResponse(async () => {
  runtime = new WorkbenchRuntime(root);
  const [command = 'snapshot', argument, frame] = process.argv.slice(2);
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
