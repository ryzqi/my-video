import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WorkbenchRuntime } from '../../packages/workbench-core/src/runtime.ts';
import { workbenchMiddleware } from '../../packages/workbench-core/src/http.ts';

const directory = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(directory, '../..');
function localApi(): Plugin {
  return {
    name: 'creator-workbench-local-api',
    configureServer(server) {
      const runtime = new WorkbenchRuntime(process.env.WORKBENCH_ROOT ?? root, { dbPath: process.env.WORKBENCH_DB_PATH });
      const middleware = workbenchMiddleware(runtime);
      server.middlewares.use((request, response, next) => { void middleware(request, response, next); });
      server.httpServer?.once('close', () => { void runtime.close(); });
    },
  };
}
export default defineConfig({
  root: directory,
  plugins: [tailwindcss(), localApi()],
  clearScreen: false,
  server: {
    host: '127.0.0.1', port: 1420, strictPort: true,
    fs: { strict: true, allow: [directory, resolve(root, 'packages'), resolve(root, 'node_modules')] },
  },
  preview: { host: '127.0.0.1', port: 1421, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022' },
});
