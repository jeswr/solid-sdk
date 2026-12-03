// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { expect, it, vi } from "vitest";
import { verifyWorkerPolicy } from "../src/engine/worker/real-csp.js";

const pod = "https://pod.example";
const issuer = "https://issuer.example";

function violation(events: EventTarget, url: string, disposition = "enforce") {
  events.dispatchEvent(
    Object.assign(new Event("securitypolicyviolation"), {
      blockedURI: new URL(url).origin,
      disposition,
      effectiveDirective: "connect-src",
    }),
  );
}

it("requires enforced connect-src evidence for both the pod and the issuer", async () => {
  const events = new EventTarget();
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    violation(events, String(url));
    throw new TypeError("Failed to fetch");
  });
  await expect(verifyWorkerPolicy([pod, issuer], events, fetch)).resolves.toBeUndefined();
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).origin)).toEqual([pod, issuer]);
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    credentials: "omit",
    mode: "no-cors",
    redirect: "error",
  });
});

it.each([
  "reachable",
  "offline",
  "report-only",
] as const)("refuses startup with an %s issuer", async (behavior) => {
  const events = new EventTarget();
  const fetch: typeof globalThis.fetch = async (url) => {
    const origin = new URL(String(url)).origin;
    if (origin === pod) violation(events, pod);
    else if (behavior === "reachable") return new Response(null, { status: 404 });
    else if (behavior === "report-only") violation(events, issuer, "report");
    throw new TypeError("Failed to fetch");
  };
  await expect(verifyWorkerPolicy([pod, issuer], events, fetch, 10)).rejects.toThrow(
    /Content Security Policy/,
  );
});
