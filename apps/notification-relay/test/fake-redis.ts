// AUTHORED-BY Claude Fable 5.2
import { COMMIT_SCRIPT, type RedisCommands } from "../src/redis-store.js";

/**
 * In-process stand-in for one Redis server shared by several store instances.
 *
 * Like Redis, it runs each command to completion before the next one, and a caller only
 * learns the reply on a later turn of the event loop, so commands of concurrent callers
 * interleave between (never inside) commands. It implements exactly the commands the store
 * sends; `EVAL` accepts only the store's commit script and mirrors its Lua line for line.
 */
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
      case "HSET": {
        const hash = hashes.get(key) ?? new Map<string, string>();
        for (let i = 0; i < rest.length; i += 2) hash.set(rest[i] as string, rest[i + 1] as string);
        hashes.set(key, hash);
        return rest.length / 2;
      }
      case "EVAL": {
        const [keyCount, target, read, next, state] = rest;
        if (key !== COMMIT_SCRIPT || keyCount !== "1" || rest.length !== 5)
          throw new Error("ERR unknown script");
        // if (redis.call('HGET', KEYS[1], 'version') or '0') ~= ARGV[1] then return 0 end
        if ((hashes.get(target as string)?.get("version") ?? "0") !== read) {
          stats.conflicts++;
          return 0;
        }
        // redis.call('HSET', KEYS[1], 'version', ARGV[2], 'state', ARGV[3]); return 1
        execute(["HSET", target as string, "version", next as string, "state", state as string]);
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
      await new Promise<void>((resolve) => setImmediate(resolve));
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
