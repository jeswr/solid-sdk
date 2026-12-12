// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const baseURL = "https://127.0.0.1:4173";
const issuer = "https://127.0.0.1:3443/";

export default defineConfig({
  testDir: ".",
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  metadata: { issuer },
  // Only this disposable, loopback-only project trusts the ephemeral fixture.
  use: { ...devices["Desktop Chrome"], baseURL, ignoreHTTPSErrors: true, trace: "off" },
  webServer: {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    command: "node tests/https/server.mjs",
    env: {
      NODE_ENV: "production",
      APP_ORIGIN: baseURL,
      CLIENT_BASE_PATH: "/",
      CSS_PORT: new URL(issuer).port,
    },
    url: `${baseURL}/fixture-status`,
    ignoreHTTPSErrors: true,
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGINT", timeout: 10_000 },
  },
});
