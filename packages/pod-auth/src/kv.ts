// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type { KvStore, RefreshTokenStore } from "./types.js";

/** Namespace without clear(): a caller's store can contain unrelated application data. */
export function scopedStore<T extends {}>(store: KvStore, prefix: string): KvStore<T> {
  return {
    getItem: async (key) => (await store.getItem(JSON.stringify([prefix, key]))) as T | null,
    setItem: async (key, value) => await store.setItem(JSON.stringify([prefix, key]), value),
    removeItem: async (key) => await store.removeItem(JSON.stringify([prefix, key])),
  };
}

async function protect<R>(operation: () => Promise<R>): Promise<R> {
  try {
    return await operation();
  } catch (cause) {
    throw new StorageFailure(cause);
  }
}

/** Classify failures at either storage seam before restore handles protocol failures. */
export function protectStore<T extends {}>(store: KvStore<T>): KvStore<T> {
  return {
    getItem: async (key) => await protect(() => store.getItem(key)),
    setItem: async (key, value) => await protect(() => store.setItem(key, value)),
    removeItem: async (key) => await protect(() => store.removeItem(key)),
  };
}

/** The same classification for an injected refresh-token store (MOB-P4 S12). */
export function protectTokens(store: RefreshTokenStore): RefreshTokenStore {
  return {
    get: async (grant, options) => {
      try {
        return await (options === undefined ? store.get(grant) : store.get(grant, options));
      } catch (cause) {
        throw store.refused?.(cause) === true
          ? new UnlockRefusedError(cause)
          : new StorageFailure(cause);
      }
    },
    set: async (grant, token) => await protect(() => store.set(grant, token)),
    delete: async (grant) => await protect(() => store.delete(grant)),
  };
}

/** Distinguish storage faults from network/protocol failures without exposing their values. */
export class StorageFailure extends Error {
  constructor(cause: unknown) {
    super("Session storage failed", { cause });
  }
}

/** The person declined to unlock the refresh-token store. Nothing was changed; they can try again. */
export class UnlockRefusedError extends StorageFailure {
  constructor(cause: unknown) {
    super(cause);
    this.name = "UnlockRefusedError";
  }
}
