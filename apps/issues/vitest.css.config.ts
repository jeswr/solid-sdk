// AUTHORED-BY Claude Opus 5.5
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Opt-in live-server suite: run through `pnpm run test:css`, which starts a local in-memory
// Community Solid Server and sets ISSUES_CSS_URL. Never pointed at a deployed server.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    include: ["test-css/**/*.css.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
