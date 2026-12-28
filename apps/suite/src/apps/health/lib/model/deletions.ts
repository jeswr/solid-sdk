// AUTHORED-BY Claude Opus 5.6
//
// What stays of a reading that a file could bring back: its address, and when it was taken out.
// It has no type and says nothing about what was measured, so whoever lists readings by type
// never sees it. This file is the only place that knows the shape.
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { HealthTerm } from "./canonical-vocab.js";
import type { HealthDocument } from "./model.js";

class Deletion extends HealthTerm {
  get at(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.PROV}invalidatedAtTime`, LiteralAs.date);
  }
  set at(value: Date | undefined) {
    OptionalAs.object(this, `${NS.PROV}invalidatedAtTime`, value, LiteralFrom.dateTime);
  }
}
const deletion = (document: HealthDocument, iri: string) =>
  new Deletion(iri, document, DataFactory);
export const isDeleted = (document: HealthDocument, iri: string): boolean =>
  deletion(document, iri).at !== undefined;
/** Remembers that the person took this reading out, once everything else about it is gone. */
export function markDeleted(document: HealthDocument, iri: string, at = new Date()): void {
  deletion(document, iri).at = at;
}
export function clearDeleted(document: HealthDocument, iri: string): void {
  deletion(document, iri).at = undefined;
}
