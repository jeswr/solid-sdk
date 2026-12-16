// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { expect, test, vi } from "vitest";
import { createFakeRedis } from "../test/fake-redis.js";
import { COMMIT_SCRIPT, RedisRelayStore } from "./redis-store.js";

const INSTALLATIONS = "relay:{push}:installations";
const REGISTRATIONS = "relay:{push}:registrations";
const VERSIONS = "relay:{push}:versions";
const KEYS = [INSTALLATIONS, REGISTRATIONS, VERSIONS];
const WHOLE = [
  ["HMGET", VERSIONS, "1", "2"],
  ["HGETALL", INSTALLATIONS],
  ["HGETALL", REGISTRATIONS],
];
const isWholeRead = ([name, key]: string[]) => name === "HMGET" && key === VERSIONS;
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

test("a transaction reads only the records it touches and writes only what changed", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction(add("i1"));
  expect(await store.transaction((state) => state.installations.get("i1"))).toEqual({
    installationId: "i1",
  });
  await store.transaction(add("i2"));
  expect(fake.log).toEqual([
    ["HMGET", INSTALLATIONS, "i1"],
    [
      "EVAL",
      COMMIT_SCRIPT,
      "3",
      ...KEYS,
      "",
      "",
      "1",
      "1",
      "i1",
      "0",
      "",
      "1",
      "1",
      "i1",
      "1",
      '{"installationId":"i1"}',
    ],
    // A read-only transaction whose reads came from one command commits nothing.
    ["HMGET", INSTALLATIONS, "i1"],
    ["HMGET", INSTALLATIONS, "i2"],
    [
      "EVAL",
      COMMIT_SCRIPT,
      "3",
      ...KEYS,
      "",
      "",
      "1",
      "1",
      "i2",
      "0",
      "",
      "1",
      "1",
      "i2",
      "1",
      '{"installationId":"i2"}',
    ],
  ]);
  expect(fake.execute(["HGET", VERSIONS, "1"])).toBe("2");
  fake.log.length = 0;
  // A whole read loads both versions, then both collections. Spread over several commands, it is
  // validated by the script even when it writes nothing; a write commits against the versions.
  expect(await store.transaction((state) => state.installations.size)).toBe(2);
  await store.transaction((state) => {
    for (const [id, installation] of state.installations)
      if (id === "i2") state.installations.set(id, { ...installation, activated: true } as never);
  });
  expect(fake.log).toEqual([
    ...WHOLE,
    ["EVAL", COMMIT_SCRIPT, "3", ...KEYS, "2", "0", "0", "0"],
    ...WHOLE,
    [
      "EVAL",
      COMMIT_SCRIPT,
      "3",
      ...KEYS,
      "2",
      "0",
      "0",
      "1",
      "1",
      "i2",
      "1",
      '{"installationId":"i2","activated":true}',
    ],
  ]);
  // A deletion is an HDEL in the script; the registrations collection was never read.
  fake.log.length = 0;
  await store.transaction((state) => void state.installations.delete("i1"));
  expect(fake.log.at(-1)).toEqual([
    "EVAL",
    COMMIT_SCRIPT,
    "3",
    ...KEYS,
    "",
    "",
    "1",
    "1",
    "i1",
    "1",
    '{"installationId":"i1"}',
    "1",
    "1",
    "i1",
    "0",
    "",
  ]);
  expect(fake.execute(["HGETALL", INSTALLATIONS])).toEqual([
    "i2",
    '{"installationId":"i2","activated":true}',
  ]);
  expect(fake.execute(["HGET", VERSIONS, "1"])).toBe("4");
  expect(fake.execute(["HGET", VERSIONS, "2"])).toBeNull();
});

test("a read-only transaction that took several commands is validated, not trusted", async () => {
  const fake = createFakeRedis();
  const a = new RedisRelayStore(fake.redis);
  await a.transaction((state) => {
    state.installations.set("i1", { n: 1 } as never);
    state.registrations.set("r1", { installationId: "i1", n: 1 } as never);
  });
  // Another process rewrites both records just before this one reads i1: r1 was read old.
  let raced = false;
  fake.intercept((command) => {
    if (raced || command[0] !== "HMGET" || command[1] !== INSTALLATIONS) return undefined;
    raced = true;
    fake.execute(["HSET", INSTALLATIONS, "i1", JSON.stringify({ n: 2 })]);
    fake.execute(["HSET", REGISTRATIONS, "r1", JSON.stringify({ installationId: "i1", n: 2 })]);
    return undefined;
  });
  const seen = await a.transaction((state) => {
    const registration = state.registrations.get("r1") as unknown as { n: number };
    const installation = state.installations.get("i1") as unknown as { n: number };
    return [registration.n, installation.n];
  });
  // The mixed pair [1, 2] failed validation; the retry saw one state.
  expect(seen).toEqual([2, 2]);
  expect(fake.stats.conflicts).toBe(1);
});

test.each([
  "point",
  "whole",
] as const)("an error thrown on %s reads spread over several commands is validated before it is reported", async (mode) => {
  const fake = createFakeRedis();
  const a = new RedisRelayStore(fake.redis);
  await a.transaction((state) => {
    state.installations.set("i1", { n: 1 } as never);
    state.registrations.set("r1", { installationId: "i1", n: 1 } as never);
  });
  // Another process rewrites both records between this one's two reads.
  let raced = false;
  fake.intercept((command) => {
    const second =
      mode === "point"
        ? command[0] === "HMGET" && command[1] === INSTALLATIONS
        : command[0] === "HGETALL" && command[1] === REGISTRATIONS;
    if (raced || !second) return undefined;
    raced = true;
    fake.execute(["HSET", INSTALLATIONS, "i1", JSON.stringify({ n: 2 })]);
    fake.execute(["HSET", REGISTRATIONS, "r1", JSON.stringify({ installationId: "i1", n: 2 })]);
    fake.execute(["HINCRBY", VERSIONS, "1", "1"]);
    fake.execute(["HINCRBY", VERSIONS, "2", "1"]);
    return undefined;
  });
  const seen = await a.transaction((state) => {
    if (mode === "whole") void state.installations.size;
    const registration = state.registrations.get("r1") as unknown as { n: number };
    const installation = state.installations.get("i1") as unknown as { n: number };
    // A torn view would throw; the error must not be reported from it.
    if (registration.n !== installation.n) {
      state.installations.delete("i1");
      throw new Error(`torn ${registration.n}/${installation.n}`);
    }
    return [registration.n, installation.n];
  });
  expect(raced).toBe(true);
  expect(seen).toEqual([2, 2]);
  expect(fake.stats.conflicts).toBe(1);
  // The partial mutation of the torn run was not written.
  expect(fake.execute(["HGET", INSTALLATIONS, "i1"])).toBe(JSON.stringify({ n: 2 }));
});

test("an error thrown on a consistent view of several commands is reported after validation", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction((state) => {
    state.installations.set("i1", { n: 1 } as never);
    state.registrations.set("r1", { installationId: "i1", n: 1 } as never);
  });
  await expect(
    store.transaction((state) => {
      state.registrations.get("r1");
      state.installations.set("i1", { n: 9 } as never);
      throw new Error("refused");
    }),
  ).rejects.toThrow("refused");
  expect(fake.stats.conflicts).toBe(0);
  // Validation wrote nothing, although the callback had mutated its draft.
  expect(fake.execute(["HGET", INSTALLATIONS, "i1"])).toBe(JSON.stringify({ n: 1 }));
});

test("a callback that swallows the store's load signal is still rerun on loaded data", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction(add("i1"));
  const seen = await store.transaction((state) => {
    try {
      return state.installations.has("i1");
    } catch {
      return "swallowed";
    }
  });
  expect(seen).toBe(true);
  // An error thrown with data missing is not reported until the data is there.
  await expect(
    store.transaction((state) => {
      if (state.installations.has("i1")) throw new Error("present");
    }),
  ).rejects.toThrow("present");
});

test("point reads past the limit, and callbacks that keep reaching, are read whole", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction((state) => {
    for (let i = 0; i < 70; i++) state.installations.set(`i${i}`, { i } as never);
  });
  fake.log.length = 0;
  // One id per rerun: after eight rounds the collection is loaded whole.
  let count = 0;
  await store.transaction((state) => {
    count = 0;
    for (let i = 0; i < 70; i++) if (state.installations.has(`i${i}`)) count++;
  });
  expect(count).toBe(70);
  expect(fake.log.filter(([name, key]) => name === "HMGET" && key === INSTALLATIONS)).toHaveLength(
    7,
  );
  expect(fake.log.filter(isWholeRead)).toHaveLength(1);
  fake.log.length = 0;
  // Seventy ids wanted at once exceed the point-read limit.
  await store.transaction((state) => {
    const ids = Array.from({ length: 70 }, (_, i) => `i${i}`);
    const missing: string[] = [];
    for (const id of ids)
      try {
        state.installations.get(id);
      } catch {
        missing.push(id);
      }
    return missing.length;
  });
  expect(fake.log.slice(0, 3)).toEqual(WHOLE);
});

test("returned maps are complete; records must be objects", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  await store.transaction(add("i1"));
  await store.transaction(add("i2"));
  const returned = await store.transaction((state) => {
    state.installations.get("i1");
    return { nested: [state.installations] };
  });
  expect([...(returned.nested[0] as Map<string, unknown>).keys()].sort()).toEqual(["i1", "i2"]);
  const cyclic = await store.transaction((state) => {
    const value: { self?: unknown; registrations: unknown } = {
      registrations: state.registrations,
    };
    value.self = value;
    return value;
  });
  expect(cyclic.registrations).toEqual(new Map());
  expect(await store.transaction(() => new Map([["a", 1]]))).toEqual(new Map([["a", 1]]));
  for (const value of [null, "x", [], 1])
    await expect(
      store.transaction((state) => void state.installations.set("i3", value as never)),
    ).rejects.toThrow("Relay state records must be objects");
  await store.transaction((state) => {
    state.installations.clear();
    let visited = 0;
    state.registrations.forEach(() => {
      visited++;
    });
    return visited;
  });
  expect(fake.execute(["HGETALL", INSTALLATIONS])).toEqual([]);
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
  // Both read version 0; the loser's script was refused and its callback ran again. Each first
  // run stops at the unloaded collection; the loser's retry loads it up front.
  expect(fake.stats.conflicts).toBe(1);
  expect(runs).toEqual({ a: 2, b: 3 });
  expect(await a.transaction((state) => [...state.installations.keys()])).toEqual(["a"]);
  // The retry loaded what the first run reached for up front: one run, no reload round.
  expect(fake.log.filter(isWholeRead)).toHaveLength(4);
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
  // Three attempts, plus the first one's run before its record was loaded.
  expect(runs).toBe(4);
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
  expect(fake.execute(["HGET", VERSIONS, "1"])).toBe("1");
  // The retry runs on the state that already holds the write: one entry, no second commit.
  runs = 0;
  expect(await store.transaction(admit)).toBe("exists");
  expect(runs).toBe(2);
  expect(fake.log.filter(([, script]) => script === COMMIT_SCRIPT)).toHaveLength(1);
  expect(await store.transaction((state) => state.installations.size)).toBe(1);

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
        {
          queues: true,
          run: () => store.transaction((state) => state.installations.get("i1") ?? 0),
        },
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
          .transaction((state) => state.installations.get("i1") ?? 0)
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
  const point = (state: { installations: Map<string, unknown> }) => state.installations.get("i1");
  const whole = (state: { installations: Map<string, unknown> }) => state.installations.size;
  for (const reply of ["OK", null, [], ["1", "{}"], [1]]) {
    fake.intercept((command) => (command[0] === "HMGET" ? reply : undefined));
    await expect(store.transaction(point)).rejects.toThrow("Unexpected Redis reply");
  }
  for (const reply of ["OK", null, ["i1"], ["i1", 1], [1, "{}"]])
    for (const target of [INSTALLATIONS, REGISTRATIONS]) {
      fake.intercept((command) =>
        command[0] === "HGETALL" && command[1] === target ? reply : undefined,
      );
      await expect(store.transaction(whole)).rejects.toThrow("Unexpected Redis reply");
    }
  for (const reply of ["OK", null, ["1"], ["1", "2", "3"]]) {
    fake.intercept((command) => (isWholeRead(command as string[]) ? reply : undefined));
    await expect(store.transaction(whole)).rejects.toThrow("Unexpected Redis reply");
  }
  for (const reply of ["OK", null, 2, "1"]) {
    fake.intercept((command) => (command[1] === COMMIT_SCRIPT ? reply : undefined));
    await expect(store.transaction(add("i1"))).rejects.toThrow("Unexpected Redis reply");
  }
});

test("refuses records and versions it did not write", async () => {
  const fake = createFakeRedis();
  const store = new RedisRelayStore(fake.redis);
  for (const raw of ["{", "null", "7", '"x"', "[]"]) {
    fake.execute(["HSET", INSTALLATIONS, "i1", raw]);
    await expect(store.transaction((state) => state.installations.get("i1"))).rejects.toThrow(
      "Corrupt relay state",
    );
    await expect(store.transaction((state) => state.installations.size)).rejects.toThrow(
      "Corrupt relay state",
    );
  }
  fake.execute(["HSET", INSTALLATIONS, "i1", "{}"]);
  for (const version of ["one", "-1", "1234567890123456", 1, ""]) {
    for (const reply of [
      [version, "0"],
      [null, version],
    ]) {
      fake.intercept((command) => (isWholeRead(command as string[]) ? reply : undefined));
      await expect(store.transaction((state) => state.installations.size)).rejects.toThrow(
        "Corrupt relay state",
      );
    }
  }
  expect(fake.log.some(([, script]) => script === COMMIT_SCRIPT)).toBe(false);
});

test("the fake refuses anything but the store's own commands", () => {
  const fake = createFakeRedis();
  expect(() => fake.execute(["GET", "key"])).toThrow("unknown command");
  expect(() => fake.execute(["SET", "key", "1"])).toThrow("syntax");
  expect(() => fake.execute(["SET", "key", "1", "NX", "PX", "0"])).toThrow("syntax");
  expect(() => fake.execute(["EVAL", "return 1", "3", ...KEYS, "", "", "0", "0"])).toThrow(
    "unknown script",
  );
  expect(() => fake.execute(["EVAL", COMMIT_SCRIPT, "1", INSTALLATIONS])).toThrow("unknown script");
  expect(() => fake.execute(["HGET", "key"])).toThrow("arguments");
  expect(() => fake.execute(["HGETALL", "key", "x"])).toThrow("arguments");
  expect(fake.execute(["HDEL", "missing", "x"])).toBe(0);
  expect(fake.execute(["PING"])).toBe("PONG");
});

test("every Map method is one the lazily loaded maps intercept", () => {
  // A new Map method (getOrInsert, say) would read past the load checks: extend RecordMap first.
  expect(Object.getOwnPropertyNames(Map.prototype).sort()).toEqual([
    "clear",
    "constructor",
    "delete",
    "entries",
    "forEach",
    "get",
    "has",
    "keys",
    "set",
    "size",
    "values",
  ]);
});
