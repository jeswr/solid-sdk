// AUTHORED-BY Claude Opus 5.5
// Set up the DOM before Radix chooses its browser layout effects.
import "./drive-ui-dom";

import { beforeEach, expect, it, vi } from "vitest";
import { KnowledgeView } from "../src/apps/health/components/knowledge-view";
import { act, deferred, h, mount } from "./drive-ui-dom";

const session = vi.hoisted(() => ({
  mode: "demo",
  webId: "https://example.org/people/robin#me",
}));
const gate = vi.hoisted(() => ({ wait: Promise.resolve() }));
vi.mock("../src/apps/health/state/health-context", () => ({ useHealth: () => ({ session }) }));
vi.mock("../src/apps/health/lib/knowledge/demo", async (original) => {
  const real = await original<typeof import("../src/apps/health/lib/knowledge/demo")>();
  return {
    ...real,
    createKnowledgeDemo: async () => {
      await gate.wait;
      return real.createKnowledgeDemo();
    },
  };
});
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia.bind(window));
  vi.stubGlobal("history", window.history);
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  window.history.replaceState(null, "", "/health/knowledge");
});

const opening = (host: Element) =>
  host.querySelector('[aria-label="Opening assistant knowledge"]') !== null ||
  host.textContent?.includes("Opening assistant knowledge");

// The real fictional sample is built once per test; it is slow under a full coverage run.
const SLOW = 120_000;

it(
  "K-B and K13: a refused file does not strand the sample load, and the header names the sample",
  async () => {
    const sample = deferred<void>();
    gate.wait = sample.promise;
    const view = await mount(h(KnowledgeView));
    expect(opening(view.host)).toBe(true);
    const file = new File(["fictional"], "huge.trig", { type: "application/trig" });
    Object.defineProperty(file, "size", { value: 17 * 1024 * 1024 });
    const input = document.getElementById("hlt-knowledge-file") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("larger than 16 MiB");
    await act(async () => sample.resolve());
    // K-B: the refusal ran during the load, which still finishes.
    await vi.waitFor(
      async () => {
        await act(async () => {});
        expect(opening(view.host)).toBe(false);
      },
      { timeout: SLOW, interval: 100 },
    );
    // K13: the page claims no more for the sample than that changes to it don't last.
    const header = view.host.querySelector(".hlt-page-header")?.textContent ?? "";
    expect(header).toContain("Assistant knowledge");
    expect(header).toContain("Changes last for this visit.");
    expect(header).not.toMatch(/fictional|sample/i);
    expect(header).not.toContain("Private to you");
  },
  SLOW + 10_000,
);
