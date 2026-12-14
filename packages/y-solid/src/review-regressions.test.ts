// AUTHORED-BY Claude Opus 5.5
// Regression tests for the independent review of 9e664d148 (H1, M1, M2, L2–L5); each case
// started as one of the reviewer's probes.
import type { Entry, StorageClient } from "@jeswr/storage-client";
import * as decoding from "lib0/decoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { CRDT_SYNC_SERVICE, liveServiceFrom, Y_PROTOCOL_V1 } from "./live.js";
import { SolidLogStore } from "./log-store.js";
import { FakeRelay } from "./testRelay.js";
import { hooked, makeStorage, members, ROOT, withRealtime } from "./testStorage.js";
import { type YSolidOptions, YSolidProvider } from "./y-solid-provider.js";

const providers: YSolidProvider[] = [];
const relays: FakeRelay[] = [];
afterEach(() => {
  for (const provider of providers.splice(0)) provider.destroy();
  for (const relay of relays.splice(0)) relay.destroy();
});

function open(options: Partial<YSolidOptions> & Pick<YSolidOptions, "storage" | "container">) {
  const provider = new YSolidProvider({
    doc: new Y.Doc(),
    debounceMs: 0,
    compaction: false,
    ...options,
  });
  providers.push(provider);
  return provider;
}

function newRelay(): FakeRelay {
  const relay = new FakeRelay();
  relays.push(relay);
  return relay;
}

function liveOptions(relay: FakeRelay) {
  return {
    fetch: relay.fetch,
    live: {
      roomTemplate: relay.roomTemplate,
      WebSocket: relay.socketClass,
      reconnect: { initialMs: 5, maxMs: 20 },
    },
  };
}

function textUpdate(text: string, clientID: number): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

function storageError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

describe("H1: the relay's sync step 2 acknowledges nothing the client sent", () => {
  it("persists edits made after open when the relay lost them, so later log edits stay readable", async () => {
    const { storage: plain, container } = await makeStorage();
    const storage = withRealtime(plain);
    const relay = newRelay();
    // Lose every client message after its sync step 1 (in flight when the link dies).
    const accept = relay.accept.bind(relay);
    relay.accept = (socket) => {
      accept(socket);
      const peer = socket.peer;
      if (!peer) return;
      const receive = peer.receive.bind(peer);
      peer.receive = (bytes: Uint8Array) => {
        const decoder = decoding.createDecoder(bytes);
        const type = decoding.readVarUint(decoder);
        if (type === 0 && decoding.readVarUint(decoder) === 0) receive(bytes);
      };
    };
    const a = open({ storage, container, ...liveOptions(relay) });
    a.on("status", ({ status }) => {
      if (status === "connected") a.doc.getText("t").insert(0, "EDIT-IN-WINDOW");
    });
    await vi.waitFor(() => expect(a.synced && a.status === "connected").toBe(true));
    relay.ticketResponses.push(() => new Response(null, { status: 403 }));
    relay.dropAll();
    await vi.waitFor(() => expect(a.status).toBe("denied"));
    await a.flush();
    a.doc.getText("t").insert(0, "later-");
    await a.flush();
    expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("");
    const reader = open({ storage: plain, container, mode: "log" });
    await reader.whenSynced;
    expect(reader.doc.getText("t").toString()).toBe("later-EDIT-IN-WINDOW");
  });

  it("does not re-persist what the relay already held at its sync step 1", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    relay.room(container).doc.getText("t").insert(0, "relay-held", "seed");
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe("relay-held"));
    relay.refuseOpen = 1013;
    relay.dropAll();
    await a.flush();
    expect(await members(plain, container)).toEqual([]);
  });

  it("closes on a malformed relay state vector", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const errors: Error[] = [];
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    a.on("error", (error) => errors.push(error));
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    const socket = relay.openSockets()[0];
    // sync(0) step1(0) with a vector claiming 50 entries but holding none.
    socket?.deliver(new Uint8Array([0, 0, 1, 50]).buffer);
    await vi.waitFor(() => expect(errors.some((e) => /protocol error/.test(e.message))).toBe(true));
  });
});

describe("M1: LWS members must be inside this document's log container", () => {
  it("neither applies nor deletes a foreign in-storage listing entry", async () => {
    const { storage, container } = await makeStorage("lws");
    const other = await storage.create(ROOT, null, { kind: "container", name: "other" });
    const foreign = await storage.create(other.url, textUpdate("SECRET-OTHER-DOC", 7), {
      contentType: "application/octet-stream",
      name: "x.yupdate",
    });
    const lying: StorageClient = {
      ...storage,
      listAll: (url, opts) => {
        const inner = storage.listAll(url, opts);
        return {
          async *[Symbol.asyncIterator]() {
            yield* inner;
            if (url === container) yield { url: foreign.url, kind: "resource" } as Entry;
          },
        };
      },
    };
    const errors: Error[] = [];
    const p = open({ storage: lying, container });
    p.on("error", (error) => errors.push(error));
    await p.whenSynced;
    expect(p.doc.getText("t").toString()).toBe("");
    expect(errors.some((e) => /not a member of the log/.test(e.message))).toBe(true);
    p.doc.getText("t").insert(0, "a");
    await p.flush();
    p.doc.getText("t").insert(0, "b");
    await p.flush();
    await p.compact();
    expect(await members(storage, other.url)).toEqual([foreign.url]);
    await expect(
      new SolidLogStore({ storage, container }).remove(foreign.url, '"1"'),
    ).rejects.toThrow(/non-member/);
  });

  it("refuses a server-chosen LWS URL whose parent is another container", async () => {
    const { storage, container } = await makeStorage("lws");
    const other = await storage.create(ROOT, null, { kind: "container", name: "other" });
    const misplacing: StorageClient = {
      ...storage,
      create: (_container, body, opts) => storage.create(other.url, body, opts),
    };
    await expect(
      new SolidLogStore({ storage: misplacing, container }).append(textUpdate("x", 1)),
    ).rejects.toThrow(/outside the log/);
  });

  it("caches confirmed parents and rethrows parent lookup failures", async () => {
    const { storage, container } = await makeStorage("lws");
    let heads = 0;
    const counting = hooked(storage, () => {});
    const store = new SolidLogStore({
      storage: {
        ...counting,
        parentOf: async (url, opts) => {
          heads++;
          if (url.endsWith("boom")) throw storageError("server");
          return storage.parentOf(url, opts);
        },
      },
      container,
    });
    const url = await store.append(textUpdate("x", 1));
    await store.read(url);
    await store.read(url);
    expect(heads).toBe(1);
    await expect(store.read(`${container}boom`)).rejects.toThrow("server");
  });
});

describe("M2: compaction deletes only recognised log members", () => {
  it("keeps a stray binary that decodes as an empty update, and a non-v1-named legacy member", async () => {
    const { storage, container } = await makeStorage("solid");
    const thumbnail = await storage.create(container, new Uint8Array(16), {
      contentType: "application/octet-stream",
      name: "thumbnail.bin",
    });
    const custom = await storage.create(container, textUpdate("custom", 9), {
      contentType: "application/octet-stream",
      name: "custom-name",
    });
    const seed = open({ storage, container });
    await seed.whenSynced;
    expect(seed.doc.getText("t").toString()).toBe("custom");
    seed.doc.getText("t").insert(0, "a");
    await seed.flush();
    seed.doc.getText("t").insert(0, "b");
    await seed.flush();
    const snapshot = await seed.compact();
    expect(await members(storage, container)).toEqual([thumbnail.url, custom.url, snapshot].sort());
  });

  it("does nothing when fewer than two recognised members exist", async () => {
    const { storage, container } = await makeStorage("solid");
    for (const name of ["a.bin", "b.bin", "c.bin"]) {
      await storage.create(container, new Uint8Array(16), {
        contentType: "application/octet-stream",
        name,
      });
    }
    await new SolidLogStore({ storage, container }).append(textUpdate("x", 1));
    const p = open({ storage, container });
    await p.whenSynced;
    expect(await p.compact()).toBeUndefined();
    expect(await members(storage, container)).toHaveLength(4);
  });
});

describe("L2: memory budget and the compaction threshold", () => {
  it("fails a load or compaction that would buffer more than maxLoadBytes", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container });
    await store.append(textUpdate("x".repeat(200), 1));
    await store.append(textUpdate("y".repeat(200), 2));
    const tight = open({ storage, container, maxLoadBytes: 300 });
    await expect(tight.whenSynced).rejects.toThrow(/load budget/);
    const roomy = open({ storage, container, maxLoadBytes: 1_000 });
    await roomy.whenSynced;
    await store.append(textUpdate("z".repeat(600), 3));
    await expect(roomy.compact()).rejects.toThrow(/load budget/);
    expect(await members(storage, container)).toHaveLength(3);
  });

  it("does not count invalid or unrecognised members towards afterUpdates", async () => {
    const { storage, container } = await makeStorage();
    for (let i = 0; i < 4; i++) {
      await storage.create(container, new Uint8Array(16), {
        contentType: "application/octet-stream",
        name: `junk-${i}.bin`,
      });
      await storage.create(container, "not yjs", {
        contentType: "text/plain",
        name: `junk-${i}.txt`,
      });
    }
    const reads: string[] = [];
    const watched = hooked(storage, (method, args) => {
      if (method === "read") reads.push(String(args[0]));
    });
    const p = open({
      storage: watched,
      container,
      compaction: { afterUpdates: 3, minIntervalMs: 0 },
    });
    p.on("error", () => {});
    await p.whenSynced;
    p.doc.getText("t").insert(0, "one");
    await p.flush();
    await new Promise((r) => setTimeout(r, 20));
    // Only the initial load read the members: no compaction pass re-downloaded the log.
    expect(reads).toHaveLength(8);
  });
});

describe("L3: a refused log write stops retrying and surfaces read-only", () => {
  it("keeps edits local without a retry loop until an explicit flush succeeds", async () => {
    const { storage, container } = await makeStorage();
    let refuse = true;
    const guarded = hooked(storage, (method) => {
      if (method === "create" && refuse) throw storageError("forbidden");
    });
    const scheduled: number[] = [];
    const p = open({
      storage: guarded,
      container,
      timers: {
        setTimeout: (_callback, ms) => {
          scheduled.push(ms);
          return scheduled.length;
        },
        clearTimeout: () => {},
      },
    });
    const errors: Error[] = [];
    p.on("error", (error) => errors.push(error));
    await p.whenSynced;
    p.doc.getText("t").insert(0, "mine");
    await expect(p.flush()).rejects.toThrow("forbidden");
    expect(p.status).toBe("read-only");
    const before = scheduled.length;
    p.doc.getText("t").insert(0, "more ");
    expect(scheduled.length).toBe(before); // no debounce, no retry
    expect(errors).toHaveLength(1);
    refuse = false;
    await p.flush();
    expect(p.status).toBe("log");
    const reader = open({ storage, container });
    await reader.whenSynced;
    expect(reader.doc.getText("t").toString()).toBe("more mine");
  });
});

describe("L4: auto mode expands the roomTemplate of the service features chose", () => {
  const description = (endpoint: string, roomTemplate: string) => ({
    services: [
      {
        type: [CRDT_SYNC_SERVICE],
        endpoint: "https://pod.example/.sync/decoy",
        conformsTo: [Y_PROTOCOL_V1],
        extra: { roomTemplate: "wss://pod.example/decoy/{room}" },
      },
      { type: [CRDT_SYNC_SERVICE], endpoint, conformsTo: [Y_PROTOCOL_V1], extra: { roomTemplate } },
    ],
  });

  it("filters by endpoint", () => {
    const d = description("https://pod.example/.sync/tickets", "wss://x/{room}");
    expect(liveServiceFrom(d, "https://pod.example/.sync/tickets")?.roomTemplate).toBe(
      "wss://x/{room}",
    );
    expect(liveServiceFrom(d)?.endpoint).toBe("https://pod.example/.sync/decoy");
    expect(liveServiceFrom(d, "https://nope/")).toBeUndefined();
  });

  it("connects when the ticket matches the template and refuses a mismatching room", async () => {
    const { storage, container } = await makeStorage();
    const relay = newRelay();
    // The description serves an endpoint the feature did not choose.
    const base = {
      mode: "live" as const,
      fetch: relay.fetch,
      live: { endpoint: relay.endpoint, WebSocket: relay.socketClass },
    };
    const good = open({
      storage,
      container,
      ...base,
      description: description(relay.endpoint, relay.roomTemplate),
    });
    await vi.waitFor(() => expect(good.status).toBe("connected"));
    const errors: Error[] = [];
    const bad = open({
      storage,
      container,
      ...base,
      description: description(relay.endpoint, "wss://pod.example/.sync/elsewhere/{room}"),
    });
    bad.on("error", (error) => errors.push(error));
    await vi.waitFor(() => expect(bad.status).toBe("log"));
    expect(errors.some((e) => /advertised room/.test(e.message))).toBe(true);
  });
});

describe("sst-am9b: the room template storage-capabilities validated", () => {
  const featured = (storage: StorageClient, endpoint: string, roomTemplate: string) => ({
    ...storage,
    features: {
      ...storage.features,
      realtimeCollab: {
        state: "available" as const,
        evidence: "test",
        detail: { endpoint, protocols: [Y_PROTOCOL_V1], roomTemplate },
      },
    },
  });

  it("checks the socket against the feature's roomTemplate without a description", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const base = { fetch: relay.fetch, live: { WebSocket: relay.socketClass } };
    const good = open({
      storage: featured(plain, relay.endpoint, relay.roomTemplate),
      container,
      ...base,
    });
    await vi.waitFor(() => expect(good.status).toBe("connected"));
    const errors: Error[] = [];
    const bad = open({
      storage: featured(plain, relay.endpoint, "wss://pod.example/.sync/elsewhere/{room}"),
      container,
      ...base,
      // The feature's template wins over a description's for the same service.
      description: {
        services: [
          {
            type: [CRDT_SYNC_SERVICE],
            endpoint: relay.endpoint,
            conformsTo: [Y_PROTOCOL_V1],
            extra: { roomTemplate: relay.roomTemplate },
          },
        ],
      },
    });
    bad.on("error", (error) => errors.push(error));
    await vi.waitFor(() => expect(bad.status).toBe("log"));
    expect(errors.some((e) => /advertised room/.test(e.message))).toBe(true);
  });

  it("stays in log mode, with a reason, for an unusable live room template", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const provider = open({
      storage: withRealtime(plain, relay.endpoint),
      container,
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass, roomTemplate: "https://pod.example/rooms/{room}" },
    });
    expect(provider.mode).toBe("log");
    expect(provider.fallbackReason).toMatch(/roomTemplate must use wss:/);
    await provider.whenSynced;
  });
});

describe("L5: live clients keep watching the log", () => {
  it("ingests a log-mode writer's update while connected and forwards it to the relay", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const handlers = new Map<string, () => void>();
    const notifications = {
      subscribe: async () => ({
        on: ((event: string, handler: () => void) => {
          handlers.set(event, handler);
          return () => handlers.delete(event);
        }) as never,
        close: async () => {},
      }),
    };
    const a = open({
      storage: withRealtime(plain),
      container,
      notifications,
      ...liveOptions(relay),
    });
    await vi.waitFor(() => expect(a.status === "connected" && a.synced).toBe(true));
    await vi.waitFor(() => expect(handlers.size).toBe(2));
    await new SolidLogStore({ storage: plain, container }).append(textUpdate("from-log", 4));
    handlers.get("change")?.();
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe("from-log"));
    await vi.waitFor(() =>
      expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("from-log"),
    );
  });
});

describe("r4 M1: a room template on another host never gets the ticket", () => {
  const description = (endpoint: string, roomTemplate: string) => ({
    services: [
      { type: [CRDT_SYNC_SERVICE], endpoint, conformsTo: [Y_PROTOCOL_V1], extra: { roomTemplate } },
    ],
  });
  const Foreign = "wss://evil.example/.sync/rooms/{room}";

  it("does not take back from the description a template the feature dropped", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const errors: Error[] = [];
    // storage-capabilities omits detail.roomTemplate for a foreign-host template.
    const provider = open({
      storage: withRealtime(plain, relay.endpoint),
      container,
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass },
      description: description(relay.endpoint, Foreign),
    });
    provider.on("error", (error) => errors.push(error));
    await vi.waitFor(() => expect(provider.status).toBe("connected"));
    // The socket is checked against the endpoint's host, never against the foreign room.
    expect(relay.sockets.length).toBeGreaterThan(0);
    expect(relay.sockets.every((socket) => new URL(socket.url).hostname === "pod.example")).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });

  it.each([
    ["another host", Foreign, /not on the sync service host/],
    ["a query", "wss://pod.example/.sync/rooms/{room}?via=x", /query/],
  ])("refuses a description template on %s before the ticket request", async (_, template, reason) => {
    const { storage, container } = await makeStorage();
    const relay = newRelay();
    const provider = open({
      storage,
      container,
      mode: "live",
      fetch: relay.fetch,
      live: { endpoint: relay.endpoint, WebSocket: relay.socketClass },
      description: description(relay.endpoint, template),
    });
    expect(provider.mode).toBe("log");
    expect(provider.fallbackReason).toMatch(reason);
    await provider.whenSynced;
    expect(relay.ticketRequests).toBe(0);
  });

  it.each([
    ["another host", Foreign, /not on the sync service host/],
    ["a query", "wss://pod.example/.sync/rooms/{room}?via=x", /query/],
  ])("refuses a live.roomTemplate on %s before the ticket request", async (_, template, reason) => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const provider = open({
      storage: withRealtime(plain, relay.endpoint),
      container,
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass, roomTemplate: template },
    });
    expect(provider.mode).toBe("log");
    expect(provider.fallbackReason).toMatch(reason);
    await provider.whenSynced;
    expect(relay.ticketRequests).toBe(0);
  });
});
