// Vite config. The only addition to the defaults: the track editor save API, dev server only (apply: 'serve'),
// so `vite build` never contains it. Editor page: http://127.0.0.1:5173/src/dev/editor.html
import { defineConfig } from 'vite';

function trackEditorApi() {
  return {
    name: 'track-editor-api',
    apply: 'serve',
    async configureServer(server) {
      const { createEditorApi } = await import('./scripts/editor-api.mjs');
      const api = createEditorApi({ root: server.config.root });
      server.middlewares.use((req, res, next) => api.middleware(req, res, next));
    },
  };
}

export default defineConfig({
  plugins: [trackEditorApi()],
});
