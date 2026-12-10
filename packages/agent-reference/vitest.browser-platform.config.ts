// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";
import { SUITES } from "./scripts/test-shards.mjs";
import { DurationSequencer } from "./vitest.sequencer.js";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^(?:\.\.\/)+platform\/index\.js$|^\.\/platform\/index\.js$/,
        replacement: fileURLToPath(new URL("./src/platform/browser.ts", import.meta.url)),
      },
      {
        find: "./direct-http-guarded-fetch.js",
        replacement: fileURLToPath(
          new URL("./src/bindings/direct-http-guarded-fetch.browser.ts", import.meta.url),
        ),
      },
    ],
  },
  test: {
    include: SUITES.browser.include,
    sequence: { sequencer: DurationSequencer },
    globalSetup: ["./vitest.shard-setup.ts"],
    environment: "node",
    testTimeout: 60_000,
  },
});
