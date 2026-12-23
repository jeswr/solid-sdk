// AUTHORED-BY Claude Opus 5.6
/** How long one request of an access change may take, its answer included. */
const REQUEST_LIMIT_MS = 30_000;

/**
 * A fetch that gives up on a request that isn't answered in time. The request may still have been
 * carried out, so whoever makes a change with it has to read the outcome again.
 */
export function limitedFetch(fetch: typeof globalThis.fetch, ms = REQUEST_LIMIT_MS): typeof fetch {
  return async (input, init) => {
    const limit = AbortSignal.timeout(ms);
    const signal = init?.signal ? AbortSignal.any([limit, init.signal]) : limit;
    signal.throwIfAborted();
    return await Promise.race([
      fetch(input, { ...init, signal }),
      // Not every session's fetch listens to the signal.
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    ]);
  };
}
