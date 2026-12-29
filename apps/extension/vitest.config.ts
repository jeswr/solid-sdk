// AUTHORED-BY Codex GPT-6
import { defineConfig } from 'vitest/config';

const fullCoverage = { branches: 100, functions: 100, lines: 100, statements: 100 };
const measuredThresholds = {
  // The Promise executor in run replaces the initial no-op cancel callback synchronously.
  'src/background/core/class-resolution-budget.ts': { ...fullCoverage, functions: 93.33 },
  // safeFetch always receives the memoised fetch, which converts rejections to failed reads.
  'src/background/core/class-resolve.ts': { ...fullCoverage, statements: 99.27, lines: 99.27 },
};

// The security-critical, browser-shaped core modules (DPoP proof generation, the
// per-origin token boundary, the silent-restore decision wiring) are testable WITHOUT
// a packed extension or a real Solid server. Default to `node` so jose signs with
// Node's spec-complete webcrypto CryptoKey (jsdom's crypto.subtle is incomplete); a
// DOM-needing test opts into jsdom with a `// @vitest-environment jsdom` docblock. The
// chrome.* extension APIs are stubbed per-test; the e2e Playwright suite (against a
// LOCAL CSS) covers the integrated extension. See e2e/playwright.config.ts.
export default defineConfig({
  // The Suite's calendar modules, which saving an event uses, import their siblings by `@/`.
  resolve: { alias: [{ find: /^@\//, replacement: new URL('../suite/src/', import.meta.url).pathname }] },
  test: {
    environment: 'node',
    // Worker tests load the whole worker again for each case, storage packages included.
    testTimeout: 15_000,
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup-layout.ts'],
    exclude: ['node_modules/**', 'dist/**', 'e2e/**'],
    globals: false,
    coverage: {
      enabled: true,
      provider: 'v8',
      include: [
        'src/background/core/**',
        'src/shared/body-codec.ts',
        'src/content/formfill/*.ts',
        'src/shared/formfill-values.ts',
      ],
      reporter: ['text', 'json'],
      thresholds: {
        perFile: true,
        // Vitest applies global thresholds even to files with a specific threshold.
        // Give every other measured file (including future core modules) the full gate.
        [`!{${Object.keys(measuredThresholds).join(',')}}`]: fullCoverage,
        ...measuredThresholds,
      },
    },
  },
});
