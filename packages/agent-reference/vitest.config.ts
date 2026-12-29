// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { configDefaults, defineConfig } from "vitest/config";
import { SUITES } from "./scripts/test-shards.mjs";
import { DurationSequencer } from "./vitest.sequencer.js";

export default defineConfig({
  test: {
    include: SUITES.main.include,
    exclude: [...configDefaults.exclude, ...SUITES.main.exclude],
    environment: "node",
    maxWorkers: 2,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // CI shards this suite across runners; balance the shards by measured durations.
    sequence: { sequencer: DurationSequencer },
    globalSetup: ["./vitest.shard-setup.ts"],
  },
});
