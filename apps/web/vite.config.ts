/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The API runs on :4000 by default. loadEnv is needed because Vite does not
// automatically copy .env values into process.env while evaluating this config.
export default defineConfig(({ mode }) => {
  const viteEnv = loadEnv(mode, process.cwd(), 'VITE_');
  const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? viteEnv.VITE_API_PROXY_TARGET ?? 'http://localhost:4000';

  return {
    plugins: [react()],
    resolve: { dedupe: ['react', 'react-dom'] },
    server: { port: 5173, proxy: { '/api': apiProxyTarget, '/webhooks': apiProxyTarget, '/socket.io': { target: 'http://localhost:4000', ws: true } } },
    test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test-setup.ts'], server: { deps: { inline: [/@testing-library/, /react-router/] } } },
  };
});
