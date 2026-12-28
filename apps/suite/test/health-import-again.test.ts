// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { NS } from "@jeswr/suite-vocab";
import { Store as N3Store, Parser } from "n3";
import { describe, expect, it, vi } from "vitest";
import { health } from "../src/apps/ask/lib/items/health";
import { PodSource } from "../src/apps/ask/lib/items/source";
import {
  type ImportProgress,
  importHealth,
  MOST_A_DAY,
  MOST_IN_A_MONTH,
  MOST_STEPS,
  nothingSaved,
  type SavedMonth,
  saveImported,
} from "../src/apps/health/lib/data/import";
import { loadMetric } from "../src/apps/health/lib/data/metrics";
import {
  changesTo,
  deleteReadings,
  editReadings,
  restoreReadings,
} from "../src/apps/health/lib/data/readings";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { undoImport } from "../src/apps/health/lib/data/undo-import";
import { hasWorkout, importGpx } from "../src/apps/health/lib/data/workouts";
import {
  addMeasurement,
  emptyHealthDocument,
  type HealthDocument,
  isDeleted,
  type Measurement,
  type MetricKind,
  markDeleted,
  parseHealth,
  withoutReadings,
} from "../src/apps/health/lib/model";
import { readHealthMeasurements } from "../src/apps/insights/sources/adapters/health";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://again.test/";
const OWNER = `${ROOT}profile#me`;
const BASE = `${ROOT}health/observations/`;
const NOVEMBER = `${BASE}2026-11.ttl`;
const YEAR = { start: new Date("2026-01-01Z"), end: new Date("2027-01-01Z") };
const EXPORT = `<HealthData>${[
  ["73.2", "BodyMass", "kg", "2026-11-03 08:00:00 +0000"],
  ["128", "BloodPressureSystolic", "mmHg", "2026-11-04 08:00:00 +0000"],
  ["82", "BloodPressureDiastolic", "mmHg", "2026-11-04 08:00:00 +0000"],
]
  .map(
    ([value, type, unit, at]) =>
      `<Record type="HKQuantityTypeIdentifier${type}" sourceName="Omron" unit="${unit}" startDate="${at}" value="${value}"/>`,
  )
  .join("")}</HealthData>`;

function setup(before: (url: string, method: string) => Promise<void> = async () => {}) {
  const pod = createDemoPod({ root: ROOT });
  const puts: string[] = [];
  const store = createHealthDataStore(
    async (input, init) => {
      await before(String(input), init?.method ?? "GET");
      if (init?.method === "PUT" && String(input).startsWith(BASE)) puts.push(String(input));
      return pod.fetch(input, init);
    },
    ROOT,
    OWNER,
  );
  const all = async (kind: MetricKind = "weight") => (await loadMetric(store, kind, YEAR)).entries;
  const one = async (kind?: MetricKind) => {
    const entries = await all(kind);
    expect(entries).toHaveLength(1);
    return entries[0] as Measurement;
  };
  const importAgain = (): Promise<ImportProgress> =>
    importHealth(
      store,
      OWNER,
      (async function* () {
        yield EXPORT;
      })(),
      {
        preview: false,
        fingerprint: async (text) => createHash("sha256").update(text).digest("hex"),
      },
    );
  const quads = async (url: string) =>
    new Parser({ baseIRI: url }).parse(await (await pod.fetch(url)).text());
  return { pod, store, all, one, importAgain, quads, puts };
}

describe("importing the same Apple Health file again", () => {
  it("writes nothing when nothing is new", async () => {
    const { importAgain, puts } = setup();
    expect(await importAgain()).toMatchObject({ samplesWritten: 3, samplesKnown: 0 });
    puts.length = 0;
    expect(await importAgain()).toMatchObject({
      samplesWritten: 0,
      samplesKnown: 3,
      samplesLeftOut: 0,
      shardsWritten: 0,
    });
    expect(puts).toEqual([]);
  });
  it("doesn't bring back a deleted reading, whose address is all that stays", async () => {
    const { store, all, one, importAgain, quads } = setup();
    await importAgain();
    const { iri } = await one();
    const deleted = await deleteReadings(store, [await one()]);
    const left = (await quads(NOVEMBER)).filter(({ subject }) => subject.value === iri);
    expect(left.map(({ predicate }) => predicate.value)).toEqual([`${NS.PROV}invalidatedAtTime`]);
    expect(left[0]?.object).toMatchObject({ datatype: { value: `${NS.XSD}dateTime` } });
    expect((await quads(NOVEMBER)).join()).not.toContain("73.2");
    expect(await importAgain()).toMatchObject({ samplesKnown: 2, samplesLeftOut: 1 });
    expect(await all()).toEqual([]);

    // Undo takes the mark away, so the reading is an ordinary one again.
    await restoreReadings(store, deleted);
    const document = (await store.read("observations/2026-11.ttl")).document;
    expect(isDeleted(document, iri)).toBe(false);
    expect(await one()).toMatchObject({ iri, value: 73.2 });
    expect(await importAgain()).toMatchObject({ samplesKnown: 3, samplesLeftOut: 0 });
  });
  it("shows a deleted reading nowhere else in the suite", async () => {
    const { pod, store, one, importAgain } = setup();
    await importAgain();
    await deleteReadings(store, [await one()]);
    const { document } = await store.read("observations/2026-11.ttl");
    expect([...document.observations]).toHaveLength(2);
    const asked = health(
      new PodSource(
        [{ url: NOVEMBER, dataset: document }],
        { name: "Alice", webId: OWNER, storageUrl: ROOT },
        new Date("2026-11-05T12:00:00Z"),
        "Europe/London",
      ),
    );
    expect(asked.map(({ title }) => title)).toEqual(["Blood pressure"]);
    const session = { fetch: pod.fetch, storageUrl: ROOT, webId: OWNER };
    const compared = await readHealthMeasurements(session as never, YEAR);
    expect(compared.map(({ kind }) => kind).sort()).toEqual(["diastolic", "systolic"]);
  });
  it("keeps a correction and the pair it belongs to", async () => {
    const { store, one, importAgain } = setup();
    await importAgain();
    const [high, low] = [await one("systolic"), await one("diastolic")];
    const at = high.at;
    await editReadings(
      store,
      changesTo(store, [
        [high, { value: 123, at, note: "" }],
        [low, { value: 82, at, note: "" }],
      ]),
    );
    expect(await importAgain()).toMatchObject({ samplesKnown: 1, samplesLeftOut: 2 });
    expect(await one("systolic")).toMatchObject({ value: 123, source: "Omron (edited in Health)" });
    expect(await one("diastolic")).toMatchObject({ source: "Omron (edited in Health)" });
  });
  it("leaves a reading that another app rewrote in pounds as that app left it", async () => {
    const { pod, importAgain, quads } = setup();
    await importAgain();
    const turtle = await (await pod.fetch(NOVEMBER)).text();
    const rewritten = turtle.replaceAll("73.2", "161.4").replaceAll(/KiloGM\b/g, "LB");
    expect(rewritten).not.toBe(turtle);
    await pod.fetch(NOVEMBER, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: rewritten,
    });
    expect(await importAgain()).toMatchObject({ samplesKnown: 2, samplesLeftOut: 1 });
    const text = (await quads(NOVEMBER)).map(({ object }) => object.value);
    expect(text).toContain("161.4");
    expect(text).not.toContain("73.2");
  });
  it("adds no second copy of a reading that moved to another month, and lets it move back", async () => {
    const { store, one, all, importAgain } = setup();
    await importAgain();
    const first = await one();
    const move = async (at: Date) =>
      editReadings(store, changesTo(store, [[await one(), { value: 73.2, at, note: "" }]]));
    await move(new Date("2026-10-30T08:00:00Z"));
    expect(await one()).toMatchObject({ iri: first.iri.replace("2026-11", "2026-10") });
    expect(await importAgain()).toMatchObject({ samplesWritten: 0, samplesLeftOut: 1 });
    expect(await one()).toMatchObject({ iri: first.iri.replace("2026-11", "2026-10") });

    await move(first.at);
    expect(await one()).toMatchObject({ iri: first.iri });
    await importAgain();
    expect(await one()).toMatchObject({ iri: first.iri });
    await deleteReadings(store, [await one()]);
    await importAgain();
    expect(await all()).toEqual([]);
  });
  it("keeps the mark when a move back to its first month is withdrawn", async () => {
    let race: (() => Promise<unknown>) | undefined;
    const october = `${BASE}2026-10.ttl`;
    const { store, one, importAgain } = setup(async (url, method) => {
      if (method === "PUT" && url === october) {
        const run = race;
        race = undefined;
        await run?.();
      }
    });
    await importAgain();
    const first = await one();
    const to = (at: Date, value = 73.2) => ({ value, at, note: "" });
    const away = new Date("2026-10-30T08:00:00Z");
    await editReadings(store, changesTo(store, [[first, to(away)]]));
    const moved = await one();
    // Another device corrects it while it is on its way back.
    race = () => editReadings(store, changesTo(store, [[moved, to(away, 70)]]));
    await expect(editReadings(store, changesTo(store, [[moved, to(first.at)]]))).rejects.toThrow();
    await importAgain();
    expect(await one()).toMatchObject({ value: 70, iri: moved.iri });
  });
  it("merges with what another device saves at the same moment", async () => {
    let race: (() => Promise<unknown>) | undefined;
    const { store, all } = setup(async (url, method) => {
      if (method === "PUT" && url === NOVEMBER) {
        const run = race;
        race = undefined;
        await run?.();
      }
    });
    const sample = (id: string, value: number): Measurement => ({
      iri: `${NOVEMBER}#csv-${id}`,
      kind: "weight",
      at: new Date("2026-11-03T08:00:00Z"),
      value,
      source: "scale.csv",
    });
    race = () => saveImported(store, [sample("b", 71)], OWNER, () => {});
    const months: SavedMonth[] = [];
    await saveImported(store, [sample("a", 70)], OWNER, (month) => months.push(month));
    expect((await all()).map(({ value }) => value).sort()).toEqual([70, 71]);
    expect(months.map(({ added }) => added.length)).toEqual([1]);
  });
});

const steps = (value: number, id = "day"): Measurement => ({
  iri: `${BASE}import#csv-${id}`,
  kind: "steps",
  at: new Date("2026-11-03T12:00:00Z"),
  value,
  source: "steps.csv",
});
async function save(store: Parameters<typeof saveImported>[0], samples: Measurement[]) {
  const total = nothingSaved();
  await saveImported(store, samples, OWNER, (month) => {
    for (const key of Object.keys(total) as (keyof SavedMonth)[])
      (total[key] as unknown[]).push(...month[key]);
  });
  return total;
}
describe("a day's total that grew since", () => {
  it("is brought up to date, and Undo puts the earlier one back", async () => {
    const { store, one } = setup();
    await save(store, [steps(4000)]);
    const second = await save(store, [steps(9000)]);
    expect(second.updated).toHaveLength(1);
    expect(await one("steps")).toMatchObject({ value: 9000 });
    expect(await undoImport(store, second)).toEqual([]);
    expect(await one("steps")).toMatchObject({ value: 4000 });
    // Trying again after an Undo whose answer was lost finds nothing left to do, and says no more.
    expect(await undoImport(store, second)).toEqual([]);
    expect(await one("steps")).toMatchObject({ value: 4000 });
  });
  it("is never lowered, nor replaced by another file's", async () => {
    const { store, one } = setup();
    await save(store, [steps(9000)]);
    expect(await save(store, [steps(2000)])).toMatchObject({ standing: [{ value: 2000 }] });
    const other = await save(store, [{ ...steps(12_000), source: "tracker.csv" }]);
    expect([other.updated.length, other.standing.length]).toEqual([0, 1]);
    expect(await one("steps")).toMatchObject({ value: 9000, source: "steps.csv" });
  });
});
describe("a row near the end of a month", () => {
  // Noon on 1 December in Auckland is still November in UTC, and in London it isn't.
  const auckland = { ...steps(8000), at: new Date("2026-11-30T23:00:00Z") };
  const london = { ...steps(8000), at: new Date("2026-12-01T12:00:00Z") };
  it("is the same row when the file is imported in another time zone", async () => {
    const { store, one, all } = setup();
    await save(store, [auckland]);
    expect(await save(store, [london])).toMatchObject({ added: [], known: [{ value: 8000 }] });
    const grown = await save(store, [{ ...london, value: 9000 }]);
    expect(grown.updated).toHaveLength(1);
    // It stays in November's document, so its time does too.
    expect(await one("steps")).toMatchObject({ value: 9000, at: auckland.at });
    await deleteReadings(store, [await one("steps")]);
    expect((await save(store, [london])).leftOut).toHaveLength(1);
    expect(await all("steps")).toEqual([]);
  });
  it("is new in its own month when neither knows it, beside others that are", async () => {
    const { store, all } = setup();
    await save(store, [london]);
    const more = await save(store, [london, { ...auckland, iri: `${BASE}import#csv-other` }]);
    expect([more.known.length, more.added.length]).toEqual([1, 1]);
    expect((await all("steps")).map(({ iri }) => iri.slice(BASE.length))).toEqual([
      "2026-12.ttl#csv-day",
      "2026-11.ttl#csv-other",
    ]);
  });
});
describe("undoing an import", () => {
  it("lets the page breathe inside a busy month, and leaves everything else as it was", async () => {
    const { store, all, quads } = setup();
    const heart = (id: number): Measurement => ({
      ...steps(60, `h${id}`),
      kind: "heartRate",
      at: new Date(Date.UTC(2026, 10, 3) + id * 25 * 60_000),
    });
    await save(store, [steps(500, "mine")]);
    const before = new Set((await quads(NOVEMBER)).map(String));
    const made = await save(
      store,
      Array.from({ length: 1000 }, (_, id) => heart(id)),
    );
    expect(await all("heartRate")).toHaveLength(1000);
    const scans = vi.spyOn(N3Store.prototype, "removeQuad");
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    expect(await undoImport(store, made)).toEqual([]);
    clearInterval(timer);
    expect(turns).toBeGreaterThan(4);
    // Each removal takes longer the fuller the month, which used to freeze the page for minutes.
    expect(scans.mock.calls.length).toBeLessThan(100);
    scans.mockRestore();
    expect(await all("heartRate")).toEqual([]);
    expect(new Set((await quads(NOVEMBER)).map(String))).toEqual(before);
  });
  it("takes out the parts of a reading that nothing else uses, however deep", async () => {
    const document = await parseHealth(
      `@prefix h: <${NS.HEALTH}> . @prefix s: <${NS.SCHEMA}> . @prefix t: <http://www.w3.org/2006/time#> .
<#a> a h:HeartRateObservation ; h:hasCode <#shared> ; h:effectiveTime <#a-time> ; s:about [ s:about [ s:name "deep" ] ] , [] ; s:isPartOf <#own> .
<#b> a h:HeartRateObservation ; h:hasCode <#shared> ; h:effectiveTime <#b-time> .
<#c> a h:HeartRateObservation ; s:name "bare" .
<#shared> s:name "both" . <#a-time> s:name "a's" . <#b-time> s:name "b's" . <#own> s:name "not a part" .`,
      NOVEMBER,
    );
    const names = (from: HealthDocument) =>
      [...from]
        .filter(({ predicate }) => predicate.value === `${NS.SCHEMA}name`)
        .map(({ object }) => object.value)
        .sort();
    expect(names(withoutReadings(document, [`${NOVEMBER}#a`]))).toEqual([
      "b's",
      "bare",
      "both",
      "not a part",
    ]);
    expect(
      names(
        withoutReadings(
          document,
          ["a", "b", "c"].map((id) => `${NOVEMBER}#${id}`),
        ),
      ),
    ).toEqual(["not a part"]);
  });
  it("removes what it saved, leaves what changed since, and lets the file be imported again", async () => {
    const { store, all } = setup();
    const made = await save(store, [steps(1000, "a"), steps(2000, "b"), steps(3000, "c")]);
    const [first, second] = made.added as [Measurement, Measurement];
    const note = { at: first.at, note: "" };
    await editReadings(store, changesTo(store, [[first, { ...note, value: 1500 }]]));
    await deleteReadings(store, [second]);
    expect((await undoImport(store, made)).map(({ iri }) => iri)).toEqual([first.iri, second.iri]);
    expect((await all("steps")).map(({ value }) => value)).toEqual([1500]);
    const again = await save(store, [steps(1000, "a"), steps(2000, "b"), steps(3000, "c")]);
    expect([again.added.length, again.leftOut.length]).toEqual([1, 2]);
  });
});
it("never fills a month beyond what Health can open again", async () => {
  const { store } = setup();
  const full = emptyHealthDocument();
  vi.spyOn(full, "observations", "get").mockReturnValue(
    Array.from({ length: MOST_IN_A_MONTH - 1 }, () => full.observation(NOVEMBER)) as never,
  );
  const read = vi.fn(async () => ({ document: full, etag: '"1"', url: NOVEMBER }));
  const write = vi.fn();
  const result = await save({ ...store, read, write } as never, [steps(1, "a"), steps(2, "b")]);
  expect([result.added.length, result.tooMany.length]).toEqual([1, 1]);
  // With room for one, a blood pressure reading isn't saved by half.
  const half = (kind: "systolic" | "diastolic") => ({
    ...steps(100),
    kind,
    iri: `${BASE}import#csv-bp-${kind}`,
  });
  const pair = await save({ ...store, read, write } as never, [
    half("systolic"),
    half("diastolic"),
  ]);
  expect([pair.added.length, pair.tooMany.length]).toEqual([0, 2]);
});
describe("a month with more readings than fit", () => {
  const Rates = MOST_A_DAY.heartRate as number;
  const rate = (id: number, every = 4): Measurement => ({
    iri: `${BASE}import#csv-r${id}`,
    kind: "heartRate",
    at: new Date(Date.UTC(2026, 10, 1) + id * every * 60_000),
    value: 60,
    source: "watch.csv",
  });
  /** A store that keeps the month in memory: writing and checking this much each time is slow. */
  const inMemory = () => {
    const { store } = setup();
    const month = { document: emptyHealthDocument() };
    const read = async () => ({ ...month, etag: '"1"', url: NOVEMBER });
    const write = vi.fn();
    return { month, write, store: { ...store, read, write } as unknown as typeof store };
  };
  // Heart rate came first in the file and took the whole month, so there were no steps and no
  // sleep. With a limit for the month it was still so when they came in a later batch.
  it("still has room for steps and sleep, and keeps heart rates from all of each day", async () => {
    const { store, month, write } = inMemory();
    // Four hundred a day, for three days and the morning of the fourth.
    const rates = Array.from({ length: 1400 }, (_, id) => rate(id, 3.6));
    const walked = Array.from({ length: MOST_STEPS + 3 }, (_, id) => ({
      ...steps(10, `s${id}`),
      at: new Date(Date.UTC(2026, 10, 1) + id * 60_000),
    }));
    const night = { ...steps(28_800, "night"), kind: "sleep" as const };
    const first = await save(store, rates);
    expect(first.added).toHaveLength(4 * Rates);
    expect(first.tooMany).toHaveLength(1400 - 4 * Rates);
    const times = first.added.map(({ at }) => at.getTime());
    const gaps = times.slice(1).map((time, index) => time - (times[index] as number));
    // One in five: none is more than that from the next, but for the end of a day.
    expect(Math.max(...gaps)).toBeLessThanOrEqual(9 * 3.6 * 60_000);
    const later = await save(store, walked);
    expect([later.added.length, later.tooMany.length]).toEqual([MOST_STEPS, 3]);
    expect((await save(store, [night])).added).toHaveLength(1);

    // The same file again adds none of those left out, nor in the place of a deleted one.
    write.mockClear();
    const { iri } = first.added[5] as Measurement;
    month.document = withoutReadings(month.document, [iri]);
    markDeleted(month.document, iri);
    const again = await save(store, [...rates, ...walked, night]);
    expect(again.added).toEqual([]);
    expect(again.leftOut.map((entry) => entry.iri)).toEqual([iri]);
    expect(again.tooMany).toHaveLength(first.tooMany.length + 3);
    expect(write).not.toHaveBeenCalled();
    // A newer file goes on where that one stopped: the rest of the fourth day is full, the fifth
    // is new.
    const newer = Array.from({ length: 400 }, (_, id) => rate(1600 + id, 3.6));
    expect((await save(store, newer)).added).toHaveLength(Rates);
  }, 60_000);
  // A glucose sensor's 288 a day took what steps and heart rate had left, and sleep had none.
  it("adds up to less than a month, so that sleep and the rest always have some", () => {
    const daily = Object.values(MOST_A_DAY).reduce((sum, most) => sum + most, 0);
    expect(MOST_IN_A_MONTH - MOST_STEPS - 31 * daily).toBeGreaterThan(1000);
  });
  it("keeps every kind's share when all are over their limits, in one batch and in several", async () => {
    // Five days: every kind from first to last, with the sensors' readings first.
    const kind = (name: MetricKind, count: number): Measurement[] =>
      Array.from({ length: count }, (_, id) => ({
        ...rate(0),
        kind: name,
        iri: `${BASE}import#csv-${name}${id}`,
        at: new Date(Date.UTC(2026, 10, 1) + Math.floor((id * 5 * 86_400_000) / count)),
      }));
    const file = [
      ...kind("glucose", 1440),
      ...kind("oxygen", 200),
      ...kind("heartRate", 1500),
      ...kind("steps", MOST_STEPS + 50),
      ...kind("sleep", 150),
    ];
    const daily = Object.entries(MOST_A_DAY).map(([name, most]) => [name, 5 * most]);
    const expected = { ...Object.fromEntries(daily), steps: MOST_STEPS, sleep: 150 };
    for (const size of [file.length, 3000]) {
      const { store } = inMemory();
      const batches = Array.from({ length: Math.ceil(file.length / size) }, (_, index) =>
        file.slice(index * size, (index + 1) * size),
      );
      const counts: Record<string, number> = {};
      let left = 0;
      for (const batch of batches) {
        const result = await save(store, batch);
        for (const { kind: name } of result.added) counts[name] = (counts[name] ?? 0) + 1;
        left += result.tooMany.length;
      }
      expect(counts).toEqual(expected);
      const saved = Object.values(counts).reduce((sum, count) => sum + count, 0);
      expect(saved + left).toBe(file.length);
      for (const batch of batches) expect((await save(store, batch)).added).toEqual([]);
    }
  }, 60_000);
  it("leaves heart rate what the other kinds don't need", async () => {
    const { store, month } = inMemory();
    const { document } = month;
    // Heart rates of another app in a unit Health can't convert, which it never shows.
    const theirs = `${NOVEMBER}#theirs`;
    addMeasurement(document, { ...rate(0), iri: theirs });
    document.observation(theirs).unitCode = "[car_us]";
    vi.spyOn(document, "observations", "get").mockImplementation(
      () =>
        new Set(
          Array.from({ length: MOST_IN_A_MONTH - 3 }, () => document.observation(theirs)),
        ) as never,
    );
    const result = await save(store, [rate(1), rate(2), rate(3), rate(4), steps(1), steps(2, "b")]);
    expect(result.added.map(({ kind }) => kind)).toEqual(["steps", "steps", "heartRate"]);
    expect(result.tooMany).toHaveLength(3);
  });
});
it("counts by kind what an export had no room for", async () => {
  const { store } = setup();
  const document = emptyHealthDocument();
  vi.spyOn(document, "observations", "get").mockReturnValue(
    Array.from({ length: MOST_IN_A_MONTH }, () => document.observation(NOVEMBER)) as never,
  );
  const read = async () => ({ document, etag: '"1"', url: NOVEMBER });
  const result = await importHealth(
    { ...store, read } as never,
    OWNER,
    (async function* () {
      yield EXPORT.replace(
        "</HealthData>",
        '<Record type="HKQuantityTypeIdentifierBodyMass" unit="kg" startDate="2026-11-05 08:00:00 +0000" value="70"/></HealthData>',
      );
    })(),
    {
      preview: false,
      fingerprint: async (text) => createHash("sha256").update(text).digest("hex"),
    },
  );
  expect(result).toMatchObject({
    samplesWritten: 0,
    samplesTooMany: 4,
    tooManyOf: { weight: 2, systolic: 1, diastolic: 1 },
  });
});
it("knows a workout it has already imported", async () => {
  const { store } = setup();
  expect(await hasWorkout(store, "gpx-1")).toBe(false);
  await importGpx(
    store,
    "gpx-1",
    '<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk></gpx>',
  );
  expect(await hasWorkout(store, "gpx-1")).toBe(true);
});
