// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { afterEach, describe, expect, it, vi } from "vitest";
import { highlights } from "../src/apps/health/lib/data/highlights";
import { readShard } from "../src/apps/health/lib/data/metrics";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { loadUnits, saveUnits } from "../src/apps/health/lib/data/unit-settings";
import { paceText, speedOf, splits } from "../src/apps/health/lib/data/workout-stats";
import {
  localeUnits,
  setChosenUnits,
  subscribeUnits,
  units,
} from "../src/apps/health/lib/display-units";
import {
  changeText,
  chartScale,
  climbText,
  distanceText,
  gapText,
  readingText,
} from "../src/apps/health/lib/format";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { setDateLocale } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const METRIC = { weight: "kg", distance: "km", temperature: "Cel", glucose: "mmol/L" };
afterEach(() => {
  setChosenUnits();
  setDateLocale(undefined);
});

describe("the units somebody starts with", () => {
  it.each([
    [undefined, {}],
    ["en-GB", {}],
    ["en-GB-u-hc-h23", {}],
    // Nothing says that this is American.
    ["en", {}],
    ["en-US", { weight: "lb", distance: "mi", temperature: "[degF]", glucose: "mg/dL" }],
    ["de", { glucose: "mg/dL" }],
    ["fr-CA", {}],
    ["en-BS", { temperature: "[degF]" }],
  ])("for %s", (locale, differs) => {
    expect(localeUnits(locale)).toEqual({ ...METRIC, ...differs });
  });
  it("follow the language until a choice is made, and only for what was chosen", () => {
    const changed = vi.fn();
    const stop = subscribeUnits(changed);
    setDateLocale("en-US");
    setChosenUnits({ weight: "kg" });
    expect(units()).toEqual({ ...localeUnits("en-US"), weight: "kg" });
    setChosenUnits({ weight: "kg" });
    expect(changed).toHaveBeenCalledOnce();
    stop();
    setChosenUnits();
    expect(changed).toHaveBeenCalledOnce();
    expect(units().weight).toBe("lb");
  });
});

describe("readings", () => {
  it("in pounds, feet, Fahrenheit and mg/dL", () => {
    setDateLocale("en-US");
    expect(readingText("weight", 70)).toBe("154.3 lb");
    expect(readingText("height", 180.34)).toBe("5 ft 11 in");
    // Not 5 ft 12 in.
    expect(readingText("height", 182.87)).toBe("6 ft 0 in");
    expect(readingText("temperature", 37)).toBe("98.6 °F");
    expect(readingText("glucose", 6.10582)).toBe("110 mg/dL");
    expect(readingText("heartRate", 61)).toBe("61 bpm");
    expect(readingText("sleep", 25_920)).toBe("7 h 12 min");
    expect(chartScale("temperature").of(37)).toBeCloseTo(98.6);
    expect(chartScale("temperature").unit).toBe("°F");
    expect(chartScale("height").of(182.88)).toBeCloseTo(6);
    expect(chartScale("sleep")).toMatchObject({ unit: "h" });
    expect(chartScale("steps").of(12)).toBe(12);
  });
  it("in stones and pounds", () => {
    setChosenUnits({ weight: "st" });
    expect(readingText("weight", 72.1)).toBe("11 st 5 lb");
    expect(chartScale("weight").unit).toBe("st");
    expect(chartScale("weight").of(69.8532)).toBeCloseTo(11, 4);
    expect(changeText("weight", -0.6)).toBe("1.3 lb");
    expect(changeText("weight", 7)).toBe("1 st 1.4 lb");
  });
  it("and how far apart two are", () => {
    expect(changeText("weight", 0.04)).toBeNull();
    expect(changeText("weight", -0.6)).toBe("0.6 kg");
    expect(gapText("weight", 80.04, 80.05)).toBe("0.1 kg");
    setDateLocale("en-US");
    expect(changeText("glucose", 0.5)).toBe("9 mg/dL");
    // 176.4 lb and 173.1 lb on paper.
    expect(gapText("weight", 80, 78.5)).toBe("3.3 lb");
  });
});

describe("workouts in miles", () => {
  const start = new Date("2026-11-10T08:00:00Z");
  const workout = (activity: string, metres: number, minutes: number, name?: string) =>
    ({
      iri: `https://x.test/${activity}`,
      activity,
      name,
      start,
      end: new Date(start.getTime() + minutes * 60_000),
      distance: metres,
    }) as WorkoutSummary;
  it("give distance, pace, speed and climb", () => {
    setChosenUnits({ distance: "mi" });
    expect(distanceText(8046.72)).toBe("5 mi");
    expect(paceText(300)).toBe("8:03 /mi");
    expect(speedOf(workout("Run", 8046.72, 40))?.text).toBe("8:00 /mi");
    expect(speedOf(workout("Ride", 16_093.44, 60))?.text).toBe("10 mph");
    // A pool is in metres everywhere this counts lengths.
    expect(speedOf(workout("Other", 1000, 20, "Swimming"))?.text).toBe("2:00 /100 m");
    expect(climbText(100)).toBe("328 ft");
    const facts = highlights(
      [],
      {},
      [workout("Run", 8046.72, 40)],
      new Date(start.getTime() + 1e7),
    );
    expect(facts[0]?.detail).toBe("5 mi in total.");
  });
  it("are split at each mile", () => {
    const point = (index: number) => ({
      lat: 51 + index * 0.01,
      long: 0,
      time: new Date(start.getTime() + index * 300_000),
    });
    const track = [[point(0), point(1), point(2), point(3)]];
    expect(splits(track)?.map(({ metres }) => Math.round(metres))).toEqual([1000, 1000, 1000, 336]);
    expect(splits(track, 1609.344)?.map(({ metres }) => Math.round(metres))).toEqual([
      1609, 1609, 117,
    ]);
  });
  it("stay in kilometres otherwise", () => {
    expect(speedOf(workout("Ride", 20_000, 60))?.text).toBe("20 km/h");
    expect(climbText(100.4)).toBe("100 m");
  });
});

describe("the choice", () => {
  const Root = "https://unit-settings.test/";
  const setup = () => {
    const pod = createDemoPod({ root: Root });
    return createHealthDataStore(pod.fetch, Root, `${Root}profile#me`);
  };
  it("is kept with terms others know, and gives way to the language again", async () => {
    const store = setup();
    expect(await loadUnits(store)).toEqual({});
    const chosen = { weight: "st", distance: "mi", glucose: "mmol/L" } as const;
    await saveUnits(store, chosen);
    expect(await loadUnits(store)).toEqual(chosen);
    const found = await readShard(store, "units.ttl");
    const triples = [...(found?.document ?? [])].map(({ subject, predicate, object }) =>
      [subject.value.split("#")[1], predicate.value, object.value].join(" "),
    );
    expect(triples).toEqual(
      expect.arrayContaining([
        `weight ${NS.SCHEMA}propertyID http://loinc.org/rdf/29463-7`,
        `weight ${NS.SCHEMA}unitCode [stone_av]`,
        `distance ${NS.SCHEMA}propertyID ${NS.SCHEMA}distance`,
        `distance ${NS.SCHEMA}unitCode [mi_i]`,
      ]),
    );
    expect(triples.some((triple) => triple.startsWith("temperature"))).toBe(false);
    const languages = { weight: undefined, distance: undefined, glucose: undefined };
    expect(await saveUnits(store, { ...languages, temperature: "[degF]" })).toEqual({
      temperature: "[degF]",
    });
    expect(await loadUnits(store)).toEqual({ temperature: "[degF]" });
  });
  // Saving wrote all four settings as they were when the form opened, and undid the other tab's.
  it("changes only the settings it is given, also when another tab saves at that moment", async () => {
    const pod = createDemoPod({ root: Root });
    const other = createHealthDataStore(pod.fetch, Root, `${Root}profile#me`);
    let race = false;
    const store = createHealthDataStore(
      async (input, init) => {
        if (race && init?.method === "PUT" && String(input).endsWith("units.ttl")) {
          race = false;
          await saveUnits(other, { distance: "mi" });
        }
        return pod.fetch(input, init);
      },
      Root,
      `${Root}profile#me`,
    );
    await saveUnits(other, { weight: "st" });
    race = true;
    const all = { weight: "st", distance: "mi", glucose: "mg/dL" };
    expect(await saveUnits(store, { glucose: "mg/dL" })).toEqual(all);
    expect(race).toBe(false);
    expect(await loadUnits(store)).toEqual(all);
    // Nothing changed, so nothing is written.
    const before = (await readShard(store, "units.ttl"))?.etag;
    expect(await saveUnits(store, {})).toEqual(all);
    expect((await readShard(store, "units.ttl"))?.etag).toBe(before);
  });
});
