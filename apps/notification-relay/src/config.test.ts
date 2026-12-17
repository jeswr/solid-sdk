// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2

import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { afterEach, expect, test, vi } from "vitest";
import { createFakeRedis } from "../test/fake-redis.js";
import { configuredRelay, productionRelay } from "./config.js";
import { createRelayOutboundFetch } from "./outbound.js";
import { InMemoryRelayStore } from "./store.js";

vi.mock("@jeswr/guarded-fetch/node", () => ({ createNodeGuardedFetch: vi.fn(() => vi.fn()) }));
afterEach(() => vi.unstubAllEnvs());
const env = {
  RELAY_PUBLIC_URL: "https://relay.example",
  RELAY_ID_TOKEN_AUDIENCE: "https://app.example/clientid",
  RELAY_TRUSTED_ISSUERS: JSON.stringify([
    { issuer: "https://issuer.example", jwksUri: "https://issuer.example/jwks" },
  ]),
};
test("requires deployment trust configuration", () => {
  for (const name of Object.keys(env))
    expect(() => configuredRelay({ ...env, [name]: "" })).toThrow("Configure");
  expect(() => configuredRelay({ ...env, RELAY_TRUSTED_ISSUERS: "invalid" })).toThrow();
});
test("uses DNS-pinned bounded fetch with three redirects and explicit browser origins", async () => {
  const relay = configuredRelay({
    ...env,
    RELAY_ALLOWED_ORIGINS: "https://app.example,https://other.example",
  });
  try {
    expect(createNodeGuardedFetch).toHaveBeenCalledWith({
      maxBytes: 262_144,
      timeoutMs: 5_000,
      maxRedirects: 3,
      allowLoopback: false,
    });
    expect(
      (
        await relay.handle(
          new Request("https://relay.example/register", {
            method: "OPTIONS",
            headers: { origin: "https://app.example" },
          }),
        )
      ).status,
    ).toBe(204);
  } finally {
    relay.close();
  }
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const fromEnvironment = configuredRelay();
  fromEnvironment.close();
});

test("composition accepts shared storage and an explicitly test-only loopback transport", () => {
  const outboundFetch = createRelayOutboundFetch({ allowLoopbackForTests: true });
  const relay = configuredRelay(
    {
      ...env,
      RELAY_PUBLIC_URL: "http://127.0.0.1:3000",
      RELAY_MOBILE_CLIENT_ID: "https://mobile.example/clientid.jsonld",
    },
    { outboundFetch, store: new InMemoryRelayStore() },
  );
  relay.close();
  expect(createNodeGuardedFetch).toHaveBeenCalledWith(
    expect.objectContaining({ allowLoopback: true }),
  );
});

test("production refuses non-production environments and every injected transport", () => {
  for (const NodeEnv of [undefined, "test", "development"])
    expect(() => productionRelay({ ...env, NODE_ENV: NodeEnv })).toThrow("Production relay");
  const production = { ...env, NODE_ENV: "production", RELAY_ALLOW_LOOPBACK_FOR_TESTS: "true" };
  for (const outboundFetch of [createRelayOutboundFetch({ allowLoopbackForTests: true }), vi.fn()])
    expect(() => productionRelay(production, { outboundFetch })).toThrow("own outbound transport");
  const relay = productionRelay(production);
  relay.close();
  expect(createNodeGuardedFetch).toHaveBeenLastCalledWith({
    maxBytes: 262_144,
    timeoutMs: 5_000,
    maxRedirects: 3,
    allowLoopback: false,
  });
  for (const [key, value] of Object.entries(production)) vi.stubEnv(key, value);
  const fromEnvironment = productionRelay();
  fromEnvironment.close();
});

test("RELAY_REDIS_URL selects the Redis store through the supplied client", async () => {
  const fake = createFakeRedis();
  const close = vi.fn();
  const connect = vi.fn((_url: URL) => ({ send: fake.redis.send, close }));
  const relay = configuredRelay(
    { ...env, RELAY_REDIS_URL: "rediss://user:secret@redis.example:6380/2" },
    { redis: connect },
  );
  expect(connect.mock.calls[0]?.[0].href).toBe("rediss://user:secret@redis.example:6380/2");
  await relay.checkStore();
  await relay.invalidatePush({ installationId: "missing", tokenVersion: 0 });
  // Startup check, then push state read from Redis rather than process memory.
  expect(fake.log.map(([name]) => name)).toEqual(["PING", "HMGET"]);
  fake.intercept(() => new Error("connection refused"));
  await expect(relay.checkStore()).rejects.toThrow("connection refused");
  expect(close).not.toHaveBeenCalled();
  relay.close();
  expect(close).toHaveBeenCalledTimes(1);

  const memory = configuredRelay(env, { redis: connect });
  await memory.checkStore();
  memory.close();
  expect(connect).toHaveBeenCalledTimes(1);
});

test("a set RELAY_REDIS_URL never falls back to the in-memory store", () => {
  const connect = vi.fn();
  for (const value of ["", "redis.example:6379", "https://redis.example", "redis://", "redis:x"]) {
    expect(() => configuredRelay({ ...env, RELAY_REDIS_URL: value }, { redis: connect })).toThrow(
      "Invalid RELAY_REDIS_URL: expected redis://host or rediss://host",
    );
  }
  expect(connect).not.toHaveBeenCalled();
  const url = "redis://:hunter2@redis.example";
  const production = { ...env, NODE_ENV: "production", RELAY_REDIS_URL: url };
  // Without a connector (the shipped entries pass ioredisConnector) both refuse the variable.
  for (const start of [() => configuredRelay(production), () => productionRelay(production)])
    expect(start).toThrow("RELAY_REDIS_URL is set but no Redis client was supplied to the relay");
  expect(() =>
    configuredRelay(production, { redis: connect, store: new InMemoryRelayStore() }),
  ).toThrow("not both");
  expect(connect).not.toHaveBeenCalled();
  let message = "";
  try {
    configuredRelay(production, {
      redis(target) {
        throw new Error(`cannot reach ${target.href}`);
      },
    });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toBe("Redis client could not be created for RELAY_REDIS_URL");
});

test("RELAY_REDIS_COMMAND_TIMEOUT_MS sets the store's own command deadline", async () => {
  const redis = { ...env, RELAY_REDIS_URL: "redis://redis.example" };
  const connect = vi.fn();
  for (const value of ["", "0", "-1", "1.5", "5s", "60001", "100000", " 5000"])
    expect(() =>
      configuredRelay({ ...redis, RELAY_REDIS_COMMAND_TIMEOUT_MS: value }, { redis: connect }),
    ).toThrow("Invalid RELAY_REDIS_COMMAND_TIMEOUT_MS: expected 1 to 60000");
  expect(connect).not.toHaveBeenCalled();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    for (const [value, deadline] of [
      [undefined, 5_000],
      ["60000", 60_000],
      ["40", 40],
    ] as const) {
      const relay = configuredRelay(
        { ...redis, ...(value === undefined ? {} : { RELAY_REDIS_COMMAND_TIMEOUT_MS: value }) },
        { redis: () => ({ send: () => new Promise(() => {}), close: vi.fn() }) },
      );
      let outcome = "pending";
      const check = relay.checkStore().catch((error: Error) => {
        outcome = error.message;
      });
      await vi.advanceTimersByTimeAsync(deadline - 1);
      expect(outcome).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      await check;
      expect(outcome).toBe("Redis command timed out");
      relay.close();
    }
  } finally {
    vi.useRealTimers();
  }
});

test("RELAY_REDIS_PREFIX separates deployments sharing one Redis database", async () => {
  const redis = { ...env, RELAY_REDIS_URL: "redis://redis.example" };
  const connect = vi.fn();
  for (const value of ["", "a b", "x".repeat(65), "relay{x}", "é"])
    expect(() =>
      configuredRelay({ ...redis, RELAY_REDIS_PREFIX: value }, { redis: connect }),
    ).toThrow("Invalid RELAY_REDIS_PREFIX");
  expect(connect).not.toHaveBeenCalled();
  const fake = createFakeRedis();
  const relay = configuredRelay(
    { ...redis, RELAY_REDIS_PREFIX: "staging:relay-1_" },
    { redis: () => ({ send: fake.redis.send, close: vi.fn() }) },
  );
  await relay.invalidatePush({ installationId: "missing", tokenVersion: 0 });
  expect(fake.log.at(-1)?.[1]).toMatch(/^staging:relay-1_/u);
  relay.close();
});

test("a relay that fails to start after connecting releases its Redis connection", () => {
  const close = vi.fn();
  expect(() =>
    configuredRelay(
      { ...env, RELAY_TRUSTED_ISSUERS: "invalid", RELAY_REDIS_URL: "redis://redis.example" },
      { redis: () => ({ send: vi.fn(), close }) },
    ),
  ).toThrow();
  expect(close).toHaveBeenCalledTimes(1);
});

test("the executable entry refuses startup outside production before opening a listener", async () => {
  vi.stubEnv("NODE_ENV", "test");
  await expect(import("./server.js")).rejects.toThrow("Production relay");
});
