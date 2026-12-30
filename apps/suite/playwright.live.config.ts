// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// The suite's production build against a real Solid server, over HTTPS (e2e/live/stack.mjs):
//   pnpm build:live && pnpm test:e2e:live
// SUITE_LIVE_BROWSER=firefox or webkit runs them in that browser.
// SUITE_LIVE_REUSE=1 uses a stack already running (node e2e/live/stack.mjs), to iterate on a test.
import { defineConfig } from "@playwright/test";
import {
  BROWSER_ARGS,
  LIVE_BROWSER,
  LIVE_PORT,
  PROXY_PORT,
  SUITE_ORIGIN,
} from "./e2e/live/origins";
import base from "./playwright.config";

const ACP = /^acp/.test(process.env.SUITE_CSS_ACCESS ?? "");
// Run SolidOS once across the three default nightly shards. Pull requests that touch this
// harness also run those shards. SolidOS writes WAC rules and these journeys use path pods.
const solidOS =
  process.env.GITHUB_EVENT_NAME !== "pull_request" &&
  LIVE_BROWSER === "chromium" &&
  process.env.SUITE_E2E_PHONE !== "1" &&
  process.env.SUITE_CSS_PODS !== "subdomain" &&
  process.env.SUITE_CSS_VERSION !== "8" &&
  !ACP;

export default defineConfig({
  ...base,
  testDir: "./e2e/live",
  testIgnore: [
    // Each writes the access rules that only one kind of server reads.
    ACP ? "**/privacy.spec.ts" : "**/chat-access.spec.ts",
    ...(solidOS ? [] : ["**/solidos.spec.ts"]),
  ],
  outputDir: "../../artifacts/playwright/live",
  // Each worker is a different person with their own pod, so files never share data.
  // Many journeys are of two people, so a third worker means up to six pages, the pod server and
  // the app on one machine: another journey ran out of time in each run, and a deletion in Drive
  // took 40 seconds instead of 13.
  workers: 2,
  timeout: 90_000,
  expect: { ...base.expect, timeout: 20_000 },
  projects: [{ name: "desktop", use: { viewport: { width: 1280, height: 900 } } }],
  use: {
    ...base.use,
    actionTimeout: 20_000,
    screenshot: "only-on-failure",
    baseURL: SUITE_ORIGIN,
    ignoreHTTPSErrors: true,
    ...(LIVE_BROWSER === "chromium"
      ? { launchOptions: { ...base.use?.launchOptions, args: BROWSER_ARGS } }
      : {
          browserName: LIVE_BROWSER,
          // `chromium` names a build of Chromium only.
          channel: undefined,
          launchOptions: { proxy: { server: `http://127.0.0.1:${PROXY_PORT}` } },
        }),
  },
  webServer: {
    command: "node e2e/live/stack.mjs",
    url: `https://127.0.0.1:${LIVE_PORT}/ready`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: process.env.SUITE_LIVE_REUSE === "1",
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 20_000 },
  },
});
