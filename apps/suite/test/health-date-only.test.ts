// AUTHORED-BY Claude Opus 5.6
// A reading that came with a date alone is kept at noon. That noon was sent to other health apps
// as the time it was taken, and shown in Health as if somebody had written it down.
import { NS } from "@jeswr/suite-vocab";
import { expect, it } from "vitest";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import { isUntimed, NO_TIME } from "../src/apps/health/lib/data/metrics";
import { changesTo, editReadings } from "../src/apps/health/lib/data/readings";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { assertFhirBundle, serialiseFhirBundle } from "../src/apps/health/lib/fhir";
import { dayLabel, momentLabel, whenLabel } from "../src/apps/health/lib/format";
import { type Measurement, measurements, parseHealth } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://dates.test/";
const SHARD = `${ROOT}health/observations/2026-10.ttl`;
const NOW = new Date("2026-10-20T12:00:00");
const EVER = { start: new Date("2026-01-01"), end: new Date("2027-01-01") };
const NOON = new Date("2026-10-02T12:00:00");
const reading = (partial: Partial<Measurement>): Measurement => ({
  iri: `${SHARD}#csv-one`,
  kind: "weight",
  value: 71,
  at: NOON,
  source: "home.csv",
  ...partial,
});

it("tells a reading with a date alone from one taken at noon", () => {
  expect(isUntimed(reading({ note: NO_TIME }))).toBe(true);
  expect(isUntimed(reading({}))).toBe(false);
  expect(isUntimed(reading({ untimed: true }))).toBe(true);
  // A day's total from a file never had a note to say so.
  expect(isUntimed(reading({ kind: "steps" }))).toBe(true);
  expect(isUntimed(reading({ kind: "steps", at: new Date("2026-10-02T12:30:00") }))).toBe(false);
  expect(isUntimed(reading({ kind: "steps", iri: `${SHARD}#apple-1` }))).toBe(false);
  expect(isUntimed(reading({ kind: "sleep", iri: `${SHARD}#typed-sleep` }))).toBe(false);
  expect(whenLabel(reading({ note: NO_TIME }), NOW)).toBe(dayLabel(NOON, NOW));
  expect(whenLabel(reading({}), NOW)).toBe(momentLabel(NOON, NOW));
});

it("exports the date alone, which FHIR allows", () => {
  const pressure = (kind: "systolic" | "diastolic", value: number) =>
    reading({ iri: `${SHARD}#csv-two-${kind}`, kind, value, note: NO_TIME });
  const { records } = toFhirRecords(
    [
      reading({ note: NO_TIME }),
      reading({ iri: `${SHARD}#typed` }),
      reading({ iri: `${SHARD}#csv-3`, kind: "sleep", value: 25_200 }),
      pressure("systolic", 120),
      pressure("diastolic", 80),
    ],
    [],
    [],
  );
  const json = serialiseFhirBundle(records, {
    clock: () => NOW,
    uuid: () => crypto.randomUUID(),
  });
  const sent = (assertFhirBundle(JSON.parse(json)).entry ?? []).map(({ resource }) =>
    resource.resourceType === "Observation"
      ? [resource.code.coding[0].code, resource.effectiveDateTime, resource.note[0].text]
      : [],
  );
  expect(sent).toHaveLength(4);
  expect(sent).toEqual(
    expect.arrayContaining([
      ["29463-7", "2026-10-02", "Source: home.csv"],
      ["29463-7", NOON.toISOString(), "Source: home.csv"],
      ["85354-9", "2026-10-02", "Source: home.csv"],
      [expect.any(String), "2026-10-02", expect.stringContaining("only the day")],
    ]),
  );
});

const other = (literal: string) =>
  parseHealth(
    `<#a> a <${NS.HEALTH}Observation>; <${NS.HEALTH}effectiveTime> <#t>; <${NS.HEALTH}value> 71;
      <${NS.HEALTH}hasCode> <http://loinc.org/rdf/29463-7>;
      <${NS.HEALTH}hasUnit> <${NS.UNIT}KiloGM>; <${NS.HEALTH}unitCode> "kg".
    <#t> a <http://www.w3.org/2006/time#Instant>;
      <http://www.w3.org/2006/time#inXSDDateTimeStamp> ${literal}.`,
    SHARD,
  );
it("keeps another app's date on its own day, wherever it is read", async () => {
  for (const day of ["2026-10-02", "2026-10-02Z"]) {
    const [entry] = measurements(await other(`"${day}"^^<${NS.XSD}date>`), "weight", EVER);
    expect(entry).toMatchObject({ at: NOON, untimed: true });
  }
  const [timed] = measurements(
    await other(`"2026-10-02T07:00:00Z"^^<${NS.XSD}dateTime>`),
    "weight",
    EVER,
  );
  expect(timed).not.toHaveProperty("untimed");
});

it("keeps the date alone through an edit of the value, until somebody gives a time", async () => {
  const pod = createDemoPod({ root: ROOT });
  const store = createHealthDataStore(pod.fetch, ROOT, `${ROOT}profile#me`);
  await store.initialize();
  const document = await other(`"2026-10-02"^^<${NS.XSD}date>`);
  await store.write("observations/2026-10.ttl", document, { create: true });
  const read = async () =>
    measurements(
      (await store.read("observations/2026-10.ttl")).document,
      "weight",
      EVER,
    )[0] as Measurement;
  const edit = async (next: Partial<Measurement>) => {
    const from = await read();
    await editReadings(
      store,
      changesTo(store, [
        [from, { value: from.value, at: from.at, note: from.note ?? "", ...next }],
      ]),
    );
    return read();
  };
  expect(isUntimed(await edit({ value: 72, note: NO_TIME }))).toBe(true);
  expect(await read()).toMatchObject({ value: 72, at: NOON, untimed: true });
  const timed = await edit({ at: new Date("2026-10-02T07:30:00") });
  expect(timed).toMatchObject({ value: 72, at: new Date("2026-10-02T07:30:00") });
  expect(isUntimed(timed)).toBe(false);
  // The note said that there was no time, which is no longer so.
  expect(timed.note).toBeUndefined();
});
