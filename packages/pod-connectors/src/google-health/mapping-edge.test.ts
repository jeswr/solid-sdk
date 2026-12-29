// AUTHORED-BY Claude Fable 5.2
/**
 * Reconciliation edges of the Google Health pod mapping: which stored activity a session
 * updates, when a match is refused, and the bounds on the legacy index. Synthetic data only.
 */
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { IntegrationSyncError } from "../core/errors.js";
import { TEST_POD_ROOT } from "../core/testing.js";
import { ExerciseAction, SCHEMA } from "../core/vocab.js";
import { API, type HealthPoint, parsePoint } from "./api.js";
import { EXERCISE, HEART_RATE, SLEEP, WEIGHT } from "./fixtures.js";
import { HealthMapper, healthDocuments } from "./mapping.js";

const ROOT = `${TEST_POD_ROOT}integrations/fitbit/`;
const ACT = `${ROOT}health/activities.ttl`;
const resolve = (slug: string) => ROOT + slug;
const START = EXERCISE.exercise.interval.startTime;
const OWN = `${ACT}#activity-google-health-exercise-51817963271`;
const LEGACY = `${ACT}#activity-51817963271`;

function parsed(type: HealthPoint["type"], raw: unknown): HealthPoint {
  const result = parsePoint(type, raw);
  if (typeof result === "string") throw new Error(`fixture refused: ${result}`);
  return result;
}
const session = parsed("exercise", EXERCISE);
const nameless = parsed("exercise", { ...EXERCISE, name: "" });
function stored(rows: (ds: Store) => void): Store {
  const ds = new Store();
  rows(ds);
  return ds;
}
function row(ds: Store, iri: string, type?: string, start?: string): ExerciseAction {
  const ex = new ExerciseAction(iri, ds, DataFactory).mark();
  if (type !== undefined) ex.exerciseType = type;
  if (start !== undefined) ex.startTime = new Date(start);
  return ex;
}
function mapped(points: HealthPoint[], existing?: DatasetCore) {
  const mapper = new HealthMapper(resolve);
  const docs = healthDocuments(points, resolve, existing, mapper);
  const subjects = new Set(docs.flatMap((d) => [...d.dataset].map((q) => q.subject.value)));
  return { mapper, docs, subjects };
}
const objects = (ds: DatasetCore, predicate: string) =>
  [...ds.match(null, DataFactory.namedNode(predicate), null)].map((q) => q.object.value);

describe("Google Health legacy activity matching", () => {
  it("matches a legacy logId row stored under the session's own display name", () => {
    const ds = stored((s) => row(s, LEGACY, "Running", "2026-06-08T02:12:00Z"));
    expect(mapped([session], ds).subjects).toEqual(new Set([LEGACY]));
  });

  it("keeps a separate subject when the legacy logId row names an unknown kind elsewhere in the day", () => {
    const ds = stored((s) => row(s, LEGACY, "Zumba", "2026-06-08T02:12:00Z"));
    expect(mapped([session], ds).subjects).toEqual(new Set([OWN]));
    // A name inherited from Object.prototype is not a Fitbit activity name.
    const inherited = stored((s) => row(s, LEGACY, "toString", "2026-06-08T02:12:00Z"));
    expect(mapped([session], inherited).subjects).toEqual(new Set([OWN]));
  });

  it("updates its own subject from an earlier run and keeps the stored identifier", () => {
    const ds = stored((s) => {
      row(s, OWN, "Running", START).identifier = "kept-identifier";
    });
    const { docs, subjects, mapper } = mapped([session], ds);
    expect(subjects).toEqual(new Set([OWN]));
    expect(objects(docs[0]?.dataset as DatasetCore, `${SCHEMA}identifier`)).toEqual([
      "kept-identifier",
    ]);
    expect(mapper.skipped).toBe(0);
  });

  it("skips a session whose native source is stored on two subjects", () => {
    const source = `${API}/${EXERCISE.name}`;
    const ds = stored((s) => {
      row(s, `${ACT}#activity-a`, "Running", START).sourceUrl = source;
      row(s, `${ACT}#activity-b`, "Running", START).sourceUrl = source;
    });
    const { docs, mapper } = mapped([session], ds);
    expect(docs).toEqual([]);
    expect(mapper).toMatchObject({ skipped: 1, warnings: 1 });
  });

  it("never matches by time a row with several stored starts or an oversized type", () => {
    const several = stored((s) => {
      row(s, `${ACT}#activity-legacy`, "Run", START);
      s.addQuad(
        DataFactory.namedNode(`${ACT}#activity-legacy`),
        DataFactory.namedNode(`${SCHEMA}startTime`),
        DataFactory.literal("2026-06-08T09:00:00.000Z"),
      );
    });
    expect(mapped([nameless], several).subjects).toEqual(
      new Set([`${ACT}#activity-${nameless.key}`]),
    );
    const oversized = stored((s) => row(s, `${ACT}#activity-legacy`, "R".repeat(257), START));
    expect(mapped([nameless], oversized).subjects).toEqual(
      new Set([`${ACT}#activity-${nameless.key}`]),
    );
    // The same row with one start and a bounded type is the session.
    const single = stored((s) => row(s, `${ACT}#activity-legacy`, "Run", START));
    expect(mapped([nameless], single).subjects).toEqual(new Set([`${ACT}#activity-legacy`]));
  });

  it("refuses to pick among more legacy rows at one wall-clock second than it retains", () => {
    const crowd = (count: number) =>
      stored((s) => {
        row(s, `${ACT}#activity-run`, "Run", START);
        for (let i = 0; i < count - 1; i++) row(s, `${ACT}#activity-walk-${i}`, "Walk", START);
      });
    // Up to the retained bound the single row of the session's kind is chosen.
    expect(mapped([nameless], crowd(16)).subjects).toEqual(new Set([`${ACT}#activity-run`]));
    for (const count of [17, 19]) {
      const over = mapped([nameless], crowd(count));
      expect(over.docs).toEqual([]);
      expect(over.mapper.skipped).toBe(1);
    }
  });

  it("refuses a stored activities document beyond the reconciliation caps before reading it", () => {
    const huge = {
      size: 1_000_001,
      [Symbol.iterator]() {
        throw new Error("must not iterate an oversized dataset");
      },
    } as unknown as DatasetCore;
    expect(() => new HealthMapper(resolve).indexActivities(huge)).toThrow(IntegrationSyncError);
    expect(() => new HealthMapper(resolve).indexActivities(huge)).toThrow(/reconciliation cap/);
  });

  it("stops indexing after 100,000 stored activity subjects", () => {
    const type = DataFactory.namedNode(`${SCHEMA}exerciseType`);
    const run = DataFactory.literal("Run");
    const fill = (count: number) => {
      const ds = new Store();
      for (let i = 0; i < count; i++)
        ds.addQuad(DataFactory.namedNode(`${ACT}#activity-${i}`), type, run);
      return ds;
    };
    expect(() => new HealthMapper(resolve).indexActivities(fill(100_001))).toThrow(
      /reconciliation cap/,
    );
    // Subjects outside the activities document, or with unsafe ids, do not count.
    const mixed = fill(100_000);
    mixed.addQuad(DataFactory.namedNode(`${ROOT}other.ttl#activity-x`), type, run);
    mixed.addQuad(DataFactory.namedNode(`${ACT}#activity-a b`), type, run);
    expect(() => new HealthMapper(resolve).indexActivities(mixed)).not.toThrow();
  }, 30_000);

  it("gives a hand-built session without a wall clock its own subject", () => {
    const ds = stored((s) => row(s, `${ACT}#activity-legacy`, "Run", START));
    const { wallStart: _, ...bare } = { ...nameless, start: "2026-06-08T07:12:01.000Z" };
    expect(mapped([bare], ds).subjects).toEqual(new Set([`${ACT}#activity-${bare.key}`]));
  });
});

describe("Google Health document mapping", () => {
  it("writes several sessions into one activities document and renders ISO durations", () => {
    const later = parsed("exercise", {
      ...EXERCISE,
      name: "users/me/dataTypes/exercise/dataPoints/2",
      exercise: {
        ...EXERCISE.exercise,
        interval: { startTime: "2026-06-08T09:00:00Z", endTime: "2026-06-08T10:00:05Z" },
      },
    });
    const instant = parsed("exercise", {
      ...EXERCISE,
      name: "users/me/dataTypes/exercise/dataPoints/3",
      exercise: {
        ...EXERCISE.exercise,
        interval: { startTime: "2026-06-08T11:00:00Z", endTime: "2026-06-08T11:00:00.400Z" },
      },
    });
    const { docs } = mapped([session, later, instant]);
    expect(docs.map((d) => d.slug)).toEqual(["health/activities.ttl"]);
    expect(objects(docs[0]?.dataset as DatasetCore, `${SCHEMA}duration`).sort()).toEqual([
      "PT0S",
      "PT1H5S",
      "PT31M",
    ]);
  });

  it("groups samples by type and UTC day, averaging heart rate per minute", () => {
    const hr = (time: string, bpm: string) =>
      parsed("heart-rate", {
        ...HEART_RATE,
        heartRate: { sampleTime: { physicalTime: time }, beatsPerMinute: bpm },
      });
    const { docs } = mapped([
      hr("2026-06-08T07:12:10Z", "70"),
      hr("2026-06-08T07:12:50Z", "75"),
      hr("2026-06-09T00:00:00Z", "60"),
      parsed("weight", WEIGHT),
      parsed("sleep", SLEEP),
    ]);
    expect(docs.map((d) => d.slug).sort()).toEqual([
      "health/heart-rate/2026-06-08.ttl",
      "health/heart-rate/2026-06-09.ttl",
      `health/sleep/${encodeURIComponent(parsed("sleep", SLEEP).key)}.ttl`,
      "health/weight/2026-06-08.ttl",
    ]);
    const day = docs.find((d) => d.slug === "health/heart-rate/2026-06-08.ttl");
    expect(objects(day?.dataset as DatasetCore, `${SCHEMA}value`)).toEqual(["72.5"]);
    expect(objects(day?.dataset as DatasetCore, `${SCHEMA}minValue`)).toEqual(["70"]);
    expect(objects(day?.dataset as DatasetCore, `${SCHEMA}maxValue`)).toEqual(["75"]);
  });

  it("ignores non-session points in the session mapper and reads absent optional members as empty", () => {
    const mapper = new HealthMapper(resolve);
    expect(mapper.sessions([parsed("heart-rate", HEART_RATE)])).toEqual([]);
    const { stages: _, ...sleep } = parsed("sleep", SLEEP);
    const [doc] = mapper.sessions([sleep]);
    expect(objects(doc?.dataset as DatasetCore, `${SCHEMA}hasPart`)).toEqual([]);
    expect(objects(doc?.dataset as DatasetCore, `${SCHEMA}duration`)).toEqual(["PT8H"]);
    const { value: __, ...weight } = parsed("weight", WEIGHT);
    for (const type of ["weight", "heart-rate"] as const) {
      const [sample] = mapper.samples(type, "2026-06-08", [{ ...weight, type }]);
      expect(objects(sample?.dataset as DatasetCore, `${SCHEMA}value`)).toEqual(["0"]);
    }
  });
});
