// AUTHORED-BY Claude Opus 5.5
import type { StorageClient } from "@jeswr/storage-client";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { encodeLogBody } from "./header.js";
import { SolidLogStore } from "./log-store.js";
import { hooked, makeStorage, members, ROOT } from "./testStorage.js";
import {
  type YSolidNotifications,
  type YSolidOptions,
  YSolidProvider,
  type YSolidTimers,
} from "./y-solid-provider.js";

const providers: YSolidProvider[] = [];
afterEach(() => {
  for (const provider of providers.splice(0)) provider.destroy();
  vi.useRealTimers();
});

/** Timers that only fire when the test says so. */
function manualTimers(): YSolidTimers & { run(): void; pending(): number } {
  const queue = new Map<number, () => void>();
  let next = 0;
  return {
    setTimeout(callback) {
      const id = ++next;
      queue.set(id, callback);
      return id;
    },
    clearTimeout(handle) {
      queue.delete(handle as number);
    },
    run() {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback();
    },
    pending: () => queue.size,
  };
}

function open(options: Partial<YSolidOptions> & Pick<YSolidOptions, "storage" | "container">) {
  const provider = new YSolidProvider({
    doc: new Y.Doc(),
    timers: manualTimers(),
    compaction: false,
    ...options,
  });
  providers.push(provider);
  return provider;
}

function storageError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function textUpdate(text: string, clientID?: number): Uint8Array {
  const doc = new Y.Doc();
  if (clientID !== undefined) doc.clientID = clientID;
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

const vector = (doc: Y.Doc) => Array.from(Y.encodeStateVector(doc));

describe("YSolidProvider log mode", () => {
  it("persists, loads and converges two clients (Solid and LWS)", async () => {
    for (const protocol of ["solid", "lws"] as const) {
      const { storage, container } = await makeStorage(protocol);
      const a = open({ storage, container });
      const b = open({ storage, container });
      await Promise.all([a.whenSynced, b.whenSynced]);
      expect(a.mode).toBe("log");
      expect(a.status).toBe("log");
      expect(a.synced).toBe(true);
      a.doc.getText("t").insert(0, "hello ");
      b.doc.getText("t").insert(0, "world");
      await Promise.all([a.flush(), b.flush()]);
      expect(await a.sync()).toBe(1);
      expect(await b.sync()).toBe(1);
      expect(a.doc.getText("t").toString()).toBe(b.doc.getText("t").toString());
      const fresh = open({ storage, container });
      await fresh.whenSynced;
      expect(vector(fresh.doc)).toEqual(vector(a.doc));
      // Writes never echo: a sync of our own writes applies nothing.
      expect(await a.sync()).toBe(0);
    }
  });

  it("debounces local edits into one merged update", async () => {
    const { storage, container } = await makeStorage();
    const timers = manualTimers();
    const provider = open({ storage, container, timers });
    await provider.whenSynced;
    provider.doc.getText("t").insert(0, "a");
    provider.doc.getText("t").insert(1, "b");
    expect(timers.pending()).toBe(1);
    timers.run();
    await provider.flush();
    expect(await members(storage, container)).toHaveLength(1);
  });

  it("queues edits made before the load finishes", async () => {
    const { storage, container } = await makeStorage();
    const provider = open({ storage, container });
    provider.doc.getText("t").insert(0, "early");
    await provider.whenSynced;
    await provider.flush();
    const fresh = open({ storage, container });
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toBe("early");
  });

  it("loads a snapshot and an update with an older timestamp that it does not contain", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container, clock: () => 2_000 });
    await store.writeSnapshot(textUpdate("snap ", 1));
    const late = new SolidLogStore({ storage, container, clock: () => 1_000 });
    await late.append(textUpdate("late", 2)); // written offline before the snapshot
    const order: string[] = [];
    const watched = hooked(storage, (method, args) => {
      if (method === "read") order.push(String(args[0]));
    });
    const provider = open({ storage: watched, container });
    await provider.whenSynced;
    const text = provider.doc.getText("t").toString();
    expect(text).toContain("snap ");
    expect(text).toContain("late");
    expect(order).toHaveLength(2);
  });

  it("loads the old v1 layout (headerless, name-ordered) beside v2 members", async () => {
    const { storage, container } = await makeStorage();
    // v1 names: 15-digit ms + uuid, raw Yjs bytes.
    const docV1 = new Y.Doc();
    const v1Updates: Uint8Array[] = [];
    docV1.on("update", (u: Uint8Array) => v1Updates.push(u));
    docV1.getText("t").insert(0, "one ");
    docV1.getText("t").insert(4, "two ");
    for (const [index, body] of v1Updates.entries()) {
      await storage.create(container, body, {
        contentType: "application/octet-stream",
        name: `00000170000000${index}-${crypto.randomUUID()}`,
      });
    }
    const v2 = new SolidLogStore({ storage, container });
    await v2.append(textUpdate("three", 99));
    const provider = open({ storage, container });
    await provider.whenSynced;
    expect(provider.doc.getText("t").toString()).toContain("one two ");
    expect(provider.doc.getText("t").toString()).toContain("three");
    // Compaction folds and removes the legacy members too.
    await provider.compact();
    expect(await members(storage, container)).toHaveLength(1);
    const fresh = open({ storage, container });
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toBe(provider.doc.getText("t").toString());
  });

  it("skips malformed, oversized and foreign members without applying or deleting them", async () => {
    const { storage, container } = await makeStorage();
    const garbage = await storage.create(container, new Uint8Array([255, 1, 2, 3]), {
      contentType: "application/octet-stream",
      name: "garbage.yupdate",
    });
    const headeredGarbage = await storage.create(
      container,
      encodeLogBody("update", new Uint8Array([200, 200, 200]), 5, new Uint8Array(5)),
      { contentType: "application/octet-stream", name: "hg.yupdate" },
    );
    const turtle = await storage.create(container, "<a> <b> <c> .", {
      contentType: "text/turtle",
      name: "notes.ttl",
    });
    const big = await storage.create(container, textUpdate("x".repeat(500)), {
      contentType: "application/octet-stream",
      name: "big.yupdate",
    });
    await new SolidLogStore({ storage, container }).append(textUpdate("ok", 3));
    await new SolidLogStore({ storage, container }).append(textUpdate("ok2", 4));
    const errors: Error[] = [];
    const provider = open({ storage, container, maxUpdateBytes: 200 });
    provider.on("error", (error) => errors.push(error));
    await provider.whenSynced;
    expect(provider.doc.getText("t").toString()).toMatch(/ok/);
    expect(provider.doc.getText("t").toString()).not.toContain("x");
    expect(errors).toHaveLength(4);
    // Skipped members are remembered, so a sync does not re-read them.
    expect(await provider.sync()).toBe(0);
    expect(errors).toHaveLength(4);
    await provider.compact();
    const left = await members(storage, container);
    for (const kept of [garbage.url, headeredGarbage.url, turtle.url, big.url]) {
      expect(left).toContain(kept);
    }
    expect(left).toHaveLength(5);
  });

  it("re-lists members that vanish mid-load (a concurrent compaction)", async () => {
    const { storage, container } = await makeStorage();
    const writer = new SolidLogStore({ storage, container });
    const first = await writer.append(textUpdate("a", 1));
    await writer.append(textUpdate("b", 2));
    let raced = false;
    const racing = hooked(storage, async (method, args) => {
      if (method === "read" && args[0] === first && !raced) {
        raced = true;
        // Another client folds everything into a snapshot and deletes the originals.
        const compactor = open({ storage, container });
        await compactor.whenSynced;
        await compactor.compact();
      }
    });
    const provider = open({ storage: racing, container });
    await provider.whenSynced;
    expect(raced).toBe(true);
    expect(provider.doc.getText("t").toString()).toHaveLength(2);
  });

  it("fails the load after a bounded number of rounds without a clean pass", async () => {
    const { storage, container } = await makeStorage();
    await new SolidLogStore({ storage, container }).append(textUpdate("a", 1));
    const vanishing = hooked(storage, (method) => {
      if (method === "read") throw storageError("not-found");
    });
    const errors: Error[] = [];
    const provider = open({ storage: vanishing, container });
    provider.on("error", (error) => errors.push(error));
    await expect(provider.whenSynced).rejects.toThrow(/kept changing/);
    expect(provider.synced).toBe(false);
    expect(errors[0]?.message).toMatch(/kept changing/);
    expect(await provider.sync()).toBe(0);
  });

  it("propagates a failing load and lets connect() retry", async () => {
    const { storage, container } = await makeStorage();
    let fail = true;
    const flaky = hooked(storage, (method) => {
      if (method === "listAll" && fail) throw storageError("forbidden");
    });
    const provider = open({ storage: flaky, container, connect: false });
    await expect(provider.connect()).rejects.toThrow("forbidden");
    await expect(provider.whenSynced).rejects.toThrow("forbidden");
    fail = false;
    await provider.connect();
    expect(provider.synced).toBe(true);
  });

  it("keeps a failed write queued and retries it", async () => {
    const { storage, container } = await makeStorage();
    let failures = 1;
    const flaky = hooked(storage, (method) => {
      if (method === "create" && failures-- > 0) throw storageError("server");
    });
    const timers = manualTimers();
    const errors: Error[] = [];
    const provider = open({ storage: flaky, container, timers });
    provider.on("error", (error) => errors.push(error));
    await provider.whenSynced;
    provider.doc.getText("t").insert(0, "keep me");
    await expect(provider.flush()).rejects.toThrow("server");
    expect(errors).toHaveLength(1);
    expect(timers.pending()).toBe(1);
    provider.doc.getText("t").insert(0, "and me ");
    timers.run();
    await provider.flush();
    const fresh = open({ storage, container });
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toBe("and me keep me");
  });

  it("disconnect() writes pending edits; destroy() rejects an unsettled whenSynced", async () => {
    const { storage, container } = await makeStorage();
    const provider = open({ storage, container });
    await provider.whenSynced;
    provider.doc.getText("t").insert(0, "bye");
    await provider.disconnect();
    expect(await members(storage, container)).toHaveLength(1);
    const early = open({ storage, container, connect: false });
    early.destroy();
    await expect(early.whenSynced).rejects.toThrow(/destroyed/);
    await expect(early.connect()).rejects.toThrow(/destroyed/);
    expect(await early.compact()).toBeUndefined();
    early.destroy();
  });
});

describe("YSolidProvider compaction", () => {
  it("folds the log into one snapshot that a fresh client loads", async () => {
    const { storage, container } = await makeStorage();
    const provider = open({ storage, container });
    await provider.whenSynced;
    for (const word of ["a", "b", "c"]) {
      provider.doc.getText("t").insert(0, word);
      await provider.flush();
    }
    expect(await members(storage, container)).toHaveLength(3);
    const snapshot = await provider.compact();
    expect(snapshot).toMatch(/\.ysnap$/);
    expect(await members(storage, container)).toEqual([snapshot]);
    expect(await provider.compact()).toBeUndefined();
    const fresh = open({ storage, container });
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toBe("cba");
  });

  it("never deletes an update appended while it runs", async () => {
    const { storage, container } = await makeStorage();
    const seed = new SolidLogStore({ storage, container });
    await seed.append(textUpdate("a", 1));
    await seed.append(textUpdate("b", 2));
    let appended: string | undefined;
    const racing = hooked(storage, async (method) => {
      if (method === "create" && appended === undefined) {
        // Just before the snapshot is written, another client appends.
        appended = await seed.append(textUpdate("racer", 3));
      }
    });
    const compactor = open({ storage: racing, container });
    await compactor.whenSynced;
    const snapshot = await compactor.compact();
    expect(await members(storage, container)).toEqual([appended, snapshot].sort());
    const fresh = open({ storage, container });
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toContain("racer");
  });

  it("keeps a member whose ETag changed since it was read, and one without an ETag", async () => {
    const { storage, container } = await makeStorage();
    const seed = new SolidLogStore({ storage, container });
    const changed = await seed.append(textUpdate("a", 1));
    const noEtag = await seed.append(textUpdate("b", 2));
    await seed.append(textUpdate("c", 3));
    let swapped = false;
    const racing = hooked(storage, async (method) => {
      if (method === "create" && !swapped) {
        swapped = true;
        const head = await storage.head(changed);
        await storage.write(changed, textUpdate("replaced", 4), {
          contentType: "application/octet-stream",
          ifMatch: head.etag as string,
        });
      }
    });
    const stripped: StorageClient = {
      ...racing,
      read: async (url, opts) => {
        const result = await racing.read(url, opts);
        return url === noEtag ? { ...result, etag: null } : result;
      },
    };
    const compactor = open({ storage: stripped, container });
    await compactor.whenSynced;
    const snapshot = await compactor.compact();
    expect(await members(storage, container)).toEqual([changed, noEtag, snapshot].sort());
  });

  it("aborts without deleting when the snapshot cannot be written, and reports failed deletes", async () => {
    const { storage, container } = await makeStorage();
    const seed = new SolidLogStore({ storage, container });
    await seed.append(textUpdate("a", 1));
    await seed.append(textUpdate("b", 2));
    let mode: "snapshot" | "delete" = "snapshot";
    const flaky = hooked(storage, (method) => {
      if (mode === "snapshot" && method === "create") throw storageError("insufficient-storage");
      if (mode === "delete" && method === "delete") throw storageError("forbidden");
    });
    const errors: Error[] = [];
    const compactor = open({ storage: flaky, container });
    compactor.on("error", (error) => errors.push(error));
    await compactor.whenSynced;
    await expect(compactor.compact()).rejects.toThrow("insufficient-storage");
    expect(await members(storage, container)).toHaveLength(2);
    mode = "delete";
    await compactor.compact();
    expect(await members(storage, container)).toHaveLength(3);
    expect(errors.filter((e) => e.message === "forbidden")).toHaveLength(2);
  });

  it("compacts automatically past afterUpdates, at most once per interval", async () => {
    const { storage, container } = await makeStorage();
    let now = 1_000_000;
    const provider = open({
      storage,
      container,
      clock: () => now,
      compaction: { afterUpdates: 3, minIntervalMs: 1_000 },
    });
    await provider.whenSynced;
    const compacted = new Promise<void>((resolve) => {
      const check = async () => {
        if ((await members(storage, container)).some((u) => u.endsWith(".ysnap"))) resolve();
        else setTimeout(check, 5);
      };
      void check();
    });
    for (const word of ["a", "b", "c"]) {
      provider.doc.getText("t").insert(0, word);
      await provider.flush();
    }
    await compacted;
    await vi.waitFor(async () => expect(await members(storage, container)).toHaveLength(1));
    for (const word of ["d", "e", "f"]) {
      provider.doc.getText("t").insert(0, word);
      await provider.flush();
    }
    expect(await members(storage, container)).toHaveLength(4); // within the interval
    now += 2_000;
    provider.doc.getText("t").insert(0, "g");
    await provider.flush();
    await vi.waitFor(async () => expect(await members(storage, container)).toHaveLength(1));
  });

  it("folds members it had not yet ingested into the live document", async () => {
    const { storage, container } = await makeStorage();
    const provider = open({ storage, container });
    await provider.whenSynced;
    const other = new SolidLogStore({ storage, container });
    await other.append(textUpdate("x", 1));
    await other.append(textUpdate("y", 2));
    await provider.compact();
    expect(provider.doc.getText("t").toString()).toHaveLength(2);
  });
});

describe("YSolidProvider notifications", () => {
  function fakeNotifications() {
    const handlers = new Map<string, (arg: unknown) => void>();
    let closed = 0;
    let release: (() => void) | undefined;
    const client: YSolidNotifications & { gate?: Promise<void> } = {
      subscribe: vi.fn(async () => {
        if (client.gate) await client.gate;
        return {
          on: ((event: string, handler: (arg: unknown) => void) => {
            handlers.set(event, handler);
            return () => handlers.delete(event);
          }) as never,
          close: async () => {
            closed++;
          },
        };
      }),
    };
    return {
      client,
      handlers,
      closed: () => closed,
      hold() {
        client.gate = new Promise((resolve) => {
          release = resolve;
        });
      },
      release: () => release?.(),
    };
  }

  it("ingests on change and resync events, and closes the subscription on destroy", async () => {
    const { storage, container } = await makeStorage();
    const notifications = fakeNotifications();
    const timers = manualTimers();
    const provider = open({ storage, container, timers, notifications: notifications.client });
    await provider.whenSynced;
    await vi.waitFor(() => expect(notifications.handlers.size).toBe(2));
    expect(notifications.client.subscribe).toHaveBeenCalledWith([container], { depth: "members" });
    await new SolidLogStore({ storage, container }).append(textUpdate("remote", 5));
    notifications.handlers.get("change")?.({ type: "Create", object: `${container}x` });
    notifications.handlers.get("resync")?.(new Date());
    expect(timers.pending()).toBe(1);
    timers.run();
    await vi.waitFor(() => expect(provider.doc.getText("t").toString()).toBe("remote"));
    provider.destroy();
    await vi.waitFor(() => expect(notifications.closed()).toBe(1));
    expect(notifications.handlers.size).toBe(0);
  });

  it("closes a subscription that resolves after destroy, and reports subscribe failures", async () => {
    const { storage, container } = await makeStorage();
    const notifications = fakeNotifications();
    notifications.hold();
    const provider = open({ storage, container, notifications: notifications.client });
    await provider.whenSynced;
    await vi.waitFor(() => expect(notifications.client.subscribe).toHaveBeenCalled());
    provider.destroy();
    notifications.release();
    await vi.waitFor(() => expect(notifications.closed()).toBe(1));

    const errors: Error[] = [];
    const failing: YSolidNotifications = {
      subscribe: async () => {
        throw new Error("no channel");
      },
    };
    const other = open({ storage, container, notifications: failing });
    other.on("error", (error) => errors.push(error));
    await other.whenSynced;
    await vi.waitFor(() => expect(errors.map((e) => e.message)).toContain("no channel"));
  });

  it("coalesces concurrent syncs and reports a failing scheduled sync", async () => {
    const { storage, container } = await makeStorage();
    let fail = false;
    const flaky = hooked(storage, (method) => {
      if (method === "listAll" && fail) throw storageError("server");
    });
    const notifications = fakeNotifications();
    const timers = manualTimers();
    const errors: Error[] = [];
    const provider = open({
      storage: flaky,
      container,
      timers,
      notifications: notifications.client,
    });
    provider.on("error", (error) => errors.push(error));
    await provider.whenSynced;
    await new SolidLogStore({ storage, container }).append(textUpdate("r", 5));
    const [one, two] = [provider.sync(), provider.sync()];
    expect(await one).toBe(1);
    expect(await two).toBe(1);
    await vi.waitFor(() => expect(notifications.handlers.size).toBe(2));
    fail = true;
    notifications.handlers.get("change")?.({ type: "Create", object: "x" });
    timers.run();
    await vi.waitFor(() => expect(errors.map((e) => e.message)).toContain("server"));
  });
});

describe("YSolidProvider disposal", () => {
  it("leaves no timers behind (awareness interval, debounce, sync)", async () => {
    vi.useFakeTimers();
    const { storage, container } = await makeStorage();
    const provider = new YSolidProvider({ doc: new Y.Doc(), storage, container });
    await provider.whenSynced;
    provider.doc.getText("t").insert(0, "pending");
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    provider.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not destroy a caller-owned awareness", async () => {
    const { storage, container } = await makeStorage();
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const provider = open({ storage, container, doc, awareness });
    await provider.whenSynced;
    provider.destroy();
    awareness.setLocalStateField("still", "alive");
    expect(awareness.getLocalState()).toEqual({ still: "alive" });
    awareness.destroy();
  });
});

describe("YSolidProvider convergence (property)", () => {
  type Op =
    | { kind: "insert"; client: number; index: number; text: string }
    | { kind: "delete"; client: number; index: number; length: number }
    | { kind: "set"; client: number; key: string; value: number }
    | { kind: "flush" | "sync" | "compact"; client: number; wait: boolean };

  const op = (clients: number): fc.Arbitrary<Op> => {
    const client = fc.nat(clients - 1);
    return fc.oneof(
      fc.record({
        kind: fc.constant("insert" as const),
        client,
        index: fc.nat(20),
        text: fc.string({ minLength: 1, maxLength: 3 }),
      }),
      fc.record({
        kind: fc.constant("delete" as const),
        client,
        index: fc.nat(20),
        length: fc.integer({ min: 1, max: 3 }),
      }),
      fc.record({
        kind: fc.constant("set" as const),
        client,
        key: fc.constantFrom("a", "b", "c"),
        value: fc.integer(),
      }),
      fc.record({
        kind: fc.constantFrom("flush" as const, "sync" as const, "compact" as const),
        client,
        wait: fc.boolean(),
      }),
    );
  };

  for (const protocol of ["solid", "lws"] as const) {
    it(`N clients with random ops and compactions converge (${protocol})`, async () => {
      await fc.assert(
        fc.asyncProperty(
          fc
            .integer({ min: 2, max: 4 })
            .chain((n) =>
              fc.tuple(fc.constant(n), fc.array(op(n), { minLength: 1, maxLength: 40 })),
            ),
          async ([n, ops]) => {
            const { storage, container } = await makeStorage(protocol);
            const clients = Array.from({ length: n }, () => open({ storage, container }));
            await Promise.all(clients.map((c) => c.whenSynced));
            const inFlight: Promise<unknown>[] = [];
            for (const step of ops) {
              const client = clients[step.client] as YSolidProvider;
              const text = client.doc.getText("t");
              if (step.kind === "insert") text.insert(Math.min(step.index, text.length), step.text);
              else if (step.kind === "delete") {
                const at = Math.min(step.index, text.length);
                text.delete(at, Math.min(step.length, text.length - at));
              } else if (step.kind === "set") client.doc.getMap("m").set(step.key, step.value);
              else {
                const run = client[step.kind]();
                if (step.wait) await run;
                else inFlight.push(run);
              }
            }
            await Promise.all(inFlight);
            for (const client of clients) await client.flush();
            for (const client of clients) await client.sync();
            const fresh = open({ storage, container });
            await fresh.whenSynced;
            const expected = vector(fresh.doc);
            for (const client of clients) {
              expect(vector(client.doc)).toEqual(expected);
              expect(client.doc.getText("t").toString()).toBe(fresh.doc.getText("t").toString());
              expect(client.doc.getMap("m").toJSON()).toEqual(fresh.doc.getMap("m").toJSON());
            }
            for (const provider of providers.splice(0)) provider.destroy();
          },
        ),
        { numRuns: 30 },
      );
    }, 60_000);
  }
});

describe("YSolidProvider storage edge cases", () => {
  it("rejects a container outside the storage", async () => {
    const { storage } = await makeStorage();
    expect(() => open({ storage, container: "https://evil.example/doc/" })).toThrow(
      /outside the storage/,
    );
    expect(() => open({ storage, container: `${ROOT}doc` })).toThrow(/end with/);
  });
});
