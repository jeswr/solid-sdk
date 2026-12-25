// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex

const waiting = new Map<string, Promise<unknown>>();
/** Wait for the same work in another tab. With no Web Locks, serialise in this tab. */
export async function withBrowserLock<T>(name: string, create: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(name, create);
  const previous = waiting.get(name);
  const current = (async () => {
    await previous?.catch(() => {});
    return create();
  })();
  waiting.set(name, current);
  try {
    return await current;
  } finally {
    if (waiting.get(name) === current) waiting.delete(name);
  }
}
