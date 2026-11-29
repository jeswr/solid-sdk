// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^(?:\.\.\/)+platform\/index\.js$|^\.\/platform\/index\.js$/,
        replacement: fileURLToPath(new URL("./src/platform/browser.ts", import.meta.url)),
      },
    ],
  },
  test: {
    include: ["test/platform/scenarios.browser.test.ts"],
    environment: "node",
    testTimeout: 60_000,
  },
});
