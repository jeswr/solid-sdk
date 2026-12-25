// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Source } from "../src/apps/insights/lib/sources";
import { createInsightsStore, type LastRead } from "../src/apps/insights/state/store";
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
  it("keeps the yearly Trends read separate from recent findings and clears hidden data from both", async () => {
    const health: Source = {
      id: "health",
      label: "Health",
      status: "found",
      days: 3,
      series: [
        {
          id: "health.steps",
          label: "Steps",
          unit: "steps",
          aggregation: "sum",
          points: [
            { at: "2025-12-20", value: 1024 },
            { at: "2026-11-10", value: 5000 },
          ],
        },
        {
          id: "health.weight",
          label: "Weight",
          unit: "kg",
          aggregation: "last",
          points: [{ at: "2026-01-04", value: 68 }],
        },
      ],
    };
    const off = source("off");
    const load = vi.fn().mockResolvedValue([health, off]);
    const keep = vi.fn();
    const store = createInsightsStore(
      session,
      "UTC",
      { load, seed: async () => {}, now: () => now },
      undefined,
      keep,
    );
    await store.setYear(true);
    expect(load).toHaveBeenCalledWith({ session, now, timeZone: "UTC", year: true });
    const one = store.getSnapshot();
    expect(one.year?.[0]).toEqual(health);
    expect(one.sources[0]?.days).toBe(1);
    expect(one.sources[0]?.series[1]?.points).toEqual([]);
    expect(one.sources[0]?.series[0]?.points).toEqual([{ at: "2026-11-10", value: 5000 }]);
    expect(keep).toHaveBeenLastCalledWith({ sources: one.year, year: true, now });
    await store.setYear(true);
    expect(load).toHaveBeenCalledTimes(1);
    await store.setOn("health.weight", false);
    expect(store.getSnapshot().year?.[0]?.series[1]).toMatchObject({
      suppressed: "hidden",
      points: [],
    });
    expect(keep.mock.calls.at(-1)?.[0]?.sources[0].series[1]).toMatchObject({
      suppressed: "hidden",
      points: [],
    });
    expect(keep.mock.calls.at(-1)?.[0]?.year).toBe(true);
    await store.setYear(false);
    load.mockResolvedValue([]);
    await store.refresh();
    expect(load.mock.calls.at(-1)?.[0]).not.toHaveProperty("year");
    expect(store.getSnapshot().year).toBeUndefined();
  });
  it("keeps a year in Trends when a shorter refresh was already in flight on reopening", async () => {
    const short = Promise.withResolvers<Source[]>();
    const renewed = { ...source("found"), label: "Read this year" };
    const load = vi.fn().mockReturnValueOnce(short.promise).mockResolvedValue([renewed]);
    const store = createInsightsStore(
      session,
      "UTC",
      { load, seed: async () => {}, now: () => now },
      { sources: [source("found")], now, year: true },
    );
    const first = store.refresh();
    await Promise.resolve();
    expect(load.mock.calls[0]?.[0]).not.toHaveProperty("year");
    await store.setYear(true);
    short.resolve([source("empty")]);
    await first;
    expect(load.mock.calls.at(-1)?.[0]).toMatchObject({ year: true });
    expect(store.getSnapshot().year).toEqual([renewed]);
    expect(store.getSnapshot().refreshing).toBe(false);
  });
  it("can read a saved year on a disconnected phone without a request and drops it after a refusal", async () => {
    const old: Source = {
      id: "health",
      label: "Health",
      status: "found",
      days: 1,
      series: [
        {
          id: "health.weight",
          label: "Weight",
          unit: "kg",
          aggregation: "last",
          points: [{ at: "2026-01-04", value: 68 }],
        },
      ],
    };
    const load = vi.fn().mockResolvedValue([{ ...source("error"), denied: true }]);
    const deps = { load, seed: async () => {}, now: () => now };
    const copy = { now, sources: [old], year: true as const };
    const store = createInsightsStore(session, "UTC", deps);
    store.connection(false, copy);
    await store.setYear(true);
    expect(load).not.toHaveBeenCalled();
    expect(store.getSnapshot().year).toEqual([old]);
    expect(store.getSnapshot().sources[0]?.status).toBe("empty");
    const fresh = createInsightsStore(session, "UTC", deps, copy);
    expect(fresh.getSnapshot().year).toEqual([old]);
    await fresh.setYear(true);
    await fresh.refresh();
    expect(fresh.getSnapshot().status).toBe("error");
    expect(fresh.getSnapshot().year?.[0]).toMatchObject({ denied: true, series: [] });
    expect(JSON.stringify(fresh.getSnapshot())).not.toContain("2026-01-04");
  });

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
  it("hides one measure from every view and saved read while keeping the rest of its source", async () => {
    const health: Source = {
      ...of("health"),
      days: 2,
      series: [
        {
          id: "health.weight",
          label: "Weight",
          unit: "kg",
          aggregation: "last",
          weightUnit: "st",
          points: [{ at: "2026-11-09", value: 72.5 }],
        },
        {
          id: "health.steps",
          label: "Steps",
          unit: "steps",
          aggregation: "sum",
          goal: 8000,
          points: [{ at: "2026-11-10", value: 9800 }],
        },
      ],
    };
    const load = vi.fn().mockResolvedValue([health]);
    const onRead = vi.fn<(read: LastRead) => void>();
    const store = createInsightsStore(session, "UTC", dependencies(load), undefined, onRead);
    await store.refresh();
    await store.setOn("health.weight", false);
    const hidden = store.getSnapshot();
    expect(hidden.sources[0]?.days).toBe(1);
    expect(hidden.sources[0]?.series[0]).toMatchObject({
      id: "health.weight",
      suppressed: "hidden",
      points: [],
    });
    expect(hidden.sources[0]?.series[0]).not.toHaveProperty("weightUnit");
    expect(hidden.sources[0]?.series[1]).toEqual(health.series[1]);
    expect(onRead).toHaveBeenLastCalledWith({ now, sources: hidden.sources });
    const saved = onRead.mock.calls.at(-1)?.[0];
    await store.refresh();
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().sources).toEqual(hidden.sources);
    await store.setOn("health.weight", true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().sources[0]).toEqual(health);
    await store.setOn("health.weight", false);
    const other = createInsightsStore(session, "UTC", dependencies(load), saved);
    await other.setOn("health.weight", true);
    expect(load).toHaveBeenCalledTimes(3);
    expect(other.getSnapshot().sources[0]).toEqual(health);
    await store.follow();
    expect(store.getSnapshot().sources[0]).toEqual(health);
    const offline = createInsightsStore(session, "UTC", dependencies(load));
    offline.connection(false, saved);
    expect(offline.getSnapshot().sources[0]?.series[0]).toMatchObject({
      suppressed: "unread",
      points: [],
    });
    expect(load).toHaveBeenCalledTimes(3);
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
  it("drops an older result on refusal, including when every source failed", async () => {
    const load = vi.fn().mockResolvedValue([of("health")]);
    const onRead = vi.fn();
    const store = createInsightsStore(session, "UTC", dependencies(load), undefined, onRead);
    await store.refresh();
    load.mockResolvedValue([{ ...of("health", "error"), denied: true }]);
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({
      status: "error",
      sources: [{ id: "health", status: "error", denied: true }],
    });
    expect(onRead).toHaveBeenLastCalledWith({
      sources: [expect.objectContaining({ denied: true })],
      now,
    });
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
  /** A load that says of each source whether it was asked for, and can be held back. */
  const answering = () => {
    const held: (() => void)[] = [];
    let hold = false;
    const load = vi.fn(async ({ off = [] }: { off?: readonly string[] }) => {
      if (hold) await new Promise<void>((resolve) => held.push(resolve));
      return ["health", "money", "music"].map((id) => of(id, off.includes(id) ? "off" : "found"));
    });
    return {
      load,
      hold: () => {
        hold = true;
      },
      release: () => {
        hold = false;
        for (const go of held.splice(0)) go();
      },
    };
  };
  const statuses = (store: ReturnType<typeof createInsightsStore>) =>
    store
      .getSnapshot()
      .sources.map((s) => s.status)
      .join();
  // Each tab has its own store. One used to go on reading what another had turned off, and to
  // write its own old list over the other's choice.
  it("doesn't read what another tab turned off, nor turn it back on", async () => {
    const { load } = answering();
    const [a, b] = [0, 1].map(() => createInsightsStore(session, "UTC", dependencies(load)));
    if (!a || !b) throw new Error("Two tabs are needed");
    await a.refresh();
    await b.refresh();
    await a.setOn("money", false);
    await b.refresh();
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ off: ["money"] }));
    expect(statuses(b)).toBe("found,off,found");
    await a.setOn("health", false);
    await b.setOn("music", false);
    expect(JSON.parse([...stored.values()][0] as string)).toEqual(["money", "health", "music"]);
    expect(statuses(b)).toBe("off,off,off");
  });
  it("follows another tab at once, reading only what it hasn't got", async () => {
    const { load } = answering();
    const a = createInsightsStore(session, "UTC", dependencies(load));
    await a.setOn("music", false);
    const b = createInsightsStore(session, "UTC", dependencies(load));
    await b.refresh();
    await a.setOn("money", false);
    await b.follow();
    expect(statuses(b)).toBe("found,off,off");
    await a.setOn("money", true);
    await b.follow();
    expect(statuses(b)).toBe("found,found,off");
    expect(load).toHaveBeenCalledTimes(1);
    await a.setOn("music", true);
    await b.follow();
    expect(statuses(b)).toBe("found,found,found");
    expect(load).toHaveBeenCalledTimes(2);
  });
  // The refresh in flight had left it out, and landed on top of the copy that was still there.
  it("reads a source that was turned on while a refresh without it was under way", async () => {
    const { load, hold, release } = answering();
    const store = createInsightsStore(session, "UTC", dependencies(load));
    await store.refresh();
    await store.setOn("money", false);
    hold();
    const pending = store.refresh();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await store.setOn("money", true);
    release();
    await pending;
    expect(statuses(store)).toBe("found,found,found");
    expect(store.getSnapshot().refreshing).toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
  });
  it("leaves out a source that was turned off while it was being read", async () => {
    const { load, hold, release } = answering();
    const store = createInsightsStore(session, "UTC", dependencies(load));
    hold();
    const pending = store.refresh();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await store.setOn("money", false);
    release();
    await pending;
    expect(statuses(store)).toBe("found,off,found");
    expect(load).toHaveBeenCalledTimes(1);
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
    // It couldn't be kept, so what is stored must not turn it back on.
    expect(store.getSnapshot().temporaryChoices).toBe(true);
    await store.refresh();
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ off: ["health"] }));
    expect(store.getSnapshot().sources[0]?.status).toBe("off");
    set.mockRestore();
  });
  it("cancels seeding and pending reads when the connection drops", async () => {
    const load = vi.fn().mockResolvedValue([of("health")]);
    const store = createInsightsStore(session, "UTC", dependencies(load));
    const pending = store.refresh();
    store.connection(false);
    await pending;
    expect(load).not.toHaveBeenCalled();
    store.connection(true);
    await store.refresh();
    const next = store.refresh();
    store.connection(false);
    await next;
    expect(store.getSnapshot()).toMatchObject({
      status: "ready",
      refreshing: false,
      sources: [of("health")],
    });
  });
});

describe("coming back to Insights", () => {
  const before = { sources: [source("found")], now: new Date("2026-11-11T09:00:00Z") };
  const deps = (load: () => Promise<Source[]>) => ({
    load: vi.fn(load),
    seed: vi.fn().mockResolvedValue(undefined),
    now: () => now,
  });
  it("shows what was read last at once, then what is there now, and hands that on", async () => {
    const onRead = vi.fn();
    const fresh = [{ ...source("found"), days: 3 }];
    const store = createInsightsStore(
      session,
      "UTC",
      deps(async () => fresh),
      before,
      onRead,
    );
    expect(store.getSnapshot()).toEqual({ status: "ready", refreshing: false, ...before });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ sources: fresh, now });
    expect(onRead).toHaveBeenCalledExactlyOnceWith({ sources: fresh, now });
  });
  it("keeps it when reading again fails", async () => {
    const onRead = vi.fn();
    const store = createInsightsStore(
      session,
      "UTC",
      deps(async () => {
        throw new Error("offline");
      }),
      before,
      onRead,
    );
    await store.refresh();
    expect(store.getSnapshot()).toEqual({
      status: "ready",
      refreshing: false,
      stale: true,
      ...before,
    });
    expect(onRead).not.toHaveBeenCalled();
  });
});
