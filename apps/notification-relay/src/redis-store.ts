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

/** Default deadline for one Redis command. */
export const DEFAULT_COMMAND_TIMEOUT_MS = 5_000;
/** Longest accepted deadline; anything above would hold requests longer than any client waits. */
export const MAX_COMMAND_TIMEOUT_MS = 60_000;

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
        entry[1] !== null &&
        !Array.isArray(entry[1]),
    )
  )
    throw new Error("Corrupt relay state");
  if (new Set(value.map(([id]) => id)).size !== value.length)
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
 * Every failure rejects; nothing falls back to process memory.
 *
 * Every command has its own deadline (`commandTimeoutMs`, default 5 s). A command that has
 * not settled by then rejects, so one hung connection cannot hold this process's transaction
 * queue; a late reply is ignored.
 *
 * A rejection does not prove that nothing was written. When the reply to `SET` or to the
 * commit script is lost (timeout, dropped connection), Redis may already have applied it.
 * The store does not guess: it reports failure, and the caller's retry must be safe.
 * - A lost `SET NX` reply leaves the key reserved, so the retry of the same proof is refused
 *   as a replay. That fails closed; the client signs a fresh proof.
 * - A lost commit reply leaves the new snapshot in place. A retried transaction reads it and
 *   runs the callback on it, so callbacks must give a correct answer on a state that already
 *   holds their own write (every relay callback checks current state and does).
 *
 * Expiry follows the Redis
 * server clock. Run Redis with `maxmemory-policy noeviction`: evicting a reservation would
 * reopen its replay window, and evicting the snapshot would drop every registration.
 */
export class RedisRelayStore implements RelayStore {
  private readonly prefix: string;
  private readonly maxAttempts: number;
  private readonly commandTimeoutMs: number;
  // Transactions of one process queue here, so only other processes can cause a retry.
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly redis: RedisCommands,
    options: { keyPrefix?: string; maxAttempts?: number; commandTimeoutMs?: number } = {},
  ) {
    this.prefix = options.keyPrefix ?? "relay:";
    this.maxAttempts = options.maxAttempts ?? 32;
    if (!Number.isSafeInteger(this.maxAttempts) || this.maxAttempts <= 0)
      throw new Error("Invalid transaction attempt limit");
    this.commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    if (
      !Number.isSafeInteger(this.commandTimeoutMs) ||
      this.commandTimeoutMs <= 0 ||
      this.commandTimeoutMs > MAX_COMMAND_TIMEOUT_MS
    )
      throw new Error("Invalid Redis command timeout");
  }

  /**
   * One command with a deadline. On timeout the caller is rejected and the command's eventual
   * outcome is unknown (see the class comment); the client's own reply, if any, is dropped.
   */
  private async send(command: readonly string[]): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis command timed out")), this.commandTimeoutMs);
    });
    try {
      return await Promise.race([this.redis.send(command), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  async insertIfAbsent(key: string, ttlMs: number): Promise<boolean> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("Invalid replay lifetime");
    // Rounded up: a reservation may outlive its window, never end inside it.
    const reply = await this.send([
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
    if ((await this.send(["PING"])) !== "PONG") throw new Error("Unexpected Redis reply");
  }

  private async attempt<T>(operation: (state: PushState) => T): Promise<T> {
    const key = `${this.prefix}push-state`;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      const reply = await this.send(["HMGET", key, "version", "state"]);
      if (!Array.isArray(reply) || reply.length !== 2) throw new Error("Unexpected Redis reply");
      // Only a wholly absent hash is a new store. A partial read cannot seed a commit.
      const empty = reply[0] === null && reply[1] === null;
      const version: unknown = empty ? "0" : reply[0];
      const raw: unknown = empty ? EMPTY : reply[1];
      if (typeof version !== "string" || !/^\d{1,15}$/u.test(version) || typeof raw !== "string")
        throw new Error("Corrupt relay state");
      const draft = decode(raw);
      const result = operation(draft);
      if (result instanceof Promise) throw new Error("Transactions must be synchronous");
      // Detach now: the callback may hand back parts of a draft that is about to be discarded.
      const detached = structuredClone(result);
      const next = encode(draft);
      if (next === raw) return detached;
      const committed = await this.send([
        "EVAL",
        COMMIT_SCRIPT,
        "1",
        key,
        version,
        String(Number(version) + 1),
        next,
      ]);
      // If this EVAL rejects (lost reply, timeout) the write may still have been applied.
      if (committed === 1) return detached;
      if (committed !== 0) throw new Error("Unexpected Redis reply");
    }
    throw new Error("Relay state contention");
  }
}
