// AUTHORED-BY Claude Opus 5.6
/**
 * Documents open in this page that keep a copy on the device. Before sign-out looks at the copies
 * it closes these, so what they last wrote is settled and nothing writes to a copy afterwards.
 */
const open = new Map<string, Set<() => Promise<unknown>>>();

/** `close` must be safe to call twice. Returns the function to call once it has closed. */
export function registerOpenCopy(webId: string, close: () => Promise<unknown>): () => void {
  const closers = open.get(webId) ?? new Set();
  closers.add(close);
  open.set(webId, closers);
  return () => {
    closers.delete(close);
    if (!closers.size && open.get(webId) === closers) open.delete(webId);
  };
}

export const hasOpenCopies = (webId: string): boolean => open.has(webId);

/** Closes them all at once, waits at most `boundMs`, and never rejects. */
export async function closeOpenCopies(webId: string, boundMs = 3000): Promise<void> {
  const closers = [...(open.get(webId) ?? [])];
  if (!closers.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(closers.map(async (close) => await close())),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, boundMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
