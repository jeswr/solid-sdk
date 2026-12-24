// AUTHORED-BY Claude Opus 5.6
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

let pathname = "/agent/approvals";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => pathname,
}));
vi.mock("next/link", () => ({ default: "a" }));

import { FIRST_CHECK_IN_MS, StartGate } from "../src/apps/agent/components/start-page";
import { OfflineBanner, useDaemonStatus } from "../src/apps/agent/components/status-pill";
import { AgentWorkspaceProvider, STATUS_REFRESH_MS } from "../src/apps/agent/lib/hooks";
import { AGENT, metadataNode, PROV, RDF } from "../src/apps/agent/lib/paths";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const NOW = Date.parse("2026-11-01T12:00:00Z");
const HEARTBEAT = `${DEMO_ROOT}agent/control/heartbeat.ttl`;
beforeEach(() => {
  pathname = "/agent/approvals";
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function fixture({ history = false } = {}) {
  // Requests and permissions are proof of an agent, so someone who never had one has neither.
  const seed = (await buildDemoSeed(NOW)).filter(
    ({ path }) => history || !/^agent\/(?:proposals|mandates)\//.test(path),
  );
  const pod = createDemoPod({ root: DEMO_ROOT, seed });
  await pod.fetch(HEARTBEAT, { method: "DELETE" });
  const listeners = new Set<(url: string) => void>();
  // A person's own storage, so no demo agent checks in on its own.
  const session: PodSession = {
    mode: "solid",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    subscribe: (listener: (url: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: vi.fn(),
  } as unknown as PodSession;
  return {
    pod,
    emit: (url: string) => {
      for (const listener of listeners) listener(url);
    },
    async checkIn(at = Date.now()) {
      const store = new Store();
      const node = metadataNode(store, HEARTBEAT);
      node.setIri(`${RDF}type`, `${AGENT}Heartbeat`);
      node.setText(`${PROV}generatedAtTime`, new Date(at).toISOString());
      await pod.fetch(HEARTBEAT, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serialize([...store], { format: "text/turtle" }),
      });
    },
    tree: (children: ReturnType<typeof h>) =>
      h(AgentWorkspaceProvider, { session, children, fallback: () => null }),
  };
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!condition() && performance.now() < deadline)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  expect(condition()).toBe(true);
}
const gate = () => h(StartGate, { children: h("p", null, "The screen itself") });
const text = (host: HTMLElement) => host.textContent ?? "";

it("explains the agent until one checks in, then moves on by itself", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  const f = await fixture();
  const view = await mount(f.tree(gate()));
  await until(() => text(view.host).includes("Meet your agent"));
  expect(text(view.host)).not.toContain("The screen itself");
  expect([...view.host.querySelectorAll(".agent-command code")].map((c) => c.textContent)).toEqual([
    "awp setup",
    DEMO_WEBID,
    "awp run",
  ]);
  await f.checkIn();
  await act(() => vi.advanceTimersByTime(FIRST_CHECK_IN_MS));
  await until(() => text(view.host).includes("The screen itself"));
  expect(text(view.host)).toContain("Your agent is here");
  expect(text(view.host)).not.toContain("Meet your agent");
  await view.unmount();
});

it("shows the screens to someone whose agent has been here, though its check-in is missing", async () => {
  const f = await fixture({ history: true });
  const view = await mount(f.tree(gate()));
  await until(() => text(view.host).includes("The screen itself"));
  expect(text(view.host)).toBe("The screen itself");
  await view.unmount();
});

it("never rebuilds the screen in use when the check-in is read again", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  const f = await fixture();
  await f.checkIn();
  const view = await mount(f.tree(h(StartGate, { children: h("input") })));
  await until(() => Boolean(view.host.querySelector("input")));
  const field = view.host.querySelector("input");
  await act(() => f.emit(DEMO_ROOT));
  await until(() => !view.host.textContent?.includes("Finding"));
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(view.host.querySelector("input")).toBe(field);
  await view.unmount();
});

it("keeps the screen in use when a check-in that was there goes missing", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  const f = await fixture();
  await f.checkIn();
  function Probe() {
    return h("i", null, useDaemonStatus().neverSeen ? "gone" : "here");
  }
  const view = await mount(f.tree(h("div", null, gate(), h(Probe))));
  await until(() => text(view.host) === "The screen itselfhere");
  await act(async () => {
    await f.pod.fetch(HEARTBEAT, { method: "DELETE" });
    await vi.advanceTimersByTimeAsync(STATUS_REFRESH_MS);
  });
  await until(() => text(view.host).endsWith("gone"));
  expect(text(view.host)).toBe("The screen itselfgone");
  await view.unmount();
});

it("lets someone look around first, for this visit", async () => {
  const f = await fixture();
  const view = await mount(f.tree(gate()));
  await until(() => text(view.host).includes("Meet your agent"));
  const skip = [...view.host.querySelectorAll("button")].find(
    (b) => b.textContent === "Look around first",
  );
  await click(skip as HTMLButtonElement);
  expect(text(view.host)).toBe("The screen itself");
  await view.unmount();
  const again = await mount(f.tree(gate()));
  await until(() => text(again.host).includes("The screen itself"));
  expect(text(again.host)).not.toContain("Meet your agent");
  await again.unmount();
});

it("never stands in front of Settings, where approvals and stopping live", async () => {
  pathname = "/agent/settings";
  const f = await fixture();
  const view = await mount(f.tree(gate()));
  await until(() => text(view.host).includes("The screen itself"));
  await view.unmount();
});

it("shows the screens rather than the welcome when the check-in can't be read", async () => {
  const f = await fixture();
  await f.pod.fetch(HEARTBEAT, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<> a <urn:something-else>.",
  });
  const view = await mount(f.tree(gate()));
  await until(() => text(view.host).includes("The screen itself"));
  expect(text(view.host)).not.toContain("Meet your agent");
  await view.unmount();
});

it("offers the same help when an agent that has worked goes quiet", async () => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  const f = await fixture();
  await f.checkIn(Date.now() - 3 * 3_600_000);
  function Probe() {
    return h(OfflineBanner, { status: useDaemonStatus() });
  }
  const view = await mount(f.tree(h(Probe)));
  await until(() => text(view.host).includes("Your agent isn't running."));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await until(() => Boolean(document.querySelector('[role="dialog"]')));
  expect(
    [...document.querySelectorAll('[role="dialog"] .agent-command code')].map((c) => c.textContent),
  ).toEqual(["awp run", "awp doctor"]);
  await view.unmount();
});
