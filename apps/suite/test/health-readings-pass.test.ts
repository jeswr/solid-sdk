// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { diaryDay } from "../src/apps/health/lib/diary-time";
import {
  addMeasurement,
  emptyHealthDocument,
  METRICS,
  type MetricKind,
  measurements,
} from "../src/apps/health/lib/model";
import { measurementsOfKinds } from "../src/apps/health/lib/model/metrics";
import { HealthClass } from "../src/apps/health/lib/model/vocab";

const kinds = Object.keys(METRICS) as MetricKind[];
const range = { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") };

/** Three readings of each kind, stored the newest first. */
function month() {
  const document = emptyHealthDocument();
  for (const day of [20, 12, 3])
    for (const kind of kinds)
      addMeasurement(document, {
        iri: `https://pass.test/health/observations/2026-11.ttl#${kind}-${day}`,
        kind,
        value: day,
        at: new Date(Date.UTC(2026, 10, day, 8)),
        source: "Watch",
      });
  return document;
}

it("finds in one pass what a pass for each kind finds, in the same order", () => {
  const document = month();
  const together = measurementsOfKinds(document, kinds, range);
  expect(together).toHaveLength(kinds.length * 3);
  expect(together).toEqual(kinds.flatMap((kind) => measurements(document, kind, range)));
  expect(together.slice(0, 3).map(({ value }) => value)).toEqual([3, 12, 20]);
});

it("goes through a month of readings once, however many kinds are asked for", () => {
  const document = month();
  const passes = vi.spyOn(document, "observations", "get");
  measurementsOfKinds(document, kinds, range);
  expect(passes).toHaveBeenCalledTimes(1);
});

it("tells a heart rate from its class when it has no code", () => {
  const document = emptyHealthDocument();
  const iri = "https://pass.test/health/observations/2026-11.ttl#uncoded";
  addMeasurement(document, {
    iri,
    kind: "heartRate",
    value: 61,
    at: new Date("2026-11-05T08:00:00Z"),
    source: "Watch",
  });
  const observation = document.observation(iri);
  observation.code = undefined;
  expect(observation.types.has(HealthClass.HeartRateObservation)).toBe(true);
  expect(measurementsOfKinds(document, kinds, range).map(({ kind }) => kind)).toEqual([
    "heartRate",
  ]);
});

it("names the day in the time zone the browser is in now", () => {
  const late = new Date("2026-11-10T23:30:00Z");
  const zone = (timeZone: string) =>
    vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
  try {
    zone("UTC");
    expect(diaryDay(late)).toBe("2026-11-10");
    expect(diaryDay(late)).toBe("2026-11-10");
    zone("Asia/Tokyo");
    expect(diaryDay(late)).toBe("2026-11-11");
  } finally {
    vi.restoreAllMocks();
  }
});
