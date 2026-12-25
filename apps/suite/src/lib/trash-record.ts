// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { objectTerms } from "@jeswr/rdf-serialize/wrapper";
import type { DatasetCore } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { Store } from "n3";

const PROV = "http://www.w3.org/ns/prov#";
const ORIGINAL = `${PROV}wasDerivedFrom`;
const DELETED_AT = `${PROV}invalidatedAtTime`;
const DELETED_BY = `${PROV}wasAttributedTo`;
const LABEL = "http://purl.org/dc/terms/isPartOf";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const TRASH_ENTITY = `${PROV}Entity`;

/** PROV metadata about the copy in Recently deleted. Contacts also records the owner and labels. */
export class TrashRecord extends TermWrapper {
  private readLink(predicate: string) {
    return OptionalFrom.subjectPredicate(this, predicate, NamedNodeAs.string);
  }
  private setLink(predicate: string, value: string | undefined) {
    OptionalAs.object(this, predicate, value, NamedNodeFrom.string);
  }
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  /** Don't choose one of several destinations or expiry dates in a damaged record. */
  get unambiguous(): boolean {
    return objectTerms(this, ORIGINAL).size === 1 && objectTerms(this, DELETED_AT).size === 1;
  }
  get originalDocument(): string | undefined {
    return this.readLink(ORIGINAL);
  }
  set originalDocument(value: string | undefined) {
    this.setLink(ORIGINAL, value);
  }
  get deletedAt(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, DELETED_AT, LiteralAs.date);
  }
  set deletedAt(value: Date | undefined) {
    OptionalAs.object(this, DELETED_AT, value, LiteralFrom.dateTime);
  }
  get deletedBy(): string | undefined {
    return this.readLink(DELETED_BY);
  }
  set deletedBy(value: string | undefined) {
    this.setLink(DELETED_BY, value);
  }
  get labels(): Set<string> {
    return SetFrom.subjectPredicate(this, LABEL, NamedNodeAs.string, NamedNodeFrom.string);
  }
}

/** The original graph, excluding only the record about the copy. */
export function withoutTrashRecord(url: string, dataset: DatasetCore): Store {
  return new Store(
    [...dataset].filter(
      (quad) => !(quad.subject.termType === "NamedNode" && quad.subject.value === url),
    ),
  );
}
