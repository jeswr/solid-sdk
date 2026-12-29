// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { buildTask, Task, taskSubject } from "@jeswr/solid-task-model";
import { DataFactory } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  health: vi.fn(),
  units: vi.fn(),
  goals: vi.fn(),
  money: vi.fn(),
  music: vi.fn(),
  projects: vi.fn(),
  tasks: vi.fn(),
  discover: vi.fn(),
  range: vi.fn(),
  moods: vi.fn(),
}));
vi.mock("@/apps/health/lib/data/metrics", async (original) => ({
  ...(await original<typeof import("../src/apps/health/lib/data/metrics")>()),
  loadMeasurements: mock.health,
}));
vi.mock("@/apps/health/lib/data/store", () => ({
  createHealthDataStore: () => ({ base: "https://insights.test/health/" }),
}));
vi.mock("@/apps/health/lib/data/unit-settings", () => ({ loadUnits: mock.units }));
vi.mock("@/apps/health/lib/data/goals", async (original) => ({
  ...(await original<typeof import("@/apps/health/lib/data/goals")>()),
  createGoalStore: () => ({ read: mock.goals }),
}));
vi.mock("@/apps/insights/sources/adapters/money", () => ({
  readMoneyTransactions: mock.money,
}));
vi.mock("@/apps/insights/sources/adapters/journal", () => ({ readMoods: mock.moods }));
vi.mock("@/apps/music/lib/data/history", () => ({ loadHistory: mock.music }));
vi.mock("@/apps/tasks/lib/model/store", () => ({
  TaskStore: class {
    listProjects = mock.projects;
    listTasks = mock.tasks;
  },
}));
vi.mock("@/apps/calendar/state/repository", () => ({
  discoverCalendars: mock.discover,
  loadRange: mock.range,
}));

import {
  adapters,
  calendarSource,
  healthSource,
  journalSource,
  loadSources,
  moneySource,
  musicSource,
  tasksSource,
} from "../src/apps/insights/lib/sources";
import { ModelError, ProjectFolderError } from "../src/apps/tasks/lib/model/errors";
import type { PodSession } from "../src/lib/session/pod-session";

const now = new Date("2026-11-11T15:00:00Z");
const session = {
  mode: "demo",
  displayName: "Fictional",
  webId: "https://insights.test/profile#me",
  storageUrl: "https://insights.test/",
  fetch: vi.fn(),
  subscribe: () => () => {},
  reset: async () => {},
} satisfies PodSession;
const context = { session, now, timeZone: "Europe/London" };
beforeEach(() => {
  vi.clearAllMocks();
  mock.health.mockResolvedValue([]);
  mock.units.mockResolvedValue({});
  mock.goals.mockResolvedValue({});
  mock.money.mockResolvedValue([]);
  mock.music.mockResolvedValue([]);
  mock.moods.mockResolvedValue([]);
  mock.projects.mockResolvedValue([]);
  mock.tasks.mockResolvedValue([]);
  mock.discover.mockResolvedValue({ calendars: [], warnings: [] });
  mock.range.mockResolvedValue({ events: [], warnings: [] });
});
describe("source adapters", () => {
  it("reads Health goals only with measures that use them and keeps the measurements when goals fail", async () => {
    mock.goals.mockResolvedValue({ steps: 8001, sleep: 27000 });
    await loadSources(context, [healthSource]);
    mock.health.mockResolvedValue([
      { kind: "steps", value: 8765, at: now, source: "Watch" },
      { kind: "sleep", value: 27000, at: now, source: "Watch" },
    ]);
    await loadSources({ ...context, off: ["health"] }, [healthSource]);
    expect(mock.goals).not.toHaveBeenCalled();
    const [source] = await loadSources(context, [healthSource]);
    expect(source?.series[0]).toMatchObject({ id: "health.steps", goal: 8001 });
    expect(source?.series[1]).toMatchObject({ id: "health.sleep", goal: 450 });
    expect(source?.series[2]).not.toHaveProperty("goal");
    mock.goals.mockRejectedValue(new Error("unavailable"));
    const [still] = await loadSources(context, [healthSource]);
    expect(still).toMatchObject({ status: "found" });
    expect(still?.series[0]).not.toHaveProperty("goal");
    expect(still?.series[1]).not.toHaveProperty("goal");
  });
  it("keeps a refusal distinct from a connection problem even if the reader wraps the error", async () => {
    const [source] = await loadSources(
      {
        ...context,
        session: { ...session, fetch: async () => new Response(null, { status: 403 }) },
      },
      [
        {
          id: "health",
          label: "Health",
          read: async ({ session }) => {
            await session.fetch("https://insights.test/health/");
            throw new Error("private URL");
          },
        },
      ],
    );
    expect(source).toMatchObject({
      denied: true,
      status: "error",
      message: expect.stringContaining("access"),
    });
  });
  it("reads weight units only for a wanted Health source and keeps the series in kg", async () => {
    mock.health.mockResolvedValue([{ kind: "weight", value: 73, at: now }]);
    mock.units.mockResolvedValue({ weight: "st" });
    await loadSources({ ...context, off: ["health"] }, [healthSource]);
    expect(mock.units).not.toHaveBeenCalled();
    const [health] = await loadSources(context, [healthSource]);
    expect(health?.series.find((s) => s.id === "health.weight")).toMatchObject({
      unit: "kg",
      weightUnit: "st",
      points: [{ value: 73 }],
    });
    expect(mock.units).toHaveBeenCalledWith(
      expect.objectContaining({ base: "https://insights.test/health/" }),
    );
    mock.units.mockRejectedValueOnce(new Error("No setting"));
    const [fallback] = await loadSources(context, [healthSource]);
    expect(fallback?.status).toBe("found");
    expect(fallback?.series.find((s) => s.id === "health.weight")).not.toHaveProperty("weightUnit");
  });
  it("takes a day's steps and sleep from one source, as Health does", async () => {
    const at = (time: string) => new Date(`2026-10-02T${time}:00Z`);
    mock.health.mockResolvedValue(
      [
        { kind: "steps", value: 3000, at: at("09:00"), source: "iPhone" },
        { kind: "steps", value: 5000, at: at("18:00"), source: "iPhone" },
        { kind: "steps", value: 8500, at: at("12:00"), source: "Watch" },
        { kind: "sleep", value: 25_200, at: at("07:00"), source: "a.csv" },
        { kind: "sleep", value: 21_600, at: at("07:30"), source: "b.csv" },
      ].map((entry, index) => ({ iri: `x#${index}`, ...entry })),
    );
    const [steps, sleep] = await healthSource.read(context);
    expect(steps?.points).toEqual([{ at: "2026-10-02", value: 8500 }]);
    expect(sleep?.points).toEqual([{ at: "2026-10-02", value: 420 }]);
  });
  it("declares health aggregations and converts sleep seconds to minutes", async () => {
    mock.health.mockResolvedValue([
      { kind: "steps", value: 8500, at: now, source: "Watch" },
      { kind: "sleep", value: 25200, at: now, source: "Watch" },
      { kind: "heartRate", value: 60, at: now },
    ]);
    const result = await healthSource.read(context);
    expect(result.map((s) => [s.id, s.unit, s.aggregation])).toEqual([
      ["health.steps", "steps", "sum"],
      ["health.sleep", "min", "sum"],
      ["health.heartRate", "bpm", "mean"],
      ["health.weight", "kg", "last"],
    ]);
    expect(result[1]?.points[0]?.value).toBe(420);
    expect(result[2]?.label).toBe("Heart rate");
    expect(mock.health.mock.calls[0]?.[1].start < now).toBe(true);
  });
  it("keeps currencies apart and excludes income, transfers and invalid amounts", async () => {
    mock.money.mockResolvedValue([
      { postingTime: "2026-11-01", amount: "-12.50", currency: "GBP" },
      { postingTime: "2026-11-01", amount: "50", currency: "GBP" },
      { postingTime: "2026-11-02", amount: "-8", currency: "EUR" },
      { postingTime: "2026-11-02", amount: "-9", currency: "EUR", debitAccount: "from" },
      { postingTime: "2026-11-02", amount: "-9", currency: "EUR", creditAccount: "to" },
      { postingTime: "2026-11-02", amount: "oops", currency: "GBP" },
    ]);
    const result = await moneySource.read(context);
    expect(result.map((s) => s.unit)).toEqual(["EUR", "GBP"]);
    expect(result[0]?.points).toEqual([{ at: "2026-11-02", value: 8 }]);
    // The later row shows that the records reach the 2nd, so that day had no spending.
    expect(result[1]?.points).toEqual([
      { at: "2026-11-01", value: 12.5 },
      { at: "2026-11-02", value: 0 },
    ]);
  });
  it("requests the overlapping months from Music and counts each playback identity once", async () => {
    mock.music.mockResolvedValue([
      { iri: "one", startTime: now },
      { iri: "two", startTime: new Date(now.getTime() - 30000) },
      { iri: "one", startTime: now },
    ]);
    const result = await musicSource.read(context);
    expect(result[0]?.points.map((p) => p.value)).toEqual([1, 1]);
    expect(mock.music).toHaveBeenCalledWith(session.fetch, session.storageUrl, now, 6);
  });
  it("counts other projects while one needs its task folder repaired", async () => {
    const url = "https://insights.test/tasks/a/closed.ttl";
    const dataset = buildTask(url, { title: "Done", state: "closed", endedAt: now });
    let problem: Error = new ProjectFolderError(
      { url: "https://insights.test/tasks/b.ttl", etag: null } as never,
      undefined,
    );
    mock.projects.mockImplementation(async (onError?: (url: string, error: unknown) => void) => {
      if (!onError) throw problem;
      onError("https://insights.test/tasks/b.ttl", problem);
      return [{ tracker: { stateStore: "https://insights.test/tasks/a/" } }];
    });
    mock.tasks.mockResolvedValue([{ url, dataset }]);
    expect((await tasksSource.read(context))[0]?.points).toHaveLength(1);
    problem = new ModelError(500, "https://insights.test/tasks/b.ttl");
    await expect(tasksSource.read(context)).rejects.toBe(problem);
  });
  it("counts only completed tasks with a completion date, once per document", async () => {
    mock.projects.mockResolvedValue([
      { tracker: {} },
      { tracker: { stateStore: "https://insights.test/tasks/a/" } },
      { tracker: { stateStore: "https://insights.test/tasks/b/" } },
    ]);
    const closed = {
      url: "https://insights.test/tasks/a/closed.ttl",
      dataset: buildTask("https://insights.test/tasks/a/closed.ttl", {
        title: "Fictional task",
        state: "closed",
        endedAt: now,
      }),
    };
    const undatedUrl = "https://insights.test/undated.ttl";
    const undated = buildTask(undatedUrl, { title: "Undated", state: "closed" });
    new Task(taskSubject(undatedUrl), undated, DataFactory).endedAt = undefined;
    mock.tasks.mockResolvedValue([
      closed,
      {
        url: "https://insights.test/open.ttl",
        dataset: buildTask("https://insights.test/open.ttl", { title: "Open", state: "open" }),
      },
      {
        url: "https://insights.test/undated.ttl",
        dataset: undated,
      },
      {
        url: "https://insights.test/non-task.ttl",
        dataset: buildTask("https://insights.test/other.ttl", {
          title: "Other subject",
          state: "open",
        }),
      },
    ]);
    const result = await tasksSource.read(context);
    expect(result[0]?.points).toEqual([{ at: now, value: 1 }]);
    expect(mock.tasks).toHaveBeenCalledTimes(2);
  });
  it("propagates denied, stale, or corrupt task resources", async () => {
    mock.projects.mockRejectedValue(new ModelError(403, "https://insights.test/tasks/projects/"));
    await expect(tasksSource.read(context)).rejects.toThrow();
    mock.projects.mockRejectedValue(new ModelError(404, "https://insights.test/a-task.ttl"));
    await expect(tasksSource.read(context)).rejects.toThrow();
    mock.projects.mockRejectedValue(new Error("broken"));
    await expect(tasksSource.read(context)).rejects.toThrow();
  });
  it("reads expanded calendar occurrences and treats partial warnings as an error", async () => {
    mock.range.mockResolvedValue({
      events: [{ data: { start: "2026-11-01" } }, { data: { start: now } }],
      warnings: [],
    });
    expect((await calendarSource.read(context))[0]?.points).toEqual([
      { at: "2026-11-01", value: 1 },
      { at: now, value: 1 },
    ]);
    mock.range.mockResolvedValue({ events: [], warnings: [{}] });
    await expect(calendarSource.read(context)).rejects.toThrow("events");
    mock.discover.mockResolvedValue({ calendars: [], warnings: [{}] });
    await expect(calendarSource.read(context)).rejects.toThrow("calendars");
  });
  it("queries across civil date boundaries and retains only the intended local days", async () => {
    const now = new Date("2026-11-30T12:30:00Z");
    mock.range.mockImplementation((_session, _calendars, from: Date, to: Date) => ({
      warnings: [],
      events: ["2026-07-04", "2026-07-05", "2026-12-01", "2026-12-01T12:00:00Z"]
        .filter((day) => new Date(day) >= from && new Date(day) <= to)
        .map((start) => ({ data: { start } })),
    }));
    const [calendar] = await loadSources({ session, now, timeZone: "Pacific/Auckland" }, [
      calendarSource,
    ]);
    expect(calendar?.series[0]?.points).toEqual([
      { at: "2026-07-05", value: 1 },
      { at: "2026-12-01", value: 1 },
    ]);
  });
  it("isolates failures, filters date bounds/non-finite values and counts distinct local days", async () => {
    const reader = {
      id: "sample",
      label: "Sample",
      read: vi.fn().mockResolvedValue([
        {
          id: "s",
          label: "S",
          unit: "u",
          aggregation: "sum",
          points: [
            { at: now, value: 0 },
            { at: now, value: 2 },
            { at: "2020-01-01", value: 2 },
            { at: "2027-01-01", value: 2 },
            { at: now, value: Number.NaN },
            { at: "invalid timestamp", value: 3 },
            { at: "2026-02-30", value: 3 },
          ],
        },
      ]),
    };
    const result = await loadSources(context, [
      reader,
      {
        id: "denied",
        label: "Denied",
        read: async () => {
          throw new Error("secret pod URL");
        },
      },
      { id: "empty", label: "Empty", read: async () => [] },
    ]);
    expect(result.map((r) => [r.status, r.days])).toEqual([
      ["found", 1],
      ["error", 0],
      ["empty", 0],
    ]);
    expect(result[0]?.series[0]?.points).toHaveLength(2);
    expect(result[0]?.droppedPoints).toBe(3);
    expect(JSON.stringify(result)).not.toContain("secret pod URL");
    expect(session.fetch).not.toHaveBeenCalled();
  });
  it("has every shipped adapter, and an app never used is empty rather than an error", async () => {
    expect(adapters.map((a) => a.id)).toEqual([
      "health",
      "money",
      "journal",
      "music",
      "tasks",
      "calendar",
    ]);
    expect((await loadSources(context)).map((s) => s.status)).toEqual(adapters.map(() => "empty"));
  });
  it("reads moods as one to five and nothing else from a journal", async () => {
    mock.moods.mockResolvedValue([{ at: now, value: 4 }]);
    expect(await journalSource.read(context)).toEqual([
      {
        id: "journal.mood",
        label: "Mood",
        unit: "out of 5",
        aggregation: "mean",
        points: [{ at: now, value: 4 }],
      },
    ]);
  });
  it("bounds a stalled source, cancels both transports, and publishes completed sources", async () => {
    vi.useFakeTimers();
    try {
      const late = Promise.withResolvers<Response>();
      const fetch = vi.fn<typeof globalThis.fetch>((input) =>
        String(input).endsWith("/fast") ? Promise.resolve(new Response()) : new Promise(() => {}),
      );
      fetch.mockImplementationOnce(() => late.promise);
      const publicFetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
      const read = vi.fn(async ({ session, signal }: Parameters<typeof loadSources>[0]) => {
        if (session.mode !== "solid") throw new Error("Expected a Solid session");
        await Promise.all([
          session.fetch(session.storageUrl),
          session.fetch(new Request(session.storageUrl)),
          session.publicFetch(session.webId, { signal: signal ?? null }),
        ]);
        return [];
      });
      const fast = {
        id: "fast",
        label: "Fast",
        read: async ({ session }: Parameters<typeof loadSources>[0]) => {
          await session.fetch(`${session.storageUrl}fast`);
          return [
            {
              id: "s",
              label: "S",
              unit: "u",
              aggregation: "sum" as const,
              points: [{ at: now, value: 1 }],
            },
          ];
        },
      };
      const load = loadSources(
        { ...context, session: { ...session, mode: "solid", fetch, publicFetch } },
        [{ id: "stalled", label: "Stalled", read }, fast],
      );
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(publicFetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await load).map(({ status }) => status)).toEqual(["error", "found"]);
      for (const [, init] of [...fetch.mock.calls, ...publicFetch.mock.calls])
        expect(init?.signal?.aborted).toBe(true);
      const cancel = vi.fn(() => Promise.reject(new Error("Transport already closed")));
      late.resolve(new Response(new ReadableStream({ cancel })));
      await Promise.resolve();
      expect(cancel).toHaveBeenCalledOnce();
      const timedOutSession = read.mock.calls[0]?.[0].session;
      await expect(timedOutSession?.fetch(session.storageUrl)).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("asks for nothing from a source that is turned off", async () => {
  const read = vi.fn().mockResolvedValue([]);
  const reader = (id: string) => ({ id, label: id, read });
  const sources = await loadSources({ session, now, timeZone: "UTC", off: ["money"] }, [
    reader("health"),
    reader("money"),
  ]);
  expect(sources.map((s) => s.status)).toEqual(["empty", "off"]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("requests a full year only on demand, keeps the first complete day and respects apps turned off", async () => {
  mock.health.mockResolvedValue([
    { kind: "weight", value: 70, at: new Date("2025-11-10T23:59:59Z") },
    { kind: "weight", value: 71, at: new Date("2025-11-11T00:00:00Z") },
    { kind: "weight", value: 72, at: new Date("2026-06-14T23:59:59Z") },
    { kind: "weight", value: 73, at: new Date("2026-11-11T12:00:00Z") },
  ]);
  const weights = (s: Awaited<ReturnType<typeof loadSources>>) =>
    s[0]?.series.find((m) => m.id === "health.weight")?.points.map((p) => p.value);
  expect(weights(await loadSources(context, [healthSource]))).toEqual([72, 73]);
  const all = await loadSources({ ...context, year: true, off: ["calendar"] }, [
    healthSource,
    moneySource,
    musicSource,
    calendarSource,
  ]);
  expect(weights(all)).toEqual([71, 72, 73]);
  expect(mock.health.mock.calls.at(-1)?.[1].start.toISOString()).toBe("2025-11-10T15:00:00.000Z");
  expect(mock.money.mock.calls.at(-1)?.[1].start.toISOString()).toBe("2025-11-09T15:00:00.000Z");
  expect(mock.music.mock.calls.at(-1)?.[3]).toBe(13);
  expect(mock.discover).not.toHaveBeenCalled();
  expect(all.at(-1)?.status).toBe("off");
});
