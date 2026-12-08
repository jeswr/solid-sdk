// AUTHORED-BY Claude Opus 5.5
import type { StorageClient } from "@jeswr/storage-client";
import * as encoding from "lib0/encoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writePermissionDenied } from "y-protocols/auth";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { SolidLogStore } from "./log-store.js";
import { FakeRelay, type FakeSocket } from "./testRelay.js";
import { makeStorage, members, ROOT, withRealtime } from "./testStorage.js";
import { type YSolidOptions, YSolidProvider } from "./y-solid-provider.js";

const providers: YSolidProvider[] = [];
const relays: FakeRelay[] = [];
afterEach(() => {
  for (const provider of providers.splice(0)) provider.destroy();
  for (const relay of relays.splice(0)) relay.destroy();
  vi.useRealTimers();
});

async function setup(options: { persist?: boolean } = {}) {
  const { storage, container } = await makeStorage();
  const relay = new FakeRelay({
    store: options.persist ? () => new SolidLogStore({ storage, container }) : undefined,
  });
  relays.push(relay);
  return { storage: withRealtime(storage), plain: storage, container, relay };
}

function live(
  relay: FakeRelay,
  options: Partial<YSolidOptions> & Pick<YSolidOptions, "storage" | "container">,
) {
  const provider = new YSolidProvider({
    doc: new Y.Doc(),
    fetch: relay.fetch,
    debounceMs: 0,
    compaction: false,
    ...options,
    live: {
      roomTemplate: relay.roomTemplate,
      WebSocket: relay.socketClass,
      reconnect: { initialMs: 5, maxMs: 20 },
      ...options.live,
    },
  });
  providers.push(provider);
  return provider;
}

function connected(provider: YSolidProvider): Promise<void> {
  if (provider.status === "connected" && provider.synced) return Promise.resolve();
  return new Promise((resolve) => {
    const onSynced = () => {
      if (provider.status === "connected") {
        provider.off("synced", onSynced);
        resolve();
      }
    };
    provider.on("synced", onSynced);
  });
}

function message(write: (encoder: encoding.Encoder) => void): ArrayBuffer {
  const encoder = encoding.createEncoder();
  write(encoder);
  const bytes = encoding.toUint8Array(encoder);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function socketOf(relay: FakeRelay): FakeSocket {
  const socket = relay.openSockets().at(-1);
  if (!socket) throw new Error("no open socket");
  return socket;
}

describe("YSolidProvider mode selection", () => {
  it("auto picks live only when features.realtimeCollab is available", async () => {
    const { storage, plain, container, relay } = await setup();
    expect(live(relay, { storage, container }).mode).toBe("live");
    expect(live(relay, { storage: plain, container }).mode).toBe("log");
    const other = withRealtime(plain, `${ROOT}.sync/tickets`, ["https://example.org/other"]);
    expect(live(relay, { storage: other, container }).mode).toBe("log");
    const unavailable: StorageClient = {
      ...plain,
      features: {
        ...plain.features,
        realtimeCollab: { state: "unavailable", evidence: "x", detail: { protocols: [] } },
      },
    };
    expect(live(relay, { storage: unavailable, container }).mode).toBe("log");
    expect(live(relay, { storage, container, mode: "log" }).mode).toBe("log");
  });

  it("falls back to log mode with a reason when live cannot run", async () => {
    const { storage, plain, container, relay } = await setup();
    const forced = live(relay, { storage: plain, container, mode: "live" });
    expect(forced.mode).toBe("log");
    expect(forced.fallbackReason).toBe("no sync service endpoint");
    const noEndpoint = withRealtime(plain, null);
    expect(live(relay, { storage: noEndpoint, container }).fallbackReason).toBe(
      "no sync service endpoint",
    );
    const noFetch = new YSolidProvider({ doc: new Y.Doc(), storage, container, connect: false });
    providers.push(noFetch);
    expect(noFetch.fallbackReason).toBe("no fetch for the sync ticket");
    const original = globalThis.WebSocket;
    vi.stubGlobal("WebSocket", undefined);
    try {
      const noSocket = new YSolidProvider({
        doc: new Y.Doc(),
        storage,
        container,
        fetch: relay.fetch,
        connect: false,
      });
      providers.push(noSocket);
      expect(noSocket.fallbackReason).toBe("no WebSocket implementation");
    } finally {
      vi.stubGlobal("WebSocket", original);
      vi.unstubAllGlobals();
    }
    const explicit = live(relay, {
      storage: plain,
      container,
      mode: "live",
      live: { endpoint: relay.endpoint },
    });
    expect(explicit.mode).toBe("live");
    await connected(explicit);
  });
});

describe("YSolidProvider live mode", () => {
  it("two live providers converge in < 500 ms and awareness propagates", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    const b = live(relay, { storage, container });
    await Promise.all([connected(a), connected(b)]);
    const started = Date.now();
    a.doc.getText("t").insert(0, "hello");
    b.awareness.setLocalStateField("user", { name: "Bob" });
    await vi.waitFor(
      () => {
        expect(b.doc.getText("t").toString()).toBe("hello");
        expect(a.awareness.getStates().get(b.doc.clientID)).toEqual({ user: { name: "Bob" } });
      },
      { timeout: 500, interval: 1 },
    );
    expect(Date.now() - started).toBeLessThan(500);
    // Connected live clients write nothing to the pod.
    expect(await members(storage, container)).toEqual([]);
    // Presence disappears when a peer leaves.
    b.destroy();
    await vi.waitFor(() => expect(a.awareness.getStates().has(b.doc.clientID)).toBe(false));
  });

  it("socket drop: edits persist via the log, reconnect reconciles", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    const b = live(relay, { storage, container });
    await Promise.all([connected(a), connected(b)]);
    const statuses: string[] = [];
    a.on("status", ({ status }) => statuses.push(status));
    relay.refuseOpen = 1013;
    relay.dropAll();
    expect(a.status).toBe("disconnected");
    a.doc.getText("t").insert(0, "offline edit");
    await a.flush();
    const logged = await members(storage, container);
    expect(logged).toHaveLength(1);
    const fresh = new YSolidProvider({ doc: new Y.Doc(), storage, container, mode: "log" });
    providers.push(fresh);
    await fresh.whenSynced;
    expect(fresh.doc.getText("t").toString()).toBe("offline edit");
    relay.refuseOpen = undefined;
    await Promise.all([connected(a), connected(b)]);
    await vi.waitFor(() => expect(b.doc.getText("t").toString()).toBe("offline edit"));
    expect(statuses).toContain("connecting");
    expect(statuses.at(-1)).toBe("connected");
  });

  it("writes edits the relay may not have received to the log when the socket drops", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    await connected(a);
    relay.refuseOpen = 1013;
    a.doc.getText("t").insert(0, "in flight");
    relay.dropAll(); // before the relay processes the queued message
    await vi.waitFor(async () => expect(await members(storage, container)).toHaveLength(1));
    const room = relay.rooms.get(container);
    expect(room?.doc.getText("t").toString()).toBe("");
  });

  it("picks up log-mode writes made while disconnected and forwards them to the relay", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    await connected(a);
    relay.refuseOpen = 1013;
    relay.dropAll();
    const other = new SolidLogStore({ storage, container });
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "from a log client");
    await other.append(Y.encodeStateAsUpdate(doc));
    relay.refuseOpen = undefined;
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe("from a log client"));
    await vi.waitFor(() =>
      expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("from a log client"),
    );
  });

  it("a log-mode client loading the container gets the state the relay persisted", async () => {
    const { storage, container, relay } = await setup({ persist: true });
    const a = live(relay, { storage, container });
    await connected(a);
    a.doc.getText("t").insert(0, "relayed");
    await vi.waitFor(() => expect(relay.persisted.length).toBeGreaterThan(0));
    await Promise.all(relay.persisted);
    const reader = new YSolidProvider({ doc: new Y.Doc(), storage, container, mode: "log" });
    providers.push(reader);
    await reader.whenSynced;
    expect(reader.doc.getText("t").toString()).toBe("relayed");
  });

  it("answers awareness queries, ignores unknown message types", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    a.awareness.setLocalStateField("name", "Ann");
    await connected(a);
    const socket = socketOf(relay);
    const before = socket.sent.length;
    socket.deliver(message((e) => encoding.writeVarUint(e, 3)));
    socket.deliver(message((e) => encoding.writeVarUint(e, 99)));
    await vi.waitFor(() => expect(socket.sent.length).toBe(before + 1));
    expect(a.status).toBe("connected");
  });

  it.each([
    ["a non-binary message", "text"],
    [
      "an undecodable update",
      message((e) => {
        encoding.writeVarUint(e, 0);
        encoding.writeVarUint(e, 2);
        encoding.writeVarUint8Array(e, new Uint8Array([200, 200, 200]));
      }),
    ],
    [
      "an unknown sync step",
      message((e) => {
        encoding.writeVarUint(e, 0);
        encoding.writeVarUint(e, 7);
      }),
    ],
    ["a truncated message", message((e) => encoding.writeVarUint(e, 1))],
    ["an oversized message", new Uint8Array(70)],
  ])("closes and reconnects after %s", async (_label, data) => {
    const { storage, container, relay } = await setup();
    const errors: Error[] = [];
    const a = live(relay, { storage, container, live: { maxMessageBytes: 64 } });
    a.on("error", (error) => errors.push(error));
    await connected(a);
    const before = a.doc.getText("t").toString();
    const socket = socketOf(relay);
    socket.deliver(data);
    await vi.waitFor(() => expect(errors.some((e) => /protocol error/.test(e.message))).toBe(true));
    expect(a.doc.getText("t").toString()).toBe(before);
    expect(socket.closeArgs?.[0]).toBe(4400);
    expect(socket.listenerCount()).toBe(0);
    await vi.waitFor(() => expect(relay.openSockets()).toHaveLength(1));
    expect(socketOf(relay)).not.toBe(socket);
  });

  it("a 4403 close (read-only grantee) switches to log mode without reconnecting", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    await connected(a);
    socketOf(relay).serverClose(4403, "read-only");
    expect(a.status).toBe("denied");
    expect(a.mode).toBe("log");
    a.doc.getText("t").insert(0, "x");
    await a.flush();
    expect(await members(storage, container)).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 40));
    expect(relay.sockets).toHaveLength(1);
  });

  it("connect() after a denial tries the relay again", async () => {
    const { storage, container, relay } = await setup();
    relay.ticketResponses.push(() => new Response(null, { status: 401 }));
    const a = live(relay, { storage, container });
    await vi.waitFor(() => expect(a.status).toBe("denied"));
    await a.connect();
    expect(a.mode).toBe("live");
    await connected(a);
  });

  it("backs off against a relay that drops every connection before syncing", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container, live: { reconnect: { initialMs: 2, maxMs: 64 } } });
    await connected(a);
    // From now on, every socket is dropped right after it opens.
    const opened = relay.sockets.length;
    const original = relay.accept.bind(relay);
    relay.accept = (socket) => {
      original(socket);
      socket.serverClose(1011, "overloaded");
    };
    relay.dropAll();
    await new Promise((r) => setTimeout(r, 150));
    // 2+4+8+16+32+64+64 ms: a handful of attempts, not one every 2 ms.
    expect(relay.sockets.length - opened).toBeLessThan(10);
    expect(relay.sockets.length - opened).toBeGreaterThan(1);
  });

  it("an auth permission-denied message switches to log mode", async () => {
    const { storage, container, relay } = await setup();
    const errors: Error[] = [];
    const a = live(relay, { storage, container });
    a.on("error", (error) => errors.push(error));
    await connected(a);
    const socket = socketOf(relay);
    socket.deliver(
      message((e) => {
        encoding.writeVarUint(e, 2);
        writePermissionDenied(e, "no write");
      }),
    );
    await vi.waitFor(() => expect(a.status).toBe("denied"));
    expect(errors.some((e) => /no write/.test(e.message))).toBe(true);
    expect(socket.closeArgs?.[0]).toBe(1000);
  });

  it("a denied ticket switches to log mode; an unusable ticket falls back; a transient one retries", async () => {
    const { storage, container, relay } = await setup();
    relay.ticketResponses.push(() => new Response(null, { status: 403 }));
    const denied = live(relay, { storage, container });
    await vi.waitFor(() => expect(denied.status).toBe("denied"));
    expect(denied.mode).toBe("log");

    relay.ticketResponses.push(() => new Response(null, { status: 404 }));
    const unusable = live(relay, { storage, container });
    await vi.waitFor(() => expect(unusable.status).toBe("log"));
    expect(unusable.mode).toBe("log");

    relay.ticketResponses.push(() => new Response(null, { status: 503 }));
    relay.ticketResponses.push(() => {
      throw new TypeError("offline");
    });
    const transient = live(relay, { storage, container });
    await connected(transient);
    expect(relay.ticketRequests).toBe(5);
  });

  it("retries when the socket constructor throws", async () => {
    const { storage, container, relay } = await setup();
    let fail = true;
    const Real = relay.socketClass;
    class Flaky extends Real {
      constructor(url: string) {
        if (fail) {
          fail = false;
          throw new Error("blocked");
        }
        super(url);
      }
    }
    const a = live(relay, { storage, container, live: { WebSocket: Flaky } });
    await connected(a);
  });

  it("disconnect() closes the socket and connect() resumes live", async () => {
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    await connected(a);
    a.awareness.setLocalStateField("here", true);
    await a.disconnect();
    expect(a.status).toBe("disconnected");
    expect(relay.openSockets()).toHaveLength(0);
    a.doc.getText("t").insert(0, "while away");
    await a.flush();
    expect(await members(storage, container)).toHaveLength(1);
    await a.connect();
    await connected(a);
    await vi.waitFor(() =>
      expect(relay.rooms.get(container)?.doc.getText("t").toString()).toBe("while away"),
    );
  });

  it("destroy releases the socket, its listeners and every timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { storage, container, relay } = await setup();
    const a = live(relay, { storage, container });
    await vi.waitFor(() => expect(a.status).toBe("connected"));
    const socket = socketOf(relay);
    a.doc.getText("t").insert(0, "x");
    a.destroy();
    expect(socket.closeArgs?.[0]).toBe(1000);
    expect(socket.listenerCount()).toBe(0);
    // Only the relay room's own awareness interval remains.
    expect(vi.getTimerCount()).toBe(relay.rooms.size);

    // Destroyed while waiting to reconnect.
    const b = live(relay, { storage, container });
    await vi.waitFor(() => expect(b.status).toBe("connected"));
    relay.refuseOpen = 1013;
    relay.dropAll();
    expect(b.status).toBe("disconnected");
    b.destroy();
    expect(vi.getTimerCount()).toBe(relay.rooms.size);
  });

  it("destroy during the ticket request never opens a socket", async () => {
    const { storage, container, relay } = await setup();
    let release!: () => void;
    relay.ticketResponses.push(
      () =>
        new Promise<Response>((resolve) => {
          release = () =>
            resolve(
              Response.json({ url: `${relay.roomBase}${encodeURIComponent(container)}?ticket=x` }),
            );
        }),
    );
    const a = live(relay, { storage, container });
    await vi.waitFor(() => expect(a.status).toBe("connecting"));
    a.destroy();
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect(relay.sockets).toHaveLength(0);
  });

  it("a caller-provided awareness keeps working after destroy", async () => {
    const { storage, container, relay } = await setup();
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const a = live(relay, { storage, container, doc, awareness });
    await connected(a);
    a.destroy();
    awareness.setLocalStateField("ok", 1);
    expect(awareness.getLocalState()).toEqual({ ok: 1 });
    awareness.destroy();
  });

  it("does not auto-compact while the relay owns persistence", async () => {
    const { storage, container, relay } = await setup();
    const seed = new SolidLogStore({ storage, container });
    for (const word of ["a", "b", "c"]) {
      const doc = new Y.Doc();
      doc.getText("t").insert(0, word);
      await seed.append(Y.encodeStateAsUpdate(doc));
    }
    const a = live(relay, {
      storage,
      container,
      compaction: { afterUpdates: 2, minIntervalMs: 0 },
    });
    await connected(a);
    a.doc.getText("t").insert(0, "z");
    await a.sync();
    await new Promise((r) => setTimeout(r, 20));
    expect((await members(storage, container)).some((u) => u.endsWith(".ysnap"))).toBe(false);
  });
});
