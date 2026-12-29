// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    pool: "forks",
    maxWorkers: 2,
  },
});
