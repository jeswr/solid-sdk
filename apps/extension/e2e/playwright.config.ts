// AUTHORED-BY Codex GPT-6
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  fullyParallel: true,
  retries: 0,
  // On CI Playwright captures the whole pull-request diff by default; a PR that carries large
  // generated fixtures overflows Node's string limit before any test starts. The commit is enough.
  captureGitInfo: { commit: true, diff: false },
  use: {
    headless: true,
  },
  // Opt in for local checks at both widths, keeping the existing CI run the same size.
  projects:
    process.env.EXTENSION_E2E_SIZES === '1'
      ? [
          {
            name: '1280-light',
            use: { viewport: { width: 1280, height: 720 }, colorScheme: 'light' },
          },
          {
            name: '375-light',
            use: { viewport: { width: 375, height: 812 }, colorScheme: 'light' },
          },
        ]
      : undefined,
  // Paths are resolved relative to this config file's directory. This package is
  // `"type": "module"`, so Playwright loads these `.ts` files as ESM — `require` is not
  // defined in that scope (see the CI ReferenceError this replaced). Use plain relative
  // strings instead of `require.resolve`.
  globalSetup: './setup/global-setup.ts',
  globalTeardown: './setup/global-teardown.ts',
});
