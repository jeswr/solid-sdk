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
  #next = 0;
  readonly #reads = new Map<string, Collected>();

  /** Start a read; pass the returned tag as the `READ_TAG_HEADER` request header. */
  open(): string {
    const tag = `r${++this.#next}`;
    this.#reads.set(tag, { fromCache: false, stale: false });
    return tag;
  }

  /** The provenance of every response recorded under `tag`, and forget the tag. */
  close(tag: string): Provenance {
    const collected = this.#reads.get(tag) ?? { fromCache: false, stale: false };
    this.#reads.delete(tag);
    return collected;
  }

  /** Wrap a fetch so tagged responses are recorded and the tag header is removed. */
  wrap(transport: typeof fetch): typeof fetch {
    return async (input, init) => {
      const headers = new Headers(init?.headers);
      const tag = headers.get(READ_TAG_HEADER);
      if (tag === null) return transport(input, init);
      headers.delete(READ_TAG_HEADER);
      const response = await transport(input, { ...init, headers });
      const collected = this.#reads.get(tag);
      const value = cacheProvenance(response);
      if (collected !== undefined && value !== null && value !== "miss") {
        collected.fromCache = true;
        if (value === "stale") collected.stale = true;
      }
      return response;
    };
  }
}
