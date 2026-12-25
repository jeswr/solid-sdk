// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
/** What is in use, with when it will be ready for an item that is only now being made there. */
const active = new Map<string, Promise<void> | undefined>();

export class DriveOperationInProgressError extends Error {
  readonly kind = "operation-in-progress";
  constructor(readonly url: string) {
    super(
      "An operation for this item is already in progress. Wait for it to finish and try again.",
    );
    this.name = "DriveOperationInProgressError";
  }
}

/**
 * Reserve before any asynchronous work. Only the explicitly scoped client owns these URLs.
 *
 * `made` are the places where this work puts a new item. A listing can show one while its maker is
 * still checking it, so work that `waits`, which is what someone does to the whole item next, takes
 * its turn instead of being refused. New contents are always refused: nothing is written to an item
 * whose access isn't confirmed. Only work that holds nothing yet may wait, so two can never wait for
 * each other.
 */
export async function sourceOperation<T>(
  urls: readonly string[],
  work: (held: ReadonlySet<string>) => Promise<T>,
  held: ReadonlySet<string> = new Set(),
  {
    made = [],
    waits = false,
    signal,
  }: { made?: readonly string[]; waits?: boolean; signal?: AbortSignal | undefined } = {},
): Promise<T> {
  const requested = [...new Set(urls)].filter((url) => !held.has(url)).sort();
  for (let used = inUse(requested); used; used = inUse(requested)) {
    if (!used.ready || !waits || held.size > 0) throw new DriveOperationInProgressError(used.url);
    await until(used.ready, signal);
  }
  let finished!: () => void;
  const ready = new Promise<void>((resolve) => {
    finished = resolve;
  });
  for (const url of requested)
    active.set(url, held.size === 0 && made.includes(url) ? ready : undefined);
  const scope = new Set([...held, ...requested]);
  const acquire = async (index: number): Promise<T> => {
    const url = requested[index];
    if (url === undefined) return work(scope);
    const locks = globalThis.navigator?.locks;
    if (!locks) return acquire(index + 1);
    return locks.request(`solid-drive:source:${url}`, { ifAvailable: true }, (lock) => {
      if (!lock) throw new DriveOperationInProgressError(url);
      return acquire(index + 1);
    });
  };
  try {
    return await acquire(0);
  } finally {
    for (const url of requested) active.delete(url);
    finished();
  }
}

/**
 * Once the item at `url` is no longer being made there, on its own or in a folder. A listing shows it
 * while it is still empty, so whoever wants its contents waits.
 */
export async function whenMade(url: string, signal?: AbortSignal): Promise<void> {
  const making = () =>
    [...active].find(
      ([made, ready]) => ready && (made === url || (made.endsWith("/") && url.startsWith(made))),
    )?.[1];
  for (let ready = making(); ready; ready = making()) await until(ready, signal);
}

/** An item of these that is in use, first one that can't be waited for. */
function inUse(urls: readonly string[]) {
  const used = urls.filter((url) => active.has(url));
  const url = used.find((each) => !active.get(each)) ?? used[0];
  return url === undefined ? undefined : { url, ready: active.get(url) };
}

/** Wait, unless the person stops it meanwhile. */
export function until<T>(ready: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return ready;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    void ready.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
