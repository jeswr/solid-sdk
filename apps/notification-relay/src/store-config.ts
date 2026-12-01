// AUTHORED-BY Claude Fable 5.2
import { MAX_COMMAND_TIMEOUT_MS, type RedisCommands, RedisRelayStore } from "./redis-store.js";

/** One open Redis connection. `close` must stop reconnecting and release the socket. */
export type RedisConnection = RedisCommands & { close(): void };
/**
 * Opens the connection for a validated `redis:`/`rediss:` URL. The relay bundles no Redis
 * client, so the embedding process supplies this (for ioredis:
 * `(url) => { const c = new Redis(url.href); return { send: ([n, ...a]) => c.call(n, ...a),
 * close: () => c.disconnect() }; }`). The store enforces its own per-command deadline
 * (`RELAY_REDIS_COMMAND_TIMEOUT_MS`), so a client without a command timeout cannot hold
 * requests open; a client timeout is still useful to release the socket.
 */
export type RedisConnector = (url: URL) => RedisConnection;

/**
 * Selects the shared store from the environment. Unset `RELAY_REDIS_URL` means the in-memory
 * store. Once it is set the relay uses Redis or refuses to start: a malformed value or a
 * missing client never downgrades to process memory, which would silently split replay
 * protection and push state between instances. Errors never include the URL (it may carry
 * a password). `RELAY_REDIS_COMMAND_TIMEOUT_MS` (whole milliseconds, 1 to 60000, default 5000)
 * sets the store's per-command deadline; a malformed value refuses startup before connecting.
 */
export function configuredStore(env: NodeJS.ProcessEnv, connect?: RedisConnector) {
  const value = env.RELAY_REDIS_URL;
  if (value === undefined) return undefined;
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {}
  if (!url || !["redis:", "rediss:"].includes(url.protocol) || !url.hostname)
    throw new Error("Invalid RELAY_REDIS_URL: expected redis://host or rediss://host");
  const timeout = env.RELAY_REDIS_COMMAND_TIMEOUT_MS;
  if (
    timeout !== undefined &&
    (!/^[1-9]\d{0,4}$/u.test(timeout) || Number(timeout) > MAX_COMMAND_TIMEOUT_MS)
  )
    throw new Error("Invalid RELAY_REDIS_COMMAND_TIMEOUT_MS: expected 1 to 60000");
  if (!connect)
    throw new Error("RELAY_REDIS_URL is set but no Redis client was supplied to the relay");
  let connection: RedisConnection;
  try {
    connection = connect(url);
  } catch {
    throw new Error("Redis client could not be created for RELAY_REDIS_URL");
  }
  return {
    store: new RedisRelayStore(
      connection,
      timeout === undefined ? {} : { commandTimeoutMs: Number(timeout) },
    ),
    close: () => connection.close(),
  };
}
