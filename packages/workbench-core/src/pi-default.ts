import { join } from 'node:path';
import { DEFAULT_PI_SETTINGS, type PiModelSettings } from '../../schema/src/index.ts';

// 使用项目锁定的 Pi SDK，按完整 ID 查找；既不加载会话资源，也不刷新外部模型目录。
export async function defaultPi(profile: string, settings: PiModelSettings = DEFAULT_PI_SETTINGS) {
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const runtime = await ModelRuntime.create({
    authPath: join(profile, 'auth.json'), modelsPath: join(profile, 'models.json'),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  const model = runtime.getPhysicalModel(settings.piProvider, settings.piModel);
  if (!model || model.provider !== settings.piProvider || model.id !== settings.piModel || runtime.getError()) {
    await runtime.dispose();
    throw new Error('Blocked: 工作台模型「' + settings.piProvider + ' / ' + settings.piModel
      + '」未能从本机 Pi 模型配置中载入。请核对提供商和完整模型 ID；工作台不会自动换用其他模型。');
  }
  const thinkingLevel = settings.piThinkingLevel;
  const mapped = model.thinkingLevelMap?.[thinkingLevel];
  // Pi 对不支持的档位会自动降档；此处提前阻止，避免把实际降档显示为 max。
  const supported = model.reasoning
    ? mapped !== null && (!['xhigh', 'max'].includes(thinkingLevel) || mapped !== undefined)
    : thinkingLevel === 'off';
  if (!supported) {
    await runtime.dispose();
    throw new Error('Blocked: 工作台模型不支持思考档位 ' + thinkingLevel + '，请核对本机 Pi 模型配置。');
  }
  return { runtime, model, thinkingLevel };
}
