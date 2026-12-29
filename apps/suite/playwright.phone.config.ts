// AUTHORED-BY Claude Opus 5.6
// The bundled app on a phone (e2e/phone): needs `pnpm build:native` first, and no web server.
import { defineConfig } from "@playwright/test";

const executablePath = process.env.SUITE_E2E_CHROMIUM;

export default defineConfig({
  testDir: "./e2e/phone",
  // Needs a bundle built for the local Solid server (mobile-real-suite.yml builds one).
  testIgnore: process.env.SUITE_PHONE_POD === "1" ? [] : ["**/real-server.spec.ts"],
  outputDir: "../../artifacts/playwright/phone",
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "phone",
      // Full Chromium: the headless shell lacks what the task composer probes for.
      use: { channel: "chromium", launchOptions: executablePath ? { executablePath } : {} },
    },
  ],
});
