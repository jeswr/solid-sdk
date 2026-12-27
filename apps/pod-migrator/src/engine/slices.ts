// AUTHORED-BY GPT-6.3 Astra
/** A task boundary lets the browser paint and deliver Stop, even for cached reads. */
export const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const SLICE_MS = 6;

/** Share a time budget across the loops in a pass. Counting items alone misses
 * batches of expensive folder listings, link checks and policy translations. */
export function pageBreaks(signal?: AbortSignal) {
  let deadline = performance.now() + SLICE_MS;
  return async () => {
    if (performance.now() < deadline) return;
    await yieldToPage();
    signal?.throwIfAborted();
    deadline = performance.now() + SLICE_MS;
  };
}
