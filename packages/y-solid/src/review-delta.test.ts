// AUTHORED-BY Claude Opus 5.5
// Regression tests for the delta review of 41e130f1f (N1, N2, N4, N5, N6, heartbeat); each case
// started as one of the reviewer's probes.
import type { StorageClient } from "@jeswr/storage-client";
import * as decoding from "lib0/decoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { SolidLogStore } from "./log-store.js";
import { FakeRelay, type FakeSocket } from "./testRelay.js";
import { hooked, makeStorage, members, withRealtime } from "./testStorage.js";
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

function liveOptions(relay: FakeRelay, extra: { timeoutMs?: number } = {}) {
  return {
    fetch: relay.fetch,
    live: {
      roomTemplate: relay.roomTemplate,
      WebSocket: relay.socketClass,
      reconnect: { initialMs: 5, maxMs: 20 },
      ...extra,
    },
  };
}

function textUpdate(text: string, clientID: number): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

/** Make the relay drop every client message except sync step 1 while `lose()` is true. */
function lossy(relay: FakeRelay, lose: () => boolean): void {
  const accept = relay.accept.bind(relay);
  relay.accept = (socket: FakeSocket) => {
    accept(socket);
    const peer = socket.peer;
    if (!peer) return;
    const receive = peer.receive.bind(peer);
    peer.receive = (bytes: Uint8Array) => {
      const decoder = decoding.createDecoder(bytes);
      const step1 = decoding.readVarUint(decoder) === 0 && decoding.readVarUint(decoder) === 0;
      if (step1 || !lose()) receive(bytes);
    };
  };
}

async function readerText(storage: StorageClient, container: string): Promise<string> {
  const reader = open({ storage, container, mode: "log" });
  await reader.whenSynced;
  return reader.doc.getText("t").toString();
}

describe("N1: a member deleted between list and read is gone, not foreign", () => {
  for (const protocol of ["solid", "lws"] as const) {
    it(`re-lists after a concurrent compaction (${protocol})`, async () => {
      const { storage, container } = await makeStorage(protocol);
      const store = new SolidLogStore({ storage, container });
      await store.append(textUpdate("AAA", 1));
      await store.append(textUpdate("BBB", 2));
      let fired = false;
      const racing: StorageClient = {
        ...storage,
        listAll: (url, opts) => {
          const inner = storage.listAll(url, opts);
          return {
            async *[Symbol.asyncIterator]() {
              yield* inner;
              if (!fired) {
                fired = true;
                const b = open({ storage, container });
                await b.whenSynced;
                await b.compact();
                b.destroy();
              }
            },
          };
        },
      };
      const errors: string[] = [];
      const r = open({ storage: racing, container });
      r.on("error", (e) => errors.push(e.message));
      await r.whenSynced;
      expect(r.doc.getText("t").toString()).toBe("AAABBB");
      expect(errors).toEqual([]);
    });
  }

  it("treats a vanished LWS member as already deleted", async () => {
    const { storage, container } = await makeStorage("lws");
    const store = new SolidLogStore({ storage, container });
    const url = await store.append(textUpdate("x", 1));
    const read = await store.read(url);
    if (read.status !== "ok") throw new Error("unreadable");
    const fresh = new SolidLogStore({ storage, container });
    await storage.delete(url, { ifMatch: read.item.etag as string });
    expect(await fresh.remove(url, read.item.etag as string)).toBe("gone");
    expect(await fresh.read(url)).toEqual({ status: "gone" });
  });
});

describe("N2: unconfirmed live edits survive flush() + destroy()", () => {
  it("await flush(); destroy() keeps edits the relay never received", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    lossy(relay, () => true);
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.synced && a.status === "connected").toBe(true));
    a.doc.getText("t").insert(0, "TYPED");
    await a.flush();
    expect(await members(plain, container)).toHaveLength(1);
    // Nothing new: a second flush writes nothing.
    await a.flush();
    expect(await members(plain, container)).toHaveLength(1);
    a.destroy();
    expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("");
    expect(await readerText(plain, container)).toBe("TYPED");
  });

  it("destroy() alone starts a final write of the unconfirmed diff", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    lossy(relay, () => true);
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.synced && a.status === "connected").toBe(true));
    a.doc.getText("t").insert(0, "UNMOUNT");
    a.destroy();
    await vi.waitFor(async () => expect(await members(plain, container)).toHaveLength(1));
    expect(await readerText(plain, container)).toBe("UNMOUNT");
  });

  it("persists a delete-only edit the relay may not have received", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    relay.room(container).doc.getText("t").insert(0, "keep-drop", "seed");
    let lose = false;
    lossy(relay, () => lose);
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe("keep-drop"));
    // The log holds the full text (the relay as persistence authority would have written it).
    await new SolidLogStore({ storage: plain, container }).append(
      Y.encodeStateAsUpdate(relay.rooms.get(container)?.doc as Y.Doc),
    );
    lose = true;
    a.doc.getText("t").delete(4, 5);
    await a.flush();
    expect(await readerText(plain, container)).toBe("keep");
  });
});

describe("N4: status while writes are refused", () => {
  it("stays read-only across reconnects and returns to the live status on recovery", async () => {
    const { storage: plain, container } = await makeStorage();
    let refuse = true;
    const guarded = hooked(plain, (method) => {
      if (method === "create" && refuse)
        throw Object.assign(new Error("forbidden"), { code: "forbidden" });
    });
    const relay = newRelay();
    const a = open({ storage: withRealtime(guarded), container, ...liveOptions(relay) });
    a.on("error", () => {});
    await vi.waitFor(() => expect(a.synced && a.status === "connected").toBe(true));
    a.doc.getText("t").insert(0, "x");
    relay.dropAll();
    await vi.waitFor(() => expect(a.writesRefused).toBe(true));
    // The reconnect happens underneath; the visible status stays read-only.
    await vi.waitFor(() => expect(relay.openSockets()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(a.status).toBe("read-only");
    refuse = false;
    await a.flush();
    expect(a.writesRefused).toBe(false);
    expect(a.status).toBe("connected");
  });

  it("returns to denied, not log, when a denied client's write is accepted", async () => {
    const { storage: plain, container } = await makeStorage();
    let refuse = true;
    const guarded = hooked(plain, (method) => {
      if (method === "create" && refuse)
        throw Object.assign(new Error("401"), { code: "unauthenticated" });
    });
    const relay = newRelay();
    const a = open({ storage: withRealtime(guarded), container, ...liveOptions(relay) });
    a.on("error", () => {});
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    relay.openSockets()[0]?.serverClose(4403, "read-only");
    a.doc.getText("t").insert(0, "x");
    await expect(a.flush()).rejects.toThrow("401");
    expect(a.status).toBe("read-only");
    refuse = false;
    // An explicit connect retries the refused write (and, here, the relay).
    relay.ticketResponses.push(() => new Response(null, { status: 403 }));
    await a.connect();
    await vi.waitFor(() => expect(a.writesRefused).toBe(false));
    await vi.waitFor(() => expect(a.status).toBe("denied"));
    expect(await readerText(plain, container)).toBe("x");
  });
});

describe("N5: H1 when the relay's sync step 1 arrives late", () => {
  it("does not re-persist edits the relay integrated before its late step 1", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    relay.holdStep1 = true;
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.synced && a.status === "connected").toBe(true));
    a.doc.getText("t").insert(0, "RECEIVED");
    await vi.waitFor(() =>
      expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("RECEIVED"),
    );
    relay.sendStep1(relay.openSockets()[0] as FakeSocket);
    await new Promise((r) => setTimeout(r, 5));
    relay.refuseOpen = 1013;
    relay.dropAll();
    await a.flush();
    expect(await members(plain, container)).toEqual([]);
  });

  it("persists edits the relay lost before its late step 1", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    relay.holdStep1 = true;
    lossy(relay, () => true);
    const a = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    a.doc.getText("t").insert(0, "LOST");
    await new Promise((r) => setTimeout(r, 5));
    relay.sendStep1(relay.openSockets()[0] as FakeSocket);
    await new Promise((r) => setTimeout(r, 5));
    relay.refuseOpen = 1013;
    relay.dropAll();
    await a.flush();
    expect(await readerText(plain, container)).toBe("LOST");
  });
});

describe("N6: an over-budget compaction is not retried automatically", () => {
  it("suspends auto compaction after a budget failure; an explicit compact still tries", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container });
    await store.append(textUpdate("x".repeat(200), 1));
    const reads: string[] = [];
    const watched = hooked(storage, (method, args) => {
      if (method === "read") reads.push(String(args[0]));
    });
    const errors: Error[] = [];
    const p = open({
      storage: watched,
      container,
      maxLoadBytes: 300,
      compaction: { afterUpdates: 2, minIntervalMs: 0 },
    });
    p.on("error", (error) => errors.push(error));
    await p.whenSynced;
    await store.append(textUpdate("y".repeat(200), 2));
    await p.sync(); // reads one new member, then the auto compaction exceeds the budget
    await vi.waitFor(() => expect(errors.some((e) => e.name === "LoadBudgetError")).toBe(true));
    const after = reads.length;
    await store.append(textUpdate("z", 3));
    await p.sync();
    await new Promise((r) => setTimeout(r, 10));
    expect(reads.length).toBe(after + 1); // only the new member, no compaction pass
    await expect(p.compact()).rejects.toThrow(/load budget/);
  });
});

describe("heartbeat (live.timeoutMs)", () => {
  it("reconnects a socket that goes silent (relay ignores pings)", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    relay.answerQueries = false;
    const errors: Error[] = [];
    const a = open({
      storage: withRealtime(plain),
      container,
      ...liveOptions(relay, { timeoutMs: 30 }),
    });
    a.on("error", (e) => errors.push(e));
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    const first = relay.openSockets()[0];
    await vi.waitFor(() => expect(errors.some((e) => /no message for/.test(e.message))).toBe(true));
    await vi.waitFor(() => expect(relay.openSockets()[0]).not.toBe(first));
    expect(first?.closeArgs?.[0]).toBe(4400);
  });

  it("stays connected while messages keep arriving", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const a = open({
      storage: withRealtime(plain),
      container,
      ...liveOptions(relay, { timeoutMs: 200 }),
    });
    const b = open({ storage: withRealtime(plain), container, ...liveOptions(relay) });
    await vi.waitFor(() => expect(a.status === "connected" && b.status === "connected").toBe(true));
    const socket = relay.openSockets()[0];
    for (let i = 0; i < 8; i++) {
      b.doc.getText("t").insert(0, "k");
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(relay.openSockets()[0]).toBe(socket);
  });

  it("keeps a solo, silent client connected by pinging with query-awareness", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = newRelay();
    const errors: Error[] = [];
    const a = open({
      storage: withRealtime(plain),
      container,
      ...liveOptions(relay, { timeoutMs: 200 }),
    });
    a.awareness.setLocalState(null);
    a.on("error", (e) => errors.push(e));
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    const socket = relay.openSockets()[0];
    await new Promise((r) => setTimeout(r, 700));
    expect(relay.received.filter((bytes) => bytes[0] === 3).length).toBeGreaterThan(1);
    expect(relay.openSockets()[0]).toBe(socket);
    expect(errors).toEqual([]);
  });
});
