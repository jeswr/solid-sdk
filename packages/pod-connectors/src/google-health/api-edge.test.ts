// AUTHORED-BY Claude Fable 5.2
/**
 * Provider-boundary edges of the Google Health client: hostile field shapes, source-identity
 * bounds, deterministic tie-breaks and the request loop's refusal, retry and abort paths.
 * Fixtures are synthetic; retries run on fake timers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunBudget } from "../core/budget.js";
import { IntegrationAuthError, IntegrationSyncError, RateLimitedError } from "../core/errors.js";
import type { ImportContext } from "../core/types.js";
import {
  API,
  fetchRollup,
  fetchWindow,
  nativeSource,
  parsePoint,
  parseRollup,
  point,
  preferred,
  RollupRangeError,
  timestamp,
} from "./api.js";
import { EXERCISE, HEART_RATE, SLEEP, STEPS } from "./fixtures.js";

type Raw = Record<string, unknown>;
const sampleTime = (extra: Raw) => ({
  ...HEART_RATE,
  heartRate: {
    ...HEART_RATE.heartRate,
    sampleTime: { ...HEART_RATE.heartRate.sampleTime, ...extra },
  },
});
const sleep = (extra: Raw) => ({ ...SLEEP, sleep: { ...SLEEP.sleep, ...extra } });
const WINDOW = {
  start: Date.parse("2026-06-08T00:00:00Z"),
  end: Date.parse("2026-06-09T00:00:00Z"),
};
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
function context(api: typeof fetch, signal?: AbortSignal) {
  const calls = vi.fn(api);
  return { ctx: { api: calls, signal } as unknown as ImportContext, calls };
}
const budget = () => new RunBudget("google-health");

afterEach(() => vi.useRealTimers());

describe("Google Health value parsing edges", () => {
  it("bounds civil UTC offsets at fourteen hours and refuses instants before the epoch", () => {
    expect(timestamp("2026-06-08T07:00:00+14:00")).toBe("2026-06-07T17:00:00.000Z");
    expect(timestamp("2026-06-08T07:00:00+14:01")).toBeUndefined();
    expect(timestamp("2026-06-08T07:00:00+13:60")).toBeUndefined();
    expect(timestamp("2026-06-08T07:00:00-15:00")).toBeUndefined();
    // 1970 passes the calendar check, but the offset moves the instant before the epoch.
    expect(timestamp("1970-01-01T00:30:00+01:00")).toBeUndefined();
    expect(timestamp("1970-01-01T01:00:00+01:00")).toBe("1970-01-01T00:00:00.000Z");
  });

  it.each([
    [{ civilTime: { date: { year: "2026", month: 6, day: 8 } } }, "shape"],
    [{ civilTime: { date: { year: 2026, month: 6.5, day: 8 } } }, "shape"],
    [{ civilTime: { date: { year: 2026, month: 6, day: 8 }, time: "07:12" } }, "shape"],
    [{ civilTime: { date: { year: 2026, month: 6, day: 8 }, time: { nanos: 1e9 } } }, "value"],
  ])("refuses civil time %j as %s", (extra, reason) => {
    expect(parsePoint("heart-rate", sampleTime(extra))).toBe(reason);
  });

  it("bounds the data-source identity by member count and total length, ignoring null leaves", () => {
    const wide = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i]));
    expect(parsePoint("heart-rate", { ...HEART_RATE, dataSource: wide })).toBe("value");
    const { k32: _, ...fits } = wide;
    expect(point("heart-rate", { ...HEART_RATE, dataSource: fits })?.source).toContain("k31=31");
    // Each leaf is within its own 256-character bound; together they exceed the key bound.
    const long = Object.fromEntries(
      Array.from({ length: 5 }, (_, i) => [`k${i}`, "x".repeat(250)]),
    );
    expect(parsePoint("heart-rate", { ...HEART_RATE, dataSource: long })).toBe("value");
    const plain = point("heart-rate", { ...HEART_RATE, dataSource: { platform: "FITBIT" } });
    const sparse = point("heart-rate", {
      ...HEART_RATE,
      dataSource: { platform: "FITBIT", device: null, application: undefined },
    });
    expect(sparse?.source).toBe('platform="FITBIT"');
    expect(sparse?.key).toBe(plain?.key);
  });

  it("recognises a native source only for its own data type and resource grammar", () => {
    const weight = `${API}/users/me/dataTypes/weight/dataPoints/abc-1`;
    expect(nativeSource(weight, "weight")).toBe(weight);
    expect(nativeSource(weight, "sleep")).toBeUndefined();
    expect(nativeSource(`${API}/users/me/dataTypes/weight`, "weight")).toBeUndefined();
    expect(nativeSource(`${weight}/../x`, "weight")).toBeUndefined();
    expect(nativeSource(`${API}/${"u".repeat(514)}`, "weight")).toBeUndefined();
    expect(nativeSource(undefined, "weight")).toBeUndefined();
  });

  it("propagates unexpected failures instead of reporting them as refusals", () => {
    const hostile = (member: string) =>
      Object.defineProperty({}, member, {
        enumerable: true,
        get: () => {
          throw new RangeError("hostile getter");
        },
      });
    expect(() => parsePoint("heart-rate", hostile("heartRate"))).toThrow(RangeError);
    expect(() => parseRollup("steps", hostile("civilStartTime"))).toThrow(RangeError);
  });

  it("accepts an exercise summary without a distance and a sleep without metadata", () => {
    const run = point("exercise", {
      ...EXERCISE,
      exercise: { ...EXERCISE.exercise, metricsSummary: { steps: "10" } },
    });
    expect(run?.activity).toBe("Running");
    expect(run?.distanceKm).toBeUndefined();
    expect(point("sleep", sleep({ metadata: undefined }))?.pending).toBe(false);
    expect(point("sleep", sleep({ metadata: { processed: false } }))?.pending).toBe(true);
    expect(parsePoint("sleep", sleep({ metadata: [] }))).toBe("shape");
    expect(parsePoint("sleep", sleep({ metadata: 5 }))).toBe("shape");
  });

  it("refuses overlapping sleep stages after sorting them", () => {
    const [light, deep] = SLEEP.sleep.stages;
    const overlap = { ...deep, startTime: "2026-06-08T23:00:00Z" };
    expect(parsePoint("sleep", sleep({ stages: [overlap, light] }))).toBe("value");
    expect(point("sleep", sleep({ stages: [deep, light] }))?.stages?.map((s) => s.label)).toEqual([
      "light",
      "deep",
    ]);
  });

  it("reads an omitted proto3 rollup field as zero for distance and calories", () => {
    const bucket = { civilStartTime: STEPS.civilStartTime, civilEndTime: STEPS.civilEndTime };
    expect(parseRollup("distance", { ...bucket, distance: {} })).toEqual({
      type: "distance",
      date: "2026-06-08",
      value: 0,
    });
    expect(parseRollup("total-calories", { ...bucket, totalCalories: {} })).toMatchObject({
      value: 0,
    });
    expect(parseRollup("total-calories", { ...bucket, totalCalories: { kcalSum: -1 } })).toBe(
      "value",
    );
  });

  it("picks the same winner in either order: update time, then value, then serialisation", () => {
    const dated = { updateTime: "2026-06-09T07:00:00.000Z", value: 1 };
    const undated = { value: 9 };
    expect(preferred(dated, undated)).toBe(dated);
    expect(preferred(undated, dated)).toBe(dated);
    const valued = { value: 0 };
    const unvalued = {};
    expect(preferred(valued, unvalued)).toBe(valued);
    expect(preferred(unvalued, valued)).toBe(valued);
    const left = { tag: "a" } as { updateTime?: string; value?: number };
    const right = { tag: "b" } as { updateTime?: string; value?: number };
    expect(preferred(left, right)).toBe(right);
    expect(preferred(right, left)).toBe(right);
    expect(preferred(left, left)).toBe(left);
  });
});

describe("Google Health request loop", () => {
  it("re-authorises on a 403 whose error list holds no recognisable quota reason", async () => {
    const { ctx, calls } = context(async () =>
      json(403, { error: { errors: [null, "rateLimitExceeded", { reason: 7 }], details: "x" } }),
    );
    await expect(fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end)).rejects.toThrow(
      IntegrationAuthError,
    );
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a range field violation",
      {
        details: [
          null,
          { fieldViolations: "range" },
          { fieldViolations: [null, { field: 7 }, { field: "pageSize" }, { field: "range.end" }] },
        ],
      },
    ],
    ["a bare range field", { message: 7, details: [{ fieldViolations: [{ field: "range" }] }] }],
    ["an error message naming the end", { message: "Invalid END date" }],
  ])("reports a dailyRollUp 400 with %s as a refused range", async (_, error) => {
    const { ctx } = context(async () => json(400, { error }));
    await expect(fetchRollup(ctx, "steps", WINDOW, budget(), 4)).rejects.toThrow(RollupRangeError);
  });

  it.each([
    ["no error envelope", { message: "range" }],
    ["an array envelope", { error: [] }],
    [
      "details that are not a list",
      { error: { details: { fieldViolations: [{ field: "range" }] } } },
    ],
    [
      "violations of other fields",
      { error: { details: [{ fieldViolations: [{ field: "ranger" }, { field: "pageSize" }] }] } },
    ],
    ["no details", { error: { message: "arranged badly" } }],
  ])("keeps a dailyRollUp 400 with %s a plain failure", async (_, body) => {
    const { ctx, calls } = context(async () => json(400, body));
    const failure = await fetchRollup(ctx, "steps", WINDOW, budget(), 4).catch((e) => e);
    expect(failure).toBeInstanceOf(IntegrationSyncError);
    expect(failure).not.toBeInstanceOf(RollupRangeError);
    expect(failure.status).toBe(400);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("does not read a list request's 400 as a refused range", async () => {
    const { ctx } = context(async () => json(400, { error: { message: "bad range" } }));
    const failure = await fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end).catch(
      (e) => e,
    );
    expect(failure).not.toBeInstanceOf(RollupRangeError);
    expect(failure.status).toBe(400);
  });

  it("backs off exponentially on 5xx without Retry-After, then fails with the status", async () => {
    vi.useFakeTimers();
    const { ctx, calls } = context(async () => json(503, {}, { "retry-after": "soon" }));
    const outcome = fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end).catch((e) => e);
    for (const [wait, seen] of [
      [999, 1],
      [1, 2],
      [1999, 2],
      [1, 3],
      [3999, 3],
      [1, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait);
      expect(calls).toHaveBeenCalledTimes(seen);
    }
    const failure = await outcome;
    expect(failure).toBeInstanceOf(IntegrationSyncError);
    expect(failure).not.toBeInstanceOf(RateLimitedError);
    expect(failure.status).toBe(503);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("recovers when a retried 5xx is followed by a page", async () => {
    vi.useFakeTimers();
    let n = 0;
    const { ctx, calls } = context(async () =>
      n++ === 0 ? json(500, {}) : json(200, { dataPoints: [] }),
    );
    const outcome = fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(outcome).resolves.toMatchObject({ points: [], received: 0 });
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it("does not wait on a Retry-After beyond a minute", async () => {
    const slow = context(async () => json(503, {}, { "retry-after": "61" }));
    const failure = await fetchWindow(slow.ctx, "weight", WINDOW, budget(), 4, WINDOW.end).catch(
      (e) => e,
    );
    expect(failure.status).toBe(503);
    expect(slow.calls).toHaveBeenCalledTimes(1);
    const limited = context(async () => json(429, {}, { "retry-after": "3600" }));
    const throttled = await fetchWindow(
      limited.ctx,
      "weight",
      WINDOW,
      budget(),
      4,
      WINDOW.end,
    ).catch((e) => e);
    expect(throttled).toBeInstanceOf(RateLimitedError);
    expect(throttled.retryAfterSeconds).toBe(3600);
    expect(limited.calls).toHaveBeenCalledTimes(1);
  });

  it("stops before a backoff when the run was cancelled during the request", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled by caller");
    const { ctx, calls } = context(async () => {
      controller.abort(reason);
      return json(503, {});
    }, controller.signal);
    await expect(fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end)).rejects.toBe(reason);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending backoff and removes its timer", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reason = new Error("cancelled while waiting");
    const { ctx, calls } = context(async () => json(503, {}), controller.signal);
    const outcome = fetchWindow(ctx, "weight", WINDOW, budget(), 4, WINDOW.end).catch((e) => e);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(reason);
    expect(await outcome).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("counts an unrecognised rollup bucket separately from an invalid value", async () => {
    const day = { civilStartTime: STEPS.civilStartTime, civilEndTime: STEPS.civilEndTime };
    const { ctx } = context(async () =>
      json(200, {
        rollupDataPoints: [STEPS, { ...day, steps: "many" }, { ...day, steps: { countSum: -1 } }],
      }),
    );
    const batch = await fetchRollup(ctx, "steps", WINDOW, budget(), 4);
    expect(batch).toMatchObject({ received: 3, skipped: 2, unrecognised: 1, conflicts: 0 });
    expect(batch.totals).toEqual([{ type: "steps", date: "2026-06-08", value: 6120 }]);
  });
});
