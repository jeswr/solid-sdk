// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { COMMIT_SCRIPT, type RedisCommands } from "../src/redis-store.js";

/**
 * In-process stand-in for one Redis server shared by several store instances.
 *
 * Like Redis, it runs each command to completion before the next one, and a caller only
 * learns the reply on a later turn of the event loop, so commands of concurrent callers
 * interleave between (never inside) commands. It implements exactly the commands the store
 * sends; `EVAL` accepts only the store's commit script and mirrors its Lua step for step.
 */
// Captured at load, so a test that fakes timers later cannot stall the fake server's replies.
const nextTurn = globalThis.setImmediate;

export function createFakeRedis(now: () => number = Date.now) {
  const strings = new Map<string, { value: string; expiresAt: number }>();
  const hashes = new Map<string, Map<string, string>>();
  const log: string[][] = [];
  const stats = { conflicts: 0 };
  let failure: ((command: readonly string[]) => unknown) | undefined;

  function execute(command: readonly string[]): unknown {
    const [name, key = "", ...rest] = command;
    switch (name) {
      case "PING":
        return "PONG";
      case "SET": {
        const [value, nx, px, ttl] = rest;
        if (rest.length !== 4 || nx !== "NX" || px !== "PX" || !/^[1-9]\d*$/u.test(ttl as string))
          throw new Error("ERR syntax error");
        const held = strings.get(key);
        if (held && held.expiresAt > now()) return null;
        strings.set(key, { value: value as string, expiresAt: now() + Number(ttl) });
        return "OK";
      }
      case "HMGET":
        return rest.map((field) => hashes.get(key)?.get(field) ?? null);
      case "HGET":
        if (rest.length !== 1) throw new Error("ERR wrong number of arguments");
        return hashes.get(key)?.get(rest[0] as string) ?? null;
      case "HGETALL":
        if (rest.length !== 0) throw new Error("ERR wrong number of arguments");
        return [...(hashes.get(key) ?? [])].flat();
      case "HSET": {
        const hash = hashes.get(key) ?? new Map<string, string>();
        for (let i = 0; i < rest.length; i += 2) hash.set(rest[i] as string, rest[i + 1] as string);
        hashes.set(key, hash);
        return rest.length / 2;
      }
      case "HDEL": {
        const hash = hashes.get(key);
        const removed = rest.filter((field) => hash?.delete(field)).length;
        if (hash?.size === 0) hashes.delete(key);
        return removed;
      }
      case "HINCRBY": {
        const [field, by] = rest as [string, string];
        const next = Number(hashes.get(key)?.get(field) ?? "0") + Number(by);
        execute(["HSET", key, field, String(next)]);
        return next;
      }
      case "EVAL": {
        if (key !== COMMIT_SCRIPT || rest[0] !== "3") throw new Error("ERR unknown script");
        const Keys = rest.slice(1, 4) as [string, string, string];
        const Argv = ["", ...rest.slice(4)] as string[]; // Lua arrays count from 1
        const hget = (target: string, field: string) => hashes.get(target)?.get(field) ?? false;
        const refuse = () => {
          stats.conflicts++;
          return 0;
        };
        // for c = 1, 2 do if ARGV[c] ~= '' and (HGET(KEYS[3], c) or '0') ~= ARGV[c] then return 0
        for (const c of [1, 2])
          if (Argv[c] !== "" && (hget(Keys[2], String(c)) || "0") !== Argv[c]) return refuse();
        let at = 4;
        for (let n = Number(Argv[3]); n > 0; n--) {
          const held = hget(Keys[Number(Argv[at]) - 1] as string, Argv[at + 1] as string);
          if (Argv[at + 2] === "1") {
            if (held !== Argv[at + 3]) return refuse();
          } else if (held !== false) return refuse();
          at += 4;
        }
        const writes = Number(Argv[at]);
        at += 1;
        for (let n = writes; n > 0; n--) {
          const c = Number(Argv[at]);
          const target = Keys[c - 1] as string;
          if (Argv[at + 2] === "1")
            execute(["HSET", target, Argv[at + 1] as string, Argv[at + 3] as string]);
          else execute(["HDEL", target, Argv[at + 1] as string]);
          execute(["HINCRBY", Keys[2], String(c), "1"]);
          at += 4;
        }
        return 1;
      }
      default:
        throw new Error("ERR unknown command");
    }
  }

  const redis: RedisCommands = {
    async send(command) {
      log.push([...command]);
      // The request is on the wire: other callers run before this one sees a reply.
      await new Promise<void>((resolve) => nextTurn(resolve));
      const forced = failure?.(command);
      if (forced !== undefined) {
        if (forced instanceof Error) throw forced;
        return forced;
      }
      return execute(command);
    },
  };
  return {
    redis,
    log,
    stats,
    /** Test setup: run a command directly, without the network turn. */
    execute,
    /** Return an Error to reject a command, another value to forge its reply, undefined to pass. */
    intercept(next: typeof failure) {
      failure = next;
    },
  };
}
