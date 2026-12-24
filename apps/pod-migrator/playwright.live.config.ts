// AUTHORED-BY Claude Opus 5.6
// The built app against two real Community Solid Servers over HTTPS (e2e/live/stack.ts).
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/live",
  outputDir: "./e2e/results",
  reporter: "list",
  workers: 1,
  expect: { timeout: 20_000 },
  use: { actionTimeout: 20_000 },
});
