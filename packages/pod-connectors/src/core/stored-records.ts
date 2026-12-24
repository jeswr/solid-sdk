// AUTHORED-BY Claude Opus 5.6
/**
 * What a stored document already holds, asked before a run changes it: is it sample data, whole or
 * in part, and which records would a replacement drop?
 */
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import type { DatasetCore, Quad } from "@rdfjs/types";
import type { Store } from "n3";
import { copyDataset, mergeItems } from "./incremental.js";
import { PROV } from "./provenance.js";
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
const BIRTHDAY = "http://www.w3.org/2006/vcard/ns#bday";

/**
 * Records a write would drop: they are in the stored document, are not in the new one, and were
 * not declared `superseded`. Sample data and subjects outside the connector never count.
 */
export interface ReplacementLoss {
  readonly url: string;
  /**
   * Set when the document holds nothing but sample data, in a version the host does not know, so
   * a person may have edited it. `"replace"` starts from an empty document; `"keep"` leaves the
   * examples beside the real records. The answer settles every such document of the run.
   */
  readonly sample?: true;
  /** Absent for sample data: it is asked about before the new document exists. */
  readonly category?: string;
  /** How many records would go. */
  readonly items: number;
  /** How many records of the same kind are stored now. */
  readonly stored: number;
  /** How many records of the same kind the new copy holds; 0 for sample data. */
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

/** Whether a subject is attributed to {@link DEMO_CONNECTOR} and nobody else, read in one pass however many items there are. */
function attributions(dataset: DatasetCore): (subject: string) => boolean {
  const agents = new Map<string, Set<string>>();
  for (const { subject, predicate, object } of dataset) {
    if (predicate.value !== `${PROV}wasAttributedTo`) continue;
    const known = agents.get(subject.value);
    if (known) known.add(object.value);
    else agents.set(subject.value, new Set([object.value]));
  }
  return (subject) => {
    const known = agents.get(subject);
    return known?.size === 1 && known.has(DEMO_CONNECTOR.iri);
  };
}

/**
 * Whether every item in a stored document is attributed to {@link DEMO_CONNECTOR} and to nobody
 * else. `root` is the connector container; the document's own description is not an item.
 */
export function solelySample(url: string, root: string, dataset: DatasetCore): boolean {
  const invented = attributions(dataset);
  const linked = new Set<string>();
  for (const { object } of dataset) if (object.termType === "NamedNode") linked.add(object.value);
  for (const subject of named(dataset)) {
    if (subject === url || subject === DEMO_CONNECTOR.iri) continue;
    if (!subject.startsWith(root)) {
      // The runner marks only its own items; something they link to is part of the sample.
      if (linked.has(subject)) continue;
      return false;
    }
    if (!invented(subject)) return false;
  }
  return true;
}

/** A stored document taken apart: what belongs to sample data alone, and everything else. */
export interface SampleSplit {
  /** Items attributed to {@link DEMO_CONNECTOR} and to nobody else. */
  readonly items: ReadonlySet<string>;
  /** Statements about those items and about things that nothing else mentions. */
  readonly sample: Store;
  /** What is left without them. Empty when the document was only ever a sample. */
  readonly rest: Store;
}

export function splitSample(url: string, root: string, dataset: DatasetCore): SampleSplit {
  const isSample = attributions(dataset);
  const items = new Set<string>();
  for (const { subject, object } of dataset) {
    if (object.value !== DEMO_CONNECTOR.iri || items.has(subject.value)) continue;
    if (subject.value === url || !subject.value.startsWith(root)) continue;
    if (isSample(subject.value)) items.add(subject.value);
  }
  if (!items.size) return { items, sample: copyDataset(), rest: copyDataset(dataset) };
  const nameOf = ({ termType, value }: { termType: string; value: string }) =>
    termType === "BlankNode" ? `_:${value}` : value;
  const links = new Map<string, Set<string>>();
  for (const { subject } of dataset) links.set(nameOf(subject), new Set());
  for (const { subject, object } of dataset) {
    const next = nameOf(object);
    // An item answers for itself, so what it links to never decides about another item.
    if (object.termType === "Literal" || next === url || next.startsWith(root)) continue;
    if (links.has(next)) links.get(nameOf(subject))?.add(next);
  }
  const reach = (from: Iterable<string>) => {
    const seen = new Set(from);
    for (const subject of seen) links.get(subject)?.forEach((next) => void seen.add(next));
    return seen;
  };
  const invented = reach(items);
  const real = reach([...links.keys()].filter((one) => one !== url && !invented.has(one)));
  const whole = solelySample(url, root, dataset);
  const sample = copyDataset();
  const rest = copyDataset();
  for (const quad of dataset) {
    const subject = nameOf(quad.subject);
    if (subject === url) {
      if (!whole) rest.add(quad);
    } else if (whole || (invented.has(subject) && !real.has(subject))) sample.add(quad);
    else rest.add(quad);
  }
  return { items, sample, rest };
}

/** The question before a real import touches a document that only holds sample data. */
export function sampleQuestion(
  url: string,
  dataset: DatasetCore,
  items: ReadonlySet<string>,
): ReplacementLoss {
  const names = new Set<string>();
  for (const { subject, predicate, object } of dataset)
    if (names.size < MAX_NAMES && items.has(subject.value) && NAMES.includes(predicate.value))
      names.add(object.value);
  return {
    url,
    sample: true,
    items: items.size,
    stored: items.size,
    incoming: 0,
    names: [...names],
  };
}

/** How many records these are, a few of their names, and the dates they span. */
export function datedRecords(
  parts: Iterable<{ readonly dataset: DatasetCore; readonly subjects: ReadonlySet<string> }>,
): { items: number; names: string[]; from?: Date; to?: Date } {
  const all = new Set<string>();
  const names: string[] = [];
  let from: Date | undefined;
  let to: Date | undefined;
  for (const { dataset, subjects } of parts) {
    for (const subject of subjects) all.add(subject);
    for (const { subject, predicate, object } of dataset) {
      if (!subjects.has(subject.value) || object.termType !== "Literal") continue;
      if (NAMES.includes(predicate.value)) {
        if (names.length < MAX_NAMES && !names.includes(object.value)) names.push(object.value);
        continue;
      }
      // A birthday says nothing about when a contact was made or kept.
      if (predicate.value === BIRTHDAY) continue;
      if (object.datatype.value !== `${XSD}date` && object.datatype.value !== `${XSD}dateTime`)
        continue;
      const date = new Date(object.value);
      if (Number.isNaN(date.getTime())) continue;
      if (!from || date < from) from = date;
      if (!to || date > to) to = date;
    }
  }
  return { items: all.size, names, ...(from && to && { from, to }) };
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
  const { names, from, to } = datedRecords([{ dataset: previous, subjects: counted }]);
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
