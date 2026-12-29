// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusPill, useDaemonStatus } from "../src/apps/agent/components/status-pill";
import { AgentReadError, createAgentClient } from "../src/apps/agent/lib/client";
import {
  DEMO_FIRST_PASS_MS,
  DEMO_HEARTBEAT_MS,
  DEMO_REPLY_MS,
  DEMO_RETRY_MS,
  isDemoAgentSession,
  startDemoAgent,
} from "../src/apps/agent/lib/demo-agent";
import { AgentWorkspaceProvider } from "../src/apps/agent/lib/hooks";
import { readHeartbeat } from "../src/apps/agent/lib/readers";
import { DEMO_PLAIN_KEY } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, deferred, h, mount } from "./drive-ui-dom";

vi.mock("../src/apps/agent/components/approval-key-setup-sheet", () => ({
  useApprovalDevice: () => ({ requireKey: vi.fn() }),
}));

const NOW = Date.parse("2026-11-01T12:00:00Z");
// Nothing here may start the demo agent's real work: each test passes its own.
vi.mock("../src/apps/agent/lib/demo-runtime", () => ({
  createDemoRuntime: vi.fn(() => ({ pass: runtime.pass })),
}));
const runtime = vi.hoisted(() => ({ pass: vi.fn(async () => {}) }));
vi.mock("../src/apps/agent/lib/demo-sources", () => ({ demoSources: {} }));
afterEach(() => {
  runtime.pass.mockReset().mockResolvedValue(undefined);
  vi.unstubAllEnvs();
  Reflect.deleteProperty(navigator, "locks");
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function until(condition: () => boolean) {
  for (let i = 0; i < 300; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
    if (condition()) return;
  }
  expect(condition()).toBe(true);
}
async function fixture() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW - 600_000) });
  const io = vi.fn(pod.fetch);
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Alice",
    fetch: io,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const client = createAgentClient({
    fetch: io,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  return { pod, session, client, io };
}
const writes = (io: ReturnType<typeof vi.fn<typeof fetch>>) =>
  io.mock.calls.filter(([, init]) => init?.method === "PUT");

it("refreshes a stale demo heartbeat through the workspace and stops on session switch/unmount", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  const f = await fixture();
  let status: ReturnType<typeof useDaemonStatus> | undefined;
  function Probe() {
    status = useDaemonStatus();
    return h(StatusPill, { status });
  }
  const tree = (session: PodSession) =>
    h(AgentWorkspaceProvider, { session, children: h(Probe), fallback: () => null });
  const view = await mount(tree(f.session));
  await until(() => Boolean(view.host.textContent?.includes("Running")));
  expect(status?.demo).toBe(true);
  expect(view.host.querySelector('button[aria-label="Agent status: Running"]')).not.toBeNull();
  for (let tick = 0; tick < 4; tick++) {
    await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS));
    await until(() => writes(f.io).length === tick + 2);
    await until(() => status?.lastSeen === new Date(Date.now()).toISOString());
    expect(status?.state).toBe("running");
  }
  const realIo = vi.fn(f.pod.fetch);
  const real: PodSession = { ...f.session, mode: "solid", fetch: realIo, publicFetch: realIo };
  await view.render(tree(real));
  await until(() => Boolean(view.host.textContent?.includes("Running")));
  expect(status?.demo).toBe(false);
  const before = writes(f.io).length;
  await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS * 3));
  expect(writes(realIo)).toHaveLength(0);
  expect(writes(f.io)).toHaveLength(before);
  expect(new Set(writes(f.io).map(([url]) => url))).toEqual(new Set([f.client.paths.heartbeat]));
  expect(view.host.textContent).toContain("Offline");
  await view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("does no I/O for real sessions, mismatched demo identities, pods or workspaces", async () => {
  const f = await fixture();
  for (const session of [
    { ...f.session, mode: "solid", publicFetch: f.io },
    { ...f.session, mode: "extension", publicFetch: f.io, disconnect: async () => {} },
    { ...f.session, storageUrl: "https://real.example/" },
    { ...f.session, webId: "https://real.example/profile#me" },
  ] as PodSession[]) {
    expect(isDemoAgentSession(session)).toBe(false);
    startDemoAgent(session, f.client)();
  }
  startDemoAgent(f.session, { ...f.client, workspace: "https://real.example/agent/" })();
  expect(f.io).not.toHaveBeenCalled();
});

it("recreates missing heartbeats, uses conditional writes, and retries failed reads/writes", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  const f = await fixture();
  const graph = vi.spyOn(f.client, "graph");
  graph.mockRejectedValueOnce(new AgentReadError(404));
  const create = vi.spyOn(f.client, "create").mockResolvedValueOnce(null);
  const stop = startDemoAgent(f.session, f.client);
  await until(() => create.mock.calls.length === 1);
  expect(create.mock.calls[0]?.[0]).toBe(f.client.paths.heartbeat);
  const replace = vi.spyOn(f.client, "replace");
  await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS));
  await until(() => replace.mock.calls.length === 1);
  expect(replace.mock.calls[0]?.[2]).toBeTruthy();
  const doc = await f.client.graph(f.client.paths.heartbeat);
  for (const error of [new Error("offline"), new AgentReadError(403)]) {
    graph.mockRejectedValueOnce(error);
    await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS));
    await until(() => graph.mock.results.at(-1)?.type === "return");
  }
  graph.mockResolvedValueOnce({ ...doc, etag: null });
  await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS));
  await until(() => graph.mock.results.at(-1)?.type === "return");
  expect(replace).toHaveBeenCalledTimes(1);
  graph.mockRejectedValueOnce(new AgentReadError(410));
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  await until(() => create.mock.calls.length === 2);
  // The real create conflicts with the existing heartbeat; the next refresh still succeeds.
  await act(() => vi.advanceTimersByTime(DEMO_HEARTBEAT_MS));
  await until(() => replace.mock.calls.length === 2);
  stop();
});

it("coalesces concurrent refreshes, skips hidden focus, and fences a late read after cleanup", async () => {
  const f = await fixture();
  const pending = deferred<Awaited<ReturnType<typeof f.client.graph>>>();
  const documentValue = await f.client.graph(f.client.paths.heartbeat);
  const graph = vi.spyOn(f.client, "graph").mockReturnValueOnce(pending.promise);
  const stop = startDemoAgent(f.session, f.client);
  const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  hidden.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(graph).toHaveBeenCalledTimes(1);
  stop();
  pending.resolve(documentValue);
  await until(() => writes(f.io).length === 0);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(writes(f.io)).toHaveLength(0);
  expect((await readHeartbeat(f.client))[0]).toBeDefined();
});

describe("the demo agent's work", () => {
  async function working() {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const f = await fixture();
    const listeners = new Set<(url: string) => void>();
    const session: PodSession = {
      ...f.session,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const pass = vi.fn(async () => {});
    const load = vi.fn(async () => ({ pass }));
    const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const emit = (url: string) => {
      for (const listener of listeners) listener(url);
    };
    return { ...f, session, listeners, pass, load, tick, emit };
  }
  it("loads after the screen has drawn, then follows changes it cares about", async () => {
    const f = await working();
    const stop = startDemoAgent(f.session, f.client, f.load);
    await f.tick(DEMO_FIRST_PASS_MS - 1);
    expect(f.load).not.toHaveBeenCalled();
    await f.tick(1);
    expect(f.pass).toHaveBeenCalledTimes(1);
    f.emit(f.client.paths.heartbeat);
    f.emit(`${DEMO_ROOT}tasks/one.ttl`);
    await f.tick(DEMO_REPLY_MS);
    expect(f.pass).toHaveBeenCalledTimes(1);
    // Several writes in a row are answered together.
    f.emit(`${f.client.paths.conversations}one/0.ttl`);
    f.emit(`${f.client.paths.conversations}one/1.ttl`);
    await f.tick(DEMO_REPLY_MS);
    expect(f.pass).toHaveBeenCalledTimes(2);
    expect(f.load).toHaveBeenCalledTimes(1);
    f.emit(f.client.paths.approvals);
    stop();
    await f.tick(DEMO_RETRY_MS);
    expect(f.pass).toHaveBeenCalledTimes(2);
    expect(f.listeners.size).toBe(0);
  });
  it("looks again after a change that arrived while it was working", async () => {
    const f = await working();
    const busy = deferred<void>();
    f.pass.mockReturnValueOnce(busy.promise);
    const stop = startDemoAgent(f.session, f.client, f.load);
    await f.tick(DEMO_FIRST_PASS_MS);
    f.emit(f.client.paths.control);
    await f.tick(DEMO_REPLY_MS);
    expect(f.pass).toHaveBeenCalledTimes(1);
    busy.resolve();
    await f.tick(DEMO_REPLY_MS);
    expect(f.pass).toHaveBeenCalledTimes(2);
    stop();
  });
  it("tries again after a failure, and not once it is closed", async () => {
    const f = await working();
    // An older browser can't arrange turns between tabs; the records still settle who answers.
    vi.stubGlobal("navigator", {});
    f.load.mockRejectedValueOnce(new Error("offline"));
    const stop = startDemoAgent(f.session, f.client, f.load);
    await f.tick(DEMO_FIRST_PASS_MS);
    expect(f.pass).not.toHaveBeenCalled();
    await f.tick(DEMO_RETRY_MS);
    expect(f.pass).toHaveBeenCalledTimes(1);
    f.pass.mockRejectedValueOnce(new Error("offline"));
    f.emit(f.client.paths.mandates);
    await f.tick(DEMO_REPLY_MS);
    stop();
    await f.tick(DEMO_RETRY_MS);
    expect(f.pass).toHaveBeenCalledTimes(2);
    vi.stubGlobal("navigator", window.navigator);
  });
  it("takes turns with the owner's other tabs, and does nothing if closed while waiting", async () => {
    const f = await working();
    const turn = deferred<void>();
    const request = vi.fn(async (_name: string, work: () => Promise<void>) => {
      await turn.promise;
      await work();
    });
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const stop = startDemoAgent(f.session, f.client, f.load);
    await f.tick(DEMO_FIRST_PASS_MS);
    expect(request).toHaveBeenCalledTimes(1);
    stop();
    turn.resolve();
    await f.tick(0);
    expect(f.pass).not.toHaveBeenCalled();
  });
  it("downloads its own rules inside the demo, but not where a browser test plays the agent", async () => {
    const f = await working();
    const stop = startDemoAgent(f.session, f.client);
    await f.tick(DEMO_FIRST_PASS_MS);
    await vi.waitFor(() => expect(runtime.pass).toHaveBeenCalledTimes(1));
    stop();
    vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", "1");
    const held = vi
      .spyOn(Object.getPrototypeOf(localStorage) as Storage, "getItem")
      .mockImplementation((key) => (key === DEMO_PLAIN_KEY ? "1" : null));
    startDemoAgent(f.session, f.client)();
    expect(held).toHaveBeenCalledWith(DEMO_PLAIN_KEY);
    const quiet = startDemoAgent(f.session, f.client);
    await f.tick(DEMO_FIRST_PASS_MS);
    expect(runtime.pass).toHaveBeenCalledTimes(1);
    quiet();
    held.mockImplementation(() => {
      throw new Error("blocked");
    });
    const blocked = startDemoAgent(f.session, f.client);
    await f.tick(DEMO_FIRST_PASS_MS);
    await vi.waitFor(() => expect(runtime.pass).toHaveBeenCalledTimes(2));
    blocked();
  });
  it("is left out of native builds", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    vi.resetModules();
    const native = await import("../src/apps/agent/lib/demo-agent");
    const f = await working();
    const stop = native.startDemoAgent(f.session, f.client);
    await f.tick(DEMO_FIRST_PASS_MS);
    expect(runtime.pass).not.toHaveBeenCalled();
    stop();
  });
});
