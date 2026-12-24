// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import {
  assertSerializedQuads,
  assertWritableQuads,
  isSafeAbsoluteIri,
  isTurtlePrefixName,
} from "@jeswr/model-runtime";
import type { DatasetCore, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, type Store, Writer } from "n3";
export const SH = "http://www.w3.org/ns/shacl#";
export const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
export const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
export const DASH = "http://datashapes.org/dash#";
/** This runtime's own terms, for what SHACL cannot say about a form's layout. */
const FORMS = "https://jeswr.org/ns/forms/";
/** On a PropertyGroup: the question whose answer decides whether the group is asked. */
export const ASKED_IF = `${FORMS}askedIf`;
/** On a PropertyGroup: an answer to that question for which the group is asked. */
export const ASKED_IF_ANSWER = `${FORMS}askedIfAnswer`;
export const LIMIT = {
  quads: 10000,
  bytes: 524288,
  fields: 256,
  options: 1024,
  depth: 4,
  values: 10000,
  text: 65536,
  /** Total rdf:type/rdfs:subClassOf reads shared by every class walk in one operation. */
  classReads: 100000,
  /**
   * model-runtime's own cap on one class walk. A walk that reads this many terms and
   * answers false may have been cut short, so admission treats it as unknown.
   */
  classWalk: 10000,
} as const;
export const termId = (term: Term): string =>
  JSON.stringify([
    term.termType,
    term.value,
    term.termType === "Literal" ? [term.datatype.value, term.language] : null,
  ]);
type Lazy = DatasetCore & { readQuads?: Store["readQuads"] };
/**
 * A read-only view of one graph of `data`. model-runtime's class walk matches every
 * graph, so response reads go through this view to stay inside the chosen graph.
 */
export function graphView(data: DatasetCore, graph: Term): DatasetCore {
  const view: Record<string, unknown> = {
    match: (subject?: Term | null, predicate?: Term | null, object?: Term | null) =>
      data.match(subject, predicate, object, graph),
  };
  if (typeof (data as Lazy).readQuads === "function")
    view.readQuads = (subject: never, predicate: never, object: never) =>
      (data as Store).readQuads(subject, predicate, object, graph as never);
  return view as unknown as DatasetCore;
}
export function* objects(data: DatasetCore, subject: Term, predicate: string): Generator<Term> {
  const lazy = (data as DatasetCore & { readQuads?: Store["readQuads"] }).readQuads;
  const quads = lazy
    ? lazy.call(data, subject, DataFactory.namedNode(predicate), null, null)
    : data.match(subject, DataFactory.namedNode(predicate));
  for (const q of quads) yield q.object;
}
/** All graph construction, including RDF lists, uses wrapper accessors. */
export function put(store: Store, subject: Term, predicate: string, object: Term): void {
  const wrapper = new TermWrapper(subject, store, DataFactory);
  SetFrom.subjectPredicate(wrapper, predicate, TermAs.term, TermFrom.itself).add(object);
}
const prefixesByStore = new WeakMap<Store, Record<string, string>>();
export function withPrefixes(store: Store, prefixes?: Record<string, string>): Store {
  prefixesByStore.set(store, { ...prefixes });
  return store;
}
export function checkedPrefixes(prefixes: Record<string, string> = {}): Record<string, string> {
  if (Object.keys(prefixes).length > 256) throw new TypeError("too many prefixes");
  for (const [name, iri] of Object.entries(prefixes)) {
    if (!isTurtlePrefixName(name) || !isSafeAbsoluteIri(iri))
      throw new TypeError("unsafe prefix declaration");
  }
  return prefixes;
}
export async function serialize(store: Store): Promise<string> {
  if (store.size > LIMIT.quads) throw new TypeError("serialization quad limit exceeded");
  const quads = [...store];
  assertWritableQuads(quads);
  const writer = new Writer({ prefixes: checkedPrefixes(prefixesByStore.get(store)) });
  writer.addQuads(quads);
  const ttl = await new Promise<string>((resolve, reject) =>
    writer.end((error, result) => (error ? reject(error) : resolve(result))),
  );
  assertSerializedQuads(quads, ttl);
  return ttl;
}
