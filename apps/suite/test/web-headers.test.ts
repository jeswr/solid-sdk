// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("the web build sends framing, plugin, type and referrer rules with every page", async () => {
  const { default: config } = await import("../next.config");
  const rules = (await config.headers?.()) ?? [];
  expect(rules.map((rule) => rule.source)).toEqual(["/:path*"]);
  const sent = new Map(rules[0]?.headers.map(({ key, value }) => [key, value]));
  const policy = sent.get("Content-Security-Policy")?.split("; ");
  expect(policy).toEqual(
    expect.arrayContaining([
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      // The least that pages without a policy of their own have.
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      "script-src-attr 'none'",
    ]),
  );
  expect(sent.get("X-Frame-Options")).toBe("DENY");
  expect(sent.get("X-Content-Type-Options")).toBe("nosniff");
  expect(sent.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  // The sign-in and connector popups report back through window.opener.
  expect(sent.has("Cross-Origin-Opener-Policy")).toBe(false);
});

it("next dev, which evaluates its modules, sends no script rule", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.resetModules();
  const { WEB_HEADERS } = await import("../next.config");
  expect(WEB_HEADERS[0]?.value).toBe("frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
});

it("the native export, which cannot send headers, declares none", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  vi.resetModules();
  const { default: config } = await import("../next.config");
  expect(config.headers).toBeUndefined();
});
