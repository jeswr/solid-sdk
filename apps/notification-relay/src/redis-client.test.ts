// AUTHORED-BY Claude Opus 5.5
import { EventEmitter } from "node:events";
import type { RedisOptions } from "ioredis";
import { expect, test, vi } from "vitest";
import { ioredisConnector, redisOptions } from "./redis-client.js";

test("options are taken field by field from the URL; TLS only and always for rediss", () => {
  expect(redisOptions(new URL("rediss://user:p%40ss@redis.example:6380/2"))).toEqual({
    host: "redis.example",
    port: 6380,
    db: 2,
    username: "user",
    password: "p@ss",
    tls: { servername: "redis.example" },
    maxRetriesPerRequest: 1,
    autoResendUnfulfilledCommands: false,
    reconnectOnError: expect.any(Function),
    connectTimeout: 10_000,
    stringNumbers: false,
  });
  // IP literals get TLS with no SNI server name (RFC 6066); verification still uses the host.
  expect(redisOptions(new URL("rediss://10.0.0.5")).tls).toEqual({});
  expect(redisOptions(new URL("rediss://[::1]:6380")).tls).toEqual({});
  // Only a READONLY error (a failover left the socket on a replica) forces a reconnect.
  const { reconnectOnError } = redisOptions(new URL("redis://h"));
  expect(
    reconnectOnError?.(new Error("READONLY You can't write against a read only replica.")),
  ).toBe(true);
  expect(reconnectOnError?.(new Error("ERR unknown command"))).toBe(false);
  const plain = redisOptions(new URL("redis://[::1]"));
  expect(plain).toMatchObject({ host: "::1", port: 6379, db: 0 });
  expect(plain).not.toHaveProperty("tls");
  expect(plain).not.toHaveProperty("password");
  expect(redisOptions(new URL("redis://:only-password@h/")).password).toBe("only-password");
  expect(redisOptions(new URL("redis://:only-password@h/")).username).toBeUndefined();
  // Query parameters would become ioredis options; a database must be a number.
  for (const url of ["redis://h/?tls=false", "redis://h/#x", "redis://h/x", "redis://h/1/2"])
    expect(() => redisOptions(new URL(url))).toThrow("Unsupported RELAY_REDIS_URL");
});

test("the connector adapts call/disconnect and logs outages without secrets", async () => {
  const emitter = new EventEmitter();
  const call = vi.fn(async (..._args: unknown[]) => "PONG");
  const disconnect = vi.fn();
  let seen: RedisOptions | undefined;
  const log = vi.fn();
  const connect = ioredisConnector({
    log,
    create(options) {
      seen = options;
      return Object.assign(emitter, { call, disconnect }) as never;
    },
  });
  const connection = connect(new URL("rediss://:hunter2@redis.example"));
  expect(seen?.password).toBe("hunter2");
  expect(await connection.send(["PING"])).toBe("PONG");
  await connection.send(["SET", "k", "1", "NX", "PX", "5"]);
  expect(call).toHaveBeenLastCalledWith("SET", "k", "1", "NX", "PX", "5");

  emitter.emit("ready");
  expect(log).not.toHaveBeenCalled();
  emitter.emit(
    "error",
    Object.assign(new Error("connect to :hunter2@redis.example"), { code: "ECONNREFUSED" }),
  );
  emitter.emit("error", new Error("again"));
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]?.[0]).toBe(
    "Relay Redis connection error (ECONNREFUSED); requests that need the store fail until it recovers",
  );
  emitter.emit("ready");
  expect(log).toHaveBeenLastCalledWith("Relay Redis connection restored");
  // An unexpected code (or none) is not echoed.
  for (const error of [Object.assign(new Error("x"), { code: "hunter2 secret" }), null]) {
    emitter.emit("error", error);
    emitter.emit("ready");
  }
  for (const index of [2, 4])
    expect(log.mock.calls[index]?.[0]).toBe(
      "Relay Redis connection error; requests that need the store fail until it recovers",
    );
  expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
  connection.close();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

test("the default connector builds a real ioredis client and logs to stderr", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    // Port 1 on loopback refuses at once; the command fails closed instead of queueing.
    const connection = ioredisConnector()(new URL("redis://127.0.0.1:1"));
    await expect(connection.send(["PING"])).rejects.toThrow();
    connection.close();
    expect(errors.mock.calls[0]?.[0]).toMatch(/^Relay Redis connection error/u);
  } finally {
    errors.mockRestore();
  }
});
