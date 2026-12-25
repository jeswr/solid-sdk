// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * The pod READ primitives — GET + parse an owner-private RDF resource, and list a
 * container's children. Parsing goes through `@jeswr/fetch-rdf` (`parseRdf` under the
 * hood — never a bespoke parser) and container listing through `@jeswr/ldp-container`'s
 * typed `containedResources` (never hand-parsed `ldp:contains`). Reads use the caller's
 * injected authed `fetch` (the pod is the owner's trusted origin). A container that
 * does not exist yet (404) lists as empty rather than throwing.
 */
import { isWithinBase } from "@jeswr/agentic-legacy-bridge";
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { containedResources } from "@jeswr/ldp-container";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import type { PodFetch } from "../config.js";
import { RDF_TYPE } from "../vocab.js";

const { namedNode } = DataFactory;
const LDP = "http://www.w3.org/ns/ldp#";

/** A fetched-and-parsed RDF resource, with its strong validator for a later CAS write. */
export interface FetchedGraph {
  /** The parsed dataset (RDF/JS `DatasetCore` — query it via `.match()` / `src/pod/rdf-query`). */
  readonly store: DatasetCore;
  /** The strong ETag validator (`null` on servers that send none). */
  readonly etag: string | null;
  /** The final resource URL after redirects. */
  readonly url: string;
}

/** GET + parse an RDF resource. Throws `RdfFetchError` on a non-2xx / parse failure. */
export async function readGraph(fetchFn: PodFetch, url: string): Promise<FetchedGraph> {
  const { dataset, etag, url: finalUrl } = await fetchRdf(url, { fetch: fetchFn });
  return { store: dataset, etag, url: finalUrl };
}

/**
 * List a container's immediate child resource URLs (via `ldp:contains`), filtered
 * strictly to targets WITHIN the container (a listing that points elsewhere is
 * dropped — fail-closed) and excluding the container itself. A 404 → `[]`.
 */
export async function listContainer(fetchFn: PodFetch, container: string): Promise<string[]> {
  let store: DatasetCore;
  let url: string;
  try {
    ({ store, url } = await readGraph(fetchFn, container));
  } catch (err) {
    if (err instanceof RdfFetchError && err.status === 404) return [];
    throw err;
  }
  // The listing names the address it was read from; statements about anything else are ignored.
  const children: string[] = [];
  for (const resource of containedResources(store, url)) {
    const id = resource.id;
    if (typeof id !== "string") continue;
    if (id === container) continue;
    if (!isWithinBase(id, container)) continue;
    children.push(id);
  }
  return children;
}

/**
 * List every child of a container, for a caller that must know that it is empty. Unlike
 * {@link listContainer} it throws when the reply does not say that this is a container, and
 * when it lists something outside it, instead of leaving either out.
 */
export async function listWholeContainer(fetchFn: PodFetch, container: string): Promise<string[]> {
  let store: DatasetCore;
  try {
    ({ store } = await readGraph(fetchFn, container));
  } catch (err) {
    if (err instanceof RdfFetchError && err.status === 404) return [];
    throw err;
  }
  const described = ["Container", "BasicContainer"].some(
    (type) =>
      store.match(namedNode(container), namedNode(RDF_TYPE), namedNode(`${LDP}${type}`)).size > 0,
  );
  const children = containedIn(store);
  if (!described || !children.every((child) => isWithinBase(child, container)))
    throw new Error(`cannot read what ${container} holds`);
  return children;
}

/** Everything any node in the reply is said to contain. */
const containedIn = (store: DatasetCore): string[] => [
  ...new Set([...store.match(null, namedNode(`${LDP}contains`))].map((q) => q.object.value)),
];
