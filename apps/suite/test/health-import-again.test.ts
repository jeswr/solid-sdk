// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { NS } from "@jeswr/suite-vocab";
import { Parser } from "n3";
import { describe, expect, it, vi } from "vitest";
import { health } from "../src/apps/ask/lib/items/health";
import {
  type ImportProgress,
  importHealth,
  MOST_IN_A_MONTH,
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
  emptyHealthDocument,
  isDeleted,
  type Measurement,
  type MetricKind,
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
    const asked = health({
      documents: [{ url: NOVEMBER, dataset: document }],
      now: new Date("2026-11-05T12:00:00Z"),
      timeZone: "Europe/London",
    } as unknown as Parameters<typeof health>[0]);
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
  const total: SavedMonth = { added: [], updated: [], known: [], leftOut: [], tooMany: [] };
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
  });
});
describe("undoing an import", () => {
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
    Array.from({ length: MOST_IN_A_MONTH - 1 }) as never,
  );
  const read = vi.fn(async () => ({ document: full, etag: '"1"', url: NOVEMBER }));
  const write = vi.fn();
  const result = await save({ ...store, read, write } as never, [steps(1, "a"), steps(2, "b")]);
  expect([result.added.length, result.tooMany.length]).toEqual([1, 1]);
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
