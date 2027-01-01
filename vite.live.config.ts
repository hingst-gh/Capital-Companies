import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Connect, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const ROOT = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');

/** The folder a module may not come from in the live app, or null. Types are gone before a module is loaded, so `import type` is free. */
export function offLimits(id: string): string | null {
  const path = id.replace(/^\0+/, '').replace(/^\/@fs/, '').replaceAll('\\', '/').split(/[?#]/)[0];
  if (!path.startsWith(ROOT)) return null;
  return /^src\/(engine|data|server|db|ops)\//.exec(path.slice(ROOT.length))?.[0] ?? null;
}
/** Stops the build, or the page in development, as soon as the engine, its tuning or the server would be part of it. */
export const noEngine = (): Plugin => ({
  name: 'no-engine-in-the-live-app',
  enforce: 'pre',
  load(id) {
    const folder = offLimits(id);
    if (folder) this.error(`The live app may not load anything from ${folder}: ${id}. Only "import type" is allowed there; see docs/live-app.md.`);
    return null;
  },
});

/** The repository has two pages, and `index.html` is the sandbox's. Here the address without a path is the live app. */
const liveAtRoot = (): Plugin => {
  const middleware: Connect.NextHandleFunction = (req, _, next) => { if (req.url && /^\/(\?|$)/.test(req.url)) req.url = '/live.html' + req.url.slice(1); next(); };
  return { name: 'live-at-root', configureServer: (s) => { s.middlewares.use(middleware); }, configurePreviewServer: (s) => { s.middlewares.use(middleware); } };
};

/** `vite build --mode sample` makes the preview with sample data instead, a page of its own. */
const PAGES = { live: { outDir: 'dist-live', rollupOptions: { input: 'live.html' } }, sample: { outDir: 'dist-sample', rollupOptions: { input: 'sample.html' } } };
// The address has to be the one the server allows (ALLOWED_ORIGIN), so another port is no help when this one is taken.
const at = { port: 5173, strictPort: true };
export default defineConfig(({ mode }) => ({
  plugins: [noEngine(), liveAtRoot(), react(), tailwindcss(), viteSingleFile()],
  build: mode === 'sample' ? PAGES.sample : PAGES.live,
  server: at,
  preview: at,
}));
