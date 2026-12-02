// AUTHORED-BY Codex GPT-6.2 Sol
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Real signing and ledger round trips take ~7 s locally and exceeded 30 s on loaded gate runners.
  test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 },
});
