// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore, Quad, Term } from "@jeswr/fetch-rdf";
import { OptionalFrom, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";

const SH = "http://www.w3.org/ns/shacl#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const id = (term: Term) => `${term.termType}:${term.value}`;

/** Designer writes generate fresh nodes for questions, declarations and choice lists.
 * Match them by their meaning within this shape, independently of display order. */
function index(data: DatasetCore) {
  const keys = new Map<string, string>();
  const nodes = new Map<string, Term>();
  const bind = (node: Term, key: string) => {
    keys.set(id(node), key);
    nodes.set(key, node);
  };
  const first = (node: Term, predicate: string) =>
    OptionalFrom.subjectPredicate(new TermWrapper(node, data, DataFactory), predicate, TermAs.term);
  for (const { subject, predicate, object } of data) {
    const field = predicate.value === `${SH}property`;
    if (!field && predicate.value !== `${SH}declare`) continue;
    const name = first(object, SH + (field ? "path" : "prefix"));
    if (!name) continue;
    const key = JSON.stringify([subject.value, predicate.value, name.value]);
    bind(object, key);
    let cell = first(object, `${SH}in`);
    while (cell && cell.value !== `${RDF}nil` && !keys.has(id(cell))) {
      const member = first(cell, `${RDF}first`);
      if (!member) break;
      bind(cell, JSON.stringify([key, id(member)]));
      cell = first(cell, `${RDF}rest`);
    }
  }
  const property = ({ subject, predicate, object }: Quad) =>
    JSON.stringify([
      keys.get(id(subject)) ?? id(subject),
      predicate.value,
      predicate.value === `${RDF}type` ? id(object) : undefined,
    ]);
  return { keys, nodes, property };
}

/** Replace only the properties our typed writers own. Check both projections
 * so clearing a known setting works too. Never mix a private key with a form. */
export function preserveProperties(source: DatasetCore, before: Store, next: Store) {
  const old = index(source);
  const previous = index(before);
  const current = index(next);
  const owned = new Set([...before].map(previous.property));
  for (const quad of next) owned.add(current.property(quad));
  const target = (term: Term) => {
    const key = old.keys.get(id(term));
    return key === undefined || !previous.nodes.has(key) ? term : current.nodes.get(key);
  };
  for (const quad of source) {
    if (owned.has(old.property(quad))) continue;
    const subject = target(quad.subject);
    const object = target(quad.object);
    if (subject && object) {
      const node = new TermWrapper(subject, next, DataFactory);
      SetFrom.subjectPredicate(node, quad.predicate.value, TermAs.term, TermFrom.itself).add(
        object,
      );
    }
  }
}
