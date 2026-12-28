// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";

async function allowed(env: string, flag: string, hostname: string) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", env);
  vi.stubEnv("NEXT_PUBLIC_ISSUES_LOCAL_SERVERS", flag);
  vi.stubGlobal("location", { hostname });
  return (await import("./local-servers")).localServersAllowed();
}

describe("Solid servers on this computer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("are never used by a released build, wherever it is served from", async () => {
    expect(await allowed("production", "", "localhost")).toBe(false);
    expect(await allowed("production", "", "issues.example")).toBe(false);
  });
  it("are used in development and by the browser tests, from this computer only", async () => {
    expect(await allowed("development", "", "localhost")).toBe(true);
    expect(await allowed("production", "1", "localhost")).toBe(true);
    expect(await allowed("development", "", "issues.example")).toBe(false);
    expect(await allowed("production", "1", "issues.example")).toBe(false);
  });
});
