// AUTHORED-BY Codex GPT-6
import { withBrowserLock } from "@/lib/browser-lock";
import { musicRoot } from "./library";

// From the first lookup to publication an importer can depend on an existing
// file without a visible RDF reference. Share one reservation within this page.
const using = new Map<
  string,
  {
    count: number;
    ready: Promise<void>;
    release: () => void;
    closed: Promise<unknown>;
  }
>();
const nameOf = (storage: string) => `music-media:${musicRoot(storage)}`;

export async function usingMusicFiles<T>(storage: string, work: () => Promise<T>) {
  const name = nameOf(storage);
  let use = using.get(name);
  if (!use) {
    const ready = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const hold = async () => {
      ready.resolve();
      await done.promise;
    };
    const lock = navigator.locks
      ? navigator.locks.request(name, { mode: "shared" }, hold)
      : withBrowserLock(name, hold);
    use = {
      count: 0,
      ready: ready.promise,
      release: done.resolve,
      closed: lock.catch(ready.reject),
    };
    using.set(name, use);
  }
  use.count++;
  try {
    await use.ready;
    return await work();
  } finally {
    if (--use.count === 0) {
      using.delete(name);
      use.release();
      await use.closed;
    }
  }
}

/** Never wait on an importer. It may itself be waiting for the Undo queue. */
export function removingMusicFiles<T>(
  storage: string,
  work: () => Promise<T>,
  busy: T,
): Promise<T> {
  const name = nameOf(storage);
  if (using.has(name)) return Promise.resolve(busy);
  if (!navigator.locks) return withBrowserLock(name, work);
  return navigator.locks.request(name, { ifAvailable: true }, async (lock) =>
    lock ? work() : busy,
  );
}
