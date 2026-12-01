// AUTHORED-BY Claude Fable 5.2

import type { PushState } from "./push-state.js";
import type { RelayStore } from "./store.js";

/**
 * The whole Redis surface this store needs: send one command, resolve with its reply.
 * Error replies and transport failures must reject. Bulk strings must arrive as strings and
 * integers as numbers. Any client adapts in one line (ioredis `call`, node-redis `sendCommand`).
 * Commands used: `SET key 1 NX PX ms`, `HMGET key version state`, `EVAL script 1 key ...`, `PING`.
 */
export interface RedisCommands {
  send(command: readonly string[]): Promise<unknown>;
}

/**
 * Compare-and-set of the push-state snapshot. Redis runs a script as one indivisible step, so
 * the version check and the write cannot be separated by another client's command.
 * KEYS[1] state hash; ARGV[1] version read; ARGV[2] next version; ARGV[3] next state.
 */
export const COMMIT_SCRIPT = `if (redis.call('HGET', KEYS[1], 'version') or '0') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'version', ARGV[2], 'state', ARGV[3])
return 1`;

const EMPTY = JSON.stringify({ v: 1, installations: [], registrations: [] });

function encode(state: PushState): string {
  return JSON.stringify({
    v: 1,
    installations: [...state.installations],
    registrations: [...state.registrations],
  });
}

function entries(value: unknown): [string, never][] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "object" &&
        entry[1] !== null,
    )
  )
    throw new Error("Corrupt relay state");
  return value;
}

/** A snapshot this code did not write is refused: the relay never guesses at trust state. */
function decode(raw: string): PushState {
  let parsed: { v?: unknown; installations?: unknown; registrations?: unknown } | null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Corrupt relay state");
  }
  if (typeof parsed !== "object" || parsed === null || parsed.v !== 1)
    throw new Error("Corrupt relay state");
  return {
    installations: new Map(entries(parsed.installations)),
    registrations: new Map(entries(parsed.registrations)),
  };
}

/**
 * Shared relay state in Redis, for more than one relay process.
 *
 * - Replay reservations are one `SET NX PX` each: Redis picks the single winner and expires it.
 * - Push state is one versioned JSON snapshot. A transaction reads version and snapshot in one
 *   `HMGET`, runs the callback on a private copy and commits with {@link COMMIT_SCRIPT}; a
 *   lost race reruns the callback on the newer snapshot. An unchanged snapshot is not written,
 *   since the single atomic read is already a consistent view.
 *
 * Push state must be JSON data (it is: strings, numbers, booleans, arrays, plain objects).
 * Every failure rejects; nothing falls back to process memory. Expiry follows the Redis
 * server clock. Run Redis with `maxmemory-policy noeviction`: evicting a reservation would
 * reopen its replay window, and evicting the snapshot would drop every registration.
 */
export class RedisRelayStore implements RelayStore {
  private readonly prefix: string;
  private readonly maxAttempts: number;
  // Transactions of one process queue here, so only other processes can cause a retry.
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly redis: RedisCommands,
    options: { keyPrefix?: string; maxAttempts?: number } = {},
  ) {
    this.prefix = options.keyPrefix ?? "relay:";
    this.maxAttempts = options.maxAttempts ?? 32;
    if (!Number.isSafeInteger(this.maxAttempts) || this.maxAttempts <= 0)
      throw new Error("Invalid transaction attempt limit");
  }

  async insertIfAbsent(key: string, ttlMs: number): Promise<boolean> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("Invalid replay lifetime");
    // Rounded up: a reservation may outlive its window, never end inside it.
    const reply = await this.redis.send([
      "SET",
      `${this.prefix}replay:${key}`,
      "1",
      "NX",
      "PX",
      String(Math.ceil(ttlMs)),
    ]);
    if (reply === "OK") return true;
    if (reply === null) return false;
    throw new Error("Unexpected Redis reply");
  }

  transaction<T>(operation: (state: PushState) => T): Promise<T> {
    const run = this.tail.then(() => this.attempt(operation));
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Resolves only when Redis answers; a startup check for deployments. */
  async ping(): Promise<void> {
    if ((await this.redis.send(["PING"])) !== "PONG") throw new Error("Unexpected Redis reply");
  }

  private async attempt<T>(operation: (state: PushState) => T): Promise<T> {
    const key = `${this.prefix}push-state`;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      const reply = await this.redis.send(["HMGET", key, "version", "state"]);
      if (!Array.isArray(reply) || reply.length !== 2) throw new Error("Unexpected Redis reply");
      const version: unknown = reply[0] ?? "0";
      const raw: unknown = reply[1] ?? EMPTY;
      if (typeof version !== "string" || !/^\d{1,15}$/u.test(version) || typeof raw !== "string")
        throw new Error("Corrupt relay state");
      const draft = decode(raw);
      const result = operation(draft);
      if (result instanceof Promise) throw new Error("Transactions must be synchronous");
      // Detach now: the callback may hand back parts of a draft that is about to be discarded.
      const detached = structuredClone(result);
      const next = encode(draft);
      if (next === raw) return detached;
      const committed = await this.redis.send([
        "EVAL",
        COMMIT_SCRIPT,
        "1",
        key,
        version,
        String(Number(version) + 1),
        next,
      ]);
      if (committed === 1) return detached;
      if (committed !== 0) throw new Error("Unexpected Redis reply");
    }
    throw new Error("Relay state contention");
  }
}
