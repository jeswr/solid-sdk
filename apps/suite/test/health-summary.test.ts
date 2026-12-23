// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { buildDashboard, type DashboardCard } from "../src/apps/health/lib/data/dashboard";
import type { DiaryEntry } from "../src/apps/health/lib/data/diary";
import {
  commonMeals,
  repeatMeal,
  strongestPatterns,
} from "../src/apps/health/lib/data/diary-insights";
import { createGoalStore, type Goals, validGoal } from "../src/apps/health/lib/data/goals";
import { highlights } from "../src/apps/health/lib/data/highlights";
import { summarizeMetric } from "../src/apps/health/lib/data/metrics";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  paceOf,
  paceText,
  secondsOf,
  splits,
  weeklyTotals,
} from "../src/apps/health/lib/data/workout-stats";
import { importGpx, listWorkouts, previewGpx } from "../src/apps/health/lib/data/workouts";
import { shift } from "../src/apps/health/lib/diary-time";
import {
  capital,
  chartValueText,
  clockLabel,
  dateText,
  dayLabel,
  durationText,
  isTotal,
  readingText,
  shortDay,
  spanLabel,
  valueText,
} from "../src/apps/health/lib/format";
import type { Measurement, MetricKind, WorkoutSummary } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://summary.test/";
const OWNER = `${ROOT}profile#me`;
const NOW = new Date("2026-11-10T12:00:00Z");
let count = 0;
const reading = (kind: MetricKind, value: number, daysBack: number, hour = 8): Measurement => {
  const at = shift(NOW, -daysBack);
  at.setHours(hour);
  return { iri: `${ROOT}health/observations/x.ttl#${count++}`, kind, value, at, source: "Watch" };
};
/** One reading a day: `recent` for the last seven days, `before` for the seven before them. */
const fortnight = (kind: MetricKind, recent: number, before: number, from = 0) =>
  Array.from({ length: 14 }, (_, day) => reading(kind, day < 7 ? recent : before, day + from));
const texts = (entries: Measurement[], goals: Goals = {}, workouts: WorkoutSummary[] = []) =>
  highlights(buildDashboard(entries, NOW), goals, workouts, NOW).map(({ text }) => text);
const workout = (partial: Partial<WorkoutSummary>): WorkoutSummary => ({
  iri: `${ROOT}w`,
  name: undefined,
  activity: undefined,
  start: undefined,
  end: undefined,
  distance: undefined,
  gpx: undefined,
  source: undefined,
  ...partial,
});

describe("reading values and dates", () => {
  it("says durations, readings and clock times the way people do", () => {
    expect([2700, 7200, 25920, 3599.9].map(durationText)).toEqual([
      "45 min",
      "2 h",
      "7 h 12 min",
      "1 h",
    ]);
    expect(valueText("steps", 8421.4)).toBe("8,421");
    expect(readingText("weight", 73.25)).toMatch(/^73\.[23] kg$/);
    expect(readingText("sleep", 25920)).toBe("7 h 12 min");
    expect(chartValueText("sleep", 7.2)).toBe("7 h 12 min");
    expect(chartValueText("systolic", 118)).toBe("118 mmHg");
    expect(isTotal("steps")).toBe(true);
    expect(isTotal("weight")).toBe(false);
    expect(capital("bloating")).toBe("Bloating");
    expect(clockLabel("08:05")).toMatch(/8:05/);
    expect(clockLabel("soon")).toBe("soon");
  });
  it("names days from the reader's calendar, across a clock change and a year's end", () => {
    // The clocks went back on 25 October 2026 in London, where these tests run.
    expect(dayLabel(new Date("2026-10-24T22:30:00Z"), new Date("2026-10-25T23:30:00Z"))).toBe(
      "Yesterday",
    );
    expect(dayLabel(shift(NOW, 1), NOW)).toBe("Tomorrow");
    expect(dayLabel(shift(NOW, -3), NOW)).toBe(shortDay(shift(NOW, -3), NOW));
    expect(shortDay(new Date("2025-11-07T12:00:00Z"), NOW)).toContain("2025");
    expect(shortDay(new Date("2026-11-07T12:00:00Z"), NOW)).not.toContain("2026");
    expect(dateText("2019-05-14")).toMatch(/May/);
    expect(dateText("May 2019")).toBe("May 2019");
    expect(spanLabel(shift(NOW, -6), NOW, NOW)).not.toContain("2026");
    expect(spanLabel(shift(NOW, -400), shift(NOW, -394), NOW)).toContain("2025");
  });
});

describe("the summary's comparisons", () => {
  const card = (entries: Measurement[], id: DashboardCard["id"]) =>
    buildDashboard(entries, NOW).find((entry) => entry.id === id) as DashboardCard;
  it("compares seven finished days of steps with the seven before, and never today", () => {
    const steps = card([...fortnight("steps", 9000, 6000, 1), reading("steps", 100, 0)], "steps");
    expect(steps).toMatchObject({ today: 100, average: 9000, previousAverage: 6000, change: 50 });
    expect(steps.week.at(-1)?.value).toBe(100);
    expect(steps.month).toHaveLength(30);
  });
  it("says nothing about change from two days of readings", () => {
    const few = [1, 2, 8, 9].map((day) => reading("steps", 5000, day));
    expect(card(few, "steps")).toMatchObject({ change: null, previousAverage: null });
    // An average of nothing can't be compared by percentage.
    expect(card(fortnight("steps", 100, 0, 1), "steps").change).toBeNull();
  });
  it("pairs a blood pressure reading only with its own lower number", () => {
    const paired = reading("systolic", 121, 3);
    const alone = reading("systolic", 118, 1);
    const pressure = card(
      [alone, paired, { ...reading("diastolic", 78, 3), at: paired.at }],
      "blood-pressure",
    ).pressure;
    expect(pressure).toEqual([
      { at: paired.at, systolic: 121, diastolic: 78 },
      { at: alone.at, systolic: 118, diastolic: null },
    ]);
  });
  it("averages a week of steps over its days, so a week still going reads like the others", () => {
    const week = summarizeMetric(
      [reading("steps", 4000, 1), reading("steps", 4000, 1, 9), reading("steps", 6000, 0)],
      "steps",
      "week",
    );
    expect(week.buckets).toMatchObject([{ value: 7000, count: 2 }]);
  });
});

describe("highlights", () => {
  it("has nothing to say without readings", () => {
    expect(texts([])).toEqual([]);
    expect(highlights([], { steps: 8000 }, [], NOW)).toEqual([]);
  });
  it("describes changes in plain sentences, without judging them", () => {
    expect(texts(fortnight("steps", 9000, 6000, 1), { steps: 8000 })).toEqual([
      "You walked more than the week before",
      "You reached your step goal on 7 of 7 days",
    ]);
    expect(texts(fortnight("steps", 5000, 9000, 1))).toEqual([
      "You walked less than the week before",
    ]);
    // A few percent is noise.
    expect(texts(fortnight("steps", 6100, 6000, 1))).toEqual([]);
    expect(texts(fortnight("sleep", 7.5 * 3600, 7 * 3600))).toEqual([
      "You slept about 30 min longer a night than the week before",
    ]);
    expect(texts(fortnight("sleep", 6.5 * 3600, 7 * 3600))).toEqual([
      "You slept about 30 min less a night than the week before",
    ]);
    expect(texts(fortnight("sleep", 7 * 3600, 7 * 3600))).toEqual([
      "Your sleep was about the same as the week before",
    ]);
  });
  it("compares weight with a month ago", () => {
    const month = (now: number, then: number) =>
      texts([reading("weight", now, 1), reading("weight", then, 30)]);
    expect(month(72, 73.5)).toEqual(["Your weight is 1.5 kg lower than a month ago"]);
    expect(month(74, 73.5)).toEqual(["Your weight is 0.5 kg higher than a month ago"]);
    expect(month(73.5, 73.5)).toEqual(["Your weight is the same as a month ago"]);
    expect(texts([reading("weight", 72, 1)])).toEqual([]);
  });
  it("counts the week's workouts, with a distance only when one is known", () => {
    const list = (...workouts: WorkoutSummary[]) =>
      highlights(buildDashboard([], NOW), {}, workouts, NOW);
    const run = workout({ start: shift(NOW, -2), distance: 5200 });
    expect(list(run, workout({ start: shift(NOW, -20) }), workout({}))).toMatchObject([
      { text: "1 workout in the last 7 days", detail: "5.2 km in total." },
    ]);
    expect(
      list(workout({ start: shift(NOW, -1) }), workout({ start: shift(NOW, -2) })),
    ).toMatchObject([
      { text: "2 workouts in the last 7 days", detail: "Open them to see your routes." },
    ]);
  });
});

describe("goals", () => {
  const setup = () => {
    const pod = createDemoPod({ root: ROOT });
    const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
    return { pod, store, goals: createGoalStore(store) };
  };
  it("saves, reads, changes and clears daily goals", async () => {
    const { goals } = setup();
    expect(await goals.read()).toEqual({});
    await goals.save({ steps: 8000, sleep: 28800 });
    expect(await goals.read()).toEqual({ steps: 8000, sleep: 28800 });
    await goals.save({ steps: 9000 });
    expect(await goals.read()).toEqual({ steps: 9000 });
    expect(validGoal("steps", 499)).toBe(false);
    await expect(goals.save({ steps: 8000.5 })).rejects.toThrow("Invalid goal");
    expect(await goals.read()).toEqual({ steps: 9000 });
  });
  it("ignores an impossible stored goal and never overwrites an unversioned document", async () => {
    const { pod, goals } = setup();
    await goals.save({ steps: 8000 });
    const url = goals.url;
    const body = await (await pod.fetch(url)).text();
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: body.replace("8000", "8"),
    });
    expect(await goals.read()).toEqual({});
    const reader = (response: (original: Response) => Response) =>
      createGoalStore(
        createHealthDataStore(
          async (input, init) => {
            const original = await pod.fetch(input, init);
            return String(input) === url && !init?.method ? response(original) : original;
          },
          ROOT,
          OWNER,
        ),
      );
    const unversioned = reader(
      (original) => new Response(original.body, { headers: { "content-type": "text/turtle" } }),
    );
    await expect(unversioned.save({ steps: 9000 })).rejects.toThrow("Refresh your goals");
    await expect(reader(() => new Response(null, { status: 500 })).read()).rejects.toMatchObject({
      status: 500,
    });
  });
});

type Meal = Extract<DiaryEntry, { kind: "meal" }>;
const meal = (id: string, daysBack: number, foods: string[], extra: Partial<Meal> = {}): Meal => {
  const at = shift(NOW, -daysBack);
  at.setHours(8);
  return {
    kind: "meal",
    url: `${ROOT}health/diary/${id}.ttl`,
    etag: '"1"',
    at,
    foods,
    ingredients: "",
    tags: [],
    note: "",
    ...extra,
  } as Meal;
};
const symptom = (id: string, daysBack: number, hour: number): DiaryEntry => {
  const at = shift(NOW, -daysBack);
  at.setHours(hour);
  return {
    kind: "symptom",
    url: `${ROOT}health/diary/${id}.ttl`,
    etag: '"1"',
    at,
    symptomType: "bloating",
    severity: 3,
    durationMinutes: null,
    note: "",
  } as DiaryEntry;
};
describe("repeating meals", () => {
  it("offers meals logged more than once, each as it was last logged", () => {
    const entries = [
      meal("a", 1, ["Oats", "Banana"], { ingredients: "new" }),
      meal("b", 3, ["banana ", "oats"], { ingredients: "old" }),
      meal("c", 2, ["Soup"]),
      meal("d", 4, ["Toast"]),
      meal("e", 5, ["Toast"]),
      meal("f", 6, ["Toast"]),
      symptom("s", 1, 10),
    ];
    expect(commonMeals(entries).map(({ foods }) => foods)).toEqual([["Toast"], ["Oats", "Banana"]]);
    expect(commonMeals([...entries].reverse())[1]?.ingredients).toBe("new");
    expect(commonMeals(entries, 1)).toHaveLength(1);
    // Logged equally often: the more recent meal is offered first.
    expect(commonMeals([...entries, meal("g", 7, ["Soup"])]).map(({ foods }) => foods[0])).toEqual([
      "Toast",
      "Oats",
      "Soup",
    ]);
  });
  it("repeats what a meal contains, not what was suspected or noted that once", () => {
    const at = new Date(NOW);
    const first = meal("a", 2, ["Pasta"], {
      note: "At Jo's",
      tags: ["dinner"],
      items: [{ id: "item-1", name: "Pasta", offBarcode: "1" }],
      exposures: [
        { trigger: "gluten", exposureLevel: "present" },
        { trigger: "lactose", exposureLevel: "possible-undeclared" },
        { trigger: "sulphites", exposureLevel: "absent" },
      ],
    } as Partial<Meal>);
    expect(repeatMeal(first, at)).toEqual({
      kind: "meal",
      at,
      note: "",
      foods: ["Pasta"],
      ingredients: "",
      tags: ["dinner"],
      items: [{ name: "Pasta", offBarcode: "1" }],
      exposures: [{ trigger: "gluten", exposureLevel: "present" }],
    });
    expect(repeatMeal(meal("b", 1, ["Soup"]), at)).toMatchObject({ exposures: [] });
  });
});
describe("the strongest co-occurrences", () => {
  const days = (from: number, length: number, foods: string[]) =>
    Array.from({ length }, (_, index) => meal(`${foods[0]}-${from + index}`, from + index, foods));
  const symptomsOn = (daysBack: number[]) => daysBack.map((day) => symptom(`s-${day}`, day, 12));
  it("shows a food only when a symptom clearly followed it more often than other meals", () => {
    const meals = [...days(2, 5, ["Lentils", "Bread"]), ...days(10, 5, ["Rice"])];
    expect(strongestPatterns([...meals, ...symptomsOn([2, 3, 4, 5])], 1, 24, NOW)).toEqual([
      {
        foods: ["lentils", "bread"],
        symptomType: "bloating",
        followed: 4,
        meals: 5,
        otherFollowed: 0,
        otherMeals: 5,
      },
    ]);
    // As often after everything else: an everyday food, not a pattern.
    expect(strongestPatterns([...meals, ...symptomsOn([2, 3, 4, 10, 11, 12])], 1, 24, NOW)).toEqual(
      [],
    );
  });
  it("shows nothing from a handful of meals, or before a meal's window has passed", () => {
    expect(
      strongestPatterns(
        [...days(2, 3, ["Lentils"]), ...days(10, 5, ["Rice"]), ...symptomsOn([2, 3, 4])],
        1,
        24,
        NOW,
      ),
    ).toEqual([]);
    expect(
      strongestPatterns(
        [...days(0, 4, ["Lentils"]), ...days(10, 5, ["Rice"]), ...symptomsOn([1, 2, 3])],
        1,
        48,
        NOW,
      ),
    ).toEqual([]);
  });
  it("puts the clearest first and stops at the limit", () => {
    const entries = [
      ...days(2, 5, ["Lentils"]),
      ...days(10, 5, ["Onion"]),
      ...days(20, 10, ["Rice"]),
      ...symptomsOn([2, 3, 4, 5, 6, 10, 11, 12]),
    ];
    expect(strongestPatterns(entries, 1, 24, NOW).map(({ foods }) => foods[0])).toEqual([
      "lentils",
      "onion",
    ]);
    expect(strongestPatterns(entries, 1, 24, NOW, 1)).toHaveLength(1);
    // Equally clear: the one with more meals behind it, then the symptom's name.
    const headaches = symptomsOn([2, 3, 4, 5]).map(
      (entry) =>
        ({ ...entry, url: `${entry.url}-h`, symptomType: "headache" }) as unknown as DiaryEntry,
    );
    const equal = [
      ...days(2, 4, ["Lentils"]),
      ...days(10, 5, ["Rice"]),
      ...headaches,
      ...symptomsOn([2, 3, 4, 5]),
    ];
    expect(strongestPatterns(equal, 1, 24, NOW).map((row) => row.symptomType)).toEqual([
      "bloating",
      "headache",
    ]);
  });
});

describe("workout figures", () => {
  it("names a workout after its first named track, at a title's length", async () => {
    const pod = createDemoPod({ root: ROOT });
    const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
    const points = '<trkseg><trkpt lat="1" lon="1"/></trkseg>';
    await importGpx(
      store,
      "named",
      `<gpx><trk><name> </name>${points}</trk><trk><name>${"a".repeat(300)}</name>${points}</trk></gpx>`,
    );
    await importGpx(
      store,
      "unnamed",
      `<gpx><metadata><name>File</name></metadata><trk>${points}</trk></gpx>`,
    );
    const names = (await listWorkouts(store, pod.fetch)).map(({ name }) => name?.length);
    expect(names.sort()).toEqual([200, undefined]);
  });
  it("works out pace only from a real distance and time", () => {
    expect(paceText(paceOf(5000, 1825) as number)).toBe("6:05 /km");
    expect(paceText(359.7)).toBe("6:00 /km");
    expect(secondsOf({ start: NOW, end: undefined })).toBeNull();
    expect(paceOf(null, 1800)).toBeNull();
    expect(paceOf(5000, null)).toBeNull();
    expect(paceOf(40, 60)).toBeNull();
  });
  it("times each kilometre, even when one step crosses two, and keeps the last part", () => {
    // A hundredth of a degree of latitude is about 1,112 m.
    const track = (points: string) =>
      previewGpx(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`);
    const point = (lat: number, time: string, ele?: number) =>
      `<trkpt lat="${lat}" lon="0">${ele === undefined ? "" : `<ele>${ele}</ele>`}<time>2026-11-01T${time}Z</time></trkpt>`;
    const long = splits(
      track(point(50, "08:00:00", 0) + point(50.02, "08:12:00", 20) + point(50.021, "08:12:30"))
        .segments,
    );
    expect(long?.map(({ metres }) => Math.round(metres))).toEqual([1000, 1000, 335]);
    expect(long?.[0]?.seconds).toBeCloseTo(long?.[1]?.seconds as number);
    expect(long?.[0]?.climb).toBeCloseTo(9, 0);
    expect((long ?? []).reduce((total, { seconds }) => total + seconds, 0)).toBeCloseTo(750);
    expect(
      splits(track('<trkpt lat="50" lon="0"/><trkpt lat="50.02" lon="0"/>').segments),
    ).toBeNull();
    expect(splits(track(point(50, "08:12:00") + point(50.02, "08:00:00")).segments)).toBeNull();
    expect(splits(track(point(50, "08:00:00")).segments)).toBeNull();
  });
  it("adds up whole weeks from Monday, this week last", () => {
    const run = (day: string, minutes: number, distance: number | undefined) =>
      workout({
        start: new Date(`${day}T08:00:00Z`),
        end: new Date(Date.parse(`${day}T08:00:00Z`) + minutes * 60000),
        distance,
      });
    // 10 November 2026 is a Tuesday.
    const weeks = weeklyTotals(
      [
        run("2026-11-09", 30, 5000),
        run("2026-11-08", 20, 3000),
        run("2026-11-02", 0, undefined),
        workout({ start: new Date("2025-01-01T08:00:00Z") }),
        workout({}),
      ],
      NOW,
      2,
    );
    expect(weeks).toEqual([
      { week: "2026-11-02", metres: 3000, seconds: 1200, count: 2 },
      { week: "2026-11-09", metres: 5000, seconds: 1800, count: 1 },
    ]);
  });
});
