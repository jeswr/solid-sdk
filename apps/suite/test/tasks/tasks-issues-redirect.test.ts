// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { companionApps } from "../../src/welcome/apps";

/** next.config reads the environment when it loads, so import it after stubbing. */
async function loadConfig(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.resetModules();
  return (await import("../../../issues/next.config")).default;
}

afterEach(() => vi.unstubAllEnvs());
describe("standalone Issues entry point", () => {
  it("bakes the suite origin into static exports without server redirects", async () => {
    vi.stubEnv("APP_STATIC_EXPORT", "1");
    vi.stubEnv("SUITE_ORIGIN", "https://suite.example/");
    vi.resetModules();
    const { default: exported } = await import("../../../issues/next.config");
    expect(exported.output).toBe("export");
    expect(exported.env?.NEXT_PUBLIC_SUITE_ORIGIN).toBe("https://suite.example");
    expect(exported.redirects).toBeUndefined();
  });
  it("bakes no suite origin when SUITE_ORIGIN is unset", async () => {
    const config = await loadConfig({ APP_STATIC_EXPORT: "", SUITE_ORIGIN: "" });
    expect(config.output).toBeUndefined();
    expect(config.env?.NEXT_PUBLIC_SUITE_ORIGIN).toBe("");
  });
  it.each([
    "",
    "1",
  ])("never redirects on the server with a suite origin in export=%s: the browser redirect forwards only the tracker and hash (sst-qff9)", async (exported) => {
    const config = await loadConfig({
      APP_STATIC_EXPORT: exported,
      SUITE_ORIGIN: "https://suite.example/",
    });
    // The suite origin is set, so a server redirect, if any, would apply.
    expect(config.env?.NEXT_PUBLIC_SUITE_ORIGIN).toBe("https://suite.example");
    expect(config.redirects).toBeUndefined();
    const tracker = "https://pod.example/issue-tracker/tracker.ttl#this";
    for (const url of [
      `https://issues.example/?tracker=${encodeURIComponent(tracker)}&view=board`,
      "https://issues.example/?code=a&state=b",
      "https://issues.example/?error=access_denied",
      "https://issues.example/?iss=https%3A%2F%2Fop.example",
      "https://issues.example/clientid.jsonld",
      "https://issues.example/callback.html",
    ]) {
      const response = await unstable_getResponseFromNextConfig({ url, nextConfig: config });
      expect(getRedirectUrl(response)).toBeNull();
    }
  });
  it("links the welcome entry to Issues inside Tasks", () => {
    expect(companionApps.find((app) => app.id === "issues")?.href).toBe("/tasks/issues");
  });
});
