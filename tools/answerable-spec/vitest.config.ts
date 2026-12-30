// AUTHORED-BY Claude Opus 5.6
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/recorded-traces.ts"],
    testTimeout: 60_000,
  },
});
