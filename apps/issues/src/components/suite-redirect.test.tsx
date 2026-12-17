// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { rememberedTracker, SuiteRedirect } from "@/components/suite-redirect";

const SUITE = "https://suite.example";
const ALICE = "https://alice.example/issue-tracker/tracker.ttl";
const BOB = "https://bob.example/issues/tracker.ttl";

function stubLocation(search = "", hash = "") {
  const replace = vi.fn();
  vi.stubGlobal("location", { search, hash, replace });
  return replace;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", SUITE);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("SuiteRedirect (int10 581-F6)", () => {
  it("forwards the tracker the old app remembered, and the hash", () => {
    localStorage.setItem(
      "solid-issues:project:https://me.example/#me",
      JSON.stringify({ ownerWebId: "https://bob.example/#me", trackerUrl: BOB }),
    );
    const replace = stubLocation("", "#issue-4");
    render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).toHaveBeenCalledWith(
      `${SUITE}/tasks/issues?${new URLSearchParams({ tracker: BOB })}#issue-4`,
    );
  });

  it("drops a hash that is not a plain anchor (dec16 L5)", () => {
    const replace = stubLocation(`?${new URLSearchParams({ tracker: ALICE })}`, "#/issues?view=1");
    render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).toHaveBeenCalledWith(
      `${SUITE}/tasks/issues?${new URLSearchParams({ tracker: ALICE })}`,
    );
  });

  it("keeps a router-style fragment callback with this app (dec16 L5)", () => {
    const replace = stubLocation("", "#/cb?code=abc&state=x");
    const { container } = render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe("app");
  });

  it("prefers an explicit tracker parameter", () => {
    localStorage.setItem("solid-issues:project:x", JSON.stringify({ trackerUrl: BOB }));
    const replace = stubLocation(`?${new URLSearchParams({ tracker: ALICE })}`);
    render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).toHaveBeenCalledWith(
      `${SUITE}/tasks/issues?${new URLSearchParams({ tracker: ALICE })}`,
    );
  });

  it("keeps an OIDC callback with this app", () => {
    const replace = stubLocation("?code=1&state=2");
    const { container } = render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe("app");
  });

  it("keeps a fragment-mode OIDC callback with this app (sst-0dnv)", () => {
    const replace = stubLocation("", "#code=1&state=2");
    const { container } = render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe("app");
  });

  it("forwards only the tracker parameter (sst-qff9)", () => {
    const replace = stubLocation(`?${new URLSearchParams({ tracker: ALICE, view: "board" })}`);
    render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).toHaveBeenCalledWith(
      `${SUITE}/tasks/issues?${new URLSearchParams({ tracker: ALICE })}`,
    );
  });

  it("renders the app when no suite origin is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_ORIGIN", "");
    const replace = stubLocation();
    const { container } = render(<SuiteRedirect>app</SuiteRedirect>);
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe("app");
  });

  it("renders nothing on the server, where the callback check cannot run", async () => {
    const { renderToString } = await import("react-dom/server");
    expect(renderToString(<SuiteRedirect>app</SuiteRedirect>)).toBe("");
  });
});

describe("rememberedTracker", () => {
  const storage = (entries: Record<string, string>) => {
    const keys = Object.keys(entries);
    return {
      length: keys.length,
      key: (index: number) => keys[index] ?? null,
      getItem: (key: string) => entries[key] ?? null,
    };
  };
  it("returns the one tracker every remembered account agrees on", () => {
    const saved = JSON.stringify({ trackerUrl: ALICE });
    expect(rememberedTracker(storage({ "solid-issues:project:a": saved }))).toBe(ALICE);
    expect(
      rememberedTracker(
        storage({ "solid-issues:project:a": saved, "solid-issues:project:b": saved, other: "x" }),
      ),
    ).toBe(ALICE);
  });
  it("returns nothing when accounts disagree, or for unsafe or corrupt entries", () => {
    expect(
      rememberedTracker(
        storage({
          "solid-issues:project:a": JSON.stringify({ trackerUrl: ALICE }),
          "solid-issues:project:b": JSON.stringify({ trackerUrl: BOB }),
        }),
      ),
    ).toBeUndefined();
    expect(
      rememberedTracker(
        storage({ "solid-issues:project:a": JSON.stringify({ trackerUrl: "javascript:x" }) }),
      ),
    ).toBeUndefined();
    expect(rememberedTracker(storage({ "solid-issues:project:a": "{" }))).toBeUndefined();
    expect(rememberedTracker(storage({ "solid-issues:project:a": "null" }))).toBeUndefined();
    expect(rememberedTracker(storage({}))).toBeUndefined();
  });
});
