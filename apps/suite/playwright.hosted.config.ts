// AUTHORED-BY Claude Opus 5.6
// The journeys that need no new account, against a hosted service (e2e/live/hosted.ts):
//   pnpm test:e2e:hosted
// The suite under test must be on the public web, because the service reads its client ID
// document. The run is one person at a time, creates no accounts and deletes what it made.
//   SUITE_HOST_ISSUER, SUITE_HOST_NAME   the identity provider, and its button on /signin
//   SUITE_HOST_OWNER_*, SUITE_HOST_GUEST_*   NAME, USERNAME, PASSWORD, WEBID, STORAGE and the
//     CLIENT_ID and CLIENT_SECRET that delete what the run made, for two throwaway accounts
//   SUITE_HOST_SUITE   the deployment to test, by default https://solid-suite.vercel.app
import { defineConfig } from "@playwright/test";
import { HOST } from "./e2e/live/hosted";
import { SUITE_ORIGIN } from "./e2e/live/origins";
import live from "./playwright.live.config";

if (!HOST) throw new Error("SUITE_HOST_ISSUER is not set");
// A rehearsal against the live harness's own servers (node e2e/live/stack.mjs).
const rehearsal = HOST.suite === SUITE_ORIGIN;

// The servers are not ours to start.
const { webServer: _, ...journeys } = live;

// The local stack's proxy leads to its own servers only.
const { proxy: _proxy, ...launch } = live.use?.launchOptions ?? {};
export default defineConfig({
  ...journeys,
  testMatch: ["apps.spec.ts", "journeys.spec.ts"],
  // Signing up would create an account.
  grepInvert: /^.*sign up, first run/,
  workers: 1,
  timeout: 180_000,
  reporter: "list",
  use: {
    ...live.use,
    baseURL: HOST.suite,
    ignoreHTTPSErrors: rehearsal,
    ...(!rehearsal && {
      launchOptions: { ...launch, args: [] },
    }),
    // Real accounts: keep no picture or trace of them.
    screenshot: "off",
    trace: "off",
    video: "off",
  },
});
