// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { defineConfig } from "vitest/config";
import { DurationSequencer } from "./vitest.sequencer.js";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Two workers locally. A CI shard (AGENT_REFERENCE_SHARD set) has a 4-vCPU, 16 GB
    // runner to itself, so it takes three.
    maxWorkers: process.env.AGENT_REFERENCE_SHARD ? 3 : 2,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // CI shards this suite across runners; balance the shards by measured durations.
    sequence: { sequencer: DurationSequencer },
  },
});
