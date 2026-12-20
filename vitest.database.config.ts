import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@funding-guard/domain': new URL('./packages/domain/src/index.ts', import.meta.url).pathname,
      '@funding-guard/contracts': new URL('./packages/contracts/src/index.ts', import.meta.url)
        .pathname,
    },
  },
  cacheDir: '.cache/vite-database',
  test: {
    environment: 'node',
    include: ['apps/api/test/**/*.database.test.ts', 'apps/web/test/**/*.database.test.ts'],
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
