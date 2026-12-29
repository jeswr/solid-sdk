// AUTHORED-BY Claude Opus 5.5
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    setupFiles: ['./test/setup.ts'],
    coverage: {
      enabled: true,
      provider: 'v8',
      // Every configured file is fully covered. Unreachable defensive code was removed
      // rather than ignored; the two `v8 ignore` comments in src/ carry their reason.
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      // Worker + page-client wiring depends on real ServiceWorker / page globals
      // that cannot be exercised headlessly; the decision logic they call is fully
      // covered. See README "Verified vs assumed".
      exclude: ['src/worker.ts', 'src/index.ts', 'src/types.ts'],
    },
  },
});
