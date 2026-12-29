// AUTHORED-BY Codex GPT-6.1-Sol
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // test/everyday.e2e.test.ts reads and writes through the suite apps' own libraries.
  resolve: { alias: { "@/": fileURLToPath(new URL("../suite/src/", import.meta.url)) } },
  test: {
    // Both integration files own the same fixed loopback CSS/MCP ports.
    fileParallelism: false,
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    hookTimeout: 120_000,
    testTimeout: 60_000,
  },
});
