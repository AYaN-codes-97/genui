import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          exclude: [...configDefaults.exclude, 'tests/acceptance/**'],
        },
      },
      {
        // Black-box tests written from the spec before the feature exists (ADR 0008).
        test: {
          name: 'acceptance',
          include: ['tests/acceptance/src/**/*.test.ts'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
