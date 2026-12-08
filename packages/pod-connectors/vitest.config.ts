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
        // DESIGN.md §3: 100% branches for core/ (OAuth included), node/ and the vaults.
        "src/core/**": { branches: 100 },
        "src/node/**": { branches: 100 },
        "src/vault*.ts": { branches: 100 },
        // Ratchet for the whole package (the adapters hold the remaining gap): raise it as
        // adapter branches are covered, never lower it.
        branches: 95,
      },
    },
  },
});
