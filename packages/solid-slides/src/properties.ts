// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore, Quad, Term } from "@jeswr/fetch-rdf";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import type { Deck } from "./deck.js";
import model, { type entities } from "./generated/model.js";

const fields = new Map(
  model.manifest.entities.map((entity) => {
    if (entity.kind === "composite") throw new TypeError("Expected flat slide entities");
    return [entity.name, new Set(entity.fields.map(({ predicate }) => predicate))] as const;
  }),
);
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
// Follow ordinary immutable edits, but never accept properties from imported JSON, or put
// arbitrary RDF into Markdown, local drafts, clipboard data or another presentation.
const extra = Symbol("additional presentation properties");
type Extended = Deck & { [extra]?: DeckProperties };
export const properties = (deck: Deck) => (deck as Extended)[extra];

/** Original RDF terms, by the address the generated writer uses for each entity. */
export class DeckProperties {
  /** Set on a repository read, or when an archive is first chosen for restoration. */
  version?: string;
  private readonly subjects = new Map<string, Quad[]>();
  private readonly blanks = new Map<string, Quad[]>();
  constructor(readonly resource: string) {}

  read(
    dataset: DatasetCore,
    entity: (typeof entities)[keyof typeof entities],
    from: string,
    to: string,
  ) {
    const known = fields.get(entity.name);
    const pending: Quad[] = [];
    for (const q of dataset.match(DataFactory.namedNode(from))) {
      if (known?.has(q.predicate.value)) continue;
      if (q.predicate.value === TYPE && q.object.value === entity.typeIri) continue;
      pending.push(q);
    }
    if (!pending.length) return;
    this.subjects.set(to, pending);
    // Keep a blank value's description too. Never follow an IRI to another resource.
    const todo = [...pending];
    for (const { object } of todo) {
      if (object.termType !== "BlankNode" || this.blanks.has(object.value)) continue;
      const linked = [...dataset.match(object)];
      this.blanks.set(object.value, linked);
      for (const q of linked) todo.push(q);
    }
  }

  attach(deck: Deck): Deck {
    if (this.subjects.size) (deck as Extended)[extra] = this;
    return deck;
  }

  write(resource: string, store: Store, keepLabels: boolean) {
    if (resource !== this.resource) return;
    // A parser assigns fresh blank labels on every read. Give them a stable order for
    // comparisons after a save, keeping the original terms for in-memory buildDeck.
    const labels = new Map<string, Extract<Term, { termType: "BlankNode" }>>();
    const copy = (address: Term, entries: Quad[]) => {
      const node = new TermWrapper(address, store, DataFactory);
      for (const q of entries) {
        let value = q.object;
        if (value.termType === "BlankNode") {
          const id = value.value;
          value = labels.get(id) ?? (keepLabels ? value : DataFactory.blankNode(`b${labels.size}`));
          labels.set(id, value);
        }
        if (q.subject.equals(address) && value === q.object) store.add(q);
        else {
          if (q.graph.termType !== "DefaultGraph")
            throw new TypeError("Expected a presentation in the default graph");
          SetFrom.subjectPredicate(node, q.predicate.value, TermAs.term, TermFrom.itself).add(
            value,
          );
        }
      }
    };
    for (const [address, entries] of this.subjects) {
      // A deleted slide or object must not reappear. The order of the others can change.
      const subject = DataFactory.namedNode(address);
      if (!store.match(subject).size) continue;
      copy(subject, entries);
    }
    // Iterating the map also visits new targets as they are discovered, once even in a cycle.
    for (const [id, label] of labels) copy(label, this.blanks.get(id) ?? []);
  }
}
