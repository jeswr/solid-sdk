import { defineConfig } from "@playwright/test";

/**
 * The starter suite exercises only the TOUR shell (disclaimers + axe), so no
 * zone app or Solid server boots here: zones honestly degrade to placeholder
 * links. Once your apps carry real pod flows, follow the house pattern — each
 * suite boots its OWN local in-memory Solid server + seeded accounts (wire the
 * seed layout from seeds/) rather than sharing a long-lived one.
 *
 * Browser: `pnpm e2e:install` once before `pnpm e2e`.
 *
 * The suite uses the tour already running on port 3000, or starts one. If another
 * project holds that port, set E2E_PORT; to test a deployed site, set E2E_BASE_URL.
 */
const port = process.env.E2E_PORT ?? "3000";
const startsTour = process.env.E2E_BASE_URL === undefined;
export const baseUrl = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: ".",
  // The first visit to each page waits for the dev server to compile it.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: baseUrl,
  },
  webServer: startsTour
    ? {
        command: `pnpm --filter @__CSD_SLUG__/app-tour exec next dev -p ${port}`,
        reuseExistingServer: true,
        timeout: 120_000,
        url: baseUrl,
      }
    : undefined,
});
