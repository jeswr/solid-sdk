// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5

import type { PushState } from "./push-state.js";
import type { RelayStore } from "./store.js";

/**
 * The whole Redis surface this store needs: send one command, resolve with its reply.
 * Error replies and transport failures must reject. Bulk strings must arrive as strings and
 * integers as numbers. Any client adapts in one line (ioredis `call`, node-redis `sendCommand`).
 * Commands used: `SET key 1 NX PX ms`, `HMGET`, `HGETALL`, `EVAL script 3 ...`, `PING`.
 */
export interface RedisCommands {
  send(command: readonly string[]): Promise<unknown>;
}

/**
 * Validates and commits one push-state transaction. Redis runs a script as one indivisible
 * step, so the checks and the writes cannot be separated by another client's command.
 * KEYS[1] installations hash; KEYS[2] registrations hash; KEYS[3] collection versions hash.
 * ARGV[1], ARGV[2]: the version of collection 1 or 2 when it was read whole, '' otherwise.
 * ARGV[3]: the number of record checks, then four arguments each: collection, id, '1' and the
 * value read, or '0' and '' when it was read as absent. Then the number of writes, four
 * arguments each: collection, id, '1' and the new value, or '0' and '' to delete. Every write
 * bumps its collection's version, so a whole-collection read conflicts with any change to it.
 */
export const COMMIT_SCRIPT = `for c = 1, 2 do
  if ARGV[c] ~= '' and (redis.call('HGET', KEYS[3], tostring(c)) or '0') ~= ARGV[c] then return 0 end
end
local at = 4
for _ = 1, tonumber(ARGV[3]) do
  local held = redis.call('HGET', KEYS[tonumber(ARGV[at])], ARGV[at + 1])
  if ARGV[at + 2] == '1' then
    if held ~= ARGV[at + 3] then return 0 end
  elseif held then return 0 end
  at = at + 4
end
local writes = tonumber(ARGV[at])
at = at + 1
for _ = 1, writes do
  local c = tonumber(ARGV[at])
  if ARGV[at + 2] == '1' then redis.call('HSET', KEYS[c], ARGV[at + 1], ARGV[at + 3])
  else redis.call('HDEL', KEYS[c], ARGV[at + 1]) end
  redis.call('HINCRBY', KEYS[3], tostring(c), 1)
  at = at + 4
end
return 1`;

/** Default deadline for one Redis command. */
export const DEFAULT_COMMAND_TIMEOUT_MS = 5_000;
/** Longest accepted deadline; anything above would hold requests longer than any client waits. */
export const MAX_COMMAND_TIMEOUT_MS = 60_000;

/** A callback that reads point records one by one is switched to a whole read past this. */
const POINT_READ_LIMIT = 64;
/** Rounds of loading per attempt before everything is read whole. */
const LOAD_ROUNDS = 8;

/** What one attempt holds of a collection: raw records by id (null: read as absent). */
interface Loaded {
  /** Version read before the whole collection; undefined while only point reads were made. */
  version?: string;
  records: Map<string, string | null>;
}
/** What a callback reached for and was not loaded yet. */
interface Wanted {
  whole: boolean;
  ids: Set<string>;
}

/** Signals an unloaded read; never escapes the store even if a callback catches it. */
class NotLoaded extends Error {}

function decodeRecord(raw: string): object {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Corrupt relay state");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error("Corrupt relay state");
  return parsed;
}

function encodeRecord(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Relay state records must be objects");
  return JSON.stringify(value);
}

/**
 * A push-state map over the records one attempt loaded. A key operation on an id that was not
 * loaded, or any whole-map operation (size, iteration, clear) before the whole collection was
 * loaded, records what is wanted and throws; the store loads it and reruns the callback.
 */
class RecordMap extends Map<string, object> {
  /** Set once the callback has returned: a retained map then acts as a detached plain map. */
  released = false;
  constructor(
    readonly loaded: Loaded,
    private readonly wanted: Wanted,
  ) {
    super();
    for (const [id, raw] of loaded.records)
      if (raw !== null) Map.prototype.set.call(this, id, decodeRecord(raw));
  }
  get whole() {
    return this.loaded.version !== undefined;
  }
  private need(id: string) {
    if (this.released || this.whole || this.loaded.records.has(id)) return;
    this.wanted.ids.add(id);
    throw new NotLoaded();
  }
  private needWhole() {
    if (this.released || this.whole) return;
    this.wanted.whole = true;
    throw new NotLoaded();
  }
  override get(id: string) {
    this.need(id);
    return super.get(id);
  }
  override has(id: string) {
    this.need(id);
    return super.has(id);
  }
  override set(id: string, value: object) {
    this.need(id);
    return super.set(id, value);
  }
  override delete(id: string) {
    this.need(id);
    return super.delete(id);
  }
  override clear() {
    this.needWhole();
    super.clear();
  }
  override get size() {
    this.needWhole();
    return super.size;
  }
  override forEach(callback: (value: object, key: string, map: Map<string, object>) => void) {
    this.needWhole();
    super.forEach(callback);
  }
  override entries() {
    this.needWhole();
    return super.entries();
  }
  override keys() {
    this.needWhole();
    return super.keys();
  }
  override values() {
    this.needWhole();
    return super.values();
  }
  override [Symbol.iterator]() {
    return this.entries();
  }
  /** The ids whose final value may differ from what was read. */
  touched(): Set<string> {
    const ids = new Set(this.loaded.records.keys());
    if (this.whole) for (const id of super.keys()) ids.add(id);
    return ids;
  }
  /** The final value of an id, without counting as a read. */
  final(id: string): object | undefined {
    return super.get(id);
  }
}

/** Collects the maps a callback's result still holds that were not loaded whole. */
function partialMaps(value: unknown, found: Set<RecordMap>, seen = new Set<unknown>()): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  if (value instanceof RecordMap) {
    if (!value.whole) found.add(value);
  } else if (!(value instanceof Map))
    for (const item of Object.values(value)) partialMaps(item, found, seen);
}

/**
 * Shared relay state in Redis, for more than one relay process.
 *
 * - Replay reservations are one `SET NX PX` each: Redis picks the single winner and expires it.
 * - Push state is sharded: one hash of installations and one of registrations, a JSON record
 *   per id, plus a version per collection. A transaction loads only what its callback touches:
 *   a `get`/`has`/`set`/`delete` loads that one record (`HMGET`); `size`, iteration or `clear`
 *   loads both collections whole (`HMGET` of the versions, then `HGETALL` of each). The callback runs on
 *   the loaded records and is rerun after each load, so a webhook that reads one registration
 *   and one installation moves two records, not the whole state.
 * - The commit ({@link COMMIT_SCRIPT}) checks that every record read is unchanged and that every
 *   collection read whole still has its version, then writes only the records that changed.
 *   A lost race reruns the callback on fresh reads. A transaction that writes nothing returns
 *   without a commit when everything it read came from one command (a consistent view), and is
 *   validated by the same script otherwise. An error thrown by the callback is treated the
 *   same way: it is reported only once its reads are validated (nothing is written), and a
 *   lost validation reruns the callback.
 *
 * Records must be JSON objects (they are). Every failure rejects; nothing falls back to process
 * memory. The keys share the hash tag `{push}`, so the script's keys sit in one cluster slot.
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
 * - A lost commit reply leaves the new records in place. A retried transaction reads them and
 *   runs the callback on them, so callbacks should give a correct answer on a state that
 *   already holds their own write. Most relay callbacks check current state and do; the
 *   installation PATCH does not (its rerun sees its own `tokenVersion` increment and answers
 *   401, leaving the installation deactivated until the device PATCHes again). The shipped
 *   connector sets ioredis `autoResendUnfulfilledCommands: false`, so a dropped connection
 *   rejects its pending commit (503) instead of resending it. The write may still have been
 *   applied, as with a timeout, but the store never reruns the callback on it within the
 *   same request.
 *
 * Expiry follows the Redis
 * server clock. Run Redis with `maxmemory-policy noeviction`: evicting a reservation would
 * reopen its replay window, and evicting a record would drop a registration or installation.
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

  /** The installations hash, the registrations hash and the versions hash, in script order. */
  private keys(): [string, string, string] {
    const base = `${this.prefix}{push}:`;
    return [`${base}installations`, `${base}registrations`, `${base}versions`];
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

  /** Loads what was wanted into `loaded`; returns the number of data commands sent. */
  private async load(loaded: [Loaded, Loaded], wanted: [Wanted, Wanted]): Promise<number> {
    const keys = this.keys();
    let commands = 0;
    for (const c of [0, 1] as const)
      if (loaded[c].records.size + wanted[c].ids.size > POINT_READ_LIMIT) wanted[c].whole = true;
    if ((wanted[0].whole || wanted[1].whole) && loaded[0].version === undefined) {
      // Every whole-state callback in the relay (the expiry pass) scans both collections, so a
      // whole read takes both. Versions first: a write before either HGETALL then fails the
      // commit's version check, never passes it. (A Lua script returning all of it at once
      // measured about 2.5 times slower and would block Redis for its whole duration.)
      const versions = await this.send(["HMGET", keys[2], "1", "2"]);
      if (!Array.isArray(versions) || versions.length !== 2)
        throw new Error("Unexpected Redis reply");
      for (const c of [0, 1] as const) {
        const version: unknown = versions[c] ?? "0";
        if (typeof version !== "string" || !/^\d{1,15}$/u.test(version))
          throw new Error("Corrupt relay state");
        const entries = await this.send(["HGETALL", keys[c]]);
        commands++;
        if (!Array.isArray(entries) || entries.length % 2 !== 0)
          throw new Error("Unexpected Redis reply");
        const records = new Map<string, string | null>();
        for (let i = 0; i < entries.length; i += 2) {
          const [id, raw] = [entries[i], entries[i + 1]];
          if (typeof id !== "string" || typeof raw !== "string")
            throw new Error("Unexpected Redis reply");
          records.set(id, raw);
        }
        loaded[c] = { version, records };
      }
    }
    for (const c of [0, 1] as const) {
      const into = loaded[c];
      const ids = [...wanted[c].ids];
      wanted[c].whole = false;
      wanted[c].ids.clear();
      if (into.version !== undefined || ids.length === 0) continue;
      const reply = await this.send(["HMGET", keys[c], ...ids]);
      commands++;
      if (
        !Array.isArray(reply) ||
        reply.length !== ids.length ||
        !reply.every((raw) => raw === null || typeof raw === "string")
      )
        throw new Error("Unexpected Redis reply");
      for (const [i, id] of ids.entries()) into.records.set(id, reply[i] as string | null);
    }
    return commands;
  }

  private async attempt<T>(operation: (state: PushState) => T): Promise<T> {
    // What earlier attempts reached for is loaded up front on a retry, saving reruns.
    const hint: [Wanted, Wanted] = [
      { whole: false, ids: new Set() },
      { whole: false, ids: new Set() },
    ];
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      const loaded: [Loaded, Loaded] = [{ records: new Map() }, { records: new Map() }];
      const wanted: [Wanted, Wanted] = [
        { whole: hint[0].whole, ids: new Set(hint[0].ids) },
        { whole: hint[1].whole, ids: new Set(hint[1].ids) },
      ];
      let commands = await this.load(loaded, wanted);
      for (let round = 0; ; round++) {
        const maps: [RecordMap, RecordMap] = [
          new RecordMap(loaded[0], wanted[0]),
          new RecordMap(loaded[1], wanted[1]),
        ];
        // Frozen: replacing a map would be silently lost, so it throws instead.
        const draft = Object.freeze({
          installations: maps[0],
          registrations: maps[1],
        }) as unknown as PushState;
        let outcome: { value: T } | { error: unknown };
        try {
          outcome = { value: operation(draft) };
        } catch (error) {
          outcome = { error };
        }
        for (const map of maps) map.released = true;
        if ("value" in outcome && outcome.value instanceof Promise)
          throw new Error("Transactions must be synchronous");
        if ("value" in outcome) {
          // A returned map must be complete: load whole any that is not.
          const partial = new Set<RecordMap>();
          partialMaps(outcome.value, partial);
          for (const c of [0, 1] as const) if (partial.has(maps[c])) wanted[c].whole = true;
        }
        const missing = wanted.some((want) => want.whole || want.ids.size > 0);
        if (missing) {
          for (const c of [0, 1] as const) {
            if (wanted[c].whole) hint[c].whole = true;
            for (const id of wanted[c].ids) hint[c].ids.add(id);
            // A callback that keeps reaching for new ids is given everything.
            if (round + 1 >= LOAD_ROUNDS && wanted[c].ids.size) wanted[c].whole = true;
          }
          commands += await this.load(loaded, wanted);
          continue;
        }
        if ("error" in outcome) {
          // An error is the callback's answer about what it read, so it is reported only from a
          // consistent view: reads spread over several commands are validated first (writes
          // skipped: the draft may hold partial mutations), and a lost validation reruns it.
          if (commands > 1 && !(await this.commit(maps, commands, true))) break;
          throw outcome.error;
        }
        // Detach now: the callback may hand back parts of a draft that is about to be discarded.
        const detached = structuredClone(outcome.value);
        const committed = await this.commit(maps, commands);
        if (committed) return detached;
        break;
      }
    }
    throw new Error("Relay state contention");
  }

  /**
   * Writes what changed, after checking what was read; false when another writer won. With
   * `readOnly`, only checks what was read and writes nothing.
   */
  private async commit(
    maps: [RecordMap, RecordMap],
    commands: number,
    readOnly = false,
  ): Promise<boolean> {
    const checks: string[] = [];
    const writes: string[] = [];
    let checked = 0;
    let written = 0;
    for (const c of [0, 1] as const) {
      const map = maps[c];
      for (const id of map.touched()) {
        const value = map.final(id);
        const next = value === undefined ? null : encodeRecord(value);
        const read = map.loaded.records.get(id) ?? null;
        if (!map.whole) {
          checks.push(String(c + 1), id, read === null ? "0" : "1", read ?? "");
          checked++;
        }
        if (!readOnly && next !== read) {
          writes.push(String(c + 1), id, next === null ? "0" : "1", next ?? "");
          written++;
        }
      }
    }
    // One command's reply is a consistent view: a read-only transaction needs no commit.
    if (written === 0 && commands <= 1) return true;
    const reply = await this.send([
      "EVAL",
      COMMIT_SCRIPT,
      "3",
      ...this.keys(),
      maps[0].loaded.version ?? "",
      maps[1].loaded.version ?? "",
      String(checked),
      ...checks,
      String(written),
      ...writes,
    ]);
    // If this EVAL rejects (lost reply, timeout) the write may still have been applied.
    if (reply === 1) return true;
    if (reply === 0) return false;
    throw new Error("Unexpected Redis reply");
  }
}
