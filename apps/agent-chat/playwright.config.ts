// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: no git diff capture)
import { defineConfig } from "@playwright/test";
import { browserLaunchOptions } from "./e2e/browser.ts";

/** The demo flows at phone and desktop widths. Set PW_CHROMIUM to use a preinstalled browser. */
export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  // On CI Playwright reads `git diff` against the base into one string by default. This
  // branch family commits regenerated traces (hundreds of MB), which overflows it
  // ("RangeError: Invalid string length"). The list reporter shows neither anyway.
  captureGitInfo: { commit: false, diff: false },
  outputDir: "./e2e/results",
  timeout: 90_000,
  use: {
    // Chromium supports localhost as the relying party for HTTP WebAuthn tests.
    baseURL: "http://localhost:5191",
    browserName: "chromium",
    trace: "off",
    launchOptions: browserLaunchOptions,
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 } } },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: "pnpm exec vite --host 127.0.0.1 --port 5191 --strictPort",
    url: "http://127.0.0.1:5191",
    reuseExistingServer: false,
  },
});
