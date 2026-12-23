// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (coverage scope and thresholds)
import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    maxWorkers: 2,
    include: ["src/**/*.test.ts"],
    setupFiles: ["test/fixture-connectors.setup.ts"],
    // `pnpm test` runs with coverage, so these thresholds gate CI. Every source file counts,
    // loaded by a test or not; test helpers outside src/ do not.
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        // The connectors design spec (specs/connectors/DESIGN.md §3 in the suite planning
        // repository): 100% branches for core/ (OAuth included), node/ and the vaults.
        "src/core/**": { branches: 100 },
        "src/node/**": { branches: 100 },
        "src/vault*.ts": { branches: 100 },
        // Adapter families whose every branch is covered. Keep them there: a new branch in one
        // of these needs its test in the same change.
        "src/activity-files/**": { branches: 100 },
        "src/adapters/**": { branches: 100 },
        "src/amazon-orders/**": { branches: 100 },
        "src/apple-health/**": { branches: 100 },
        "src/chatgpt/**": { branches: 100 },
        "src/detect/**": { branches: 100 },
        "src/discord/**": { branches: 100 },
        "src/dropbox/**": { branches: 100 },
        "src/export-guides.ts": { branches: 100 },
        "src/facebook/**": { branches: 100 },
        "src/fitbit/**": { branches: 100 },
        "src/github/**": { branches: 100 },
        "src/gmail/**": { branches: 100 },
        "src/goodreads/**": { branches: 100 },
        "src/google-calendar/**": { branches: 100 },
        "src/google-contacts/**": { branches: 100 },
        "src/google-photos/**": { branches: 100 },
        "src/google-takeout/**": { branches: 100 },
        "src/instagram/**": { branches: 100 },
        "src/letterboxd/**": { branches: 100 },
        "src/linkedin/**": { branches: 100 },
        "src/netflix/**": { branches: 100 },
        "src/notion/**": { branches: 100 },
        "src/pinterest/**": { branches: 100 },
        "src/pod/**": { branches: 100 },
        "src/reddit/**": { branches: 100 },
        "src/registry.ts": { branches: 100 },
        "src/slack/**": { branches: 100 },
        "src/steam/**": { branches: 100 },
        "src/storygraph/**": { branches: 100 },
        "src/strava/**": { branches: 100 },
        "src/telegram/**": { branches: 100 },
        "src/tiktok/**": { branches: 100 },
        "src/twitch/**": { branches: 100 },
        "src/uber/**": { branches: 100 },
        "src/vesync/**": { branches: 100 },
        "src/whatsapp/**": { branches: 100 },
        "src/x-twitter/**": { branches: 100 },
        "src/youtube/**": { branches: 100 },
        // Ratchet for the whole package (the remaining adapters hold the gap). Last measured at
        // 99.83% (13398/13420). The 22 branches left are all in adapters outside `src/core`;
        // they are mostly fallbacks no input reaches (`?? ""` after a length check). Kept a little under the measured figure so unrelated work has headroom; raise it as branches are covered.
        branches: 99.7,
      },
    },
  },
});
