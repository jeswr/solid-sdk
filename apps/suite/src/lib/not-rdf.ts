// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";

/** Whether the file was read, but holds something other than RDF: no sign of a server's trouble. */
export const isNotRdf = (error: unknown): boolean =>
  error instanceof RdfFetchError && error.status === undefined && error.contentType !== undefined;
