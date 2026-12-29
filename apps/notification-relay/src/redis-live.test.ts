// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Runs the shared contract against a real redis-server when one is installed, so the commit
// script and SET NX PX are exercised by Redis itself and not only by the in-process fake.
import { Redis } from "ioredis";
import { describe, expect, test } from "vitest";
import { hasRedisServer, startRedis } from "../test/live-redis.js";
import { relayStoreContract } from "../test/store-contract.js";
import { ioredisConnector } from "./redis-client.js";
import { RedisRelayStore } from "./redis-store.js";
import type { RedisConnection } from "./store-config.js";

// With RELAY_REQUIRE_LIVE_REDIS=1 (`pnpm run test:redis-live`) a missing binary fails the run
// instead of silently skipping the live contract (sst-395s). The gate's relay-redis job
// runs that script separately from the optional live checks in test:unit.
test.runIf(process.env.RELAY_REQUIRE_LIVE_REDIS === "1")("redis-server is installed", () => {
  expect(hasRedisServer, "RELAY_REQUIRE_LIVE_REDIS=1 but no redis-server on PATH").toBe(true);
});

describe.skipIf(!hasRedisServer)("real redis-server", () => {
  relayStoreContract("RedisRelayStore (two connections to one redis-server)", async () => {
    const server = await startRedis();
    return {
      stores: [
        new RedisRelayStore(await server.connect()),
        new RedisRelayStore(await server.connect()),
      ],
      // Held keys live for a minute, so a stalled runner cannot expire them mid-test; expiry
      // is observed on a separate short key after a wait that is only ever a lower bound.
      ttl: 60_000,
      expiryTtl: 50,
      exactClock: false,
      advance: (ms) => new Promise((resolve) => setTimeout(resolve, ms + 250)),
      close: server.close,
    };
  });

  // The shipped connector (ioredis) against the same contract: reply types, nil and the script.
  relayStoreContract("RedisRelayStore over the shipped ioredis connector", async () => {
    const server = await startRedis();
    const connections: RedisConnection[] = [];
    const open = () => {
      const connection = ioredisConnector({
        // Same options as production, pointed at the test server's Unix socket.
        create: (options) =>
          new Redis({ ...options, host: undefined, port: undefined, path: server.path }),
      })(new URL("redis://localhost"));
      connections.push(connection);
      return new RedisRelayStore(connection);
    };
    return {
      stores: [open(), open()],
      ttl: 60_000,
      expiryTtl: 50,
      exactClock: false,
      advance: (ms) => new Promise((resolve) => setTimeout(resolve, ms + 250)),
      async close() {
        for (const connection of connections) connection.close();
        await server.close();
      },
    };
  });

  test("eight connections racing one claim and one counter agree on a single history", async () => {
    const server = await startRedis();
    try {
      const stores = await Promise.all(
        Array.from({ length: 8 }, async () => new RedisRelayStore(await server.connect())),
      );
      await stores[0]?.ping();
      const claims = await Promise.all(
        stores.flatMap((store) => [
          store.insertIfAbsent("jti", 60_000),
          store.insertIfAbsent("jti", 60_000),
        ]),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      const won = await Promise.all(
        stores.map((store, index) =>
          store.transaction((state) => {
            const first = !state.installations.has("claimed");
            if (first) state.installations.set("claimed", { owner: index } as never);
            const counter = (state.installations.get("counter") ?? { n: 0 }) as unknown as {
              n: number;
            };
            state.installations.set("counter", { n: counter.n + 1 } as never);
            return first;
          }),
        ),
      );
      expect(won.filter(Boolean)).toHaveLength(1);
      const state = await (stores[7] as RedisRelayStore).transaction((state) => state);
      expect(state.installations.get("claimed")).toEqual({ owner: won.indexOf(true) });
      expect(state.installations.get("counter")).toEqual({ n: 8 });
    } finally {
      await server.close();
    }
  });
});
