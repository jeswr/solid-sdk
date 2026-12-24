// AUTHORED-BY Claude Opus 5.6
//
// Changing one stored reading in place, taking it out of its document, and putting it into
// another. Whatever other apps said about the reading stays with it.
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { isDeleted } from "./deletions.js";
import {
  Details,
  type Measurement,
  measurementOf,
  measurements,
  type Range,
  validateMeasurement,
} from "./metrics.js";
import type { HealthDocument } from "./model.js";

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
  if (!document.match(DataFactory.namedNode(expected.iri)).size) return "gone";
  if (isDeleted(document, expected.iri)) return "gone";
  const stored = measurements(document, expected.kind, EVER).find(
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
    const shared = document.match(undefined, undefined, term).size > 0;
    for (const quad of [...document.match(term)]) take(quad, shared);
  }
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
    if (part?.termType === "NamedNode" && taken.match(DataFactory.namedNode(part.value)).size)
      names.set(part.value, name);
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
  if (observation.measuredValue !== next.value) observation.measuredValue = next.value;
  const when = observation.effectiveTime as Term;
  let instant = document.instant(when);
  if (instant.dateTime?.getTime() !== next.at.getTime()) {
    // Another reading may have been taken at the same stored moment, and that one hasn't moved.
    if (document.match(undefined, undefined, when).size > 1) {
      instant = document.mintInstant(`${next.iri}-own-time`);
      observation.effectiveTime = instant as Term;
    }
    instant.dateTime = next.at;
  }
  const details = new Details(next.iri, document, DataFactory);
  if ((details.note ?? "") !== (next.note ?? "")) details.note = next.note;
  if ((details.source ?? "Unknown") !== next.source) details.source = next.source;
}
