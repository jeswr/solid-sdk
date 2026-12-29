// AUTHORED-BY Claude Opus 5.6
import { type MoneyDocument, V } from "@jeswr/solid-money";
import { NS } from "@jeswr/suite-vocab";
import type { Quad, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

function isMonetaryQuad(quad: Quad): boolean {
  return (
    quad.predicate.value === V.amount ||
    quad.predicate.value === V.currency ||
    quad.predicate.value === `${NS.FINANCE}amount` ||
    quad.predicate.value === `${NS.FINANCE}currency` ||
    (quad.predicate.value === V.type && quad.object.value === V.amountClass)
  );
}
/**
 * Takes a transaction out of its document with everything that belongs to it alone, and adds
 * all that was stored about it to `removed`. A blank node has no name of its own: what it says
 * belongs to whatever points at it.
 */
export function takeTransaction(document: MoneyDocument, id: string, removed: MoneyDocument): void {
  const amount = document.node(id).amountNode;
  const subject = DataFactory.namedNode(id);
  const { dataset } = document;
  const referenced = [...dataset.match(null, DataFactory.namedNode(V.amountNode), subject)].some(
    (quad) => !quad.subject.equals(subject),
  );
  const linked: Quad["object"][] = [];
  const take = (quad: Quad) => {
    removed.dataset.add(quad);
    dataset.delete(quad);
    linked.push(quad.object);
  };
  for (const quad of [...dataset.match(subject)])
    if (!referenced || !isMonetaryQuad(quad)) take(quad);
  const seen = new Set<string>();
  // Grows as blank nodes lead to others.
  for (const term of linked) {
    if (term.termType !== "BlankNode" || seen.has(term.value)) continue;
    seen.add(term.value);
    const shared = dataset.match(null, null, term).size > 0;
    for (const quad of [...dataset.match(term)]) {
      take(quad);
      // Another record still uses it, so this one only keeps a copy.
      if (shared) dataset.add(quad);
    }
  }
  if (amount?.termType === "NamedNode" && dataset.match(null, null, amount).size === 0)
    for (const quad of [...dataset.match(amount)]) if (isMonetaryQuad(quad)) take(quad);
}
/** What a term says, for comparing: a blank node by all it leads to, whatever its label. */
function meaningOf(document: MoneyDocument, term: Term, within: readonly string[] = []): string {
  if (term.termType === "Literal")
    return JSON.stringify([term.value, term.language, term.datatype.value]);
  if (term.termType !== "BlankNode") return `<${term.value}>`;
  const depth = within.indexOf(term.value);
  if (depth >= 0) return `^${depth}`;
  const said = [...document.dataset.match(term)].map(
    ({ predicate, object }) =>
      `${predicate.value} ${meaningOf(document, object, [...within, term.value])}`,
  );
  return JSON.stringify(said.sort());
}
/**
 * What `from` says about records with a name and `document` doesn't, with the blank nodes that
 * belong to it. `from` must have labels of its own, as a document has that was just read.
 */
export function missingFrom(document: MoneyDocument, from: MoneyDocument): Quad[] {
  const missing = [...from.dataset].filter(
    (quad) =>
      quad.subject.termType !== "BlankNode" &&
      ![...document.dataset.match(quad.subject, quad.predicate)].some(
        ({ object }) => meaningOf(document, object) === meaningOf(from, quad.object),
      ),
  );
  const seen = new Set<string>();
  // Grows as blank nodes lead to others.
  for (const { object } of missing) {
    if (object.termType !== "BlankNode" || seen.has(object.value)) continue;
    seen.add(object.value);
    missing.push(...from.dataset.match(object));
  }
  return missing;
}
/**
 * Puts what `takeTransaction` removed into another month, where each record has a new ID.
 * Unlike writing the fields Money knows, this keeps statements other apps made.
 */
export function carryTransactions(
  removed: MoneyDocument,
  ids: ReadonlyMap<string, string>,
  destination: MoneyDocument,
): void {
  const renamed = (term: Term): Term => {
    const id = term.termType === "NamedNode" ? ids.get(term.value) : undefined;
    return id ? DataFactory.namedNode(id) : term;
  };
  for (const quad of removed.dataset)
    SetFrom.subjectPredicate(
      destination.node(renamed(quad.subject)),
      quad.predicate.value,
      TermAs.term,
      TermFrom.itself,
    ).add(renamed(quad.object));
}
