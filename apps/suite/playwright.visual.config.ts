// AUTHORED-BY Claude Opus 5.5
// DS-13 visual gate: `pnpm test:visual` (check) and `pnpm test:visual:update` (refresh).
// Same server and 6 width × theme projects as playwright.config.ts, limited to e2e/visual.
// The pictures come from the image CI compares them in, so other machines differ a little
// (see e2e/visual/__screenshots__/README.md) and the default `playwright test` run leaves
// this suite out.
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
