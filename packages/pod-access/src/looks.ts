// AUTHORED-BY Claude Opus 5.6

/** A place in a look: what the look has read, and the way out of it. */
export interface Joined<Reads> {
  readonly reads: Reads;
  leave(): void;
}

export interface Looks<Reads> {
  /**
   * Resolves once a look may begin that has read nothing before this call. `key` is what the
   * caller checks: two checks of the same thing never share a look.
   */
  join(key: string): Promise<Joined<Reads>>;
}

interface Round<Reads> {
  readonly reads: Reads;
  readonly keys: Set<string>;
  readonly begun: Promise<void>;
  begin(): void;
  /** Whether it may have read something, so that nobody new can rest on it. */
  closed: boolean;
}

/**
 * Lets checks that run side by side read what they have in common once, without any of them
 * resting on something read before it was asked. A check that arrives while a look is under way
 * waits for the next one, which begins, for everybody waiting, when that look is over. A check on
 * its own never waits. After `maxWaitMs` a check stops waiting and looks alone, so that one request
 * without an answer cannot hold up the others.
 */
export function createLooks<Reads>(newReads: () => Reads, maxWaitMs: number): Looks<Reads> {
  let current: Round<Reads> | undefined;
  let next: Round<Reads> | undefined;

  function round(): Round<Reads> {
    let begin!: () => void;
    const begun = new Promise<void>((resolve) => {
      begin = resolve;
    });
    return { reads: newReads(), keys: new Set(), begun, begin, closed: false };
  }

  function leave(from: Round<Reads>, key: string): void {
    if (!from.keys.delete(key) || from.keys.size || from !== current) return;
    current = next?.keys.size ? next : undefined;
    next = undefined;
    if (!current) return;
    current.closed = true;
    current.begin();
  }

  const joined = (to: Round<Reads>, key: string): Joined<Reads> => ({
    reads: to.reads,
    leave: () => leave(to, key),
  });
  const alone = (): Joined<Reads> => ({ reads: newReads(), leave: () => {} });

  return {
    async join(key) {
      if (!current) {
        const first = round();
        current = first;
        first.begin();
        // Checks started in the same step join it: it has not asked for anything yet.
        queueMicrotask(() => {
          first.closed = true;
        });
      }
      let to = current;
      if (to.closed) {
        next ??= round();
        to = next;
      }
      if (to.keys.has(key)) return alone();
      to.keys.add(key);
      if (to === current) return joined(to, key);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = await Promise.race([
        to.begun.then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), maxWaitMs);
        }),
      ]);
      clearTimeout(timer);
      if (waited) return joined(to, key);
      leave(to, key);
      return alone();
    },
  };
}

/** Every check looks for itself, whatever runs beside it. */
export function separateLooks<Reads>(newReads: () => Reads): Looks<Reads> {
  return { join: async () => ({ reads: newReads(), leave: () => {} }) };
}
