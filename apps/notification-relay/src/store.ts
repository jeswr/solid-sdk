// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2

import type { PushState } from "./push-state.js";

/** Shared relay state. Redis implementations must use SET NX PX, never get-then-set. */
export interface RelayStore {
  /** Atomically reserve a replay key until ttlMs has elapsed. Fail closed on store errors. */
  insertIfAbsent(key: string, ttlMs: number): Promise<boolean>;
  /**
   * Serializable, all-or-nothing push-state transaction. The callback is synchronous,
   * deterministic, has no I/O, and must not retain state references. Backends may rerun
   * it: Redis can WATCH a versioned snapshot and commit it with MULTI/EXEC, retrying
   * conflicts (or implement equivalent operations with Lua). Throws roll back.
   *
   * Use only the Map methods on the state maps, and do not clone them, pass them to
   * `structuredClone`, or call `Map.prototype` methods on them with `.call`: a backend may
   * hand the callback lazily loaded maps whose overridden methods load records on demand,
   * and reading a map's internal slots directly bypasses those loads (the Redis store's
   * `RecordMap`).
   */
  transaction<T>(operation: (state: PushState) => T): Promise<T>;
}

/** A replay-store failure (not a replay), surfaced so routes can answer 503 rather than 401. */
export class StoreUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super("Relay store unavailable", options);
    this.name = "StoreUnavailableError";
  }
}

/**
 * Wrap a store's replay reservation so its failures are distinguishable from verification
 * failures once they pass through a verifier that rejects on both (sst-qjfg).
 */
export function tagReplayFailures(store: RelayStore): Pick<RelayStore, "insertIfAbsent"> {
  return {
    async insertIfAbsent(key, ttlMs) {
      try {
        return await store.insertIfAbsent(key, ttlMs);
      } catch (cause) {
        throw new StoreUnavailableError({ cause });
      }
    },
  };
}

/**
 * Share one instance between local relays; independent processes need the shared backend
 * (`RedisRelayStore` in redis-store.ts). Both pass the contract in test/store-contract.ts.
 */
export class InMemoryRelayStore implements RelayStore {
  private state: PushState = { installations: new Map(), registrations: new Map() };

  async transaction<T>(operation: (state: PushState) => T): Promise<T> {
    const draft = structuredClone(this.state);
    // No await: all reads, checks and writes run in one critical section.
    const result = operation(draft);
    if (result instanceof Promise) throw new Error("Transactions must be synchronous");
    const detached = structuredClone(result);
    this.state = structuredClone(draft);
    return detached;
  }

  // One queue per lifetime: insertion order is then expiry order, so cleanup only ever
  // looks at the head of each queue and never scans unexpired reservations.
  private readonly queues = new Map<number, Map<string, number>>();
  private size = 0;

  constructor(
    private readonly now: () => number = Date.now,
    /** Fail closed when this many unexpired reservations are held. */
    private readonly capacity = 100_000,
  ) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new Error("Invalid replay capacity");
  }

  async insertIfAbsent(key: string, ttlMs: number): Promise<boolean> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("Invalid replay lifetime");
    const now = this.now();
    this.expire(now, 64);
    // No await between checking and inserting: concurrent callers have exactly one winner.
    for (const queue of this.queues.values()) {
      const expiry = queue.get(key);
      if (expiry === undefined) continue;
      if (expiry > now) return false;
      queue.delete(key);
      this.size--;
    }
    if (this.size >= this.capacity) this.expire(now, Number.POSITIVE_INFINITY);
    if (this.size >= this.capacity) throw new Error("Replay store full");
    let queue = this.queues.get(ttlMs);
    if (!queue) {
      queue = new Map();
      this.queues.set(ttlMs, queue);
    }
    queue.set(key, now + ttlMs);
    this.size++;
    return true;
  }

  /** Drops expired reservations from the queue heads, at most `budget` per queue. */
  private expire(now: number, budget: number): void {
    for (const [ttl, queue] of this.queues) {
      let removed = 0;
      for (const [key, expiry] of queue) {
        if (expiry > now || removed >= budget) break;
        queue.delete(key);
        removed++;
        this.size--;
      }
      if (queue.size === 0) this.queues.delete(ttl);
    }
  }
}
