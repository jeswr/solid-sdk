// AUTHORED-BY Claude Opus 5.5
// DS-13 visual gate: `pnpm test:visual` (check) and `pnpm test:visual:update` (refresh).
// Same server and 6 width × theme projects as playwright.config.ts, limited to e2e/visual.
// Baselines are Linux-container renders (see e2e/visual/__screenshots__/README.md), so this
// suite stays out of the default `playwright test` run and out of CI.
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testDir: "./e2e/visual",
  testIgnore: [],
  outputDir: "../../artifacts/playwright/DS-13",
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
  // The baselines were rendered by chrome-headless-shell, and no visual route mounts the Tasks
  // composer whose dictation probe crashes the shell, so keep the shell here rather than
  // inherit playwright.config.ts's full-Chromium channel.
  use: { ...base.use, channel: undefined, locale: "en-GB", timezoneId: "UTC" },
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: "disabled", caret: "hide" },
  },
});
