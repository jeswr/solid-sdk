// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: { NODE_ENV: "development" },
    execArgv: ["--experimental-eventsource"],
    include: ["integration/notification-delivery.test.ts"],
    fileParallelism: false,
    coverage: { enabled: false },
  },
});
