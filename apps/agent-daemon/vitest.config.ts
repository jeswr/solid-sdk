// AUTHORED-BY Codex GPT-6.1-Sol
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "demos/**/*.test.ts"],
    // Daemon tests set up gates, keys and fsynced stores. A test that takes about 1s locally
    // took 5.1s on a loaded CI runner and hit the 5s default. AUTHORED-BY Claude Opus 5.5
    testTimeout: 30_000,
  },
});
