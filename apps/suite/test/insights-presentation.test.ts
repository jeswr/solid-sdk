// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type Finding,
  insights,
  laggedCorrelation,
  type Series,
  shiftDay,
} from "@jeswr/suite-insights";
import { describe, expect, it } from "vitest";
import { APPS, recordsLink } from "../src/apps/insights/lib/apps";
import { drawn, duration, inSentence, metric } from "../src/apps/insights/lib/metrics";
import {
  availableSeries,
  changeText,
  compareDays,
  describeFinding,
  goesWith,
  lastSevenDays,
  longEnough,
  notices,
  pairVerdict,
  pickedPair,
  sameEveryWeekday,
  steadyFindings,
  weekDays,
  weeksBack,
  wholeDays,
} from "../src/apps/insights/lib/presentation";

const now = new Date("2026-11-11T12:00:00Z");
const today = "2026-11-11";
/** One value a day, the last of them yesterday. */
const daily = (id: string, values: readonly number[], unit = "u"): Series => ({
  id,
  label: "Thing",
  unit,
  aggregation: "sum",
  points: values.map((value, i) => ({ at: shiftDay(today, i - values.length), value })),
});
const repeat = (length: number, value: (i: number) => number) =>
  Array.from({ length }, (_, i) => value(i));

describe("the last seven days", () => {
  it("needs at least three observations in both weeks to describe a change in an average", () => {
    const points = daily(
      "journal.mood",
      repeat(14, (i) => (i < 7 ? 3 : 4)),
    );
    const weeks = (before: number, latest: number) =>
      lastSevenDays(
        {
          ...points,
          points: points.points.filter((_, i) => i < before || (i >= 7 && i < 7 + latest)),
        },
        now,
        "UTC",
      );
    expect(weeks(7, 1)).toEqual({ value: 4, days: 1, delta: null });
    expect(weeks(1, 7).delta).toBeNull();
    expect(weeks(2, 2).delta).toBeNull();
    expect(weeks(3, 3).delta).toBe(1);
  });
  it("averages a daily measure and leaves today and gaps out", () => {
    const steps = daily("health.steps", [...repeat(7, () => 5000), ...repeat(7, () => 6000)]);
    const withToday = { ...steps, points: [...steps.points, { at: today, value: 10 }] };
    expect(lastSevenDays(withToday, now, "UTC")).toEqual({
      value: expect.closeTo(6000),
      days: 7,
      delta: expect.closeTo(1000),
    });
    const gaps = { ...steps, points: steps.points.slice(0, 10) };
    expect(lastSevenDays(gaps, now, "UTC")).toMatchObject({ value: 6000, days: 3 });
  });
  it("sees no change in a residue of adding up pence", () => {
    expect(changeText(daily("money.spending.GBP", [], "GBP"), 1.8e-15)).toBe(
      "Same as the week before",
    );
  });
  it("adds up what is counted, such as spending", () => {
    const spending = daily(
      "money.spending.GBP",
      repeat(14, (i) => (i < 7 ? 10 : 20)),
      "GBP",
    );
    expect(lastSevenDays(spending, now, "UTC")).toEqual({ value: 140, days: 7, delta: 70 });
  });
  it("has no change to tell without both weeks", () => {
    expect(lastSevenDays(daily("health.steps", [1]), now, "UTC").delta).toBeNull();
    expect(lastSevenDays(daily("health.steps", []), now, "UTC")).toEqual({
      value: null,
      days: 0,
      delta: null,
    });
    const old = { ...daily("health.steps", []), points: [{ at: "2026-10-30", value: 3 }] };
    expect(lastSevenDays(old, now, "UTC")).toEqual({ value: null, days: 0, delta: null });
  });
  it("words a change in the measure's own terms", () => {
    const steps = daily("health.steps", []);
    expect(changeText(steps, 958)).toBe("Up 960 steps on the week before");
    expect(changeText(steps, -958)).toBe("Down 960 steps on the week before");
    expect(changeText(steps, 3)).toBe("Same as the week before");
    expect(changeText(daily("journal.mood", []), 0.42)).toBe("Up 0.4 points on the week before");
  });
});

describe("whole days", () => {
  it("leaves out today, and gaps in what is measured", () => {
    const steps = daily("health.steps", [8000, 9000]);
    const points = [{ at: "2026-01-01", value: 5 }, ...steps.points, { at: today, value: 10 }];
    expect(wholeDays({ ...steps, points }, now, "UTC").points).toEqual(points.slice(0, 3));
  });
  it("counts a day without a purchase as none, from the first one on", () => {
    const spending = daily("money.spending.GBP", [0, 0, 0, 0], "GBP");
    const points = [
      { at: shiftDay(today, -4), value: 12 },
      { at: shiftDay(today, -2), value: 3 },
      { at: shiftDay(today, -2), value: 4 },
    ];
    expect(wholeDays({ ...spending, points }, now, "UTC").points.map((p) => p.value)).toEqual([
      12, 0, 7,
    ]);
    const tasks = daily("tasks.completed", [0, 0, 0, 0]);
    expect(wholeDays({ ...tasks, points }, now, "UTC").points.map((p) => p.value)).toEqual([
      12, 0, 7, 0,
    ]);
    const withToday = [...points, { at: today, value: 5 }];
    expect(
      wholeDays({ ...spending, points: withToday }, now, "UTC").points.map((p) => p.value),
    ).toEqual([12, 0, 7, 0]);
    expect(wholeDays({ ...spending, points: [] }, now, "UTC").points).toEqual([]);
  });
  // Days after the last imported statement used to be told as "£0 spent".
  it("says nothing about spending after the last record", () => {
    const until = (ago: number) => {
      const spent = daily(
        "money.spending.GBP",
        repeat(120, (i) => 40 + (i % 5)),
        "GBP",
      );
      return wholeDays({ ...spent, points: spent.points.slice(0, 120 - ago) }, now, "UTC");
    };
    expect(lastSevenDays(until(14), now, "UTC").value).toBeNull();
    expect(lastSevenDays(until(3), now, "UTC")).toMatchObject({ days: 4 });
    expect(Math.abs(lastSevenDays(until(3), now, "UTC").delta as number)).toBeLessThan(10);
    expect(lastSevenDays(until(114), now, "UTC").delta).toBeNull();
    expect(notices(until(30), now, "UTC")).toEqual([]);
  });
  it("does not compare a full week with the first days on record", () => {
    const spent = daily(
      "money.spending.GBP",
      repeat(9, () => 10),
      "GBP",
    );
    expect(lastSevenDays(spent, now, "UTC")).toEqual({ value: 70, days: 7, delta: null });
  });
  it("says a month with more but smaller purchases cost more", () => {
    const spending = daily(
      "money.spending.GBP",
      repeat(60, (i) => (i < 30 ? (i % 2 ? 40 : 0) : 30 + (i % 4))),
      "GBP",
    );
    expect(notices(spending, now, "UTC")[0]?.text).toMatch(/^You spend more than a month ago/);
  });
});

describe("what stands out", () => {
  it("tells a change that lasted a month", () => {
    const wobble = (i: number) => (i % 2 ? 200 : -200);
    const more = daily(
      "health.steps",
      repeat(60, (i) => (i < 30 ? 6000 : 8000) + wobble(i)),
    );
    expect(notices(more, now, "UTC")).toMatchObject([
      {
        kind: "up",
        text: "You walk more than a month ago: 8,000 steps a day over the last 30 days, and 6,000 steps over the 30 before.",
      },
    ]);
    const less = daily(
      "health.steps",
      repeat(60, (i) => (i < 30 ? 8000 : 6000) + wobble(i)),
    );
    expect(notices(less, now, "UTC")[0]).toMatchObject({
      kind: "down",
      text: expect.stringContaining("You walk less than a month ago"),
    });
  });
  it("tells which weekday stands out", () => {
    const busySaturday = daily(
      "health.steps",
      repeat(56, (i) => {
        const weekday = new Date(shiftDay(today, i - 56)).getUTCDay();
        return (weekday === 6 ? 9000 : weekday === 1 ? 4000 : 6000) + (i % 3) * 50;
      }),
    );
    expect(notices(busySaturday, now, "UTC")).toMatchObject([
      {
        kind: "weekday",
        text: "You walk most on Saturdays: 9,040 steps on average, against 4,050 steps on Mondays.",
      },
    ]);
  });
  it("rarely finds anything in noise, however many series there are", () => {
    let state = 7;
    const noise = () => {
      state = (state * 48271) % 2147483647;
      return state / 2147483647;
    };
    let told = 0;
    for (let run = 0; run < 50; run++)
      for (let n = 0; n < 6; n++)
        told += notices(
          daily(
            "health.steps",
            repeat(90, () => 7000 + 3000 * (noise() + noise() + noise())),
          ),
          now,
          "UTC",
          6,
        ).length;
    expect(told).toBeLessThanOrEqual(5);
  });
  it("stays quiet about noise, a flat line and too few days", () => {
    expect(
      notices(
        daily(
          "health.steps",
          repeat(60, (i) => (i * 7919) % 100),
        ),
        now,
        "UTC",
      ),
    ).toEqual([]);
    expect(
      notices(
        daily(
          "health.steps",
          repeat(60, () => 5),
        ),
        now,
        "UTC",
      ),
    ).toEqual([]);
    expect(notices(daily("health.steps", [1, 2, 3]), now, "UTC")).toEqual([]);
  });
});

describe("two kinds of day", () => {
  it("leaves a tiny, steady difference out of findings, including with the two measures reversed", () => {
    const x = daily(
      "health.sleep",
      repeat(90, (i) => 360 + ((i * 13) % 29) * 4),
    );
    const y = daily(
      "health.heartRate",
      x.points.map((p) => 65 - (p.value - 360) / 60),
    );
    const all = [x, y];
    const findings = insights(all, { timeZone: "UTC" });
    expect(findings.length).toBeGreaterThan(0);
    expect(steadyFindings(all, "UTC")).toEqual([]);
    expect(describeFinding(findings[0] as Finding, all)).toBeNull();
    expect(goesWith(x, all, findings, "UTC").links).toEqual([]);
    expect(goesWith(y, all, findings, "UTC").links).toEqual([]);
    for (const [a, b] of [
      [x, y],
      [y, x],
    ] as const) {
      const result = laggedCorrelation(a, b, "UTC");
      expect(pickedPair(result, 0, 2)).toMatchObject({
        linked: false,
        verdict: "Little difference.",
      });
      expect(compareDays(a, b, result.pairs, 0)).not.toBeNull();
    }
  });
  const steps = daily("health.steps", []);
  const sleep = daily("health.sleep", []);
  const pairs = repeat(20, (i) => i).map((i) => ({
    day: shiftDay("2026-10-01", i),
    x: 1000 * i,
    y: i < 10 ? 400 : 432,
  }));
  it("splits the days at the middle and says what was different", () => {
    expect(compareDays(steps, sleep, pairs, 0)).toEqual({
      title: "You sleep longer on days you walk more",
      groups: [
        { label: "Over 9,500 steps", value: expect.closeTo(432), text: "7 h 12 min" },
        { label: "Up to 9,500 steps", value: 400, text: "6 h 40 min" },
      ],
    });
    const fewer = pairs.map((p) => ({ ...p, y: -p.y }));
    expect(compareDays(steps, sleep, fewer, 1)?.title).toBe(
      "You sleep less the day after you walk more",
    );
    expect(compareDays(steps, sleep, pairs, 3)?.title).toBe(
      "You sleep longer 3 days after you walk more",
    );
  });
  it("tells an earlier effect forwards in time", () => {
    // Steps paired with the sleep before them: the sleep comes first.
    expect(compareDays(steps, sleep, pairs, -1)?.title).toBe(
      "You walk more the day after you sleep longer",
    );
  });
  it("needs a few days on each side", () => {
    expect(compareDays(steps, sleep, pairs.slice(0, 8), 0)).toBeNull();
  });
  it("describes a finding whose series are both there", () => {
    const finding = { xId: steps.id, yId: sleep.id, lagDays: 0, pairs } as unknown as Finding;
    expect(describeFinding(finding, [steps, sleep])).toMatchObject({
      x: steps,
      y: sleep,
      title: "You sleep longer on days you walk more",
    });
    expect(describeFinding(finding, [steps])).toBeNull();
    expect(describeFinding(finding, [])).toBeNull();
    expect(describeFinding({ ...finding, pairs: pairs.slice(0, 4) }, [steps, sleep])).toBeNull();
  });
  it("sizes a link in words", () => {
    expect(pairVerdict(0.9, 1)).toBe("Only 1 day has both. It takes at least 14 to compare.");
    expect(pairVerdict(0.9, 13)).toBe("Only 13 days have both. It takes at least 14 to compare.");
    expect(pairVerdict(null, 20)).toMatch(/hardly changes/);
    expect([0.1, -0.4, 0.6, -0.9].map((r) => pairVerdict(r, 20))).toEqual([
      "No clear link.",
      "A slight link.",
      "A clear link.",
      "A strong link.",
    ]);
  });
});

describe("measures in words", () => {
  it("uses Health's units in labels, differences, chart scales and the values a chart reads back", () => {
    const weight = { ...daily("health.weight", [73]), unit: "kg", weightUnit: "lb" as const };
    const pounds = drawn(weight);
    expect(pounds.of(73)).toBeCloseTo(160.9374, 3);
    expect(pounds.value(pounds.of(73))).toBe("160.9 lb");
    expect(pounds.axis(160)).toBe("160");
    expect(changeText(weight, -1)).toBe("Down 2.2 lb on the week before");
    const stone = { ...weight, weightUnit: "st" as const };
    const split = drawn(stone);
    expect(split.axis(11.5)).toBe("11.5");
    expect(split.value(split.of(73))).toBe("11 st 6.9 lb");
    expect(split.value(11.999)).toBe("12 st 0 lb");
    expect(changeText(stone, 0.1)).toBe("Up 0.2 lb on the week before");
    expect(changeText(stone, 7)).toBe("Up 1 st 1.4 lb on the week before");
    expect(changeText(stone, 0.0001)).toBe("Same as the week before");
    expect(metric({ ...stone, weightUnit: "kg" }).format(73)).toBe("73 kg");
  });
  it("says hours and minutes", () => {
    expect([0, 45, 60, 432].map(duration)).toEqual(["0 min", "45 min", "1 h", "7 h 12 min"]);
  });
  it("formats every measure Insights reads, and one it doesn't know", () => {
    const told = (id: string, value: number, unit = "") => {
      const words = metric({ id, label: "Water", unit });
      return [words.format(value), words.axis(value)];
    };
    expect(told("health.steps", 8123)).toEqual(["8,120 steps", "8,123"]);
    expect(told("health.sleep", 450)).toEqual(["7 h 30 min", "7.5 h"]);
    expect(told("health.heartRate", 61.4)).toEqual(["61 bpm", "61"]);
    expect(told("health.weight", 73.24)).toEqual(["73.2 kg", "73.2"]);
    expect(told("journal.mood", 4)).toEqual(["4 out of 5", "4"]);
    expect(told("music.listens", 1)).toEqual(["1 play", "1"]);
    expect(told("tasks.completed", 2.5)).toEqual(["2.5 tasks", "2.5"]);
    expect(told("calendar.events", 12.4)).toEqual(["12 events", "12.4"]);
    expect(told("money.spending.GBP", 12.5, "GBP")).toEqual(["£12.50", "£13"]);
    expect(told("money.spending.GBP", 40, "GBP")[0]).toBe("£40");
    expect(told("money.spending.GBP", 936.49, "GBP")[0]).toBe("£936");
    expect(told("other", 2.25, "litres")).toEqual(["2.3 litres", "2.3"]);
    expect(metric({ id: "other", label: "Water", unit: "" }).more).toBe("water is higher");
  });
  it("only offers series with records", () => {
    const full = daily("a", [1]);
    expect(
      availableSeries([{ series: [full, daily("b", [])] }, { series: [] }], now, "UTC"),
    ).toEqual([full]);
  });
});

describe("a pair someone picked", () => {
  const pair = (x: number[], y: number[], lag = 0) =>
    laggedCorrelation(daily("health.steps", x), daily("health.sleep", y), "UTC", lag);
  const mixed = repeat(40, (i) => (i * 11) % 40);
  it("is linked when that is beyond chance", () => {
    expect(pickedPair(pair(mixed, mixed), 0, 9)).toEqual({
      linked: true,
      verdict: "A strong link.",
    });
  });
  it("isn't called linked for what a few days of noise or a shared drift would give", () => {
    // Fourteen days with r = 0.35: chance does that one time in five.
    const few = pair(
      [1, 9, 4, 7, 2, 8, 3, 6, 5, 10, 1, 7, 4, 9],
      [3, 6, 7, 5, 2, 9, 8, 1, 4, 8, 6, 2, 3, 7],
    );
    expect(few.pearson.coefficient).toBeGreaterThan(0.3);
    expect(pickedPair(few, 0, 2)).toMatchObject({
      linked: false,
      verdict: "This could be chance.",
      why: expect.stringContaining("a slow drift in both"),
    });
    const rising = pair(
      repeat(60, (i) => i + ((i * 7) % 5)),
      repeat(60, (i) => i + ((i * 3) % 7)),
    );
    expect(rising.pearson.coefficient).toBeGreaterThan(0.9);
    expect(pickedPair(rising, 0, 2).linked).toBe(false);
  });
  it("asks for more the more there is to compare, and the further apart the days", () => {
    const rough = repeat(40, (i) => ((i * 11) % 40) + ((i * 17) % 40) * 2.8);
    const result = pair(mixed, rough);
    expect(pickedPair(result, 0, 2).linked).toBe(true);
    expect(pickedPair(result, 0, 400).linked).toBe(false);
    expect(pickedPair(result, -1, 9).linked).toBe(true);
    expect(pickedPair(result, 2, 9).linked).toBe(false);
  });
  it("isn't linked by one odd day that the order of the days doesn't bear out", () => {
    const odd = pair([...repeat(39, (i) => i % 5), 900], [...repeat(39, (i) => (i * 2) % 7), 900]);
    expect(odd.pearson.coefficient).toBeGreaterThan(0.9);
    expect(pickedPair(odd, 0, 2).linked).toBe(false);
    expect(
      pickedPair({ ...odd, spearman: { ...odd.spearman, coefficient: null } }, 0, 2).linked,
    ).toBe(false);
  });
  it("says when there is no link, or too little to compare", () => {
    expect(pickedPair(pair(mixed.slice(0, 5), mixed.slice(0, 5)), 0, 2).verdict).toMatch(/^Only 5/);
    expect(
      pickedPair(
        pair(
          mixed,
          repeat(40, () => 3),
        ),
        0,
        2,
      ),
    ).toMatchObject({ linked: false, verdict: expect.stringMatching(/hardly changes/) });
    expect(
      pickedPair(
        pair(
          mixed,
          repeat(40, (i) => (i * 13) % 40),
        ),
        0,
        2,
      ),
    ).toEqual({ linked: false, verdict: "No clear link." });
  });
});
describe("ways on", () => {
  it("opens the records behind a series, at the day where the app can", () => {
    expect(recordsLink("health.heartRate", today).href).toBe("/health/m/heartRate");
    expect(recordsLink("money.spending.GBP", today)).toEqual({
      label: "Money",
      day: true,
      href: "/money/transactions?period=custom&from=2026-11-11&to=2026-11-11",
    });
    expect(recordsLink("money.spending.GBP")).toMatchObject({ day: false, href: "/money" });
    expect(recordsLink("calendar.events", today).href).toBe("/calendar/day?d=2026-11-11");
    expect(recordsLink("music.listens", today).href).toBe("/music/history");
    expect(recordsLink("tasks.completed", today).href).toBe("/tasks/completed");
    expect(recordsLink("journal.mood", today).href).toBe("/journal");
    expect(recordsLink("later.thing").href).toBe("/home");
  });
  it("knows how to start in every app it reads", () => {
    expect(Object.keys(APPS)).toEqual(["health", "money", "journal", "music", "tasks", "calendar"]);
  });
  it("draws sleep in whole hours and tells it to the minute", () => {
    const sleep = drawn({ id: "health.sleep", label: "Sleep", unit: "min" });
    expect(sleep.of(450)).toBe(7.5);
    expect(sleep.axis(7.5)).toBe("7.5 h");
    expect(sleep.value(7.2)).toBe("7 h 12 min");
    expect(drawn({ id: "health.weight", label: "Weight", unit: "kg" }).of(70)).toBe(70);
  });
  it("puts a label in a sentence without spoiling a currency", () => {
    expect(inSentence("Heart rate")).toBe("heart rate");
    expect(inSentence("Spending (GBP)")).toBe("spending (GBP)");
  });
  it("knows when there are days enough to tell a change", () => {
    expect(
      longEnough(
        daily(
          "health.steps",
          repeat(60, () => 1),
        ),
        now,
        "UTC",
      ),
    ).toBe(true);
    expect(
      longEnough(
        daily(
          "health.steps",
          repeat(40, () => 1),
        ),
        now,
        "UTC",
      ),
    ).toBe(false);
  });
});

describe("weeks before this one", () => {
  it("names the days of each, back to the first record", () => {
    expect(weekDays(now, "UTC", 0)).toEqual({ from: "2026-11-04", to: "2026-11-10" });
    expect(weekDays(now, "UTC", 2)).toEqual({ from: "2026-10-21", to: "2026-10-27" });
    const days = (count: number) => [
      daily(
        "health.steps",
        repeat(count, () => 1),
      ),
    ];
    expect(weeksBack([], now, "UTC")).toBe(0);
    expect(weeksBack([daily("health.steps", []), ...days(7)], now, "UTC")).toBe(0);
    expect(weeksBack(days(8), now, "UTC")).toBe(1);
    expect(weeksBack(days(21), now, "UTC")).toBe(2);
  });
  it("tells an earlier week beside the one before it, and nothing later", () => {
    const steps = daily("health.steps", [
      ...repeat(7, () => 1000),
      ...repeat(7, () => 3000),
      ...repeat(7, () => 9000),
    ]);
    expect(lastSevenDays(steps, now, "UTC", 1)).toEqual({
      value: expect.closeTo(3000),
      days: 7,
      delta: expect.closeTo(2000),
    });
    expect(lastSevenDays(steps, now, "UTC", 2)).toEqual({
      value: expect.closeTo(1000),
      days: 7,
      delta: null,
    });
  });
});
describe("what goes with one thing", () => {
  const steps = daily(
    "health.steps",
    repeat(60, (i) => 4000 + ((i * 11) % 35) * 100),
  );
  const next = daily(
    "health.sleep",
    repeat(60, (i) => 300 + (((i - 1) * 11 + 35) % 35) * 5),
  );
  const tired = { ...next, id: "journal.mood", points: next.points.slice(-9) };
  const flat = daily(
    "health.weight",
    repeat(60, (i) => 60 + ((i * 17) % 29) / 10),
  );
  const all = [steps, next, tired, flat];
  const findings = insights(all, { timeZone: "UTC", limit: Number.POSITIVE_INFINITY });
  it("tells a link from either side, with the days apart turned round", () => {
    const one = goesWith(steps, all, findings, "UTC");
    expect(one.links.map((l) => [l.partner.id, l.lagDays])).toEqual([["health.sleep", 1]]);
    const other = goesWith(next, all, findings, "UTC");
    expect(other.links.map((l) => [l.partner.id, l.lagDays])).toEqual([["health.steps", -1]]);
    expect(other.links[0]?.title).toBe(one.links[0]?.title);
    expect(one.links[0]?.verdict).toBe("A strong link. 59 days");
    expect(one.none).toEqual([flat]);
    expect(one.tooFew).toEqual([tired]);
  });
  it("leaves the same day as it is, and a finding it can't put in words out", () => {
    const same = { ...next, points: steps.points.map((p) => ({ ...p, value: p.value / 10 })) };
    const pair = [same, steps];
    const [finding] = insights(pair, { timeZone: "UTC" }) as [Finding];
    expect(goesWith(steps, pair, [finding], "UTC").links[0]?.lagDays).toBe(0);
    // Worked out again from the days themselves.
    const again = goesWith(steps, pair, [{ ...finding, pairs: [] }], "UTC");
    expect(again.links.map((l) => l.partner.id)).toEqual(["health.sleep"]);
  });
});
describe("weekdays that are all alike", () => {
  const week = (...values: number[]) => values.map((value) => ({ value }));
  it("says so in words, with the range where there is one", () => {
    const rate = daily("health.heartRate", []);
    expect(sameEveryWeekday(rate, week(60, 61, 60, 62, 61, 60, 60))).toBe(
      "About the same every day of the week: from 60 bpm to 62 bpm on average.",
    );
    expect(sameEveryWeekday(rate, week(60, 60, 60, 60, 60, 60, 60))).toBe(
      "About the same every day of the week: 60 bpm on average.",
    );
  });
  it("leaves the bars where they differ, are few, or count things", () => {
    const rate = daily("health.heartRate", []);
    expect(sameEveryWeekday(rate, week(60, 61, 60, 70, 61, 60, 60))).toBeNull();
    expect(sameEveryWeekday(rate, week(60, 60))).toBeNull();
    expect(sameEveryWeekday(daily("music.listens", []), week(6, 6, 6, 6, 6, 6, 6))).toBeNull();
  });
});

it("never says there is no link where Compare shows one", () => {
  // Nearly every day the same, so the days can't be split evenly by it.
  const low = (i: number) => (i * 7) % 60 < 6;
  const mood = daily(
    "journal.mood",
    repeat(60, (i) => (low(i) ? 1 : 5)),
  );
  const steps = daily(
    "health.steps",
    repeat(60, (i) => (low(i) ? 2000 : 8000) + ((i * 13) % 11)),
  );
  const all = [mood, steps];
  for (const [subject, partner] of [all, [steps, mood]] as [Series, Series][]) {
    const { linked } = pickedPair(laggedCorrelation(subject, partner, "UTC"), 0, 2);
    expect(linked).toBe(true);
    const around = goesWith(subject, all, [], "UTC");
    expect(around.none).toEqual([]);
    expect(around.links.map((l) => l.partner.id)).toEqual(
      subject === steps ? ["journal.mood"] : [],
    );
  }
});
