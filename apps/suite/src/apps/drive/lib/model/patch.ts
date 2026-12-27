// AUTHORED-BY Codex GPT-6
import { serialize } from "@jeswr/rdf-serialize";
import type { BlankNode, Quad } from "@rdfjs/types";
import {
  NamedNodeAs,
  NamedNodeFrom,
  RequiredAs,
  SetFrom,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { buildDriveRootMarker } from "./type-index.js";
import { RDF, SOLID } from "./vocab.js";

/** Typed envelope for a Solid N3 InsertDeletePatch and its formula references. */
class SolidPatch extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF.type, NamedNodeAs.string, NamedNodeFrom.string);
  }

  set where(graph: BlankNode) {
    RequiredAs.object(this, `${SOLID.ns}where`, graph, TermFrom.itself);
  }

  set inserts(graph: BlankNode) {
    RequiredAs.object(this, `${SOLID.ns}inserts`, graph, TermFrom.itself);
  }
}

export async function driveRootPatch(rootUrl: string): Promise<string> {
  return insertPatch([], buildDriveRootMarker(rootUrl));
}

/** Insert existing RDF only if the supplied facts are still true. */
export async function insertPatch(
  conditions: readonly Quad[],
  additions: readonly Quad[],
): Promise<string> {
  const { blankNode } = DataFactory;
  const where = blankNode("where");
  const inserts = blankNode("inserts");
  const dataset = new Store();
  const patch = new SolidPatch(blankNode("patch"), dataset, DataFactory);
  patch.types.add(`${SOLID.ns}InsertDeletePatch`);
  patch.where = where;
  patch.inserts = inserts;
  // n3.Writer emits labelled graphs as TriG. Substitute just the envelope's
  // two references in one pass so a literal like "_:inserts" stays a literal.
  const [document, test, extra] = await Promise.all([
    serialize([...dataset]),
    serialize([...conditions]),
    serialize([...additions]),
  ]);
  return document.replace(/_:(where|inserts)\b/g, (_, name) =>
    ["{", name === "where" ? test : extra, "}"].join("\n"),
  );
}
