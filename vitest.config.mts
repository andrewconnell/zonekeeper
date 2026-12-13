import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // the bin entry runs in a child process (test/cli/bin.test.ts),
      // which v8 coverage does not measure
      exclude: ['src/cli/bin.ts'],
      reportsDirectory: '.build/coverage',
      reporter: ['text-summary', 'cobertura', 'lcov'],
      // measured coverage, floored; a drop fails test:coverage and so
      // the PR (ADR 0006)
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
