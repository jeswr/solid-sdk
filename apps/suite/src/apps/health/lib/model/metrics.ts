// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom } from "@rdfjs/wrapper";
import { HealthTerm } from "./canonical-vocab.js";
import type { HealthDocument, Observation, ObservationKind } from "./model.js";
import { inOwnUnit } from "./stored-unit.js";

export const METRICS = {
  heartRate: {
    kind: "HeartRate",
    code: "8867-4",
    unit: "BEAT-PER-MIN",
    unitCode: "/min",
    sum: false,
  },
  steps: { kind: "StepCount", code: "55423-8", unit: "NUM", unitCode: "1", sum: true },
  sleep: { kind: "Sleep", code: "93832-4", unit: "SEC", unitCode: "s", sum: true },
  weight: { kind: "Observation", code: "29463-7", unit: "KiloGM", unitCode: "kg", sum: false },
  systolic: {
    kind: "Observation",
    code: "8480-6",
    unit: "MilliM_HG",
    unitCode: "mm[Hg]",
    sum: false,
  },
  diastolic: {
    kind: "Observation",
    code: "8462-4",
    unit: "MilliM_HG",
    unitCode: "mm[Hg]",
    sum: false,
  },
  // Glucose in blood, which is what a finger-stick meter gives.
  glucose: {
    kind: "Observation",
    code: "15074-8",
    unit: "MilliMOL-PER-L",
    unitCode: "mmol/L",
    sum: false,
  },
  temperature: {
    kind: "Observation",
    code: "8310-5",
    unit: "DEG_C",
    unitCode: "Cel",
    sum: false,
  },
  oxygen: { kind: "Observation", code: "59408-5", unit: "PERCENT", unitCode: "%", sum: false },
  height: { kind: "Observation", code: "8302-2", unit: "CentiM", unitCode: "cm", sum: false },
} as const satisfies Record<
  string,
  { kind: ObservationKind; code: string; unit: string; unitCode: string; sum: boolean }
>;
export type MetricKind = keyof typeof METRICS;
export interface Range {
  start: Date;
  end: Date;
}
export interface Measurement {
  iri: string;
  kind: MetricKind;
  at: Date;
  value: number;
  source: string;
  note?: string;
  /** Another app stored the day alone: `at` is noon that day, which nobody measured at. */
  untimed?: true;
}

/** Text metadata shared by observations and clinical records. */
export class Details extends HealthTerm {
  get source(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.DCT}source`, LiteralAs.string);
  }
  set source(value: string | undefined) {
    OptionalAs.object(this, `${NS.DCT}source`, value, LiteralFrom.string);
  }
  get note(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}description`, LiteralAs.string);
  }
  set note(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}description`, value, LiteralFrom.string);
  }
  get name(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}name`, LiteralAs.string);
  }
  set name(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}name`, value, LiteralFrom.string);
  }
}

export function validDate(date: Date): void {
  if (!Number.isFinite(date.getTime())) throw new TypeError("Invalid date");
}
export function validateRange(range: Range): void {
  validDate(range.start);
  validDate(range.end);
  if (range.end <= range.start) throw new TypeError("Range end must follow start");
}
export function monthKey(date: Date): string {
  validDate(date);
  return date.toISOString().slice(0, 7);
}
/** Enumerate every shard intersecting the half-open range, including empty months. */
export function monthKeys(range: Range): string[] {
  validateRange(range);
  const date = new Date(`${monthKey(range.start)}-01T00:00:00Z`);
  const result: string[] = [];
  while (date < range.end) {
    result.push(monthKey(date));
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return result;
}
export function validateMeasurement(input: Measurement): void {
  validDate(input.at);
  if (safeHttpIri(input.iri) !== input.iri) throw new TypeError("Invalid measurement IRI");
  if (
    !Object.hasOwn(METRICS, input.kind) ||
    !Number.isFinite(input.value) ||
    input.value < 0 ||
    !input.source.trim()
  ) {
    throw new TypeError("Invalid measurement");
  }
  if (input.kind === "steps" && !Number.isInteger(input.value))
    throw new TypeError("Steps must be integral");
}
/** All values are canonical units from METRICS; callers normalize imports first. */
export function addMeasurement(document: HealthDocument, input: Measurement, day?: string): void {
  validateMeasurement(input);
  const metric = METRICS[input.kind];
  const observation = document.mintObservation(input.iri, metric.kind);
  const code = document.mintCodeableConcept(`${input.iri}-code`);
  code.code = metric.code;
  code.scheme = "http://loinc.org";
  observation.code = code.value;
  observation.measuredValue = input.value;
  observation.unit = `${NS.UNIT}${metric.unit}`;
  observation.unitCode = metric.unitCode;
  const instant = document.mintInstant(`${input.iri}-time`);
  observation.effectiveTime = instant as Term;
  if (day === undefined) instant.dateTime = input.at;
  else instant.day = day;
  const details = new Details(input.iri, document, documentFactory);
  details.source = input.source;
  details.note = input.note;
}

import { DataFactory as documentFactory } from "n3";

/** Reads something once, when it is first asked for. */
function once<T>(read: () => T): () => T {
  let known: { value: T } | undefined;
  return () => {
    known ??= { value: read() };
    return known.value;
  };
}
/** What an observation says it measures, read from the document once for every kind asked about. */
function measured(document: HealthDocument, observation: Observation) {
  const term = once(() => observation.code);
  const concept = once(() => document.codeableConcept(term() as Term));
  const code = once(() => concept().code);
  const scheme = once(() => concept().scheme);
  const type = once(() => observation.kind);
  return (kind: MetricKind): boolean => {
    const metric = METRICS[kind];
    const named = term();
    return (
      (named !== undefined &&
        ((named.termType === "NamedNode" &&
          named.value === `http://loinc.org/rdf/${metric.code}`) ||
          (code() === metric.code && scheme() === "http://loinc.org"))) ||
      (metric.kind !== "Observation" && type() === metric.kind)
    );
  };
}
/**
 * The reading one observation makes, if it is of this kind, complete and in the range. Its value is
 * in Health's own unit, converted when another app stored it in another. `foreign` is told of one
 * whose unit can't be converted; without `foreign` that is an error, so that nobody combines
 * readings that can't be compared.
 */
export function measurementOf(
  document: HealthDocument,
  observation: Observation,
  kind: MetricKind,
  range: Range,
  foreign?: (iri: string, at: Date) => void,
  measures = measured(document, observation),
): Measurement | undefined {
  const metric = METRICS[kind];
  if (!measures(kind)) return undefined;
  const instant =
    observation.effectiveTime === undefined
      ? undefined
      : document.instant(observation.effectiveTime);
  const day = instant?.day;
  const at = day ? new Date(`${day}T12:00:00`) : instant?.dateTime;
  const stored = observation.measuredValue;
  if (
    at === undefined ||
    !Number.isFinite(at.getTime()) ||
    stored === undefined ||
    !Number.isFinite(stored) ||
    at < range.start ||
    at >= range.end
  )
    return undefined;
  const value = inOwnUnit(kind, metric.unitCode, stored, observation.unit, observation.unitCode);
  if (value === undefined) {
    if (!foreign) throw new TypeError("Measurement unit needs normalization");
    foreign(observation.value, at);
    return undefined;
  }
  const details = new Details(observation as Term, document, documentFactory);
  const entry: Measurement = {
    iri: observation.value,
    kind,
    at,
    value,
    source: details.source ?? "Unknown",
  };
  if (details.note !== undefined) entry.note = details.note;
  if (day) entry.untimed = true;
  return entry;
}
export function measurements(
  document: HealthDocument,
  kind: MetricKind,
  range: Range,
  /** Told of a reading in a unit Health can't convert, and the rest is returned without it. */
  foreign?: (iri: string, at: Date) => void,
): Measurement[] {
  return measurementsOfKinds(document, [kind], range, foreign);
}
/** The readings of several kinds, kind by kind, from one pass over the document. */
export function measurementsOfKinds(
  document: HealthDocument,
  kinds: readonly MetricKind[],
  range: Range,
  foreign?: (iri: string, at: Date) => void,
): Measurement[] {
  validateRange(range);
  const found = kinds.map((kind) => ({ kind, entries: [] as Measurement[] }));
  for (const observation of document.observations) {
    const measures = measured(document, observation);
    for (const { kind, entries } of found) {
      const entry = measurementOf(document, observation, kind, range, foreign, measures);
      if (entry) entries.push(entry);
    }
  }
  return found.flatMap(({ entries }) =>
    entries.sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri)),
  );
}
export interface MetricBucket {
  key: string;
  value: number;
  count: number;
}
/** UTC days / Monday weeks. Sum durations/counts; average sampled vitals. Never mutate inputs. */
export function aggregateMetric(
  entries: readonly Measurement[],
  period: "daily" | "weekly",
): MetricBucket[] {
  const groups = new Map<string, { total: number; count: number; kind: MetricKind }>();
  const kind = entries[0]?.kind;
  for (const entry of entries) {
    validateMeasurement(entry);
    const date = new Date(entry.at);
    if (period === "weekly") date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const key = date.toISOString().slice(0, 10);
    const group = groups.get(key) ?? { total: 0, count: 0, kind: entry.kind };
    if (kind !== entry.kind) throw new TypeError("Cannot aggregate different metrics");
    group.total += entry.value;
    group.count++;
    groups.set(key, group);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => ({
      key,
      count: group.count,
      value: METRICS[group.kind].sum ? group.total : group.total / group.count,
    }));
}
