// AUTHORED-BY Claude Fable 5.2
/** Read every subject of a class back from a test pod document through its typed wrapper. */
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, type Store } from "n3";

export function things<T>(
  store: Store,
  classIri: string,
  Wrapper: new (subject: string, dataset: Store, factory: typeof DataFactory) => T,
): T[] {
  return [
    ...store.match(null, DataFactory.namedNode(`${NS.RDF}type`), DataFactory.namedNode(classIri)),
  ]
    .map((quad) => quad.subject.value)
    .sort()
    .map((subject) => new Wrapper(subject, store, DataFactory));
}
