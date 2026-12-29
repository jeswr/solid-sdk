// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Explicit integration gate; run against a disposable, writable CSS root.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", include: ["test/tasks/css.integration.ts"] },
});
