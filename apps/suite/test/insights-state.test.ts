// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Source } from "../src/apps/insights/lib/sources";
import { createInsightsStore } from "../src/apps/insights/state/store";
import type { PodSession } from "../src/lib/session/pod-session";

const session = {
  mode: "demo",
  webId: "https://a.test/#me",
  storageUrl: "https://a.test/",
  fetch: vi.fn(),
  displayName: "Fictional",
  subscribe: () => () => {},
  reset: async () => {},
} satisfies PodSession;
const now = new Date("2026-11-11T12:00:00Z");
const source = (status: Source["status"]): Source => ({
  id: "s",
  label: "S",
  status,
  days: 0,
  series: [],
});
describe("Insights state", () => {
  it("publishes loading and ready snapshots, notifies and unsubscribes", async () => {
    const load = vi.fn().mockResolvedValue([source("found")]);
    const seed = vi.fn().mockResolvedValue(undefined);
    const store = createInsightsStore(session, "UTC", { load, seed, now: () => now });
    const notify = vi.fn();
    const off = store.subscribe(notify);
    expect(store.getSnapshot().status).toBe("loading");
    const pending = store.refresh();
    expect(store.getSnapshot().refreshing).toBe(true);
    await pending;
    expect(store.getSnapshot()).toEqual({
      status: "ready",
      sources: [source("found")],
      refreshing: false,
      now,
    });
    expect(load).toHaveBeenCalledWith({ session, now, timeZone: "UTC" });
    expect(seed).toHaveBeenCalledWith(session, now);
    expect(notify).toHaveBeenCalledTimes(2);
    off();
    await store.refresh();
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it("keeps empty or partial results usable and treats complete failure as an error", async () => {
    const load = vi.fn().mockResolvedValue([source("error"), source("error")]);
    const store = createInsightsStore(session, "UTC", {
      load,
      seed: async () => {},
      now: () => now,
    });
    await store.refresh();
    expect(store.getSnapshot().status).toBe("error");
    load.mockResolvedValue([source("empty"), source("error")]);
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    load.mockResolvedValue([]);
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    load.mockRejectedValue(new Error("denied"));
    await store.refresh();
    expect(store.getSnapshot().sources).toEqual([]);
    expect(store.getSnapshot().status).toBe("error");
  });
  it("discards older reads, failures and cancelled sessions", async () => {
    let resolveFirst: (value: Source[]) => void = () => {};
    let rejectFirst: (error: Error) => void = () => {};
    const first = new Promise<Source[]>((resolve, reject) => {
      resolveFirst = resolve;
      rejectFirst = reject;
    });
    const load = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValue([source("empty")]);
    const store = createInsightsStore(session, "UTC", {
      load,
      seed: async () => {},
      now: () => now,
    });
    const old = store.refresh();
    await Promise.resolve();
    await store.refresh();
    resolveFirst([source("found")]);
    await old;
    expect(store.getSnapshot().sources).toEqual([source("empty")]);
    const rejected = new Promise<Source[]>((_resolve, reject) => {
      rejectFirst = reject;
    });
    load.mockReturnValueOnce(rejected);
    const pending = store.refresh();
    await Promise.resolve();
    store.cancel();
    rejectFirst(new Error("late"));
    await pending;
    expect(store.getSnapshot().status).toBe("ready");
    expect(store.getSnapshot().refreshing).toBe(false);
  });
  it("clears a cancelled refresh immediately without letting stale completion clear a newer refresh", async () => {
    let complete!: (sources: Source[]) => void;
    let finishNewer!: (sources: Source[]) => void;
    const load = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockImplementationOnce(
        () =>
          new Promise<Source[]>((resolve) => {
            complete = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Source[]>((resolve) => {
            finishNewer = resolve;
          }),
      );
    const store = createInsightsStore(session, "UTC", {
      load,
      seed: async () => {},
      now: () => now,
    });
    await store.refresh();
    const pending = store.refresh();
    await Promise.resolve();
    store.cancel();
    expect(store.getSnapshot().refreshing).toBe(false);
    const newer = store.refresh();
    complete([]);
    await pending;
    expect(store.getSnapshot().refreshing).toBe(true);
    finishNewer([]);
    await newer;
    expect(store.getSnapshot().refreshing).toBe(false);
  });
  it("clears refreshing even if capturing the refresh time fails", async () => {
    const clock = vi
      .fn()
      .mockReturnValueOnce(now)
      .mockImplementationOnce(() => {
        throw new Error("clock");
      });
    const store = createInsightsStore(session, "UTC", {
      load: async () => [],
      seed: async () => {},
      now: clock,
    });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ status: "error", refreshing: false });
  });

  it("captures demo-seed failures and supports retry", async () => {
    const seed = vi
      .fn()
      .mockRejectedValueOnce(new Error("seed failed"))
      .mockResolvedValue(undefined);
    const store = createInsightsStore(session, "UTC", {
      load: async () => [],
      seed,
      now: () => now,
    });
    await store.refresh();
    expect(store.getSnapshot().status).toBe("error");
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    const live = createInsightsStore(session, "UTC");
    expect(live.getSnapshot().now).toBeInstanceOf(Date);
  });
});

describe("a refresh that fails, and sources turned off", () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  afterEach(() => stored.clear());
  const of = (id: string, status: Source["status"] = "found"): Source => ({
    ...source(status),
    id,
    label: id,
  });
  const dependencies = (load: ReturnType<typeof vi.fn>, clock = () => now) => ({
    load: load as never,
    seed: async () => {},
    now: clock,
  });
  it("keeps what was read, and when, if nothing can be read again", async () => {
    const load = vi.fn().mockResolvedValue([of("health")]);
    let time = now;
    const store = createInsightsStore(
      session,
      "UTC",
      dependencies(load, () => time),
    );
    await store.refresh();
    time = new Date("2026-11-11T13:00:00Z");
    load.mockResolvedValue([of("health", "error")]);
    await store.refresh();
    expect(store.getSnapshot()).toEqual({
      status: "ready",
      sources: [of("health")],
      refreshing: false,
      now,
      stale: true,
    });
    load.mockRejectedValue(new Error("offline"));
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ status: "ready", stale: true });
    load.mockResolvedValue([of("health")]);
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ now: time });
    expect(store.getSnapshot().stale).toBeUndefined();
  });
  it("turns a source off at once, remembers it, and brings it back without reading again", async () => {
    const load = vi.fn().mockResolvedValue([of("health"), of("money")]);
    const store = createInsightsStore(session, "UTC", dependencies(load));
    await store.refresh();
    await store.setOn("money", false);
    await store.setOn("money", false);
    expect(store.getSnapshot().sources.map((s) => s.status)).toEqual(["found", "off"]);
    expect([...stored.values()]).toEqual(['["money"]']);
    await store.setOn("money", true);
    expect(store.getSnapshot().sources.map((s) => s.status)).toEqual(["found", "found"]);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("asks for nothing of a source that was off, and reads it once it is on", async () => {
    const load = vi.fn().mockResolvedValue([of("health"), of("money", "off")]);
    await createInsightsStore(session, "UTC", dependencies(load)).setOn("money", false);
    const store = createInsightsStore(session, "UTC", dependencies(load));
    await store.refresh();
    expect(load).toHaveBeenCalledWith({ session, now, timeZone: "UTC", off: ["money"] });
    let finish: (sources: Source[]) => void = () => {};
    load.mockReturnValue(
      new Promise<Source[]>((resolve) => {
        finish = resolve;
      }),
    );
    const turned = store.setOn("money", true);
    expect(store.getSnapshot().sources[1]?.status).toBe("unread");
    expect(store.getSnapshot().refreshing).toBe(true);
    await Promise.resolve();
    finish([of("health"), of("money")]);
    await turned;
    expect(store.getSnapshot().sources[1]?.status).toBe("found");
    expect(load).toHaveBeenLastCalledWith({ session, now, timeZone: "UTC" });
  });
  it("is an error only if every source that is on fails", async () => {
    const load = vi.fn().mockResolvedValue([of("health", "off"), of("money", "error")]);
    const store = createInsightsStore(session, "UTC", dependencies(load));
    await store.refresh();
    expect(store.getSnapshot().status).toBe("error");
    load.mockResolvedValue([of("health", "off"), of("money", "off")]);
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
  });
  it("starts with everything on when the stored choice can't be read or kept", async () => {
    stored.set(`suite.insights.off.${session.webId}`, "{");
    const load = vi.fn().mockResolvedValue([of("health")]);
    await createInsightsStore(session, "UTC", dependencies(load)).refresh();
    stored.set(`suite.insights.off.${session.webId}`, "{}");
    await createInsightsStore(session, "UTC", dependencies(load)).refresh();
    expect(load.mock.calls.every(([context]) => !("off" in context))).toBe(true);
    const set = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("private");
    });
    const store = createInsightsStore(session, "UTC", dependencies(load));
    await store.refresh();
    await store.setOn("health", false);
    expect(store.getSnapshot().sources[0]?.status).toBe("off");
    set.mockRestore();
  });
});
