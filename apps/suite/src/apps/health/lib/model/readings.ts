// AUTHORED-BY Claude Opus 5.6
//
// Changing one stored reading in place, taking it out of its document, and putting it into
// another. Whatever other apps said about the reading stays with it.
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { isDeleted } from "./deletions.js";
import { emptyHealthDocument } from "./io.js";
import {
  Details,
  METRICS,
  type Measurement,
  measurementOf,
  measurements,
  type Range,
  validateMeasurement,
} from "./metrics.js";
import type { HealthDocument } from "./model.js";

/**
 * How many statements there are about `subject`, or that point at `object`, up to `most`. Asking a
 * store for the size of a match goes through all of it, which for each of a month's readings
 * would stop the page.
 */
function statements(document: DatasetCore, most: number, subject?: Term, object?: Term): number {
  let count = 0;
  for (const _ of document.match(subject, undefined, object)) if (++count === most) break;
  return count;
}
/** Whether the document says anything about this address. */
export const mentions = (document: DatasetCore, iri: string): boolean =>
  statements(document, 1, DataFactory.namedNode(iri)) > 0;
const EVER: Range = { start: new Date(-8.64e15), end: new Date(8.64e15) };
export const sameReading = (a: Measurement, b: Measurement) =>
  a.at.getTime() === b.at.getTime() &&
  a.value === b.value &&
  a.source === b.source &&
  (a.note ?? "") === (b.note ?? "");
/** The reading at this address as Health shows it, looked up without reading the whole month. */
export function storedReading(
  document: HealthDocument,
  { iri, kind }: Pick<Measurement, "iri" | "kind">,
): Measurement | undefined {
  const observation = document.observation(iri);
  return observation.kind && measurementOf(document, observation, kind, EVER, () => {});
}
/** Whether the document still holds this reading as it was last seen. */
export function compareReading(
  document: HealthDocument,
  expected: Measurement,
): "same" | "gone" | "changed" {
  if (!mentions(document, expected.iri)) return "gone";
  if (isDeleted(document, expected.iri)) return "gone";
  const stored = measurements(document, expected.kind, EVER, () => {}).find(
    ({ iri }) => iri === expected.iri,
  );
  return stored && sameReading(stored, expected) ? "same" : "changed";
}
/**
 * Takes a reading out of its document and adds everything that was stored about it to `taken`,
 * with the nodes that belong to it alone: its code and its time, and any node without a name. A
 * node something else also points at stays, and `taken` gets a copy.
 */
export function takeReading(document: HealthDocument, iri: string, taken: DatasetCore): void {
  const observation = document.observation(iri);
  const home = `${iri.split("#")[0]}#`;
  // Only parts kept in this document: a code list's own entry is nobody's to take.
  const parts = [observation.code, observation.effectiveTime].filter(
    (part) => part?.termType === "NamedNode" && part.value.startsWith(home),
  ) as Term[];
  const linked: Term[] = [];
  const take = (quad: Quad, shared: boolean) => {
    taken.add(quad);
    if (!shared) document.delete(quad);
    if (quad.object.termType === "BlankNode") linked.push(quad.object);
  };
  for (const quad of [...document.match(DataFactory.namedNode(iri))]) take(quad, false);
  linked.push(...parts.map((part) => DataFactory.namedNode(part.value)));
  const seen = new Set<string>();
  // Grows as nodes without a name lead to others.
  for (const term of linked) {
    if (seen.has(term.value)) continue;
    seen.add(term.value);
    const shared = statements(document, 1, undefined, term) > 0;
    for (const quad of [...document.match(term)]) take(quad, shared);
  }
}
/**
 * The document without these readings: what `takeReading` leaves behind, for any number of them.
 * Taking a statement out of a store takes longer the more it holds, so for a whole import the rest
 * is copied instead.
 */
export function withoutReadings(document: HealthDocument, iris: Iterable<string>): HealthDocument {
  const keyOf = (term: Term) => `${term.termType} ${term.value}`;
  const about = new Map<string, Quad[]>();
  const pointedAt = new Map<string, number>();
  for (const quad of document) {
    const subject = keyOf(quad.subject);
    const own = about.get(subject);
    if (own) own.push(quad);
    else about.set(subject, [quad]);
    const object = keyOf(quad.object);
    pointedAt.set(object, (pointedAt.get(object) ?? 0) + 1);
  }
  for (const iri of iris) {
    const home = `${iri.split("#")[0]}#`;
    const { code, effectiveTime } = document.observation(iri);
    const parts = new Set([code, effectiveTime].flatMap((part) => (part ? [part.value] : [])));
    const linked = [keyOf(DataFactory.namedNode(iri))];
    // Grows as each part leads to others.
    for (const term of linked) {
      const own = about.get(term) ?? [];
      about.delete(term);
      for (const { object } of own) {
        const key = keyOf(object);
        const left = (pointedAt.get(key) as number) - 1;
        pointedAt.set(key, left);
        const part =
          object.termType === "BlankNode" ||
          (object.termType === "NamedNode" &&
            object.value.startsWith(home) &&
            parts.has(object.value));
        // One that something else still points at stays.
        if (part && left === 0) linked.push(key);
      }
    }
  }
  const rest = emptyHealthDocument();
  for (const quads of about.values()) for (const quad of quads) rest.add(quad);
  return rest;
}
/** Adds a reading taken out of one document to another, under its new address. */
export function placeReading(
  document: HealthDocument,
  taken: HealthDocument,
  from: string,
  to: string,
): void {
  const observation = taken.observation(from);
  const names = new Map([[from, to]]);
  for (const [part, name] of [
    [observation.code, `${to}-code`],
    [observation.effectiveTime, `${to}-time`],
  ] as const)
    if (part?.termType === "NamedNode" && mentions(taken, part.value)) names.set(part.value, name);
  copyInto(document, taken, names);
}
/**
 * Adds readings back to the document they were taken out of. A moment they shared with another
 * reading may say something else by now, and then each gets its own again.
 */
export function putBack(
  document: HealthDocument,
  taken: HealthDocument,
  readings: readonly Measurement[],
): void {
  const names = new Map<string, string>();
  for (const { iri, at } of readings) {
    const when = taken.observation(iri).effectiveTime as Term;
    const stored = document.instant(when).dateTime;
    if (when.termType === "NamedNode" && stored && stored.getTime() !== at.getTime())
      names.set(when.value, `${iri}-own-time`);
  }
  copyInto(document, taken, names);
}
/** Adds every statement of `taken`, with the nodes in `names` under their new address. */
function copyInto(
  document: HealthDocument,
  taken: HealthDocument,
  names: ReadonlyMap<string, string>,
): void {
  const renamed = (term: Term) => {
    const name = term.termType === "NamedNode" ? names.get(term.value) : undefined;
    return name === undefined ? term : DataFactory.namedNode(name);
  };
  for (const { subject, predicate, object } of taken)
    SetFrom.subjectPredicate(
      new TermWrapper(renamed(subject), document, DataFactory),
      predicate.value,
      TermAs.term,
      TermFrom.itself,
    ).add(renamed(object));
}
/** Gives a stored reading another value, time, note or source, touching only what differs. */
export function editReading(document: HealthDocument, next: Measurement): void {
  validateMeasurement(next);
  const observation = document.observation(next.iri);
  // Compared in Health's own unit: a value nobody changed stays in the unit another app gave it.
  const before = storedReading(document, next);
  if (before?.value !== next.value) {
    const { unit, unitCode } = METRICS[next.kind];
    observation.measuredValue = next.value;
    observation.unit = `${NS.UNIT}${unit}`;
    observation.unitCode = unitCode;
  }
  const when = observation.effectiveTime as Term;
  let instant = document.instant(when);
  if (before?.at.getTime() !== next.at.getTime()) {
    // Another reading may have been taken at the same stored moment, and that one hasn't moved.
    if (statements(document, 2, undefined, when) > 1) {
      instant = document.mintInstant(`${next.iri}-own-time`);
      observation.effectiveTime = instant as Term;
    }
    instant.dateTime = next.at;
  }
  const details = new Details(next.iri, document, DataFactory);
  if ((details.note ?? "") !== (next.note ?? "")) details.note = next.note;
  if ((details.source ?? "Unknown") !== next.source) details.source = next.source;
}
