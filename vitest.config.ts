import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@funding-guard/domain': new URL('./packages/domain/src/index.ts', import.meta.url).pathname,
      '@funding-guard/contracts': new URL('./packages/contracts/src/index.ts', import.meta.url)
        .pathname,
    },
  },
  cacheDir: '.cache/vite',
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'apps/**/test/**/*.test.ts', 'packages/**/test/**/*.test.ts'],
    exclude: ['**/*.database.test.ts'],
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 5_000,
  },
});
