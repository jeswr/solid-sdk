// AUTHORED-BY Claude Fable 5.2
import type { StorageClient } from "@jeswr/storage-client";
import * as encoding from "lib0/encoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import { Doc, encodeStateVector } from "yjs";
import {
  expandRoomTemplate,
  MESSAGE_AUTH,
  MESSAGE_QUERY_AWARENESS,
  MESSAGE_SYNC,
  validateTicketEndpoint,
  type WebSocketLike,
  Y_PROTOCOL_V1,
} from "./live.js";
import { FakeSyncServer, type FakeSyncServerOptions } from "./testing.js";
import { ManualTimers, makeStorage, members, override, ROOT, settle } from "./testStorage.js";
import { type YSolidOptions, YSolidProvider, type YSolidStatus } from "./ysolid.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.unstubAllGlobals();
});

function text(doc: Doc): string {
  return doc.getText("body").toString();
}

async function world(
  serverOptions: FakeSyncServerOptions = {},
  protocol: "solid" | "lws" = "solid",
) {
  const { storage: plain, container } = await makeStorage(protocol);
  const server = new FakeSyncServer(serverOptions);
  cleanup.push(() => server.close());
  const storage = server.advertise(plain);
  const timers = new ManualTimers();
  const client = (options: Partial<YSolidOptions> = {}) => {
    const doc = new Doc();
    const provider = new YSolidProvider({
      storage,
      container,
      doc,
      fetch: server.fetch,
      socketFactory: server.socketFactory,
      compaction: false,
      debounceMs: 0,
      timers,
      random: () => 0.5,
      ...options,
    });
    cleanup.push(() => provider.destroy());
    const errors: string[] = [];
    const statuses: YSolidStatus[] = [];
    provider.on("error", (error) => errors.push(error.message));
    provider.on("status", (status) => statuses.push(status));
    return { doc, provider, errors, statuses };
  };
  return { plain, storage, container, server, timers, client };
}

describe("mode selection", () => {
  it("auto picks live only when features.realtimeCollab is available", async () => {
    const { plain, container, server, client } = await world();
    const live = client();
    expect(live.provider.mode).toBe("live");
    expect(live.provider.modeReason).toBeUndefined();
    await settle();
    expect(server.ticketRequests).toEqual([container]);

    // The memory storage alone advertises no sync service: its state is `unknown`.
    expect(plain.features.realtimeCollab.state).toBe("unknown");
    const log = client({ storage: plain });
    expect(log.provider.mode).toBe("log");
    expect(log.provider.modeReason).toMatch(/does not advertise realtimeCollab/);
    const unavailable = client({
      storage: override(plain, {
        features: {
          ...plain.features,
          realtimeCollab: {
            state: "unavailable",
            evidence: "test",
            detail: { endpoint: server.endpoint, protocols: [Y_PROTOCOL_V1] },
          },
        },
      } as Partial<StorageClient>),
    });
    expect(unavailable.provider.mode).toBe("log");
    await Promise.all([log.provider.whenSynced, unavailable.provider.whenSynced]);
    await settle();
    expect(server.ticketRequests).toEqual([container]);
    // "connecting" was announced in the constructor, before a listener could attach.
    expect(log.statuses).toEqual([
      { status: "connected", mode: "log", reason: expect.stringMatching(/realtimeCollab/) },
    ]);
  });

  it("mode log never contacts the service, and mode live degrades to log without the capability", async () => {
    const { plain, server, client } = await world();
    const forcedLog = client({ mode: "log" });
    expect(forcedLog.provider.mode).toBe("log");
    expect(forcedLog.provider.modeReason).toBeUndefined();
    const wantedLive = client({ mode: "live", storage: plain });
    expect(wantedLive.provider.mode).toBe("log");
    await Promise.all([forcedLog.provider.whenSynced, wantedLive.provider.whenSynced]);
    await settle();
    expect(server.ticketRequests).toEqual([]);
    forcedLog.doc.getText("body").insert(0, "logged");
    await forcedLog.provider.flush();
    await wantedLive.provider.sync();
    expect(text(wantedLive.doc)).toBe("logged");
  });

  it.each([
    ["no fetch for the ticket", { fetch: undefined }, /no fetch was supplied/],
    [
      "an endpoint on another origin",
      { endpoint: "https://evil.example/.sync/ticket" },
      /not on the storage origin/,
    ],
    [
      "a plain-http endpoint",
      { endpoint: "http://memory.example/.sync/ticket" },
      /not on the storage origin/,
    ],
    [
      "an endpoint with credentials",
      { endpoint: "https://user:pw@memory.example/.sync/ticket" },
      /not on the storage origin/,
    ],
    ["no endpoint", { endpoint: undefined }, /not on the storage origin/],
    [
      "a service without y-protocol-v1",
      { protocols: ["https://example.org/other"] },
      /y-protocol-v1/,
    ],
  ])("falls back to log with %s", async (_name, change, reason) => {
    const { plain, server, client } = await world();
    const detail = {
      endpoint: "endpoint" in change ? change.endpoint : server.endpoint,
      protocols: "protocols" in change ? change.protocols : [Y_PROTOCOL_V1],
    };
    const storage = override(plain, {
      features: {
        ...plain.features,
        realtimeCollab: { state: "available", evidence: "test", detail },
      },
    } as Partial<StorageClient>);
    const { provider } = client({ storage, ...("fetch" in change ? { fetch: undefined } : {}) });
    expect(provider.mode).toBe("log");
    expect(provider.modeReason).toMatch(reason);
    await provider.whenSynced;
    expect(server.ticketRequests).toEqual([]);
  });

  it("needs a WebSocket implementation, and uses the global one by default", async () => {
    const { server, client } = await world();
    vi.stubGlobal("WebSocket", undefined);
    const without = client({ socketFactory: undefined });
    expect(without.provider.mode).toBe("log");
    expect(without.provider.modeReason).toMatch(/no WebSocket implementation/);
    const opened: string[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: string) {
          opened.push(url);
          // biome-ignore lint/correctness/noConstructorReturn: hands out the fake's socket
          return server.socketFactory(url);
        }
      },
    );
    const withGlobal = client({ socketFactory: undefined });
    expect(withGlobal.provider.mode).toBe("live");
    await settle();
    expect(opened).toHaveLength(1);
    expect(withGlobal.provider.status).toBe("connected");
  });

  it("validates endpoints and expands room templates", () => {
    expect(validateTicketEndpoint("https://memory.example/t", ROOT)?.href).toBe(
      "https://memory.example/t",
    );
    expect(validateTicketEndpoint("https://memory.example/t#frag", ROOT)).toBeNull();
    expect(validateTicketEndpoint("not a url", ROOT)).toBeNull();
    expect(validateTicketEndpoint("https://memory.example/t", "nope")).toBeNull();
    expect(validateTicketEndpoint(42, ROOT)).toBeNull();
    expect(validateTicketEndpoint("http://localhost:3000/t", "http://localhost:3000/")).toBeNull();
    expect(
      validateTicketEndpoint("http://localhost:3000/t", "http://localhost:3000/", true)?.port,
    ).toBe("3000");
    expect(validateTicketEndpoint("http://127.0.0.1/t", "http://127.0.0.1/", true)).not.toBeNull();
    expect(validateTicketEndpoint("http://[::1]/t", "http://[::1]/", true)).not.toBeNull();
    expect(
      validateTicketEndpoint("http://memory.example/t", "http://memory.example/", true),
    ).toBeNull();
    expect(expandRoomTemplate("wss://h/sync/{room}", "https://h/doc/")).toBe(
      "wss://h/sync/https%3A%2F%2Fh%2Fdoc%2F",
    );
  });
});

describe("live mode against the in-process sync server", () => {
  it("two live providers converge in under 500 ms and awareness propagates", async () => {
    const { plain, container, server, client } = await world();
    const a = client({ roomTemplate: server.roomTemplate });
    const b = client({ roomTemplate: server.roomTemplate });
    await Promise.all([a.provider.whenSynced, b.provider.whenSynced]);
    await settle();
    expect(a.provider.status).toBe("connected");
    expect(server.connectionCount(container)).toBe(2);

    const started = performance.now();
    const converged = new Promise<number>((resolve) => {
      b.doc.on("update", () => {
        if (text(b.doc) === "hello from a") resolve(performance.now() - started);
      });
    });
    a.doc.getText("body").insert(0, "hello from a");
    expect(await converged).toBeLessThan(500);
    b.doc.getText("body").insert(0, "b: ");
    await settle();
    expect(text(a.doc)).toBe("b: hello from a");
    expect(encodeStateVector(a.doc)).toEqual(encodeStateVector(b.doc));
    expect(encodeStateVector(server.docFor(container))).toEqual(encodeStateVector(a.doc));

    a.provider.awareness.setLocalState({ name: "Alice", cursor: 3 });
    await settle();
    expect(b.provider.awareness.getStates().get(a.doc.clientID)).toEqual({
      name: "Alice",
      cursor: 3,
    });
    b.provider.awareness.setLocalStateField("name", "Bob");
    await settle();
    expect(a.provider.awareness.getStates().get(b.doc.clientID)).toMatchObject({ name: "Bob" });
    // A client that joins later receives the states already present.
    const c = client();
    await settle();
    expect(c.provider.awareness.getStates().get(a.doc.clientID)).toEqual({
      name: "Alice",
      cursor: 3,
    });
    expect(text(c.doc)).toBe("b: hello from a");

    // The service is the persistence authority: the SDK wrote nothing to the pod.
    await Promise.all([a.provider.flush(), b.provider.flush()]);
    expect(await members(plain, container)).toEqual([]);
    expect(a.errors).toEqual([]);
    expect(a.provider.hasPendingWrites).toBe(false);
  });

  it("sends the room in an authenticated JSON POST and opens the returned URL", async () => {
    const { container, server, client } = await world();
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    const opened: string[] = [];
    const { provider } = client({
      fetch: (input, init) => {
        requests.push({ url: String(input), init });
        return server.fetch(input, init);
      },
      socketFactory: (url) => {
        opened.push(url);
        return server.socketFactory(url);
      },
    });
    await provider.whenSynced;
    await settle();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(server.endpoint);
    expect(requests[0]?.init).toMatchObject({
      method: "POST",
      redirect: "manual",
      body: JSON.stringify({ room: container }),
      headers: { "content-type": "application/json", accept: "application/json" },
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(
      /^wss:\/\/memory\.example\/\.sync\/rooms\/https%3A%2F%2Fmemory\.example%2Fdoc%2F\?ticket=t1-/,
    );
  });

  it("socket drop: edits persist via the log, and the reconnect reconciles", async () => {
    const { plain, container, server, timers, client } = await world();
    const a = client();
    const b = client();
    await Promise.all([a.provider.whenSynced, b.provider.whenSynced]);
    await settle();
    a.doc.getText("body").insert(0, "online. ");
    await settle();
    expect(text(b.doc)).toBe("online. ");

    server.offline = true;
    server.dropConnections();
    await settle();
    expect(a.provider.status).toBe("disconnected");
    expect(a.provider.mode).toBe("live");
    expect(a.provider.synced).toBe(true);
    // The edit just before the drop may not have been stored by the service: it is logged.
    await a.provider.flush();
    const afterDrop = await members(plain, container);
    expect(afterDrop).toHaveLength(1);

    a.doc.getText("body").insert(8, "offline edit.");
    b.doc.getText("body").insert(0, "[b] ");
    await Promise.all([a.provider.flush(), b.provider.flush()]);
    expect(await members(plain, container)).toHaveLength(3);
    expect(text(b.doc)).toBe("[b] online. ");
    // A log-mode client reads everything the live clients wrote while disconnected.
    const reader = client({ mode: "log" });
    await reader.provider.whenSynced;
    expect(text(reader.doc)).toBe("[b] online. offline edit.");

    // Reconnect attempts fail while the network is down, then succeed with a fresh ticket.
    expect(timers.delays).toEqual([1000, 1000]);
    timers.runAll();
    await settle();
    expect(a.provider.status).toBe("disconnected");
    expect(a.errors).toEqual(["[y-solid] live sync is not reachable: fetch failed"]);
    server.offline = false;
    timers.runAll();
    await settle();
    expect(a.provider.status).toBe("connected");
    expect(b.provider.status).toBe("connected");
    expect(text(a.doc)).toBe("[b] online. offline edit.");
    expect(text(b.doc)).toBe("[b] online. offline edit.");
    expect(encodeStateVector(a.doc)).toEqual(encodeStateVector(b.doc));
    expect(encodeStateVector(server.docFor(container))).toEqual(encodeStateVector(a.doc));
    // Two first connects and two successful reconnects; the failed ones never arrived.
    expect(server.ticketRequests).toHaveLength(4);
    // Back online, edits travel over the socket again and are not logged.
    const before = (await members(plain, container)).length;
    a.doc.getText("body").insert(0, "!");
    await settle();
    await a.provider.flush();
    expect(text(b.doc)).toBe("![b] online. offline edit.");
    expect(await members(plain, container)).toHaveLength(before);
    expect(a.errors).toHaveLength(1);
  });

  it("hands only recent unconfirmed updates to the log when the socket drops", async () => {
    let clock = 0;
    const { plain, container, server, client } = await world();
    const a = client({ now: () => clock });
    await a.provider.whenSynced;
    await settle();
    a.doc.getText("body").insert(0, "old ");
    clock = 60_000;
    a.doc.getText("body").insert(4, "recent");
    await settle();
    server.dropConnections();
    await settle();
    await a.provider.flush();
    // Only the update sent within the last 30 s is written; the older one was stored long ago.
    expect(await members(plain, container)).toHaveLength(1);
    const reader = client({ mode: "log", storage: plain });
    await reader.provider.whenSynced;
    expect(reader.doc.getText("body").toString()).not.toBe("old recent");
    expect(text(server.docFor(container))).toBe("old recent");
  });

  it("backs off exponentially between 1 s and 60 s and reports an outage once", async () => {
    const { server, timers, client } = await world();
    server.ticketStatus = 503;
    const delays: number[] = [];
    const a = client({ random: () => 0.999 });
    for (let attempt = 0; attempt < 9; attempt++) {
      await settle();
      delays.push(...timers.delays);
      timers.runAll();
    }
    expect(delays).toEqual([1000, 1998, 3996, 7992, 15984, 31968, 59940, 59940, 59940]);
    expect(a.errors).toEqual([
      "[y-solid] live sync is not reachable: ticket request failed with status 503",
    ]);
    expect(a.provider.mode).toBe("live");
    // The log carried the document meanwhile.
    expect(a.provider.synced).toBe(true);
    server.ticketStatus = undefined;
    await settle();
    a.provider.reconnect();
    await settle();
    expect(a.provider.status).toBe("connected");
    expect(timers.pending.size).toBe(0);
    // With the socket up there is no delay to skip.
    a.provider.reconnect();
    expect(server.connectionCount()).toBe(1);
  });

  it.each([
    [403, /denied access/],
    [401, /denied access/],
    [404, /does not issue tickets/],
    [501, /does not issue tickets/],
    [302, /redirected/],
  ])("degrades to log mode for good on ticket status %i", async (status, reason) => {
    const { plain, container, server, timers, client } = await world();
    server.ticketStatus = status;
    const a = client();
    await a.provider.whenSynced;
    await settle();
    expect(a.provider.mode).toBe("log");
    expect(a.provider.modeReason).toMatch(reason);
    expect(a.provider.status).toBe("connected");
    expect(a.statuses.at(-1)).toMatchObject({ status: "connected", mode: "log" });
    expect(timers.pending.size).toBe(0);
    expect(a.errors).toEqual([]);
    a.doc.getText("body").insert(0, "logged");
    await a.provider.flush();
    expect(await members(plain, container)).toHaveLength(1);
    expect(server.ticketRequests).toHaveLength(1);
  });

  it("degrades when the authorizer denies the room", async () => {
    const { client } = await world({ authorize: () => "deny" });
    const a = client();
    await a.provider.whenSynced;
    await settle();
    expect(a.provider.mode).toBe("log");
  });

  it.each([
    [
      "a socket URL on another host",
      { url: "wss://evil.example/room?ticket=x" },
      "log",
      /another host/,
    ],
    ["a plain ws URL", { url: "ws://memory.example/room?ticket=x" }, "log", /another host/],
    [
      "a URL with credentials",
      { url: "wss://u:p@memory.example/room?ticket=x" },
      "log",
      /another host/,
    ],
    ["an unparsable URL", { url: "::::" }, "log", /invalid socket URL/],
    [
      "a URL off the room template",
      { url: "wss://memory.example/other-room?ticket=x" },
      "log",
      /room template/,
    ],
    ["no URL", { expires: 1 }, "live", undefined],
    ["a non-object body", null, "live", undefined],
    [
      "an expired ticket (seconds)",
      {
        url: "wss://memory.example/.sync/rooms/https%3A%2F%2Fmemory.example%2Fdoc%2F?ticket=x",
        expires: 1,
      },
      "live",
      undefined,
    ],
    [
      "an expired ticket (ISO)",
      {
        url: "wss://memory.example/.sync/rooms/https%3A%2F%2Fmemory.example%2Fdoc%2F?ticket=x",
        expires: "2001-01-01T00:00:00Z",
      },
      "live",
      undefined,
    ],
    [
      "an expired ticket (ms)",
      {
        url: "wss://memory.example/.sync/rooms/https%3A%2F%2Fmemory.example%2Fdoc%2F?ticket=x",
        expires: 1_000_000_000_000,
      },
      "live",
      undefined,
    ],
  ])("rejects a ticket response with %s", async (_name, body, mode, reason) => {
    const { server, timers, client } = await world();
    server.ticketBody = body;
    const a = client({ roomTemplate: server.roomTemplate });
    await a.provider.whenSynced;
    await settle();
    expect(a.provider.mode).toBe(mode);
    expect(server.connectionCount()).toBe(0);
    if (reason) {
      expect(a.provider.modeReason).toMatch(reason);
      expect(JSON.stringify(a.statuses)).not.toContain("ticket=");
    } else {
      // A malformed or stale answer is retried.
      expect(timers.delays).toEqual([1000]);
      expect(a.errors).toHaveLength(1);
    }
  });

  it("builds the socket URL from the room template when the service returns only a ticket", async () => {
    const { container, server, client } = await world();
    const opened: string[] = [];
    server.ticketBody = { ticket: "abc" };
    const a = client({
      roomTemplate: server.roomTemplate,
      socketFactory: (url) => {
        opened.push(url);
        return server.socketFactory(url);
      },
    });
    await a.provider.whenSynced;
    await settle();
    expect(opened).toEqual([`${expandRoomTemplate(server.roomTemplate, container)}?ticket=abc`]);
    // The fake never issued that ticket, so the socket is refused and retried.
    expect(a.provider.status).toBe("disconnected");
    expect(a.provider.mode).toBe("live");
  });

  it("refuses an invalid room template and an oversized or unparsable ticket body", async () => {
    const { server, timers, client } = await world();
    const bad = client({ roomTemplate: "wss://evil.example/{room}" });
    await bad.provider.whenSynced;
    await settle();
    expect(bad.provider.mode).toBe("log");
    for (const body of ["{not json", `{"url":"${"x".repeat(70_000)}"}`]) {
      const before = timers.pending.size;
      const a = client({ fetch: async () => new Response(body, { status: 200 }) });
      await a.provider.whenSynced;
      await settle();
      expect(a.provider.mode).toBe("live");
      expect(a.errors).toHaveLength(1);
      expect(timers.pending.size).toBe(before + 1);
    }
    expect(server.connectionCount()).toBe(0);
  });

  it("a read-only ticket observes; its edits are refused by the service and go to the log", async () => {
    let access: "write" | "read" = "write";
    const { plain, container, client } = await world({ authorize: () => access });
    const writer = client();
    await writer.provider.whenSynced;
    await settle();
    access = "read";
    const observer = client();
    await observer.provider.whenSynced;
    await settle();
    writer.doc.getText("body").insert(0, "visible");
    await settle();
    expect(text(observer.doc)).toBe("visible");

    observer.doc.getText("body").insert(0, "mine: ");
    await settle();
    expect(observer.errors).toEqual([
      "[y-solid] the sync service refused this client's updates: read-only ticket",
    ]);
    expect(text(writer.doc)).toBe("visible");
    // Later local edits skip the socket and are appended to the log instead.
    observer.doc.getText("body").insert(0, "#");
    await observer.provider.flush();
    expect(await members(plain, container)).toHaveLength(1);
    expect(observer.provider.status).toBe("connected");
  });

  it("validates incoming frames on a scratch document and survives malformed ones", async () => {
    const { server, client } = await world();
    const sockets: WebSocketLike[] = [];
    const a = client({
      maxMessageBytes: undefined,
      socketFactory: (url) => {
        const socket = server.socketFactory(url);
        sockets.push(socket);
        return socket;
      },
    } as Partial<YSolidOptions>);
    await a.provider.whenSynced;
    await settle();
    a.doc.getText("body").insert(0, "intact");
    const socket = sockets[0] as WebSocketLike;
    const frame = (...parts: (number | Uint8Array)[]) => {
      const encoder = encoding.createEncoder();
      for (const part of parts) {
        if (typeof part === "number") encoding.writeVarUint(encoder, part);
        else encoding.writeVarUint8Array(encoder, part);
      }
      return encoding.toUint8Array(encoder);
    };
    // A corrupt update, a truncated frame, a bad state vector, bad awareness, unknown types.
    socket.onmessage?.({ data: frame(MESSAGE_SYNC, 2, new Uint8Array([255, 255, 255])).buffer });
    socket.onmessage?.({ data: new Uint8Array([MESSAGE_SYNC]) });
    socket.onmessage?.({ data: frame(MESSAGE_SYNC, 0, new Uint8Array([255, 255, 255])) });
    socket.onmessage?.({ data: frame(1, new Uint8Array([9, 9, 9])) });
    socket.onmessage?.({ data: frame(MESSAGE_SYNC, 7, new Uint8Array([0])) });
    socket.onmessage?.({ data: frame(MESSAGE_AUTH, 1) });
    socket.onmessage?.({ data: frame(99) });
    socket.onmessage?.({ data: "text frames are ignored" });
    expect(text(a.doc)).toBe("intact");
    expect(a.errors).toHaveLength(4);
    expect(a.errors[0]).toMatch(/skipped a corrupt update/);
    expect(
      a.errors.slice(1).every((message) => /ignored a malformed sync message/.test(message)),
    ).toBe(true);
    expect(a.provider.status).toBe("connected");
  });

  it("closes the socket on an oversized message and answers an awareness query", async () => {
    const { server, timers, client } = await world();
    const sockets: WebSocketLike[] = [];
    const sent: Uint8Array[] = [];
    const a = client({
      socketFactory: (url) => {
        const socket = server.socketFactory(url);
        const send = socket.send.bind(socket);
        socket.send = (data) => {
          sent.push(data);
          send(data);
        };
        sockets.push(socket);
        return socket;
      },
    });
    await a.provider.whenSynced;
    await settle();
    a.provider.awareness.setLocalState({ name: "A" });
    await settle();
    sent.length = 0;
    sockets[0]?.onmessage?.({ data: new Uint8Array([MESSAGE_QUERY_AWARENESS]) });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[0]).toBe(1);

    // 64 MiB is the default cap; one byte more ends the connection.
    sockets[0]?.onmessage?.({ data: new Uint8Array(64 * 1024 * 1024 + 1) });
    expect(a.errors).toEqual(["[y-solid] closed the sync socket: message too large"]);
    expect(a.provider.status).toBe("disconnected");
    expect(timers.delays).toEqual([1000]);
  });

  it("falls back to the log when sending on the socket throws", async () => {
    const { plain, container, server, client } = await world();
    let broken = false;
    const a = client({
      socketFactory: (url) => {
        const socket = server.socketFactory(url);
        const send = socket.send.bind(socket);
        socket.send = (data) => {
          if (broken) throw new Error("socket is closing");
          send(data);
        };
        const close = socket.close.bind(socket);
        socket.close = () => {
          close();
          throw new Error("already closed");
        };
        return socket;
      },
    });
    await a.provider.whenSynced;
    await settle();
    broken = true;
    a.doc.getText("body").insert(0, "not lost");
    await a.provider.flush();
    expect(a.provider.status).toBe("disconnected");
    expect(await members(plain, container)).toHaveLength(1);
  });

  it("removes remote presence when the socket drops and its own when it disconnects", async () => {
    const { server, client } = await world();
    const a = client();
    const b = client();
    await Promise.all([a.provider.whenSynced, b.provider.whenSynced]);
    a.provider.awareness.setLocalState({ name: "A" });
    b.provider.awareness.setLocalState({ name: "B" });
    await settle();
    expect(a.provider.awareness.getStates().has(b.doc.clientID)).toBe(true);
    await b.provider.disconnect();
    await settle();
    expect(a.provider.awareness.getStates().has(b.doc.clientID)).toBe(false);
    expect(b.provider.status).toBe("disconnected");
    expect(b.provider.synced).toBe(false);

    await b.provider.connect();
    await settle();
    expect(a.provider.awareness.getStates().get(b.doc.clientID)).toEqual({ name: "B" });
    server.dropConnections();
    await settle();
    expect(a.provider.awareness.getStates().has(b.doc.clientID)).toBe(false);
    expect(a.provider.awareness.getLocalState()).toEqual({ name: "A" });
  });

  it("uses a supplied awareness instance and leaves it alive on destroy", async () => {
    const { client } = await world();
    const doc = new Doc();
    const awareness = new Awareness(doc);
    cleanup.push(() => awareness.destroy());
    const a = client({ doc, awareness });
    expect(a.provider.awareness).toBe(awareness);
    await a.provider.whenSynced;
    await settle();
    a.provider.destroy();
    awareness.setLocalState({ still: "usable" });
    expect(awareness.getLocalState()).toEqual({ still: "usable" });
    const owned = client();
    const destroyed = vi.spyOn(owned.provider.awareness, "destroy");
    owned.provider.destroy();
    expect(destroyed).toHaveBeenCalledOnce();
  });

  it("forwards what it loads from the log to the service, without writing it again", async () => {
    const { plain, container, server, client } = await world();
    const logOnly = client({ mode: "log" });
    await logOnly.provider.whenSynced;
    logOnly.doc.getText("body").insert(0, "from the log");
    await logOnly.provider.flush();
    const live = client();
    await live.provider.whenSynced;
    await settle();
    expect(text(live.doc)).toBe("from the log");
    expect(text(server.docFor(container))).toBe("from the log");
    logOnly.doc.getText("body").insert(0, "more ");
    await logOnly.provider.flush();
    await live.provider.sync();
    await settle();
    expect(text(server.docFor(container))).toBe("more from the log");
    await live.provider.flush();
    expect(await members(plain, container)).toHaveLength(2);
  });

  it("with the service as persistence authority, live and log clients converge on the same log", async () => {
    const { storage: plain, container } = await makeStorage("lws");
    const server = new FakeSyncServer({ storage: plain });
    cleanup.push(() => server.close());
    const storage = server.advertise(plain);
    const open = (mode: "auto" | "log") => {
      const doc = new Doc();
      const provider = new YSolidProvider({
        storage,
        container,
        doc,
        mode,
        fetch: server.fetch,
        socketFactory: server.socketFactory,
        compaction: false,
        debounceMs: 0,
      });
      cleanup.push(() => provider.destroy());
      return { doc, provider };
    };
    const seed = open("log");
    await seed.provider.whenSynced;
    seed.doc.getText("body").insert(0, "seeded. ");
    await seed.provider.flush();

    const a = open("auto");
    const b = open("auto");
    await Promise.all([a.provider.whenSynced, b.provider.whenSynced]);
    await settle();
    a.doc.getText("body").insert(8, "live a. ");
    b.doc.getText("body").insert(0, "live b. ");
    await settle();
    await server.settle();
    expect(server.errors).toEqual([]);
    await seed.provider.sync();
    expect(text(seed.doc)).toBe(text(a.doc));
    expect(text(a.doc)).toBe(text(b.doc));
    expect(text(a.doc)).toContain("live a. ");
    expect(text(a.doc)).toContain("live b. ");
    seed.doc.getText("body").insert(0, "log. ");
    await seed.provider.flush();
    await a.provider.sync();
    await settle();
    expect(text(b.doc)).toBe(text(seed.doc));
    expect(encodeStateVector(b.doc)).toEqual(encodeStateVector(seed.doc));
  });

  it("keeps the socket syncing when the log cannot be loaded, and closes if live then fails", async () => {
    const { plain, container, server, client } = await world();
    const broken = server.advertise(
      override(plain, {
        // biome-ignore lint/correctness/useYield: the listing fails before its first entry
        async *listAll() {
          throw new Error("listing unavailable");
        },
      }),
    );
    const other = client();
    await other.provider.whenSynced;
    await settle();
    other.doc.getText("body").insert(0, "via socket");
    const a = client({ storage: broken });
    await a.provider.whenSynced;
    await settle();
    expect(a.errors).toEqual(["listing unavailable"]);
    expect(a.provider.synced).toBe(true);
    expect(text(a.doc)).toBe("via socket");

    // The log never loaded; when the service then denies access nothing is left to sync from.
    server.ticketStatus = 403;
    server.dropConnections();
    await settle();
    a.provider.reconnect();
    await settle();
    expect(a.provider.mode).toBe("log");
    expect(a.provider.status).toBe("disconnected");
    expect(a.provider.synced).toBe(false);
    expect(a.statuses.at(-1)).toMatchObject({ status: "disconnected", mode: "log" });
    await expect(a.provider.connect()).rejects.toThrow("listing unavailable");
    expect(server.connectionCount(container)).toBe(0);
  });

  it("does not compact while the service is the authority, and does once it is not", async () => {
    let clock = 0;
    const { plain, container, server, client } = await world();
    const seed = client({ mode: "log" });
    await seed.provider.whenSynced;
    for (const [index, char] of [..."abc"].entries()) seed.doc.getText("body").insert(index, char);
    await seed.provider.flush();
    const a = client({ compaction: { afterUpdates: 3, minIntervalMs: 10 }, now: () => clock });
    await a.provider.whenSynced;
    clock = 1000;
    await settle();
    await a.provider.sync();
    await settle();
    expect(await members(plain, container)).toHaveLength(3);
    server.offline = true;
    server.dropConnections();
    await settle();
    await a.provider.sync();
    await settle();
    expect(await members(plain, container)).toHaveLength(1);
  });

  it("stops cleanly while a ticket is being requested or a socket is opening", async () => {
    const { server, timers, client } = await world();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = client({
      fetch: async (input, init) => {
        await gate;
        return server.fetch(input, init);
      },
    });
    await a.provider.whenSynced;
    await a.provider.disconnect();
    release?.();
    await settle();
    expect(server.connectionCount()).toBe(0);
    expect(a.provider.status).toBe("disconnected");
    expect(timers.pending.size).toBe(0);

    // Destroyed between the socket's creation and its open event.
    const b = client();
    await b.provider.whenSynced;
    b.provider.destroy();
    await settle();
    expect(server.connectionCount()).toBe(0);
    await expect(b.provider.connect()).rejects.toThrow(/destroyed/);
  });
});
