// AUTHORED-BY Codex GPT-6
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BrowserContext, test as base, chromium } from '@playwright/test';

// This package is `"type": "module"`; Playwright loads this file as ESM, where `__dirname`
// is not defined. Derive it from `import.meta.url`.
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * `PW_CHROMIUM` points the suite at a preinstalled Chromium when the pinned Playwright
 * version's own download is not available (the monorepo's convention; see apps/agent-chat).
 * It must be a full Chromium build: the headless shell cannot load extensions.
 */
export const chromiumChannel = process.env.PW_CHROMIUM
  ? { executablePath: process.env.PW_CHROMIUM }
  : { channel: 'chromium' };

/** What is under test: the production build, or an unpacked store zip named by `EXTENSION_DIR`. */
export const extensionDir = path.resolve(
  process.env.EXTENSION_DIR ?? path.join(__dirname, '../dist'),
);

/** The only servers these tests use run locally. HTTPS fixtures supply their own loopback mapping. */
export function extensionArgs(extra: readonly string[] = []): string[] {
  const rules = '--host-resolver-rules=';
  const mappings = extra
    .filter((arg) => arg.startsWith(rules))
    .map((arg) => arg.slice(rules.length));
  return [
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--no-proxy-server',
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    rules +
      [
        ...mappings,
        'MAP * ~NOTFOUND',
        'EXCLUDE localhost',
        'EXCLUDE 127.0.0.1',
        'EXCLUDE [::1]',
      ].join(', '),
    ...extra.filter((arg) => !arg.startsWith(rules)),
  ];
}

export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
  /** More switches for the browser. */
  browserArgs: readonly string[];
}>({
  browserArgs: [[], { option: true }],
  context: async ({ browserArgs, viewport, colorScheme }, use) => {
    const context = await chromium.launchPersistentContext('', {
      ...chromiumChannel,
      headless: true,
      viewport,
      colorScheme,
      args: extensionArgs(browserArgs),
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
  extensionId: async ({ context }, use) => {
    // Wait for the service worker to be registered
    let sw = context.serviceWorkers()[0];
    if (!sw) {
      sw = await context.waitForEvent('serviceworker');
    }
    const extensionId = sw.url().split('/')[2];
    await use(extensionId);
  },
});

export const expect = test.expect;
