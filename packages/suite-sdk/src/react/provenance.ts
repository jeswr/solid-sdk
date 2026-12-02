// AUTHORED-BY Claude Opus 5.5
import { cacheProvenance } from "@jeswr/solid-offline";

/**
 * Request header that tags one façade read. The wrapped fetch removes it before the request
 * leaves the page, so servers and the service worker never see it.
 */
export const READ_TAG_HEADER = "x-suite-sdk-read";

/** Where a read's representation came from, per the worker's `X-Solid-Offline-Cache` header. */
export interface Provenance {
  fromCache: boolean;
  stale: boolean;
}

/**
 * 128 random bits as hex. `crypto.randomUUID` exists only in secure contexts; an http dev server
 * on a LAN address still has `crypto.getRandomValues` (review N4).
 */
export function randomTag(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface Collected {
  fromCache: boolean;
  stale: boolean;
}

/**
 * Per-read cache provenance. Each read gets its own tag; the wrapped fetch records the
 * provenance of every response carrying that tag (all pages of a listing) under the tag only,
 * so two overlapping reads of one URL can never see each other's provenance.
 */
export class ProvenanceTracker {
  readonly #reads = new Map<string, Collected>();

  /**
   * Start a read; pass the returned tag as the `READ_TAG_HEADER` request header. Tags are
   * random, so a caller-supplied header cannot name another read (review I1).
   */
  open(): string {
    const tag = randomTag();
    this.#reads.set(tag, { fromCache: false, stale: false });
    return tag;
  }

  /** The provenance of every response recorded under `tag`, and forget the tag. */
  close(tag: string): Provenance {
    const collected = this.#reads.get(tag) ?? { fromCache: false, stale: false };
    this.#reads.delete(tag);
    return collected;
  }

  /**
   * Wrap a fetch so tagged responses are recorded and the tag header is removed, from `init`
   * and from a `Request` input alike (review I1). Tags this tracker did not open are removed and
   * ignored.
   */
  wrap(transport: typeof fetch): typeof fetch {
    return async (input, init) => {
      const request = input instanceof Request ? input : null;
      const headers = new Headers(init?.headers ?? request?.headers);
      const tag = headers.get(READ_TAG_HEADER);
      if (tag === null) return transport(input, init);
      headers.delete(READ_TAG_HEADER);
      // A Request keeps its own headers object; rebuild it so the tag is not on it either.
      const response =
        request === null
          ? await transport(input, { ...init, headers })
          : await transport(new Request(request, { ...init, headers }));
      this.#record(tag, response);
      return response;
    };
  }

  #record(tag: string, response: Response): void {
    const collected = this.#reads.get(tag);
    const value = cacheProvenance(response);
    if (collected === undefined || value === null || value === "miss") return;
    collected.fromCache = true;
    if (value === "stale") collected.stale = true;
  }
}
