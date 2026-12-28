import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Turbo runs every project's tests at once, so a busy machine needs more than
    // Vitest's default of 5 seconds.
    testTimeout: 30_000,
  },
});
