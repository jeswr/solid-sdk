// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";

type Fetch = typeof globalThis.fetch;
/** How long a document that has been read waits for this answer. */
const BOUND_MS = 5000;
const RDFS_RESOURCE = "http://www.w3.org/2000/01/rdf-schema#Resource";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/**
 * Ask whether the requester may change `url` without changing it: a patch that deletes a statement
 * the document does not have. Someone who may write is told so by the 409 the Solid Protocol
 * requires for it, anyone else by the 403 that comes before it. A server that did carry it out
 * would remove nothing. Undefined for every other answer, 401 included: that is about no account.
 */
async function mayWrite(
  fetch: Fetch,
  url: string,
  { signal, credentials, referrerPolicy }: RequestInit,
): Promise<boolean | undefined> {
  try {
    const { buildN3Patch } = await import("./solid-patch.js");
    const absent = DataFactory.quad(
      DataFactory.namedNode(new URL(`#${crypto.randomUUID()}`, url).href),
      DataFactory.namedNode(RDF_TYPE),
      DataFactory.namedNode(RDFS_RESOURCE),
    );
    const { status } = await fetch(url, {
      method: "PATCH",
      headers: { "content-type": "text/n3" },
      body: await buildN3Patch({ deletes: [absent], inserts: [] }),
      // Another address would answer about something else.
      redirect: "manual",
      ...(credentials && { credentials }),
      ...(referrerPolicy && { referrerPolicy }),
      signal: AbortSignal.any([AbortSignal.timeout(BOUND_MS), ...(signal ? [signal] : [])]),
    });
    return status === 409 ? true : status === 403 ? false : undefined;
  } catch {
    // Reading worked. Not knowing about writing must not fail it.
    return undefined;
  }
}

const pick = (request: Request | undefined): RequestInit =>
  request
    ? {
        signal: request.signal,
        credentials: request.credentials,
        referrerPolicy: request.referrerPolicy,
      }
    : {};

/**
 * A transport whose answers to reading a Turtle document (never a folder) say whether the requester may change it,
 * on servers that leave `WAC-Allow` out (Community Solid Server with ACP does). Where the server
 * takes N3 patches it is asked as above, and the answer is added as a `WAC-Allow` header, so
 * {@link wacAllowOf} reads it like any other. Its `public` group is left empty: what everyone may
 * do was not asked. Every other answer is passed on as it came.
 */
export function withWriteAccess(fetch: Fetch): Fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    const request = input instanceof Request ? input : undefined;
    const url = request?.url ?? String(input);
    const { headers } = response;
    if (
      (init?.method ?? request?.method ?? "GET").toUpperCase() !== "GET" ||
      response.status !== 200 ||
      response.redirected ||
      new URL(url).pathname.endsWith("/") ||
      headers.has("wac-allow") ||
      !headers.get("content-type")?.startsWith("text/turtle") ||
      !headers.get("accept-patch")?.includes("text/n3")
    )
      return response;
    const write = await mayWrite(fetch, url, { ...pick(request), ...init });
    if (write === undefined) return response;
    const told = new Headers(headers);
    told.set("wac-allow", `user="${write ? "read append write" : "read"}",public=""`);
    const { status, statusText } = response;
    return Object.defineProperty(
      new Response(response.body, { status, statusText, headers: told }),
      "url",
      { value: response.url },
    );
  };
}
