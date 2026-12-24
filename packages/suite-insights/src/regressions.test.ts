// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import {
  alignDailyPoints,
  beyondChance,
  calendarDay,
  dailySeries,
  insights,
  pearson,
  type Series,
  shiftDay,
} from "./index.js";

const sequence = (id: string, offset = 0): Series => ({
  id,
  label: id,
  unit: "units",
  aggregation: "mean",
  points: Array.from({ length: 90 }, (_, i) => ({
    at: shiftDay("2026-01-01", i + offset),
    value: ((i * 17) % 31) + (i % 7) ** 2,
  })),
});
describe("analysis regression coverage", () => {
  it("checks every prepared day and treats nonfinite values on either side as missing", () => {
    const series = (a: number, b: number) => [
      { day: "2026-02-28", value: a, count: 1 },
      { day: "2026-03-01", value: b, count: 1 },
      { day: "2026-03-02", value: 0, count: 1 },
    ];
    const x = series(Number.NaN, 2);
    const y = series(1, Number.POSITIVE_INFINITY);
    const invalid = [...x, { day: "2026-02-30", value: 5, count: 1 }];
    expect(() => alignDailyPoints(invalid, y)).toThrow(RangeError);
    expect(() => alignDailyPoints(x, invalid)).toThrow(RangeError);
    const zero = { day: "2026-03-02", x: 0, y: 0 };
    expect(alignDailyPoints(x, y)).toEqual([zero]);
    for (const missing of ["null", "zero"] as const) {
      const gap = missing === "null" ? null : 0;
      expect(alignDailyPoints(x, y, { missing })).toEqual([
        { day: "2026-02-28", x: gap, y: 1 },
        { day: "2026-03-01", x: 2, y: gap },
        zero,
      ]);
    }
  });
  it("caches the calendar formatter per time zone across callers", () => {
    const formatterSpy = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    try {
      for (let i = 0; i < 10; i++) calendarDay(0, "Africa/Abidjan");
      dailySeries([{ at: 0, value: 1 }], "Africa/Abidjan", "sum");
      expect(new Set(formatterSpy.mock.contexts).size).toBe(1);
      calendarDay(0, "Pacific/Marquesas");
      expect(new Set(formatterSpy.mock.contexts).size).toBe(2);
    } finally {
      formatterSpy.mockRestore();
    }
  });
  it("aligns prepared days with the default lag and missing policy", () => {
    expect(
      alignDailyPoints(
        [{ day: "2026-01-01", value: 1, count: 1 }],
        [{ day: "2026-01-01", value: 2, count: 1 }],
      ),
    ).toEqual([{ day: "2026-01-01", x: 1, y: 2 }]);
  });
  it("discovers both lag directions independently of series ordering", () => {
    const x = sequence("Steps"),
      y = sequence("Sleep", 1);
    const forward = insights([x, y], { timeZone: "UTC" }).find((f) => f.lagDays === 1);
    const reverse = insights([y, x], { timeZone: "UTC" }).find((f) => f.lagDays === -1);
    expect(forward?.correlation).toEqual(reverse?.correlation);
    expect(forward?.correlation.coefficient).toBeCloseTo(1);
    expect(forward?.correlation.n).toBe(90);
  });
  it("keeps only the highest-ranked lag per unordered pair before limiting findings", () => {
    const trend = (id: string, sign = 1): Series => ({
      ...sequence(id),
      points: sequence(id).points.map((point, i) => ({
        ...point,
        value: sign * (i + 10 * Math.sin(i / 3)),
      })),
    });
    const input = [trend("Steps"), trend("Sleep", -1), trend("Music")];
    const result = insights(input, { timeZone: "UTC", limit: 6 });
    expect(result).toHaveLength(3);
    expect(new Set(result.map((f) => JSON.stringify([f.xId, f.yId].sort()))).size).toBe(3);
    expect(result.every((f) => f.lagDays === 0 && f.correlation.n === 90)).toBe(true);
    expect(insights(input, { timeZone: "UTC", lags: [1, 0, -1], limit: 6 })).toEqual(result);
    const tied = insights(input.slice(0, 2), { timeZone: "UTC", lags: [1, -1] });
    expect(tied).toHaveLength(1);
    expect(tied[0]?.lagDays).toBe(-1);
    expect(insights(input.slice(0, 2), { timeZone: "UTC", lags: [-1, 1] })).toEqual(tied);

    const x = sequence("Walk"),
      y = sequence("Rest", 1);
    const forward = insights([x, y], { timeZone: "UTC" });
    const reverse = insights([y, x], { timeZone: "UTC" });
    expect(forward).toHaveLength(1);
    expect(reverse).toHaveLength(1);
    expect(forward[0]?.lagDays).toBe(1);
    expect(reverse[0]?.lagDays).toBe(-1);
  });
  it("leaves room for weaker pairs when a strong autocorrelated pair leads every lag", () => {
    const trend = (id: string, noise = 0): Series => ({
      ...sequence(id),
      points: sequence(id).points.map((point, i) => ({
        ...point,
        value: i + 10 * Math.sin(i / 3) + (i % 2) * noise,
      })),
    });
    const result = insights([trend("Steps"), trend("Sleep"), trend("Music", 30)], {
      timeZone: "UTC",
      limit: 2,
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ xId: "Steps", yId: "Sleep", lagDays: 0 });
    expect(result[1]?.yId).toBe("Music");
  });
  it("sentence-cases labels while preserving currency codes and initialisms", () => {
    const result = insights(
      [{ ...sequence("Spending (GBP)"), unit: "GBP" }, sequence("GBP balance")],
      { timeZone: "UTC", lags: [0] },
    );
    expect(result[0]?.description).toContain("spending (GBP)");
    expect(result[0]?.description).toContain("GBP balance");
    expect(result[0]?.description).not.toContain("gbp");
  });
  it("rejects relative floating-point noise without suppressing real variation or small units", () => {
    const tinyVariation = [1e12, 1e12 + 0.1, 1e12 - 0.1];
    expect(pearson(tinyVariation, [1, 2, 3]).strength).toBe("no variation");
    expect(pearson([1, 2, 3], [1, 1 + 1e-8, 1 - 1e-8]).coefficient).toBeNull();
    expect(pearson([0, 0, 0], [1, 2, 3]).coefficient).toBeNull();
    expect(pearson([1, 2, 3], [0, 0, 0]).coefficient).toBeNull();
    expect(pearson([1e-100, 2e-100, 3e-100], [3, 2, 1]).coefficient).toBeCloseTo(-1);
    expect(pearson([1e12, 2e12, 3e12], [1, 2, 3]).coefficient).toBeCloseTo(1);
  });
  // A loose wall-clock guard: shared CI runners vary too much for a tight budget, but a
  // quadratic regression on 100,000 observations would still blow far past it.
  it("analyses over 100,000 raw observations across multiple pairs and lags without a quadratic blow-up", () => {
    const start = Date.parse("2026-01-01T00:00:00Z");
    const raw = {
      ...sequence("Heart rate"),
      points: Array.from({ length: 100_001 }, (_, i) => ({
        at: start + i * 100_000,
        value: 60 + (i % 120),
      })),
    };
    const input = [
      raw,
      sequence("Steps"),
      sequence("Sleep"),
      sequence("Music"),
      sequence("Spending"),
    ];
    const before = performance.now();
    const result = insights(input, { timeZone: "Europe/London" });
    expect(performance.now() - before).toBeLessThan(10_000);
    expect(result.length).toBeGreaterThan(0);
  });
});

// AUTHORED-BY Claude Opus 5.6
it("tells a link from chance the same way for one pair as among many", () => {
  const pairs = (days: number, y: (i: number) => number) =>
    Array.from({ length: days }, (_, i) => ({
      day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      x: (i * 11) % 35,
      y: y(i),
    }));
  const same = pairs(35, (i) => (i * 11) % 35);
  expect(beyondChance(same, 1, 100)).toBe(true);
  expect(beyondChance(same.slice(0, 13), 1, 1)).toBe(false);
  // A link that goes the other way once the drift is gone, or that has nothing left, isn't one.
  expect(beyondChance(same, -1, 1)).toBe(false);
  expect(
    beyondChance(
      pairs(35, () => 3),
      0.5,
      1,
    ),
  ).toBe(false);
  // The same link says less the more of them are looked at.
  const rough = pairs(35, (i) => ((i * 11) % 35) + ((i * 17) % 35) * 1.1);
  const { coefficient } = pearson(
    rough.map((p) => p.x),
    rough.map((p) => p.y),
  );
  expect(beyondChance(rough, coefficient as number, 1)).toBe(true);
  expect(beyondChance(rough, coefficient as number, 1e6)).toBe(false);
});

describe("things that changed together only once", () => {
  /** Days that go their own way, the same ones for each seed. */
  const noise = (seed: number) => {
    let state = seed;
    const next = () => {
      // Mulberry32: two seeds give two series that have nothing to do with each other.
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return (((mixed ^ (mixed >>> 14)) >>> 0) + 0.5) / 4294967296;
    };
    return () => Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());
  };
  const Runs = 100;
  /** How many of a hundred unrelated pairs are called linked when both also have `extra`. */
  const claimed = (length: number, extra: (i: number, side: "x" | "y") => number) => {
    let count = 0;
    for (let run = 0; run < Runs; run++) {
      const [a, b] = [noise(run * 7919 + 1), noise(run * 104729 + 2)];
      const pairs = Array.from({ length }, (_, i) => ({
        day: shiftDay("2026-01-01", i),
        x: a() + extra(i, "x"),
        y: b() + extra(i, "y"),
      }));
      const { coefficient } = pearson(
        pairs.map((p) => p.x),
        pairs.map((p) => p.y),
      );
      if (Math.abs(coefficient as number) >= 0.3 && beyondChance(pairs, coefficient as number, 108))
        count++;
    }
    return count;
  };
  it.each([60, 120])("rarely links two that stepped up once, over %i days", (length) => {
    for (const size of [4, 8, 10])
      for (const apart of [0, 1, 2]) {
        const at = Math.floor(length * 0.45);
        const step = claimed(length, (i, side) =>
          i >= at + (side === "y" ? apart : 0) ? size : 0,
        );
        expect(step, `${size} up, ${apart} days apart`).toBeLessThanOrEqual(5);
      }
  });
  it("rarely links two that were both unusual for one spell", () => {
    for (const days of [5, 14])
      expect(
        claimed(90, (i) => (i >= 30 && i < 30 + days ? 5 : 0)),
        `${days} days`,
      ).toBeLessThan(10);
  });
  it("still finds what goes together day by day, also across a step", () => {
    let found = 0;
    for (let run = 0; run < Runs; run++) {
      const [a, b] = [noise(run * 7919 + 1), noise(run * 104729 + 2)];
      const pairs = Array.from({ length: 90 }, (_, i) => {
        const x = a();
        const step = i >= 40 ? 3 : 0;
        return { day: shiftDay("2026-01-01", i), x: x + step, y: x + 0.7 * b() + step };
      });
      if (beyondChance(pairs, 0.8, 108)) found++;
    }
    expect(found).toBeGreaterThan(95);
  });
});
