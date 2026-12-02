// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { defineConfig } from "vitest/config";
import { DurationSequencer } from "./vitest.sequencer.js";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    maxWorkers: 2,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // CI shards this suite across runners; balance the shards by measured durations.
    sequence: { sequencer: DurationSequencer },
  },
});
