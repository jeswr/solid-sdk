// AUTHORED-BY Claude Opus 5.5
import { Redis, type RedisOptions } from "ioredis";
import type { RedisConnection } from "./store-config.js";

type Client = Pick<Redis, "call" | "disconnect" | "on">;

/**
 * Connection options taken field by field from the validated URL. The URL is never handed to
 * ioredis whole: its query string would otherwise become client options (sentinels, TLS
 * switches), so a query is refused, and the database must be a plain number.
 */
export function redisOptions(url: URL): RedisOptions {
  if (url.search || url.hash) throw new Error("Unsupported RELAY_REDIS_URL options");
  const db = url.pathname === "" || url.pathname === "/" ? "0" : url.pathname.slice(1);
  if (!/^\d{1,5}$/u.test(db)) throw new Error("Unsupported RELAY_REDIS_URL database");
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  return {
    host,
    port: url.port ? Number(url.port) : 6379,
    db: Number(db),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    // rediss:// is TLS with the platform's CA store and hostname verification; never downgraded.
    ...(url.protocol === "rediss:" ? { tls: { servername: host } } : {}),
    // A command waits for at most one reconnection, then rejects; the store's own deadline
    // (RELAY_REDIS_COMMAND_TIMEOUT_MS) bounds it too, so an outage fails requests, never queues them.
    maxRetriesPerRequest: 1,
    connectTimeout: 10_000,
    // Bulk replies as strings, integers as numbers, nil as null: the RedisCommands contract.
    stringNumbers: false,
  };
}

/**
 * The relay's Redis connector (ioredis), used by both shipped entry points when
 * `RELAY_REDIS_URL` is set. Connection errors are logged once per outage with a fixed message
 * and the error code at most: never the URL, the password or the error text, which can carry
 * either. Every command failure still reaches the store as a rejection, so the relay fails
 * closed while ioredis reconnects in the background.
 */
export function ioredisConnector(
  options: { log?: (message: string) => void; create?: (options: RedisOptions) => Client } = {},
) {
  const log = options.log ?? ((message: string) => console.error(message));
  const create = options.create ?? ((redisOptions: RedisOptions) => new Redis(redisOptions));
  return (url: URL): RedisConnection => {
    const client = create(redisOptions(url));
    let reported = false;
    client.on("error", (error: unknown) => {
      if (reported) return;
      reported = true;
      const code = (error as { code?: unknown } | null)?.code;
      log(
        `Relay Redis connection error${typeof code === "string" && /^[A-Z_]{1,32}$/u.test(code) ? ` (${code})` : ""}; requests that need the store fail until it recovers`,
      );
    });
    client.on("ready", () => {
      if (reported) log("Relay Redis connection restored");
      reported = false;
    });
    return {
      send: ([name, ...args]) => client.call(name as string, ...args),
      close: () => client.disconnect(),
    };
  };
}
