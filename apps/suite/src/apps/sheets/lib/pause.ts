// AUTHORED-BY Claude Opus 5.6

/**
 * Lets the page answer keys and draw before the next piece of long work. A message is not held
 * back like a timer in a tab out of sight, so a save there takes no longer.
 */
export function pause(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** Waits until what was just put on the page can be seen, so work that blocks it can start. */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    // A tab out of sight draws no frames.
    const fallback = setTimeout(resolve, 250);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(fallback);
        resolve();
      }),
    );
  });
}
