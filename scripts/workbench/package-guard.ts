import { registerHooks } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// 仅由构建和验收用 --import 预载。解包目录可能嵌在源码树下，Node 默认会向上借用开发依赖。
const root = resolve(dirname(process.execPath), '../..');
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (result.url.startsWith('file:')) {
      const path = relative(root, fileURLToPath(result.url));
      if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) {
        throw new Error('安装包从外部解析了模块：' + specifier);
      }
    }
    return result;
  },
});
