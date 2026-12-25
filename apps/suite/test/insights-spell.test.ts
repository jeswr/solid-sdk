// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type AlignedPoint,
  beyondChance,
  insights,
  laggedCorrelation,
  pearson,
  type Series,
  shiftDay,
} from "@jeswr/suite-insights";
import { describe, expect, it } from "vitest";
import { pickedPair, steadyFindings } from "../src/apps/insights/lib/presentation";
import { restsOnSpell } from "../src/apps/insights/lib/spell";
import { formatDays } from "../src/lib/dates";

/** Numbers from 0 up to 1 (Mulberry32), the same ones for each seed. */
function numbers(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
const START = "2026-01-01";
interface World {
  /** How closely x and y go together from day to day. */
  link: number;
  spell: boolean;
  counts: boolean;
}
/** Two measures over 40 to 180 days that each carry over a little from one day to the next. */
function twoMeasures(next: () => number, { link, spell, counts }: World): AlignedPoint[] {
  const between = (low: number, high: number) => low + next() * (high - low);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const length = Math.floor(between(40, 181));
  const carrying = (carried: number) => {
    let last = normal();
    return Array.from({ length }, () => {
      last = carried * last + Math.sqrt(1 - carried ** 2) * normal();
      return last;
    });
  };
  const [own, other] = [carrying(between(0, 0.6)), carrying(between(0, 0.6))];
  const days = Math.floor(between(3, 11));
  const at = Math.floor(between(0, length - days + 1));
  const shift = () => (spell ? between(2, 4) * (next() < 0.5 ? -1 : 1) : 0);
  const [byX, byY] = [shift(), shift()];
  const [usualX, usualY] = [between(1, 6), between(1, 6)];
  // So many that day, as with plays or tasks: whole, never below none, and further spread upwards.
  const told = (value: number, usual: number) =>
    counts ? Math.max(0, Math.round((Math.sqrt(usual) + value / 2) ** 2)) : value;
  return own.map((x, i) => {
    const inSpell = i >= at && i < at + days;
    const y = link * x + Math.sqrt(1 - link ** 2) * (other[i] as number);
    return {
      day: shiftDay(START, i),
      x: told(x + (inSpell ? byX : 0), usualX),
      y: told(y + (inSpell ? byY : 0), usualY),
    };
  });
}
/** Of `runs` pairs, the share called linked without the check for a spell, and with it. */
function share(runs: number, world: (next: () => number) => World) {
  const next = numbers(20261225);
  let [before, after] = [0, 0];
  for (let run = 0; run < runs; run++) {
    const pairs = twoMeasures(next, world(next));
    const { coefficient } = pearson(
      pairs.map((p) => p.x as number),
      pairs.map((p) => p.y as number),
    );
    if (coefficient === null || !beyondChance(pairs, coefficient, 3)) continue;
    before++;
    if (!restsOnSpell(pairs)) after++;
  }
  return { before: before / runs, after: after / runs };
}
const pairsOf = (length: number, x: (i: number) => number, y: (i: number) => number, step = 1) =>
  Array.from({ length }, (_, i) => ({ day: shiftDay(START, i * step), x: x(i), y: y(i) }));
const [a, b] = [(i: number) => (i * 11) % 40, (i: number) => (i * 17) % 40];

describe("a link that rests on one spell", () => {
  it.each([
    false,
    true,
  ])("is hardly ever told of between unrelated measures (counts: %s)", (counts) => {
    const { before, after } = share(1500, () => ({ link: 0, spell: true, counts }));
    // Before the check, this is what went wrong.
    expect(before).toBeGreaterThan(0.02);
    expect(after).toBeLessThanOrEqual(0.01);
  });
  it.each([false, true])("keeps moderate links that are there all along (counts: %s)", (counts) => {
    const { before, after } = share(600, (next) => ({
      link: 0.4 + next() * 0.2,
      spell: false,
      counts,
    }));
    expect(before).toBeGreaterThan(0.8);
    expect(after / before).toBeGreaterThan(0.97);
  });
  it("names the days, whichever way the two went", () => {
    const ill = (i: number) => (i >= 20 && i < 26 ? 90 : 0);
    for (const way of [1, -1]) {
      const spell = restsOnSpell(
        pairsOf(
          60,
          (i) => a(i) + ill(i),
          (i) => b(i) + way * ill(i),
        ),
      );
      expect(spell).toMatchObject({
        from: expect.stringMatching(/^2026-01-2[12]$/),
        to: "2026-01-26",
      });
    }
  });
  it("doesn't depend on the units", () => {
    const pairs = pairsOf(60, a, (i) => a(i) + b(i));
    expect(restsOnSpell(pairs)).toBeNull();
    expect(restsOnSpell(pairs.map((p) => ({ ...p, x: p.x * 1e-9, y: p.y * 1e9 })))).toBeNull();
  });
  it("finds the same spell after scaling finite readings whose squares overflow or vanish", () => {
    const next = numbers(251226);
    let spells = 0;
    for (let run = 0; run < 40; run++) {
      const pairs = twoMeasures(next, { link: 0, spell: true, counts: false }).filter(
        () => next() > 0.2,
      );
      const original = restsOnSpell(pairs);
      if (original) spells++;
      const scaled = pairs.map(({ day, x, y }) => ({
        day,
        x: (x as number) * 1e-175,
        y: (y as number) * 1e180,
      }));
      expect(restsOnSpell(scaled)).toEqual(original);
    }
    expect(spells).toBeGreaterThan(20);
    expect(restsOnSpell(pairsOf(20, () => 0, b))).toBeNull();
  });
  it("finds nothing else to go on where the other days never vary", () => {
    const once = (i: number) => (i >= 30 && i < 34 ? i - 28 : 0);
    expect(restsOnSpell(pairsOf(60, once, once))).toMatchObject({ to: "2026-02-03" });
    // Every day but one long after falls within ten days.
    const together = pairsOf(14, a, a).map((p, i) =>
      i < 8 ? p : { ...p, day: shiftDay(START, i < 13 ? i : 40) },
    );
    expect(restsOnSpell(together.slice(4))).not.toBeNull();
    expect(restsOnSpell(pairsOf(20, () => 3, a))).toBeNull();
  });
  it("counts days, not records, and leaves enough of a short time to go by", () => {
    expect(restsOnSpell(pairsOf(26, a, a, 7))).toBeNull();
    expect(restsOnSpell(pairsOf(14, a, a))).toBeNull();
  });
});

describe("what someone is told", () => {
  const series = (id: string, value: (i: number) => number): Series => ({
    id,
    label: "Thing",
    unit: "u",
    aggregation: "sum",
    points: Array.from({ length: 60 }, (_, i) => ({ at: shiftDay(START, i), value: value(i) })),
  });
  const noise = [numbers(104), numbers(1104)] as const;
  const [quietX, quietY] = noise.map((next) => Array.from({ length: 60 }, next)) as [
    number[],
    number[],
  ];
  const away = (i: number) => (i >= 40 && i < 44 ? 1 : 0);
  const steps = series("health.steps", (i) => 5000 + 3000 * (quietX[i] as number) + 4000 * away(i));
  const sleep = series("health.sleep", (i) => 400 + 60 * (quietY[i] as number) + 80 * away(i));
  const rate = series("health.heartRate", (i) => 60 + 8 * (quietX[i] as number) + (i % 3));
  it("names the days in Compare, where a person picked the two", () => {
    const told = pickedPair(laggedCorrelation(steps, sleep, "UTC"), 0, 3);
    expect(told.linked).toBe(false);
    expect(told.verdict).toBe("No steady link.");
    expect(told.why).toBe(
      `Much of this comes from ${formatDays("2026-02-11", "2026-02-13")}. On the other days they go together much less.`,
    );
  });
  it("doesn't blame a few days for a slow drift", () => {
    const rising = laggedCorrelation(
      series("health.steps", (i) => 100 * i + 900 * (quietX[i] as number)),
      series("health.sleep", (i) => i + 9 * (quietY[i] as number)),
      "UTC",
    );
    expect(pickedPair(rising, 0, 2).verdict).toBe("This could be chance.");
  });
  it("leaves it out of Overview and keeps the others, up to a limit", () => {
    const all = [steps, rate, sleep];
    // Nothing else stops this link: it is stronger than chance would give.
    expect(insights(all, { timeZone: "UTC" }).map((f) => [f.xId, f.yId])).toContainEqual([
      "health.steps",
      "health.sleep",
    ]);
    const found = steadyFindings(all, "UTC");
    expect(found.map((f) => [f.xId, f.yId])).toEqual([["health.steps", "health.heartRate"]]);
    expect(steadyFindings(all, "UTC", 0)).toEqual([]);
  });
});
