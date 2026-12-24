// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
/** What observations and doses share: time zones, and bounded reads of a document. */
import { readLiteral } from "@jeswr/model-runtime";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";

export const MAX_RECORD_QUADS = 100_000;
export const MAX_RECORDS = 5_000;
const nn = DataFactory.namedNode;
const timezone = /(?:Z|[+-]\d{2}:\d{2})$/;

/** A time given to a builder. Text needs an explicit timezone and a real date. */
export function moment(value: string | Date, noun: string): Date {
  const lexical = value instanceof Date ? value.toISOString() : value;
  if (!timezone.test(lexical)) throw new TypeError(`${noun} time requires an explicit timezone`);
  if (!(readLiteral(DataFactory.literal(lexical, nn(`${NS.XSD}dateTime`))) instanceof Date))
    throw new TypeError(`Invalid ${noun.toLowerCase()} time`);
  return new Date(lexical);
}
/** Checks the original text, as a Date no longer says whether it had a timezone. */
export function timesHaveZone(
  dataset: DatasetCore,
  subject: string,
  predicates: readonly string[],
): boolean {
  for (const predicate of predicates)
    for (const quad of dataset.match(nn(subject), nn(predicate)))
      if (!timezone.test(quad.object.value)) return false;
  return true;
}
/** Every valid record of a type, with its address. Oversized documents throw, never truncate. */
export function parseRecords<T extends object>(
  dataset: DatasetCore,
  type: string,
  noun: string,
  max: number,
  parseAt: (id: string, dataset: DatasetCore) => T | undefined,
): (T & { id: string })[] {
  if (!Number.isSafeInteger(max) || max < 1 || max > MAX_RECORDS)
    throw new RangeError(`Invalid ${noun} limit`);
  if (dataset.size > MAX_RECORD_QUADS) throw new RangeError("Health document quad budget exceeded");
  const result: (T & { id: string })[] = [];
  let candidates = 0;
  for (const quad of dataset.match(null, nn(`${NS.RDF}type`), nn(type))) {
    if (++candidates > max) throw new RangeError(`Health ${noun} budget exceeded`);
    if (quad.subject.termType !== "NamedNode") continue;
    const data = parseAt(quad.subject.value, dataset);
    if (data) result.push({ id: quad.subject.value, ...data });
  }
  return result;
}
