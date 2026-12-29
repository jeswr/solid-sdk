// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, mount } from "../drive-ui-dom";

const { route, navigation } = vi.hoisted(() => {
  const route = { pathname: "/" };
  return { route, navigation: () => ({ usePathname: () => route.pathname }) };
});
vi.mock("next/navigation", navigation);
// Issues may resolve its own Next instance (its dev peers differ from the suite's). Mock the
// module that Issues' `next/navigation` specifier resolves to, deduplicated or not (sst-cg9i).
vi.doMock(
  createRequire(new URL("../../../issues/package.json", import.meta.url)).resolve(
    "next/navigation",
  ),
  navigation,
);

const { SuiteRedirect } = await import("../../../issues/src/components/suite-redirect");

afterEach(() => vi.unstubAllEnvs());

describe("Issues browser redirect before sign-in", () => {
  it.each([
    "1",
    "",
  ])("redirects the root forwarding only its tracker in export=%s", async (mode) => {
    vi.stubEnv("APP_STATIC_EXPORT", mode);
    vi.stubEnv("SUITE_ORIGIN", "https://suite.example/");
    vi.resetModules();
    const { default: config } = await import("../../../issues/next.config");
    vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", config.env?.NEXT_PUBLIC_SUITE_ORIGIN as string);
    route.pathname = "/";
    const search = "?tracker=https%3A%2F%2Fpod.example%2Ftracker.ttl%23this&view=board";
    const replace = vi.fn();
    vi.stubGlobal("location", { search, hash: "", replace });
    const app = vi.fn(() => h("p", null, "Local app"));
    const { host } = await mount(h(SuiteRedirect, null, h(app)));
    expect(replace).toHaveBeenCalledWith(
      "https://suite.example/tasks/issues?tracker=https%3A%2F%2Fpod.example%2Ftracker.ttl%23this",
    );
    expect(app).not.toHaveBeenCalled();
    expect(host.textContent).toBe("");
  });
  it.each([
    "?code=abc&state=xyz&tracker=https%3A%2F%2Fpod.example%2Ft.ttl",
    "?error=access_denied",
    "?iss=https%3A%2F%2Fop.example",
  ])("keeps an OIDC callback %s local and forwards nothing", async (search) => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", "https://suite.example");
    route.pathname = "/";
    const replace = vi.fn();
    vi.stubGlobal("location", { search, hash: "", replace });
    const { host } = await mount(h(SuiteRedirect, null, "Local app"));
    expect(host.textContent).toBe("Local app");
    expect(replace).not.toHaveBeenCalled();
  });
  it.each(["1", ""])("renders locally with no configured suite in export=%s", async (mode) => {
    vi.stubEnv("APP_STATIC_EXPORT", mode);
    vi.stubEnv("SUITE_ORIGIN", "");
    vi.resetModules();
    const { default: config } = await import("../../../issues/next.config");
    expect(config.env?.NEXT_PUBLIC_SUITE_ORIGIN).toBe("");
    vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", "");
    const replace = vi.fn();
    route.pathname = "/";
    vi.stubGlobal("location", { search: "", hash: "", replace });
    const { host } = await mount(h(SuiteRedirect, null, "Local app"));
    expect(host.textContent).toBe("Local app");
    expect(replace).not.toHaveBeenCalled();
  });
  it.each([
    "/clientid.jsonld",
    "/callback.html",
    "/auth/callback.html",
    "/_next/static/chunk.js",
  ])("does not forward %s", async (pathname) => {
    route.pathname = pathname;
    vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", "https://suite.example");
    const replace = vi.fn();
    vi.stubGlobal("location", { search: "", hash: "", replace });
    const { host } = await mount(h(SuiteRedirect, null, "Local asset"));
    expect(host.textContent).toBe("Local asset");
    expect(replace).not.toHaveBeenCalled();
  });
});
