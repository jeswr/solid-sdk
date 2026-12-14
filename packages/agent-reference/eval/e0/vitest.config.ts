// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";
import { SUITES } from "../../scripts/test-shards.mjs";
import { DurationSequencer } from "../../vitest.sequencer.js";
export default defineConfig({
  test: {
    include: SUITES.e0.include,
    environment: "node",
    maxWorkers: 2,
    sequence: { sequencer: DurationSequencer },
    globalSetup: [fileURLToPath(new URL("../../vitest.shard-setup.ts", import.meta.url))],
  },
});
