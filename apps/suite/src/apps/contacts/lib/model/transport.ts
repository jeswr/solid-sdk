// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { fetchRdf } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createPodScopedFetch,
  ResponseBodyLimitError,
  readBoundedText,
} from "@jeswr/guarded-fetch";
import { serialize } from "@jeswr/rdf-serialize";
import type { DatasetCore } from "@rdfjs/types";
import { documentUrl } from "./data";

// Bound synchronous parser work as well as network buffering, independently of discovery caps.
export const MAX_RDF_BYTES = 512 * 1024;
export const MAX_RDF_QUADS = 10_000;
export interface RdfLimits {
  bytes: number;
  quads: number;
}
/** What one contact's document may hold. */
export const DOCUMENT_LIMITS: RdfLimits = { bytes: MAX_RDF_BYTES, quads: MAX_RDF_QUADS };
/**
 * What a document that grows with the address book may hold: the people and label indexes, and a
 * label's own list of members.
 */
export const INDEX_LIMITS: RdfLimits = { bytes: 8 * 1024 * 1024, quads: 100_000 };

async function boundedResponse(
  response: Response,
  limits: RdfLimits,
  signal?: AbortSignal,
): Promise<Response> {
  if (!response.ok) return response;
  try {
    const text = await readBoundedText(response, limits.bytes, signal);
    return new Response(text || null, {
      status: response.status,
      headers: response.headers,
    });
  } catch (error) {
    if (error instanceof ResponseBodyLimitError)
      throw new RangeError("Contacts RDF response exceeds the byte limit.");
    throw error;
  }
}

export interface Snapshot<T> {
  url: string;
  etag: string | null;
  dataset: DatasetCore;
  data: T;
}

export interface Change {
  url: string;
  /** undefined means DELETE; an empty dataset means an empty RDF document. */
  dataset?: DatasetCore;
  /** null means create; every replacement/deletion requires a strong ETag. */
  etag: string | null;
  /** Default: `DOCUMENT_LIMITS`. */
  limits?: RdfLimits;
}

/** The document as it would be sent. Throws a `RangeError` when it is over its limits. */
async function encoded(dataset: DatasetCore, limits = DOCUMENT_LIMITS): Promise<string> {
  if (dataset.size > limits.quads)
    throw new RangeError("Contacts RDF dataset exceeds the quad limit.");
  const body = await serialize([...dataset]);
  if (new TextEncoder().encode(body).byteLength > limits.bytes)
    throw new RangeError("Contacts RDF document exceeds the byte limit.");
  return body;
}

export class ContactsWriteError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly etag: string | null,
  ) {
    super(`Contacts write failed (${status}).`);
    this.name = "ContactsWriteError";
  }
}

/** HTTP has no multi-document transaction: report exactly what persisted before failure. */
export class PartialWriteError extends Error {
  constructor(
    readonly completed: readonly string[],
    cause: unknown,
  ) {
    super("Some contacts documents were saved; reload before retrying.", { cause });
    this.name = "PartialWriteError";
  }
}

/** What a failure was caused by, past the reports of what was saved before it. */
export function rootCause(error: unknown): unknown {
  let cause = error;
  while (cause instanceof PartialWriteError) cause = cause.cause;
  return cause;
}

/** How many times a change is tried while others keep changing the same document. */
const CONFLICT_ATTEMPTS = 5;
/**
 * Do `work` again, a few times, when someone else changed (412) or was changing (409) a document
 * it writes. `work` must start from a fresh read each time, and leave alone what is already done.
 */
export async function retryConflicts<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const cause = rootCause(error);
      const conflict =
        cause instanceof ContactsWriteError && (cause.status === 412 || cause.status === 409);
      if (!conflict || attempt === CONFLICT_ATTEMPTS) throw error;
    }
    // Two devices that keep meeting must not keep step with each other.
    await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 20 * (0.5 + Math.random())));
  }
}

export class ContactsTransport {
  readonly fetch: typeof fetch;
  constructor(
    readonly podRoot: string,
    fetchImpl: typeof fetch,
  ) {
    // No redirects: a 303 must not turn a conditional mutation into a successful GET.
    this.fetch = createPodScopedFetch(podRoot, { fetch: fetchImpl, maxRedirects: 0 });
  }

  url(value: string): string {
    return documentUrl(assertWithinPodScope(this.podRoot, value, { allowRoot: false }));
  }

  async read<T>(
    url: string,
    parse: (dataset: DatasetCore) => T,
    signal?: AbortSignal,
    limits = DOCUMENT_LIMITS,
  ): Promise<Snapshot<T>> {
    const target = this.url(url);
    const result = await fetchRdf(target, {
      // fetchRdf accepts inline JSON-LD and refuses remote contexts by default.
      fetch: async (input, init) => boundedResponse(await this.fetch(input, init), limits, signal),
      ...(signal === undefined ? {} : { signal }),
    });
    signal?.throwIfAborted();
    if (result.dataset.size > limits.quads) {
      throw new RangeError("Contacts RDF dataset exceeds the quad limit.");
    }
    return { url: target, etag: result.etag, dataset: result.dataset, data: parse(result.dataset) };
  }

  /** Refuse changes that `commit` would refuse for their size, before anything is recorded. */
  async checkSize(changes: readonly Change[]): Promise<void> {
    for (const { dataset, limits } of changes) if (dataset) await encoded(dataset, limits);
  }

  async commit(
    changes: readonly Change[],
    confirmed?: (url: string) => void,
  ): Promise<(string | null)[]> {
    // Preflight ALL scope, concurrency and size guards before the first request.
    const prepared = await Promise.all(
      changes.map(async (change) => {
        const url = this.url(change.url);
        const headers = new Headers();
        if (change.etag === null) {
          if (change.dataset === undefined) throw new TypeError("Deletion requires an ETag.");
          headers.set("If-None-Match", "*");
        } else {
          if (!/^"[^"\r\n]*"$/.test(change.etag)) {
            throw new TypeError("A strong ETag is required; reload before writing.");
          }
          headers.set("If-Match", change.etag);
        }
        let body: string | undefined;
        if (change.dataset !== undefined) {
          headers.set("Content-Type", "text/turtle");
          body = await encoded(change.dataset, change.limits);
        }
        return { url, headers, body };
      }),
    );
    const completed: string[] = [];
    const etags: (string | null)[] = [];
    try {
      for (const { url, headers, body } of prepared) {
        const response = await this.fetch(url, {
          method: body === undefined ? "DELETE" : "PUT",
          headers,
          ...(body === undefined ? {} : { body }),
        });
        if (!response.ok) {
          throw new ContactsWriteError(response.status, url, response.headers.get("etag"));
        }
        completed.push(url);
        etags.push(response.headers.get("etag"));
        confirmed?.(url);
      }
    } catch (error) {
      if (completed.length) throw new PartialWriteError(completed, error);
      throw error;
    }
    return etags;
  }
}

export function replacement<T>(snapshot: Snapshot<T>, dataset?: DatasetCore): Change {
  if (snapshot.etag === null)
    throw new TypeError("A strong ETag is required; reload before writing.");
  return { url: snapshot.url, etag: snapshot.etag, ...(dataset === undefined ? {} : { dataset }) };
}

/** The replacement of an index (or a label), which may grow past one contact's limits. */
export function indexReplacement<T>(snapshot: Snapshot<T>, dataset: DatasetCore): Change {
  return { ...replacement(snapshot, dataset), limits: INDEX_LIMITS };
}
