// AUTHORED-BY Codex GPT-6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { Store } from "n3";
import { packageText } from "../platform/index.js";

let ontology: Store | undefined;
/** Package-owned vocabulary bytes enter RDF here, like all other RDF documents. */
export function vocabularyDataset(): Store {
  ontology ??= parseRdfSync(packageText("vocab/answerable.ttl"), { format: "text/turtle" });
  return new Store([...ontology]);
}
