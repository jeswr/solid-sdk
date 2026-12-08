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
        // Ratchet for the whole package (the adapters hold the remaining gap). Measured 95.04%
        // when set; 94.5 leaves a little room for adapter work landing from parallel branches.
        // Raise it as adapter branches are covered, never lower it.
        branches: 94.5,
      },
    },
  },
});
