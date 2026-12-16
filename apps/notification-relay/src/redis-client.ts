// AUTHORED-BY Claude Opus 5.5
import { isIP } from "node:net";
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
    // Node verifies the certificate against `host` either way; SNI may not carry an IP literal
    // (RFC 6066, Node DEP0123), so an IP host sends none.
    ...(url.protocol === "rediss:" ? { tls: isIP(host) ? {} : { servername: host } } : {}),
    // A command waits for at most one reconnection, then rejects; the store's own deadline
    // (RELAY_REDIS_COMMAND_TIMEOUT_MS) bounds it too, so an outage fails requests, never queues them.
    maxRetriesPerRequest: 1,
    // Commands in flight when the connection drops reject instead of being sent again on the
    // new connection: a resent commit could be applied twice over, and the store would then
    // rerun its callback on its own write (see RedisRelayStore). The request fails with 503.
    autoResendUnfulfilledCommands: false,
    // After a managed-Redis failover the socket can stay on the demoted replica, where every
    // write fails with READONLY and ioredis would not reconnect by itself. Reconnect (without
    // resending the failed command) so writes reach the new primary. Reads the message only.
    reconnectOnError: (error: Error) => error.message.startsWith("READONLY"),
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
      // The store sends upper-case command names (`HGETALL`, not `hgetall`). ioredis keys its
      // reply transformers by the lower-case name, so this keeps HGETALL's flat-array reply,
      // which the store requires; a lower-cased name would get an object and be refused.
      send: ([name, ...args]) => client.call(name as string, ...args),
      close: () => client.disconnect(),
    };
  };
}
