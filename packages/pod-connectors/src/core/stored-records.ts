// AUTHORED-BY Claude Opus 5.6
/**
 * What a stored document already holds, asked before a run changes it: is it only sample data,
 * and which records would a replacement drop?
 */
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import type { DatasetCore, Quad } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { copyDataset, mergeItems } from "./incremental.js";
import { PROV, Provenance } from "./provenance.js";
import type { NormalisedDoc } from "./types.js";
import { SCHEMA } from "./vocab.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const NAMES = [
  `${SCHEMA}name`,
  "http://purl.org/dc/terms/title",
  "http://www.w3.org/2006/vcard/ns#fn",
];
const MAX_NAMES = 3;

/**
 * Records a write would drop: they are in the stored document, are not in the new one, and were
 * not declared `superseded`. Sample data and subjects outside the connector never count.
 */
export interface ReplacementLoss {
  readonly url: string;
  readonly category: string;
  /** How many records would go. */
  readonly items: number;
  /** How many records of the same kind are stored now. */
  readonly stored: number;
  /** How many records of the same kind the new copy holds. */
  readonly incoming: number;
  /** A few of the names, in stored order; empty when the records have none. */
  readonly names: readonly string[];
  /** The earliest and latest dates the dropped records carry. */
  readonly from?: Date;
  readonly to?: Date;
}
export type ReplacementChoice = "keep" | "replace";

function named(dataset: DatasetCore): Set<string> {
  const subjects = new Set<string>();
  for (const { subject } of dataset)
    if (subject.termType === "NamedNode") subjects.add(subject.value);
  return subjects;
}

/**
 * Whether every item in a stored document is attributed to {@link DEMO_CONNECTOR} and to nobody
 * else. `root` is the connector container; the document's own description is not an item.
 */
export function solelySample(url: string, root: string, dataset: DatasetCore): boolean {
  const linked = new Set<string>();
  for (const { object } of dataset) if (object.termType === "NamedNode") linked.add(object.value);
  for (const subject of named(dataset)) {
    if (subject === url || subject === DEMO_CONNECTOR.iri) continue;
    if (!subject.startsWith(root)) {
      // The runner marks only its own items; something they link to is part of the sample.
      if (linked.has(subject)) continue;
      return false;
    }
    const { attributedTo } = new Provenance(subject, dataset, DataFactory);
    if (attributedTo.size !== 1 || !attributedTo.has(DEMO_CONNECTOR.iri)) return false;
  }
  return true;
}

/**
 * What a replacement would drop. `"parts"`: only pieces of records it still holds (a song's place
 * in a playlist), or index entries for records kept in other documents. Those can stay unasked.
 */
export function replacementLoss(
  doc: Pick<NormalisedDoc, "category" | "forClass" | "additionalClasses" | "superseded">,
  url: string,
  root: string,
  previous: DatasetCore,
  incoming: DatasetCore,
): ReplacementLoss | "parts" | undefined {
  const next = named(incoming);
  const superseded = new Set(doc.superseded);
  const subjects = new Set<string>();
  for (const subject of named(previous))
    if (
      subject !== url &&
      subject.startsWith(root) &&
      !next.has(subject) &&
      !superseded.has(subject)
    )
      subjects.add(subject);
  if (!subjects.size) return undefined;
  const classes = new Set([doc.forClass, ...(doc.additionalClasses ?? [])]);
  const records = (dataset: DatasetCore) => {
    const found = new Set<string>();
    for (const { subject, predicate, object } of dataset)
      if (
        predicate.value === RDF_TYPE &&
        classes.has(object.value) &&
        subject.value.startsWith(root)
      )
        found.add(subject.value);
    return found;
  };
  const stored = records(previous);
  const counted = new Set(
    [...subjects].filter((subject) => stored.has(subject) && subject.startsWith(`${url}#`)),
  );
  if (!counted.size) return "parts";
  const names: string[] = [];
  let from: Date | undefined;
  let to: Date | undefined;
  for (const { subject, predicate, object } of previous) {
    if (!counted.has(subject.value) || object.termType !== "Literal") continue;
    if (NAMES.includes(predicate.value)) {
      if (names.length < MAX_NAMES && !names.includes(object.value)) names.push(object.value);
      continue;
    }
    if (object.datatype.value !== `${XSD}date` && object.datatype.value !== `${XSD}dateTime`)
      continue;
    const date = new Date(object.value);
    if (Number.isNaN(date.getTime())) continue;
    if (!from || date < from) from = date;
    if (!to || date > to) to = date;
  }
  return {
    url,
    category: doc.category,
    items: counted.size,
    stored: stored.size,
    incoming: records(incoming).size,
    names,
    ...(from && to && { from, to }),
  };
}

/** The new copy plus every stored record it lacks. */
export function keepStored(
  previous: DatasetCore,
  incoming: DatasetCore,
  superseded: Iterable<string> = [],
): Store {
  const gone = new Set(superseded);
  const kept = copyDataset();
  for (const quad of previous) if (!gone.has(quad.subject.value)) kept.add(quad);
  return mergeItems(kept, incoming);
}

/**
 * Statements about a retained record that no record in the new copy makes, such as a note an app
 * added or the reviews an earlier file brought. Dropping them would lose data that this source
 * cannot give back.
 */
export function storedDetails(
  previous: DatasetCore,
  incoming: DatasetCore,
  url: string,
  root: string,
): Quad[] {
  const next = named(incoming);
  const supplied = new Set<string>();
  for (const { predicate } of incoming) supplied.add(predicate.value);
  return [...previous].filter(
    ({ subject, predicate }) =>
      subject.value !== url &&
      subject.value.startsWith(root) &&
      next.has(subject.value) &&
      !supplied.has(predicate.value) &&
      !predicate.value.startsWith(PROV),
  ) as Quad[];
}
