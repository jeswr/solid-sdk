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
      // Ratchet: global floors at the measured coverage, 100 % for every file that reaches
      // it. Some remaining branches are unreachable defensive code (e.g. `?? ''` on regex
      // groups that always match, a ws:// check after a scheme allow-list) and need source
      // changes to remove before a global 100 % threshold is possible.
      thresholds: {
        statements: 98,
        branches: 94,
        functions: 99,
        lines: 98,
        'src/journal.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        'src/logout.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        'src/merge.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        'src/revalidation-events.ts': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'src/scope.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
        'src/storage.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      // Worker + page-client wiring depends on real ServiceWorker / page globals
      // that cannot be exercised headlessly; the decision logic they call is fully
      // covered. See README "Verified vs assumed".
      exclude: ['src/worker.ts', 'src/index.ts', 'src/types.ts'],
    },
  },
});
