// AUTHORED-BY Claude Fable 5.2
import { expect, test, vi } from "vitest";
import { createFakeRedis } from "../test/fake-redis.js";
import { COMMIT_SCRIPT, RedisRelayStore } from "./redis-store.js";

const KEY = "relay:push-state";
const add = (id: string) => (state: { installations: Map<string, unknown> }) =>
  void state.installations.set(id, { installationId: id });

test("a replay reservation is exactly one SET NX PX, with the lifetime rounded up", async () => {
  const fake = createFakeRedis(() => 0);
  const store = new RedisRelayStore(fake.redis, { keyPrefix: "tenant:" });
  expect(await store.insertIfAbsent("dpop:jti", 300_000)).toBe(true);
  expect(await store.insertIfAbsent("dpop:jti", 0.2)).toBe(false);
  expect(await store.insertIfAbsent("short", 0.2)).toBe(true);
  expect(fake.log).toEqual([
    ["SET", "tenant:replay:dpop:jti", "1", "NX", "PX", "300000"],
    ["SET", "tenant:replay:dpop:jti", "1", "NX", "PX", "1"],
    ["SET", "tenant:replay:short", "1", "NX", "PX", "1"],
  ]);
});

test("a commit is one atomic read and one compare-and-set script; reads write nothing", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction(add("i1"));
  expect(await store.transaction((state) => state.installations.size)).toBe(1);
  await store.transaction(add("i2"));
  expect(fake.log.map((command) => command.slice(0, 6))).toEqual([
    ["HMGET", KEY, "version", "state"],
    ["EVAL", COMMIT_SCRIPT, "1", KEY, "0", "1"],
    ["HMGET", KEY, "version", "state"],
    ["HMGET", KEY, "version", "state"],
    ["EVAL", COMMIT_SCRIPT, "1", KEY, "1", "2"],
  ]);
  expect(fake.execute(["HMGET", KEY, "version"])).toEqual(["2"]);
});

test("a writer that loses the race reruns on the winner's snapshot", async () => {
  const fake = createFakeRedis();
  const a = new RedisRelayStore(fake.redis);
  const b = new RedisRelayStore(fake.redis);
  const runs = { a: 0, b: 0 };
  const claim = (store: RedisRelayStore, name: "a" | "b") =>
    store.transaction((state) => {
      runs[name]++;
      if (state.installations.size) return false;
      add(name)(state);
      return true;
    });
  expect(await Promise.all([claim(a, "a"), claim(b, "b")])).toEqual([true, false]);
  // Both read version 0; the loser's script was refused and its callback ran again.
  expect(fake.stats.conflicts).toBe(1);
  expect(runs).toEqual({ a: 1, b: 2 });
  expect(await a.transaction((state) => [...state.installations.keys()])).toEqual(["a"]);
});

test("one instance queues its own transactions instead of conflicting with itself", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await Promise.all(Array.from({ length: 10 }, (_, i) => store.transaction(add(`i${i}`))));
  expect(fake.stats.conflicts).toBe(0);
  expect(await store.transaction((state) => state.installations.size)).toBe(10);
});

test("gives up after the attempt limit while other writers keep winning", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis, { maxAttempts: 3 });
  fake.intercept((command) => (command[0] === "EVAL" ? 0 : undefined));
  let runs = 0;
  await expect(
    store.transaction((state) => {
      runs++;
      add("i1")(state);
    }),
  ).rejects.toThrow("contention");
  expect(runs).toBe(3);
  fake.intercept(undefined);
  expect(await store.transaction((state) => state.installations.size)).toBe(0);
  for (const maxAttempts of [0, -1, 1.5])
    expect(() => new RedisRelayStore(fake.redis, { maxAttempts })).toThrow("attempt limit");
});

test("fails closed when Redis is unavailable, then recovers without stale state", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  fake.intercept(() => new Error("connection lost"));
  await expect(store.insertIfAbsent("proof", 1_000)).rejects.toThrow("connection lost");
  await expect(store.transaction(add("i1"))).rejects.toThrow("connection lost");
  await expect(store.ping()).rejects.toThrow("connection lost");
  // The read succeeds but the commit is lost: the caller is told, and nothing was stored.
  fake.intercept((command) => (command[0] === "EVAL" ? new Error("timeout") : undefined));
  await expect(store.transaction(add("i1"))).rejects.toThrow("timeout");
  fake.intercept(undefined);
  await store.ping();
  expect(await store.insertIfAbsent("proof", 1_000)).toBe(true);
  expect(await store.transaction((state) => state.installations.size)).toBe(0);
});

test("a lost reply reports failure although Redis applied the write, and the retry is safe", async () => {
  const fake = createFakeRedis(() => 0);
  const store = new RedisRelayStore(fake.redis);
  // Redis runs the command; only its reply never reaches the store.
  const loseReply = (name: string) =>
    fake.intercept((command) => {
      if (command[0] !== name) return undefined;
      fake.execute(command);
      return new Error("reply lost");
    });
  let runs = 0;
  const admit = (state: { installations: Map<string, unknown> }) => {
    runs++;
    if (state.installations.has("i1")) return "exists";
    add("i1")(state);
    return "created";
  };
  loseReply("EVAL");
  await expect(store.transaction(admit)).rejects.toThrow("reply lost");
  fake.intercept(undefined);
  expect(fake.execute(["HMGET", KEY, "version"])).toEqual(["1"]);
  // The retry runs on the snapshot that already holds the write: one entry, no second commit.
  expect(await store.transaction(admit)).toBe("exists");
  expect(runs).toBe(2);
  expect(await store.transaction((state) => state.installations.size)).toBe(1);
  expect(fake.log.filter(([name]) => name === "EVAL")).toHaveLength(1);

  loseReply("SET");
  await expect(store.insertIfAbsent("proof", 1_000)).rejects.toThrow("reply lost");
  fake.intercept(undefined);
  // The reservation stands, so the same proof is refused: a lost reply never reopens a replay.
  expect(await store.insertIfAbsent("proof", 1_000)).toBe(false);
});

test("a command that never settles is rejected at the deadline and frees the queue", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const fake = createFakeRedis();
    const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
    for (const [options, deadline] of [
      [{}, 5_000],
      [{ commandTimeoutMs: 250 }, 250],
    ] as const) {
      const store = new RedisRelayStore(fake.redis, options);
      const hangs = [
        { queues: false, run: () => store.insertIfAbsent("proof", 1_000) },
        { queues: false, run: () => store.ping() },
        { queues: true, run: () => store.transaction((state) => state.installations.size) },
      ];
      for (const hang of hangs) {
        // Only the first command hangs; Redis answers everything after it.
        let stuck = true;
        fake.intercept(() => {
          if (!stuck) return undefined;
          stuck = false;
          return new Promise(() => {});
        });
        let outcome = "pending";
        const hung = hang.run().catch((error: Error) => {
          outcome = error.message;
        });
        let later: number | undefined;
        const queued = store
          .transaction((state) => state.installations.size)
          .then((size) => {
            later = size;
          });
        await turn();
        await turn();
        await vi.advanceTimersByTimeAsync(deadline - 1);
        expect(outcome).toBe("pending");
        // A transaction waits its turn behind a hung transaction, and only behind that.
        expect(later).toBe(hang.queues ? undefined : 0);
        await vi.advanceTimersByTimeAsync(1);
        await hung;
        expect(outcome).toBe("Redis command timed out");
        await queued;
        expect(later).toBe(0);
        fake.intercept(undefined);
      }
      // A settled command leaves no timer behind.
      expect(vi.getTimerCount()).toBe(0);
    }
    for (const commandTimeoutMs of [0, -1, 1.5, Number.NaN, 60_001])
      expect(() => new RedisRelayStore(fake.redis, { commandTimeoutMs })).toThrow(
        "Invalid Redis command timeout",
      );
    expect(() => new RedisRelayStore(fake.redis, { commandTimeoutMs: 60_000 })).not.toThrow();
  } finally {
    vi.useRealTimers();
  }
});

test("a client that throws instead of rejecting still fails the command and clears its timer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const store = new RedisRelayStore({
      send() {
        throw new Error("socket closed");
      },
    });
    await expect(store.ping()).rejects.toThrow("socket closed");
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("refuses replies it does not understand instead of guessing", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  for (const reply of ["QUEUED", 1, 0, []]) {
    fake.intercept(() => reply);
    await expect(store.insertIfAbsent("proof", 1_000)).rejects.toThrow("Unexpected Redis reply");
    await expect(store.ping()).rejects.toThrow("Unexpected Redis reply");
  }
  for (const reply of ["OK", null, [], ["1"], ["1", "{}", "extra"]]) {
    fake.intercept((command) => (command[0] === "HMGET" ? reply : undefined));
    await expect(store.transaction(add("i1"))).rejects.toThrow("Unexpected Redis reply");
  }
  for (const reply of ["OK", null, 2, "1"]) {
    fake.intercept((command) => (command[0] === "EVAL" ? reply : undefined));
    await expect(store.transaction(add("i1"))).rejects.toThrow("Unexpected Redis reply");
  }
});

test("refuses a snapshot it did not write", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  const valid = JSON.stringify({ v: 1, installations: [], registrations: [] });
  const snapshots: [version: unknown, state: unknown][] = [
    [null, valid],
    ["1", null],
    [undefined, undefined],
    ["1", JSON.stringify({ v: 1, installations: [["id", []]], registrations: [] })],
    [
      "1",
      JSON.stringify({
        v: 1,
        installations: [
          ["id", {}],
          ["id", {}],
        ],
        registrations: [],
      }),
    ],
    ["one", valid],
    ["-1", valid],
    ["1234567890123456", valid],
    [1, valid],
    ["1", 1],
    ["1", "{"],
    ["1", "null"],
    ["1", "7"],
    ["1", JSON.stringify({ v: 2, installations: [], registrations: [] })],
    ["1", JSON.stringify({ v: 1, registrations: [] })],
    ["1", JSON.stringify({ v: 1, installations: [], registrations: {} })],
    ["1", JSON.stringify({ v: 1, installations: [["id"]], registrations: [] })],
    ["1", JSON.stringify({ v: 1, installations: ["id"], registrations: [] })],
    ["1", JSON.stringify({ v: 1, installations: [[1, {}]], registrations: [] })],
    ["1", JSON.stringify({ v: 1, installations: [["id", "x"]], registrations: [] })],
    ["1", JSON.stringify({ v: 1, installations: [["id", null]], registrations: [] })],
  ];
  for (const reply of snapshots) {
    fake.intercept((command) => (command[0] === "HMGET" ? reply : undefined));
    let ran = false;
    await expect(
      store.transaction(() => {
        ran = true;
      }),
    ).rejects.toThrow("Corrupt relay state");
    expect(ran).toBe(false);
  }
  expect(fake.log.some(([name]) => name === "EVAL")).toBe(false);
});

test("the fake refuses anything but the store's own commands", () => {
  const fake = createFakeRedis();
  expect(() => fake.execute(["GET", "key"])).toThrow("unknown command");
  expect(() => fake.execute(["SET", "key", "1"])).toThrow("syntax");
  expect(() => fake.execute(["SET", "key", "1", "NX", "PX", "0"])).toThrow("syntax");
  expect(() => fake.execute(["EVAL", "return 1", "1", KEY, "0", "1", "{}"])).toThrow(
    "unknown script",
  );
  expect(fake.execute(["PING"])).toBe("PONG");
});
