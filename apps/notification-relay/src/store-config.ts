// AUTHORED-BY Claude Fable 5.2
import { type RedisCommands, RedisRelayStore } from "./redis-store.js";

/** One open Redis connection. `close` must stop reconnecting and release the socket. */
export type RedisConnection = RedisCommands & { close(): void };
/**
 * Opens the connection for a validated `redis:`/`rediss:` URL. The relay bundles no Redis
 * client, so the embedding process supplies this (for ioredis:
 * `(url) => { const c = new Redis(url.href); return { send: ([n, ...a]) => c.call(n, ...a),
 * close: () => c.disconnect() }; }`). Give the client a command timeout so a stalled
 * connection rejects instead of holding requests open.
 */
export type RedisConnector = (url: URL) => RedisConnection;

/**
 * Selects the shared store from the environment. Unset `RELAY_REDIS_URL` means the in-memory
 * store. Once it is set the relay uses Redis or refuses to start: a malformed value or a
 * missing client never downgrades to process memory, which would silently split replay
 * protection and push state between instances. Errors never include the URL (it may carry
 * a password).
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
  if (!connect)
    throw new Error("RELAY_REDIS_URL is set but no Redis client was supplied to the relay");
  let connection: RedisConnection;
  try {
    connection = connect(url);
  } catch {
    throw new Error("Redis client could not be created for RELAY_REDIS_URL");
  }
  return { store: new RedisRelayStore(connection), close: () => connection.close() };
}
