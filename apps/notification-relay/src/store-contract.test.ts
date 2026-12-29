// AUTHORED-BY Claude Fable 5.2
import { createFakeRedis } from "../test/fake-redis.js";
import { relayStoreContract } from "../test/store-contract.js";
import { RedisRelayStore } from "./redis-store.js";
import { InMemoryRelayStore } from "./store.js";

relayStoreContract("InMemoryRelayStore (one object shared by both relays)", async () => {
  let now = 1_000;
  const store = new InMemoryRelayStore(() => now);
  return {
    stores: [store, store],
    ttl: 300_000,
    exactClock: true,
    advance(ms) {
      now += ms;
    },
  };
});

relayStoreContract("RedisRelayStore (two instances over one fake Redis)", async () => {
  let now = 1_000;
  const fake = createFakeRedis(() => now);
  return {
    stores: [new RedisRelayStore(fake.redis), new RedisRelayStore(fake.redis)],
    ttl: 300_000,
    exactClock: true,
    advance(ms) {
      now += ms;
    },
  };
});
