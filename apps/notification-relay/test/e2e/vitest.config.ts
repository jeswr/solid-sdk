// AUTHORED-BY Claude Fable 5.2
import { defineConfig } from "vitest/config";

/** Host stage of the push end-to-end test: a real CSS and the real relay over loopback HTTP. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/e2e/**/*.test.ts"],
    // One CSS per file, and the loopback CA trust is process-wide.
    pool: "forks",
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
