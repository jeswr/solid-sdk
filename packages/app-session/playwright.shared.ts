// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

const port = 3000;
const issuer = `http://localhost:${port}/`;

export const developmentConfig = {
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: "list" as const,
  metadata: { issuer },
  // Traces can contain the full OIDC exchange.
  use: { baseURL: "http://localhost:5173", trace: "off" as const },
  webServer: [
    {
      command: `node ../../../packages/app-session/test/standalone/css.mjs ${port}`,
      url: `${issuer}.account/`,
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: "SIGTERM" as const, timeout: 10_000 },
    },
    {
      command: "pnpm run dev --port 5173 --strictPort",
      env: { NODE_ENV: "development", APP_ORIGIN: "http://localhost:5173", CLIENT_BASE_PATH: "/" },
      url: "http://localhost:5173",
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
};
