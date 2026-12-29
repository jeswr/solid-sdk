// AUTHORED-BY Claude Opus 5.5
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,mjs}"],
    environment: "node",
    // The host tests run the full reference engine (several signed agents per flow). In CI
    // they share the runner with the whole engine suite: the slowest took 98 s on one gate run
    // and over 120 s on a runner about 1.5 times slower across every app, so allow 300 s.
    testTimeout: 300_000,
    coverage: {
      provider: "v8",
      include: ["src/engine/**/*.ts"],
      thresholds: { lines: 90, branches: 80, functions: 90, statements: 90 },
    },
  },
});
