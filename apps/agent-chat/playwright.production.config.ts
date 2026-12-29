// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: no git diff capture)
import { defineConfig } from "@playwright/test";
import { browserLaunchOptions } from "./e2e/browser.ts";
import { productionOrigin, productionPaths } from "./e2e/production-server.ts";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "production.smoke.ts",
  outputDir: "./e2e/results/production",
  reporter: "list",
  // On CI Playwright reads `git diff` against the base into one string by default. This
  // branch family commits regenerated traces (hundreds of MB), which overflows it
  // ("RangeError: Invalid string length"). The list reporter shows neither anyway.
  captureGitInfo: { commit: false, diff: false },
  workers: 1,
  timeout: 90_000,
  globalTimeout: 230_000,
  expect: { timeout: 15_000 },
  use: {
    browserName: "chromium",
    launchOptions: browserLaunchOptions,
    trace: "retain-on-failure",
  },
  projects: Object.entries(productionPaths).map(([name, path]) => ({
    name,
    use: { baseURL: new URL(path, productionOrigin).href },
  })),
  webServer: {
    command: "node e2e/production-server.ts",
    url: `http://127.0.0.1:5192${productionPaths.artifact}`,
    reuseExistingServer: false,
    timeout: 90_000,
  },
});
