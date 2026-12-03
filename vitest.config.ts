import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/**/*.test.{ts,mjs}', 'packages/cli/src/**/*.test.ts', 'packages/typescript/tests/**/*.test.ts'],
  },
});
