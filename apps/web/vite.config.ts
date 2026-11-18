/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API runs on :4000. Proxying keeps the httpOnly refresh cookie same-origin in development.
export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000', '/webhooks': 'http://localhost:4000', '/socket.io': { target: 'http://localhost:4000', ws: true } } },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test-setup.ts'], server: { deps: { inline: [/@testing-library/, /react-router/] } } },
});
