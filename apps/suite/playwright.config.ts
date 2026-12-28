// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { defineConfig } from "@playwright/test";
import { DEMO_PLAIN_KEY } from "./src/lib/demo-pod/constants";

// Each lane checkout sets its own SUITE_E2E_PORT so parallel runs never share a server.
const port = Number(process.env.SUITE_E2E_PORT ?? 3210);
// Local escape hatches; CI sets neither. SUITE_E2E_CHROMIUM names a pre-installed Chromium for
// machines whose browser cache has another revision than the pinned @playwright/test expects.
// SUITE_E2E_REUSE_SERVER=1 runs against a build already served on the port (`next start`).
const executablePath = process.env.SUITE_E2E_CHROMIUM;
const reuseExistingServer = process.env.SUITE_E2E_REUSE_SERVER === "1";
export default defineConfig({
  testDir: "./e2e",
  // Visual baselines, live-CSS scenarios and the phone app (playwright.phone.config.ts) have
  // their own configs.
  testIgnore: ["**/visual/**", "**/shell-css/**", "**/live/**", "**/phone/**"],
  outputDir: "../../artifacts/playwright/DS-01",
  fullyParallel: true,
  workers: Number(process.env.SUITE_E2E_WORKERS ?? 2),
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  timeout: process.env.CI ? 90_000 : 60_000,
  // A page of a busy machine can take longer than Playwright's five seconds.
  expect: { timeout: process.env.CI ? 20_000 : 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // Specs of single apps count what a list holds, so they open the demo without its story.
    // e2e/demo-story.spec.ts opens the demo that a visitor sees.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: `http://127.0.0.1:${port}`,
          localStorage: [{ name: DEMO_PLAIN_KEY, value: "1" }],
        },
      ],
    },
    browserName: "chromium",
    // Full Chromium in new headless mode, not the default chrome-headless-shell. The shell
    // registers no OnDeviceSpeechRecognition binder, so the browser kills the renderer as a
    // bad Mojo message when the Tasks composer probes SpeechRecognition.available() for
    // on-device dictation. Shipping Chrome binds it; testing the shell crashed every quick-add.
    channel: "chromium",
    contextOptions: { reducedMotion: "reduce" },
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
    trace: "retain-on-failure",
  },
  projects: [375, 768, 1280].flatMap((width) =>
    (["light", "dark"] as const).map((colorScheme) => ({
      name: `${width}-${colorScheme}`,
      use: { viewport: { width, height: 900 }, colorScheme },
    })),
  ),
  webServer: {
    // A production build is deterministic (no on-demand dev compiles timing out tests).
    command: `next build --webpack && node scripts/web-csp.mjs && next start --hostname 127.0.0.1 -p ${port}`,
    // SUITE_E2E=1 lets the server honour a SUITE_TEST_CAPS passed to this run (shell/lib/env.ts).
    env: {
      NEXT_PUBLIC_DEV_FIXTURES: "1",
      NEXT_PUBLIC_SUITE_MCP_URL: "https://mcp.example/mcp",
      SUITE_E2E: "1",
    },
    url: `http://127.0.0.1:${port}/dev/components`,
    reuseExistingServer,
    timeout: 300000,
  },
});
