// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
