// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore, Quad_Object, Quad_Subject } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { currentFolderIri } from "./paths.js";

/**
 * A copy of a mail document with every system folder named in the current spelling. Mail written
 * before the colon was encoded has a literal one, and older imports kept spam under a label called
 * Spam: read as it is, one folder looks like two.
 */
export function currentFolderNames(dataset: DatasetCore): DatasetCore {
  const current = <T extends Quad_Subject | Quad_Object>(term: T) => {
    if (term.termType !== "NamedNode") return term;
    const iri = currentFolderIri(term.value);
    return iri === term.value ? term : DataFactory.namedNode(iri);
  };
  const renamed = new Store();
  for (const { subject, predicate, object, graph } of dataset)
    renamed.add(DataFactory.quad(current(subject), predicate, current(object), graph));
  return renamed;
}
