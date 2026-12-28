// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { sameValue } from "../src/apps/health/lib/data/apple-readings";
import { importHealth, saveImported } from "../src/apps/health/lib/data/import";
import { loadMetric } from "../src/apps/health/lib/data/metrics";
import { changesTo, deleteReadings, editReadings } from "../src/apps/health/lib/data/readings";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { undoImport } from "../src/apps/health/lib/data/undo-import";
import {
  appleIdentity,
  importAppleHealth,
  type Measurement,
  type MetricKind,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://apple-again.test/";
const OWNER = `${ROOT}profile#me`;
const YEAR = { start: new Date("2026-01-01Z"), end: new Date("2027-01-01Z") };
const fingerprint = async (text: string) => createHash("sha256").update(text).digest("hex");
interface Row {
  type: string;
  unit?: string;
  value: string;
  /** Hour and minute on 3 November, in the zone of the phone. */
  at?: string;
  until?: string;
  source?: string;
  zone?: string;
  memory?: string;
}
const row = ({
  type,
  unit = "count",
  value,
  at = "08:00",
  until = at,
  source = "Watch",
  zone = "+0000",
  memory = "0x2837c5f40",
}: Row) =>
  `<Record type="HK${type === "SleepAnalysis" ? "Category" : "Quantity"}TypeIdentifier${type}" sourceName="${source}" device="&lt;&lt;HKDevice: ${memory}&gt;, name:Apple Watch&gt;" unit="${unit}" creationDate="2026-11-03 ${until}:00 ${zone}" startDate="2026-11-03 ${at}:00 ${zone}" endDate="2026-11-03 ${until}:00 ${zone}" value="${value}"/>`;
const file = (...rows: readonly Row[]) => `<HealthData>${rows.map(row).join("")}</HealthData>`;
async function* chunks(...texts: string[]) {
  yield* texts;
}
function setup(before: (url: string) => void | Promise<void> = () => {}) {
  const pod = createDemoPod({ root: ROOT });
  const puts: string[] = [];
  const store = createHealthDataStore(
    async (input, init) => {
      if (init?.method === "PUT" && /observations\/.*ttl$/.test(String(input))) {
        await before(String(input));
        puts.push(String(input));
      }
      return pod.fetch(input, init);
    },
    ROOT,
    OWNER,
  );
  const all = async (kind: MetricKind) => (await loadMetric(store, kind, YEAR)).entries;
  const values = async (kind: MetricKind) => (await all(kind)).map(({ value }) => value).sort();
  const run = (xml: string, options: Partial<Parameters<typeof importHealth>[3]> = {}) =>
    importHealth(store, OWNER, chunks(xml), { preview: false, fingerprint, ...options });
  /** As Health saved an export before: its words, sorted by name, made the address. */
  const before2027 = async (xml: string) => {
    const said: Readonly<Record<string, string>>[] = [];
    const samples: Measurement[] = [];
    for await (const sample of importAppleHealth(chunks(xml), (index, attributes) => {
      said[index] = attributes;
      return `${ROOT}#${index}`;
    })) {
      const words = Object.entries(said[samples.length] ?? {});
      const identity = encodeURIComponent(
        JSON.stringify(words.sort(([a], [b]) => a.localeCompare(b))),
      );
      samples.push({ ...sample, iri: `${ROOT}#apple-${await fingerprint(identity)}` });
    }
    await saveImported(store, samples, OWNER, () => {});
  };
  const correct = async (reading: Measurement, to: Partial<Pick<Measurement, "value" | "at">>) =>
    editReadings(
      store,
      changesTo(store, [[reading, { value: reading.value, at: reading.at, note: "", ...to }]]),
    );
  return { store, puts, all, values, run, before2027, correct };
}
const one = (entries: Measurement[], value: number) =>
  entries.find((entry) => entry.value === value) as Measurement;

const STEPS: Row = { type: "StepCount", value: "4000", until: "08:30" };
const WEIGHT: Row = { type: "BodyMass", unit: "kg", value: "70" };
const SLEEP: Row = {
  type: "SleepAnalysis",
  value: "HKCategoryValueSleepAnalysisAsleepCore",
  at: "01:00",
  until: "05:00",
};
const PULSE = ["60", "61", "62", "63"].map(
  (value, index): Row => ({
    type: "HeartRate",
    unit: "count/min",
    value,
    at: `10:0${index}`,
  }),
);
/** The same readings as another export has them: another zone, another place in memory. */
const later = (rows: readonly Row[]) =>
  rows.map((entry): Row => {
    const hour = (time: string) =>
      `${String(Number(time.slice(0, 2)) + 1).padStart(2, "0")}:${time.slice(3)}`;
    const at = entry.at ?? "08:00";
    return {
      ...entry,
      at: hour(at),
      until: hour(entry.until ?? at),
      zone: "+0100",
      memory: "0x30110ab20",
    };
  });

describe("readings that Health saved from an export before their addresses changed", () => {
  const Rows = [STEPS, WEIGHT, SLEEP, ...PULSE];
  // Every reading was saved a second time, and a day of 4,000 steps became one of 8,000.
  it("are known when the same file is imported again, deleted and corrected ones too", async () => {
    const { store, all, values, run, before2027, correct } = setup();
    await before2027(file(...Rows));
    const pulse = await all("heartRate");
    await deleteReadings(store, [one(pulse, 60)]);
    await correct(one(pulse, 61), { value: 71 });
    await correct(one(pulse, 62), { at: new Date("2026-10-03T10:02:00Z") });
    expect(await run(file(...Rows))).toMatchObject({
      samplesWritten: 0,
      samplesKnown: 4,
      samplesLeftOut: 3,
    });
    expect((await loadMetric(store, "steps", YEAR)).buckets).toMatchObject([{ value: 4000 }]);
    expect(await values("heartRate")).toEqual([62, 63, 71]);
  });
  it("are known in a newer export, where only what is stored can tell", async () => {
    const { all, values, run, before2027, correct, puts } = setup();
    await before2027(file(...Rows));
    const pulse = await all("heartRate");
    await correct(one(pulse, 61), { value: 71 });
    await correct(one(pulse, 62), { at: new Date("2026-11-03T12:00:00Z") });
    puts.length = 0;
    const pounds = { ...WEIGHT, unit: "lb", value: "154.324" };
    const newer = file(...later([STEPS, pounds, SLEEP, ...PULSE]));
    expect(await run(newer)).toMatchObject({
      samplesWritten: 0,
      samplesKnown: 5,
      samplesLeftOut: 2,
    });
    expect(puts).toEqual([]);
    expect(await values("heartRate")).toEqual([60, 62, 63, 71]);
    expect(await values("weight")).toEqual([70]);
  });
  it("stand for one reading each, and never for another source, moment or value", async () => {
    const { values, run, before2027 } = setup();
    await before2027(file(STEPS, ...PULSE.slice(0, 1)));
    const [steps, pulse] = later([STEPS, PULSE[0] as Row]) as [Row, Row];
    const result = await run(
      file(
        steps,
        // Alike but for its end, so a second reading, and there is only one stored.
        { ...steps, until: "09:40" },
        { ...steps, source: "Phone" },
        pulse,
        { ...pulse, value: "64" },
        { ...pulse, at: "11:05", until: "11:05" },
      ),
    );
    expect(result).toMatchObject({ samplesKnown: 2, samplesWritten: 4 });
    expect(await values("steps")).toEqual([4000, 4000, 4000]);
    expect(await values("heartRate")).toEqual([60, 60, 64]);
  });
  it("can't be recognised in a newer export once they were deleted", async () => {
    const { store, all, values, run, before2027 } = setup();
    await before2027(file(...PULSE));
    await deleteReadings(store, [one(await all("heartRate"), 60)]);
    expect(await run(file(...later(PULSE)))).toMatchObject({ samplesWritten: 1, samplesKnown: 3 });
    // From now on the file and any newer one find it, so deleting it again is for good.
    await deleteReadings(store, [one(await all("heartRate"), 60)]);
    expect(await run(file(...later(PULSE)))).toMatchObject({ samplesWritten: 0 });
    expect(await values("heartRate")).toEqual([61, 62, 63]);
  });
});

describe("an old reading whose time was corrected, in a newer export", () => {
  const pulse = (value: string, at: string): Row => ({
    type: "HeartRate",
    unit: "count/min",
    value,
    at,
  });
  // Both days had 4,000 steps.
  it("is known on another day of the month when it is the only one with its value", async () => {
    const { all, run, before2027, correct } = setup();
    await before2027(file(STEPS));
    const at = new Date("2026-11-04T08:00:00Z");
    await correct(one(await all("steps"), 4000), { at });
    expect(await run(file(...later([STEPS])))).toMatchObject({
      samplesWritten: 0,
      samplesLeftOut: 1,
    });
    expect(await all("steps")).toMatchObject([{ value: 4000, at }]);
  });
  it("is no reason to drop a reading when the file has two that it could be", async () => {
    const { values, all, run, before2027, correct } = setup();
    await before2027(file(pulse("61", "10:00"), STEPS));
    await correct(one(await all("heartRate"), 61), { at: new Date("2026-11-03T12:00:00Z") });
    await correct(one(await all("steps"), 4000), { at: new Date("2026-11-04T08:00:00Z") });
    // The one of 09:00 was taken for it, and was never saved.
    const newer = later([
      pulse("61", "09:00"),
      pulse("61", "10:00"),
      STEPS,
      { ...STEPS, at: "11:00", until: "11:30" },
    ]);
    expect(await run(file(...newer))).toMatchObject({ samplesWritten: 4, samplesLeftOut: 0 });
    expect(await values("heartRate")).toEqual([61, 61, 61]);
    expect(await run(file(...newer))).toMatchObject({ samplesWritten: 0 });
  });
  it("is known beside another with its value that was corrected too", async () => {
    const { values, all, run, before2027, correct } = setup();
    const rows = [pulse("61", "09:00"), pulse("61", "10:00")];
    await before2027(file(...rows));
    for (const [index, entry] of (await all("heartRate")).entries())
      await correct(entry, { at: new Date(`2026-11-03T1${index + 2}:00:00Z`) });
    expect(await run(file(...later(rows)))).toMatchObject({ samplesWritten: 0, samplesLeftOut: 2 });
    expect(await values("heartRate")).toEqual([61, 61]);
  });
});
describe("an import in several batches", () => {
  const pulse = (value: string, at: string): Row => ({
    type: "HeartRate",
    unit: "count/min",
    value,
    at,
  });
  // The second batch didn't know that the first had recognised the corrected one.
  it("takes a corrected reading for one of the file only once", async () => {
    const { values, all, run, before2027, correct } = setup();
    await before2027(file(pulse("61", "10:00")));
    await correct(one(await all("heartRate"), 61), { value: 71 });
    const rows = later([pulse("61", "10:00"), pulse("71", "11:00")]);
    // Said twice, the first is still the same one.
    const newer = file(...rows, rows[0] as Row);
    expect(await run(newer, { mostHeld: 1 })).toMatchObject({
      samplesWritten: 1,
      samplesLeftOut: 2,
    });
    expect(await values("heartRate")).toEqual([71, 71]);
  });
  it("keeps two weights of one second that are not listed together", async () => {
    const { values, run } = setup();
    const heavier = { ...WEIGHT, value: "71" };
    const between = ["09:00", "10:00", "11:00"].map((at) => ({ ...STEPS, at, until: at }));
    const [first, second, third] = between as [Row, Row, Row];
    const xml = file(WEIGHT, first, heavier, second, WEIGHT, third, heavier);
    expect(await run(xml, { mostHeld: 1 })).toMatchObject({ samplesWritten: 5, samplesKnown: 2 });
    expect(await values("weight")).toEqual([70, 71]);
    expect(await run(xml, { mostHeld: 1 })).toMatchObject({ samplesWritten: 0, samplesKnown: 7 });
  });
});

it("doesn't take an old reading in a unit that Health can't convert for one of the file", async () => {
  const { store, all, values, run, before2027 } = setup();
  await before2027(file(WEIGHT));
  const path = "observations/2026-11.ttl";
  const { document, etag } = await store.read(path);
  document.observation(((await all("weight"))[0] as Measurement).iri).unitCode = "[car_us]";
  await store.write(path, document, { etag: etag as string });
  expect(await run(file(...later([WEIGHT])))).toMatchObject({ samplesWritten: 1 });
  expect(await values("weight")).toEqual([70]);
});

describe("readings whose unit is a setting", () => {
  // The value was part of the identity as written: 70 kg and then 70.0002 kg.
  it.each([
    ["weight", { type: "BodyMass", unit: "kg", value: "70" }, "lb", "154.324"],
    ["height", { type: "Height", unit: "cm", value: "178" }, "ft", "5.8399"],
    [
      "glucose",
      { type: "BloodGlucose", unit: "mmol&lt;180.1558800000541&gt;/L", value: "5.5" },
      "mg/dL",
      "99.0857",
    ],
    ["temperature", { type: "BodyTemperature", unit: "degC", value: "36.8" }, "degF", "98.24"],
  ] as const)("are the same %s in another unit", async (kind, entry, unit, value) => {
    const { store, all, run } = setup();
    await run(file(entry));
    const [saved] = await all(kind);
    expect(await run(file({ ...entry, unit, value }))).toMatchObject({
      samplesWritten: 0,
      samplesKnown: 1,
    });
    expect(await all(kind)).toEqual([saved]);
    await deleteReadings(store, [saved as Measurement]);
    expect(await run(file({ ...entry, unit, value }))).toMatchObject({ samplesLeftOut: 1 });
    expect(await all(kind)).toEqual([]);
  });
  it("stay two when the same second and source have two values, in either order and unit", async () => {
    const { store, all, values, run, correct } = setup();
    const heavier = { ...WEIGHT, value: "71" };
    const [kilos, pounds] = [
      [WEIGHT, heavier, WEIGHT],
      [
        { ...WEIGHT, unit: "lb", value: "156.528" },
        { ...WEIGHT, unit: "lb", value: "154.324" },
      ],
    ];
    expect(appleIdentity({ type: "HKQuantityTypeIdentifierBodyMass", value: "1" })).toBe(
      appleIdentity({ type: "HKQuantityTypeIdentifierBodyMass", value: "2", unit: "lb" }),
    );
    expect(await run(file(...kilos))).toMatchObject({ samplesWritten: 2, samplesKnown: 1 });
    expect(await values("weight")).toEqual([70, 71]);
    expect(await run(file(...pounds))).toMatchObject({ samplesWritten: 0, samplesKnown: 2 });
    // One that is deleted or corrected stays so, and the other is still known.
    await deleteReadings(store, [one(await all("weight"), 70)]);
    expect(await run(file(...pounds))).toMatchObject({ samplesKnown: 1, samplesLeftOut: 1 });
    await correct(one(await all("weight"), 71), { value: 72 });
    expect(await run(file(...pounds))).toMatchObject({ samplesKnown: 0, samplesLeftOut: 2 });
    expect(await values("weight")).toEqual([72]);
  });
  it("are found by number when Undo took out the first and left the corrected second", async () => {
    const { store, all, values, run, correct } = setup();
    const pair = file(WEIGHT, { ...WEIGHT, value: "71" });
    await run(pair);
    const added = await all("weight");
    await correct(one(added, 71), { value: 72 });
    expect(await undoImport(store, { added, updated: [] })).toHaveLength(1);
    expect(await values("weight")).toEqual([72]);
    expect(await run(pair)).toMatchObject({ samplesWritten: 1, samplesLeftOut: 1 });
    expect(await values("weight")).toEqual([70, 72]);
  });
  it("are left as another app changed them", async () => {
    const { store, all, values, run } = setup();
    await run(file(WEIGHT));
    const { document, etag } = await store.read("observations/2026-11.ttl");
    document.observation(((await all("weight"))[0] as Measurement).iri).measuredValue = 69;
    await store.write("observations/2026-11.ttl", document, { etag: etag as string });
    expect(await run(file(WEIGHT))).toMatchObject({ samplesWritten: 0, samplesKnown: 1 });
    expect(await values("weight")).toEqual([69]);
  });
  it("allow for the rounding of an export and no more", () => {
    const weight = (value: number, kind: MetricKind = "weight") => ({ value, kind }) as Measurement;
    expect(sameValue(weight(70), weight(70.0002))).toBe(true);
    expect(sameValue(weight(70), weight(70.01))).toBe(false);
    expect(sameValue(weight(70, "steps"), weight(70.0002, "steps"))).toBe(false);
  });
});

describe("a long import", () => {
  const month = (name: string) => `${ROOT}health/observations/2026-${name}.ttl`;
  const heart = (at: string, value = "60") =>
    row({ type: "HeartRate", unit: "count/min", value }).replaceAll("2026-11-03 08:00", at);
  const many = Array.from({ length: 1200 }, (_, index) => {
    const two = (number: number) => String(number).padStart(2, "0");
    return heart(
      `2026-11-${two(1 + (index % 28))} ${two(index % 24)}:${two(index % 60)}`,
      `${60 + (index % 97)}`,
    );
  }).join("");

  it("lets the page breathe while it looks for old readings of a busy month", async () => {
    const { run, before2027 } = setup();
    await before2027(`<HealthData>${many}</HealthData>`);
    const newer = `<HealthData>${many.replaceAll("0x2837c5f40", "0x30110ab20")}</HealthData>`;
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    expect(await run(newer)).toMatchObject({ samplesWritten: 0, samplesKnown: 1200 });
    clearInterval(timer);
    expect(turns).toBeGreaterThan(10);
  });
  // Every 250 readings the month's whole document was read, written and checked again.
  it("writes a month once, however many readings it has", async () => {
    const { puts, run } = setup();
    const progress: number[] = [];
    const result = await run(`<HealthData>${many}</HealthData>`, {
      onProgress: ({ samplesRead }) => progress.push(samplesRead),
    });
    expect(result).toMatchObject({ samplesRead: 1200, cancelled: false });
    expect(result.samplesWritten + result.samplesKnown).toBe(1200);
    expect(puts).toEqual([month("11")]);
    expect(progress).toEqual([1000, 1200]);
  });
  it("holds no more than it should, and saves the fullest months first", async () => {
    const { puts, run, all } = setup();
    const rows = [
      heart("2026-10-01 08:00"),
      heart("2026-11-01 08:00"),
      heart("2026-11-02 08:00"),
      // Of one moment, so these stay together although there is no more room.
      heart("2026-11-03 08:00"),
      heart("2026-11-03 08:00", "61"),
      heart("2026-10-02 08:00"),
    ];
    await run(`<HealthData>${rows.join("")}</HealthData>`, { mostHeld: 4 });
    expect(puts).toEqual([month("11"), month("10")]);
    expect(await all("heartRate")).toHaveLength(6);
  });
  it("saves the workouts of a preview first, or alone without reading the file", async () => {
    const { store, puts, run, all } = setup();
    const xml = `<HealthData>${row(STEPS)}<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" startDate="2026-11-03 08:00:00 +0000"/></HealthData>`;
    const { found } = await run(xml, { preview: true });
    expect(found).toHaveLength(1);
    const unread = vi.fn(async function* () {
      yield "never";
    });
    const alone = await importHealth(
      store,
      OWNER,
      { [Symbol.asyncIterator]: unread },
      { preview: false, fingerprint, found, measurements: false },
    );
    expect(alone).toMatchObject({ samplesRead: 0, workouts: { read: 1, written: 1 } });
    expect(unread).not.toHaveBeenCalled();
    // The readings can't be saved here, and the workouts were by then.
    const other = setup((url) => {
      if (url.includes("observations")) throw new TypeError("No connection");
    });
    await expect(other.run(xml, { found })).rejects.toThrow("Import stopped. 1 workout saved.");
    expect(await other.store.loadWorkouts()).toHaveLength(1);
    expect(puts).toEqual([]);
    expect(await run(xml, { found, workouts: false })).toMatchObject({
      samplesWritten: 1,
      workouts: { read: 0, saved: [] },
    });
    expect(await all("steps")).toHaveLength(1);
    // Without a preview the file is read for its workouts, and its readings are left out.
    expect(await setup().run(xml, { measurements: false })).toMatchObject({
      samplesWritten: 0,
      workouts: { written: 1 },
    });
  });
});

describe("cancelling", () => {
  const October = row(STEPS).replaceAll("2026-11", "2026-10");
  const both = `<HealthData>${October}${row(STEPS)}</HealthData>`;
  it("waits for the month that is being written, and starts no other", async () => {
    const stop = new AbortController();
    const { puts, all, run } = setup(() => stop.abort());
    expect(await run(both, { signal: stop.signal })).toMatchObject({
      cancelled: true,
      samplesWritten: 1,
    });
    expect(puts).toHaveLength(1);
    expect(await all("steps")).toHaveLength(1);
    // The same file does the rest.
    expect(await run(both)).toMatchObject({ samplesWritten: 1, samplesKnown: 1 });
  });
  it("stops in the middle of a file, and before a write", async () => {
    const { store, puts, run } = setup();
    const stop = new AbortController();
    let read = 0;
    const endless = async function* () {
      yield "<HealthData>";
      for (;;) {
        if (++read === 3) stop.abort();
        yield " ";
      }
    };
    expect(
      await importHealth(store, OWNER, endless(), {
        preview: true,
        fingerprint,
        signal: stop.signal,
      }),
    ).toMatchObject({ cancelled: true, samplesRead: 0 });
    expect(read).toBe(3);
    expect(await run(both, { signal: stop.signal })).toMatchObject({ cancelled: true });
    const late = new AbortController();
    const reading = {
      ...store,
      read: async (path: string) => {
        late.abort();
        return store.read(path);
      },
    };
    expect(
      await importHealth(reading, OWNER, chunks(both), {
        preview: false,
        fingerprint,
        signal: late.signal,
      }),
    ).toMatchObject({ cancelled: true, samplesWritten: 0 });
    expect(puts).toEqual([]);
  });
  it("still reports what went wrong while it was being cancelled", async () => {
    const stop = new AbortController();
    const { run } = setup(() => {
      stop.abort();
      throw new TypeError("No connection");
    });
    await expect(run(both, { signal: stop.signal })).rejects.toThrow(
      "Import stopped. 0 measurements saved.",
    );
  });
});
