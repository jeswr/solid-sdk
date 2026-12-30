// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  ["local", {}, true],
  ["nightly", { GITHUB_EVENT_NAME: "schedule" }, true],
  ["manual", { GITHUB_EVENT_NAME: "workflow_dispatch" }, true],
  ["pull request", { GITHUB_EVENT_NAME: "pull_request" }, false],
  ["Firefox", { SUITE_LIVE_BROWSER: "firefox" }, false],
  ["WebKit", { SUITE_LIVE_BROWSER: "webkit" }, false],
  ["phone", { SUITE_E2E_PHONE: "1" }, false],
  ["subdomains", { SUITE_CSS_PODS: "subdomain" }, false],
  ["CSS 8", { SUITE_CSS_VERSION: "8" }, false],
  ["ACP", { SUITE_CSS_ACCESS: "acp" }, false],
] as const)("selects SolidOS for the right live jobs (%s)", async (_, env, included) => {
  for (const key of [
    "GITHUB_EVENT_NAME",
    "SUITE_LIVE_BROWSER",
    "SUITE_E2E_PHONE",
    "SUITE_CSS_PODS",
    "SUITE_CSS_VERSION",
    "SUITE_CSS_ACCESS",
  ])
    vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { default: config } = await import("../playwright.live.config");
  expect(config.testIgnore).toEqual([
    process.env.SUITE_CSS_ACCESS === "acp" ? "**/privacy.spec.ts" : "**/chat-access.spec.ts",
    ...(included ? [] : ["**/solidos.spec.ts"]),
  ]);
});
