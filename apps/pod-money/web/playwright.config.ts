// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { defineConfig, devices } from "@playwright/test";
import { developmentConfig } from "../../../packages/app-session/playwright.shared";

export default defineConfig({
  ...developmentConfig,
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
});
