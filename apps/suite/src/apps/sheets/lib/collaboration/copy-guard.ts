// AUTHORED-BY GPT-6.3 Astra
/**
 * Multiple editors may share a database, including during a remount in one tab.
 * Cleanup at sign-out or when moving to the bin needs that database to itself.
 */
type Use = { readers: Map<symbol, (() => void) | undefined>; granted: Promise<() => void> };
const opened = new Map<string, Use>();
const clearing = new Map<string, Promise<boolean>>();
const releasing = new Map<string, Promise<void>>();

async function share(name: string) {
  const locks = globalThis.navigator?.locks;
  if (!locks) return () => {};
  return new Promise<() => void>((ready, failed) => {
    const held = locks.request(
      name,
      { mode: "shared" },
      () =>
        new Promise<void>((release) =>
          ready(() => {
            releasing.set(name, held);
            release();
          }),
        ),
    );
    void held.catch(failed).then(() => {
      if (releasing.get(name) === held) releasing.delete(name);
    });
  });
}

/** Acquire before even preparing the instance, so cleanup never races an archive. */
export async function holdCopy(name: string, closeIfSaved?: () => boolean) {
  while (clearing.has(name)) await clearing.get(name)?.catch(() => false);
  const use = opened.get(name) ?? {
    readers: new Map<symbol, (() => void) | undefined>(),
    granted: share(name),
  };
  const owner = Symbol();
  use.readers.set(owner, undefined);
  opened.set(name, use);
  try {
    const release = await use.granted;
    const done = () => {
      if (use.readers.delete(owner) && !use.readers.size) {
        opened.delete(name);
        release();
      }
    };
    if (closeIfSaved)
      use.readers.set(owner, () => {
        if (closeIfSaved()) done();
      });
    return done;
  } catch (error) {
    if (opened.get(name) === use) opened.delete(name);
    throw error;
  }
}

export async function whenCopyClosed(
  name: string,
  remove: () => Promise<boolean>,
  closeSaved = false,
) {
  // “Clear saved copies” can let go of a clean local mirror without closing its grid.
  if (closeSaved) for (const close of opened.get(name)?.readers.values() ?? []) close?.();
  if (opened.has(name) || clearing.has(name)) return false;
  // The callback returning and the browser releasing its lock are separate steps.
  const result = Promise.resolve(releasing.get(name)).then(async () => {
    const locks = globalThis.navigator?.locks;
    if (!locks) return remove();
    return locks.request(name, { mode: "exclusive", ifAvailable: true }, (lock) =>
      lock ? remove() : false,
    );
  });
  clearing.set(name, result);
  try {
    return await result;
  } finally {
    clearing.delete(name);
  }
}
