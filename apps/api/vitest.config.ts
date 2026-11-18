import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { environment: 'node', fileParallelism: false, pool: 'forks', poolOptions: { forks: { singleFork: true } }, testTimeout: 30000, hookTimeout: 30000, include: ['tests/**/*.test.ts'], env: { NODE_ENV: 'test' } },
});
