// AUTHORED-BY Claude Opus 5.6

import {
  DatasetWrapper,
  LiteralAs,
  LiteralFrom,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { ANS, RDFS } from "../names.ts";

/** The part of an address after its last slash or number sign. */
export const localName = (iri: string) =>
  iri.slice(Math.max(iri.lastIndexOf("/"), iri.lastIndexOf("#")) + 1);

/** A node of the flow graphs, whose properties in the `ans:` namespace are read by name. */
export class Node extends TermWrapper {
  nodes(property: string): Node[] {
    return [
      ...SetFrom.subjectPredicate(this, ANS + property, TermAs.instance(Node), TermFrom.instance),
    ];
  }
  node(property: string): Node | undefined {
    return this.nodes(property)[0];
  }
  names(property: string): string[] {
    return this.nodes(property).map((node) => localName(node.value));
  }
  optional(property: string): string | undefined {
    return this.names(property)[0];
  }
  texts(property: string): string[] {
    return [
      ...SetFrom.subjectPredicate(this, ANS + property, LiteralAs.string, LiteralFrom.string),
    ];
  }
  flag(property: string): boolean {
    return OptionalFrom.subjectPredicate(this, ANS + property, LiteralAs.boolean) === true;
  }
  number(property: string): number | undefined {
    return OptionalFrom.subjectPredicate(this, ANS + property, LiteralAs.number);
  }
  /** The members of a list, in order. */
  list(property: string): Node[] {
    const predicate = ANS + property;
    const as = TermAs.list(this, predicate, TermAs.instance(Node), TermFrom.instance);
    return OptionalFrom.subjectPredicate(this, predicate, as) ?? [];
  }
  get comment(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${RDFS}comment`, LiteralAs.string);
  }
  get label(): string {
    return OptionalFrom.subjectPredicate(this, `${RDFS}label`, LiteralAs.string) ?? this.value;
  }
}

class Graph extends DatasetWrapper {
  all(type: string): Node[] {
    return [...this.instancesOf(ANS + type, Node)];
  }
}
export const graphOf = (data: Store) => new Graph(data, DataFactory);

export const nodeOf = (data: Store, iri: string) => new Node(iri, data, DataFactory);
