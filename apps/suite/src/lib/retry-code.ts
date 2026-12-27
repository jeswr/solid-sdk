// AUTHORED-BY Claude Opus 5.6
/** The part of webpack's runtime that fetches code when it is first used. */
export interface CodeLoader {
  e: (id: number | string) => Promise<unknown>;
}

/**
 * Ask once more for code that didn't arrive. A connection that drops a single script would
 * otherwise replace the whole page with "Something went wrong". webpack forgets a failed load, so
 * asking again fetches it afresh. Without a connection there is nothing to wait for.
 */
export function retryCode(loader: CodeLoader | undefined, delayMs = 500) {
  const load = loader?.e;
  if (!loader || !load) return;
  loader.e = (id) =>
    load(id).catch(async (error: unknown) => {
      if (navigator.onLine === false) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return load(id);
    });
}
