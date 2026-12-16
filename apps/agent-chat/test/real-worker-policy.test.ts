// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { verifyWorkerPolicy } from "../src/engine/worker/real-csp.js";

const pod = "https://pod.example";
const issuer = "https://issuer.example";
const app = "https://errand.example";
const proxy = "https://model.example";

beforeEach(() => {
  vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", app);
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", `${proxy}/api/model`);
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", undefined);
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", undefined);
});

afterEach(() => vi.unstubAllEnvs());

function violation(events: EventTarget, url: string, disposition = "enforce") {
  events.dispatchEvent(
    Object.assign(new Event("securitypolicyviolation"), {
      blockedURI: new URL(url).origin,
      disposition,
      effectiveDirective: "connect-src",
    }),
  );
}

it.each([
  { pins: [], expected: [app, proxy] },
  { pins: [pod], expected: [app, proxy, pod] },
  { pins: [undefined, issuer], expected: [app, proxy, issuer] },
  { pins: [pod, issuer], expected: [app, proxy, pod, issuer] },
  { pins: [pod, pod], expected: [app, proxy, pod] },
])("probes exactly the blocked origins with optional pins $pins", async ({ pins, expected }) => {
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pins[0]);
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", pins[1]);
  const events = new EventTarget();
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    violation(events, String(url));
    throw new TypeError("Failed to fetch");
  });
  await expect(verifyWorkerPolicy(events, fetch)).resolves.toBeUndefined();
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(
    expected.map((origin) => `${origin}/.well-known/errand-worker-csp-probe`),
  );
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    credentials: "omit",
    mode: "no-cors",
    redirect: "error",
  });
});

it.each([app, proxy, pod, issuer])("refuses startup if %s is reachable", async (reachable) => {
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pod);
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", issuer);
  const events = new EventTarget();
  const fetch: typeof globalThis.fetch = async (url) => {
    if (new URL(String(url)).origin === reachable) return new Response(null, { status: 404 });
    violation(events, String(url));
    throw new TypeError("Failed to fetch");
  };
  await expect(verifyWorkerPolicy(events, fetch, 10)).rejects.toThrow(/Content Security Policy/);
});

it.each([
  "offline",
  "report-only",
] as const)("refuses startup when the proxy probe is %s", async (behavior) => {
  const events = new EventTarget();
  const fetch: typeof globalThis.fetch = async (url) => {
    const origin = new URL(String(url)).origin;
    if (origin === app) violation(events, app);
    else if (behavior === "report-only") violation(events, proxy, "report");
    throw new TypeError("Failed to fetch");
  };
  await expect(verifyWorkerPolicy(events, fetch, 10)).rejects.toThrow(/Content Security Policy/);
});
