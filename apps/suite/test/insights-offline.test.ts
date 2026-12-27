// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { Source } from "@/apps/insights/lib/sources";
import { InsightsCopy } from "@/apps/insights/state/offline-cache";
import { insightsCacheKey } from "@/apps/insights/state/offline-cache-key";
import { createInsightsStore, type LastRead } from "@/apps/insights/state/store";
import { writeOff } from "@/apps/insights/state/switched-off";
import { MAX_CACHE_CHARS } from "@/lib/offline/read-cache";
import { clearCopiedKeys, clearOfflineCopies, purgeDeviceKeys } from "@/lib/session/device-storage";

const owner = {
  webId: "https://a.test/card#id",
  storageUrl: "https://a.test/",
  kind: "solid",
  id: "a",
} as const;
const now = new Date("2026-11-11T15:00:00Z");
const cache = (zone = "Europe/London") => new InsightsCopy(owner, zone);
const key = insightsCacheKey(owner);
const health: Source = {
  id: "health",
  label: "Health",
  status: "found",
  days: 1,
  series: [
    {
      id: "health.steps",
      label: "Steps",
      unit: "steps",
      aggregation: "sum",
      points: [
        { at: new Date("2026-11-10T21:01:02Z"), value: 500 },
        { at: new Date("2026-11-10T06:00Z"), value: 1500 },
      ],
    },
    {
      id: "health.weight",
      label: "Weight",
      unit: "kg",
      weightUnit: "st",
      aggregation: "last",
      points: [{ at: new Date("2026-11-10T06:00Z"), value: 66 }],
    },
  ],
};
const money: Source = {
  id: "money",
  label: "Money",
  status: "found",
  days: 1,
  series: [
    {
      id: "money.spending.GBP",
      label: "Spending (GBP)",
      unit: "GBP",
      aggregation: "sum",
      points: [{ at: "2026-11-10", value: 8 }],
    },
  ],
};
const snapshot = { now, sources: [health, money] };
const refused: LastRead = {
  now,
  startedAt: now.getTime() + 0.5,
  sources: [{ id: "health", label: "Health", status: "error", denied: true, days: 0, series: [] }],
};
const stored = () => localStorage.getItem(key) as string;
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it.each([
  1000, 0,
])("reopens the newer weight offline when an earlier tab finishes last (clock difference %d ms)", async (gap) => {
  const session = {
    ...owner,
    mode: "demo" as const,
    displayName: "Alice",
    fetch: vi.fn(),
    reset: async () => {},
    subscribe: () => () => {},
  };
  const weight = (value: number): Source[] => [
    {
      ...health,
      series: health.series
        .filter((s) => s.id === "health.weight")
        .map((s) => ({ ...s, points: [{ at: "2026-11-10", value }] })),
    },
  ];
  let last: LastRead | undefined;
  const startTime = vi
    .fn()
    .mockReturnValueOnce(now.getTime())
    .mockReturnValue(now.getTime() + 0.5);
  const tab = (started: Date, load: () => Promise<Source[]>) => {
    const copy = cache();
    return createInsightsStore(
      session,
      "Europe/London",
      { seed: async () => {}, now: () => started, ...(gap === 0 && { startTime }), load },
      undefined,
      (read) => {
        last = read;
        copy.save(read);
      },
    );
  };
  const held = Promise.withResolvers<Source[]>();
  const load = vi.fn(() => held.promise);
  const oldTab = tab(now, load);
  const older = oldTab.refresh();
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  const later = new Date(now.getTime() + gap);
  await tab(later, async () => weight(75)).refresh();
  const savedWeight = () => cache().read()?.sources[0]?.series[0]?.points[0]?.value;
  expect(savedWeight()).toBe(75);
  held.resolve(weight(90));
  await older;
  expect(savedWeight()).toBe(75);
  expect(cache().read()?.now).toEqual(later);
  // Returning from another app can restore the old tab's in-memory read before going offline.
  const reopened = createInsightsStore(session, "Europe/London", undefined, last);
  expect(reopened.getSnapshot().sources[0]?.series[0]?.points[0]?.value).toBe(90);
  reopened.connection(false, cache().read());
  expect(reopened.getSnapshot().sources[0]?.series[0]?.points[0]?.value).toBe(75);
});

it("rejects an older result before it can replace or clear a newer copy for the same key", () => {
  const earlier = new Date(now.getTime() - 1);
  const otherTab = cache("Asia/Tokyo");
  expect(cache().save(snapshot)).toBe(true);
  const fresh = stored();
  expect(otherTab.save({ now: earlier, sources: [] })).toBe(false);
  expect(stored()).toBe(fresh);
  expect(
    cache().save({ now: earlier, sources: [{ ...money, id: "x".repeat(MAX_CACHE_CHARS) }] }),
  ).toBe(false);
  expect(stored()).toBe(fresh);
});

it("keeps only the start of a refused read and allows only a later read to replace it", async () => {
  const first = { ...snapshot, startedAt: now.getTime() };
  expect(await cache().update(first)).toBe(true);
  expect(await cache().update(refused)).toBe(true);
  expect(cache().read()).toBeUndefined();
  const marker = stored();
  expect(JSON.parse(marker)).toEqual({ key, now: now.getTime(), startedAt: refused.startedAt });
  writeOff(owner.webId, ["health.weight"]);
  expect(await cache("Asia/Tokyo").update(first)).toBe(false);
  expect(await cache().update({ ...snapshot, startedAt: now.getTime() + 0.5 })).toBe(false);
  expect(stored()).toEqual(marker);
  expect(await cache().update({ ...snapshot, startedAt: now.getTime() + 0.75 })).toBe(true);
  expect(cache().read()?.sources[0]?.series[0]?.points[0]?.value).toBe(2000);
  expect(stored()).not.toContain("weightUnit");
});

it("compares a queued refusal against the success saved while the write lock was held", async () => {
  const held = Promise.withResolvers<void>();
  const lock = navigator.locks.request(key, () => held.promise);
  const queued = cache().update(refused);
  const fresh = { ...snapshot, startedAt: now.getTime() + 1 };
  expect(cache().save(fresh)).toBe(true);
  const before = stored();
  held.resolve();
  await lock;
  expect(await queued).toBe(false);
  expect(stored()).toBe(before);
});

it("honours a hide choice from the older tab without rolling back the other daily values", async () => {
  const newer = { ...snapshot, now: new Date(now.getTime() + 1) };
  expect(await cache().update(newer)).toBe(true);
  const older = cache();
  writeOff(owner.webId, ["health.weight", "money"]);
  const accepted = await older.update({
    now,
    sources: [
      {
        ...health,
        series: health.series.map((s) =>
          s.id === "health.weight"
            ? { ...s, suppressed: "hidden", points: [] }
            : { ...s, points: [{ at: "2026-11-10", value: 3000 }] },
        ),
      },
      { ...money, status: "off", series: [] },
    ],
  });
  expect(accepted).toBe(false);
  expect(cache().read()).toMatchObject({
    now: newer.now,
    sources: [
      {
        series: [
          { id: "health.steps", points: [{ value: 2000 }] },
          { id: "health.weight", suppressed: "hidden", points: [] },
        ],
      },
      { id: "money", status: "off", series: [] },
    ],
  });
  expect(stored()).not.toMatch(/weightUnit|money.spending|3000/);
  const redacted = stored();
  expect(await older.update(snapshot)).toBe(false);
  expect(stored()).toBe(redacted);
});

it("removes values hidden while a fresh read waits for the write lock", async () => {
  const held = Promise.withResolvers<void>();
  const lock = navigator.locks.request(key, () => held.promise);
  const queued = cache().update(snapshot);
  writeOff(owner.webId, ["health.weight", "money"]);
  held.resolve();
  await lock;
  expect(await queued).toBe(true);
  expect(stored()).not.toMatch(/weightUnit|money.spending/);
  expect(cache().read()?.sources[0]?.series[1]).toMatchObject({ suppressed: "hidden", points: [] });
  expect(cache().read()?.sources[1]).toMatchObject({ status: "off", series: [] });
});

it("checks the latest read inside the lock and drops queued updates when a copy is cleared", async () => {
  const first = cache();
  const second = cache();
  const held = Promise.withResolvers<void>();
  const lock = navigator.locks.request(key, () => held.promise);
  const queued = first.update(snapshot);
  const newer = { ...snapshot, now: new Date(now.getTime() + 1) };
  expect(second.save(newer)).toBe(true);
  held.resolve();
  await lock;
  expect(await queued).toBe(false);
  expect(cache().read()?.now).toEqual(newer.now);
  const late = second.update(newer);
  second.clear();
  expect(await late).toBe(false);
  expect(stored()).toBeNull();
});

it("checks order without Web Locks and does not claim a save when locking fails", async () => {
  const copy = cache();
  const locks = navigator.locks;
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  try {
    expect(await copy.update(snapshot)).toBe(true);
    expect(await cache().update({ ...snapshot, now: new Date(now.getTime() - 1) })).toBe(false);
  } finally {
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  }
  vi.spyOn(navigator.locks, "request").mockRejectedValueOnce(new Error("Blocked"));
  expect(await copy.update({ now, sources: [] })).toBe(false);
  expect(cache().read()?.sources).toHaveLength(2);
});

it("persists only daily numbers, never record text, raw observations, access errors or URLs of records", () => {
  const copy = cache();
  const unsafe = {
    ...health,
    droppedPoints: 3,
    message: "secret address",
    label: "private",
    series: health.series.map((s) => ({
      ...s,
      notes: "sensitive",
      label: "private",
      url: "https://a.test/file",
    })),
  };
  copy.save({
    now,
    sources: [
      unsafe,
      money,
      {
        id: "calendar",
        label: "Calendar",
        status: "error",
        days: 0,
        message: "secret address",
        series: [],
      },
    ],
  });
  expect(stored()).not.toMatch(/secret|sensitive|private|21:01|1500|https:\/\/a.test\/file/);
  const result = cache().read();
  expect(result?.now).toEqual(now);
  expect(result?.sources[0]).toMatchObject({
    droppedPoints: 3,
    id: "health",
    label: "Health",
    days: 1,
    series: [
      { id: "health.steps", label: "Steps", points: [{ at: "2026-11-10", value: 2000 }] },
      { id: "health.weight", weightUnit: "st", points: [{ at: "2026-11-10", value: 66 }] },
    ],
  });
  expect(result?.sources[1]).toEqual(money);
  expect(result?.sources[2]).toMatchObject({ status: "unread", series: [] });
  expect(cache("Asia/Tokyo").read()).toBeUndefined();
  const other = { ...owner, webId: `${owner.webId}b` };
  localStorage.setItem(insightsCacheKey(other), stored());
  expect(new InsightsCopy(other, "Europe/London").read()).toBeUndefined();
});

it("drops unselected sources even if the choice changed while the pod read was pending", () => {
  const copy = cache();
  copy.save(snapshot);
  copy.save({ now, sources: [{ ...health, status: "off" }, money] });
  expect(stored()).not.toContain("health.weight");
  expect(copy.read()?.sources[0]).toMatchObject({ status: "off", days: 0, series: [] });
  copy.save({ now, sources: [{ ...health, status: "empty", days: 0, series: [] }] });
  expect(copy.read()?.sources[0]?.status).toBe("empty");
});
it("remembers the names of hidden measures for Sources without keeping their values or targets", () => {
  const copy = cache();
  copy.save({
    now,
    sources: [
      { ...health, series: health.series.map((s) => ({ ...s, suppressed: "hidden", goal: 8388 })) },
    ],
  });
  expect(JSON.parse(stored()).sources[0].series).toEqual([
    { id: "health.steps", hidden: true, values: [] },
    { id: "health.weight", hidden: true, values: [] },
  ]);
  expect(stored()).not.toMatch(/\b2000\b|8388|weightUnit|2026-11-10/);
  const restored = copy.read();
  expect(restored?.sources[0]).toMatchObject({
    days: 0,
    status: "found",
    series: [
      { id: "health.steps", points: [], suppressed: "hidden" },
      { id: "health.weight", points: [], suppressed: "hidden" },
    ],
  });
  localStorage.setItem(key, stored().replace('"values":[]', '"values":[["2026-11-10",99]]'));
  expect(copy.read()).toBeUndefined();
});
it("keeps valid step and sleep goals, never a goal for another measure", () => {
  const copy = cache();
  const [steps, weight] = health.series;
  if (!steps || !weight) throw new Error("missing fixture");
  copy.save({
    now,
    sources: [
      {
        ...health,
        series: [
          { ...steps, goal: 8035 },
          { ...weight, goal: 5000 },
          { ...steps, id: "health.sleep", goal: 450 },
        ],
      },
    ],
  });
  const goals = () => copy.read()?.sources[0]?.series.map((s) => s.goal);
  expect(goals()).toEqual([8035, undefined, 450]);
  localStorage.setItem(key, stored().replace("8035", "-1").replace("450", "4000"));
  expect(goals()).toEqual([undefined, undefined, undefined]);
});

it.each(["sign-out", "clear", "off"])("clears this account's saved numbers on %s", (what) => {
  const copy = cache();
  copy.save(snapshot);
  const other = { ...owner, webId: `${owner.webId}x`, storageUrl: "https://elsewhere.test/" };
  const second = new InsightsCopy(other, "Europe/London");
  second.save(snapshot);
  expect(stored()).toBeTruthy();
  if (what === "sign-out") purgeDeviceKeys(owner, [], [localStorage]);
  if (what === "clear") clearCopiedKeys([owner.webId], localStorage);
  if (what === "off") clearOfflineCopies(owner, localStorage);
  expect(copy.read()).toBeUndefined();
  expect(second.read()?.now).toEqual(now);
});

it("rejects a damaged, oversized or mislabelled copy as a whole", () => {
  const copy = cache();
  expect(copy.read()).toBeUndefined();
  copy.save(snapshot);
  const valid = stored();
  for (const bad of [
    "{",
    " ".repeat(MAX_CACHE_CHARS + 1),
    valid.replace("health.steps", "health.extra"),
    valid.replace("health.steps", "calendar.events"),
    valid.replace("2026-11-10", "2026-02-30"),
    valid.replace("2000", '"0"'),
    valid.replace('["2026-11-10",2000]', '["2026-11-10",null]'),
    valid.replace("health", "unknown"),
    valid.replace('"found"', '"unknown"'),
    valid.replace('"found"', '"empty"'),
    valid.replace('"money"', '"health"'),
    valid.replace('"money"', '["money"]'),
    valid.replace('"series":[', `"series":[${"{},".repeat(65)}`),
    valid.replace("health.weight", "health.steps"),
    valid.replace('["2026-11-10",2000]', '["2026-11-10",2000],["2026-11-10",4000]'),
    valid.replace(String(now.getTime()), '"date"'),
    valid.replace('"now":', '"startedAt":"late","now":'),
    valid.replace("2026-11-10", "1998-01-01"),
  ]) {
    expect(bad).not.toBe(valid);
    localStorage.setItem(key, bad);
    expect(copy.read()).toBeUndefined();
  }
});
it("clears older data when a newer copy would exceed the offline limit", () => {
  const copy = cache();
  copy.save(snapshot);
  expect(copy.save({ now, sources: [{ ...money, id: "x".repeat(MAX_CACHE_CHARS) }] })).toBe(false);
  expect(stored()).toBeNull();
});
it("forgets a previous read if storage fills up, and survives storage being blocked", () => {
  const copy = cache();
  copy.save(snapshot);
  const proto = Object.getPrototypeOf(localStorage);
  const fail = () => {
    throw new Error("blocked");
  };
  vi.spyOn(proto, "setItem").mockImplementation(fail);
  expect(copy.save(snapshot)).toBe(false);
  expect(stored()).toBeNull();
  vi.spyOn(proto, "getItem").mockImplementation(fail);
  vi.spyOn(proto, "removeItem").mockImplementation(fail);
  expect(copy.read()).toBeUndefined();
  expect(() => copy.clear()).not.toThrow();
});

it("restores older daily numbers only from a requested year and guards its date bounds", () => {
  const earlier = (at: string) => ({
    sources: [
      { ...health, series: health.series.map((s) => ({ ...s, points: [{ at, value: 77 }] })) },
    ],
    now,
  });
  const year = { ...earlier("2025-11-11"), year: true as const };
  expect(cache().save(year)).toBe(true);
  expect(cache().read()?.year).toBe(true);
  expect(cache().read()?.sources[0]?.series[0]?.points).toEqual([{ at: "2025-11-11", value: 77 }]);
  expect(cache().save(earlier("2025-11-11"))).toBe(true);
  expect(cache().read()).toBeUndefined();
  expect(cache().save({ ...earlier("2025-11-10"), year: true })).toBe(true);
  expect(cache().read()).toBeUndefined();
});
