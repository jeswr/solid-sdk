// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc, encodeStateAsUpdate } from "yjs";
import { FakeRelay } from "../../../packages/y-solid/src/testRelay";
import { makeStorage, members, withRealtime } from "../../../packages/y-solid/src/testStorage";
import { LiveRoom, livePerson, openPresence, presenceNews, watchLocalEdits } from "../src/lib/live";

const rooms: LiveRoom[] = [];
let relay: FakeRelay;
beforeEach(() => {
  relay = new FakeRelay({ readOnly: new Set(["reader"]) });
});
afterEach(() => {
  for (const room of rooms.splice(0)) {
    room.destroy();
    room.doc.destroy();
  }
  relay.destroy();
  vi.unstubAllGlobals();
});

async function fixture() {
  const { storage, container } = await makeStorage();
  const join = (agent: string, endpoint = relay.endpoint, active?: () => boolean) => {
    const room = new LiveRoom({
      doc: new Doc(),
      container,
      services: {
        storage: withRealtime(storage, endpoint),
        ...(active && { active }),
        fetch: (url, init) => relay.fetch(url, { ...init, headers: { "x-agent": agent } }),
        live: { WebSocket: relay.socketClass, roomTemplate: relay.roomTemplate },
      },
    });
    rooms.push(room);
    return room;
  };
  return { join, storage, container };
}

it("delivers edits and selections through the authorised room before the next save", async () => {
  const { join, storage, container } = await fixture();
  const first = join("one");
  const other = join("two");
  await vi.waitFor(() => expect([first.mode, other.mode]).toEqual(["live", "live"]));
  const at = performance.now();
  const heard = new Promise<number>((resolve) => {
    other.doc.getText().observe(() => {
      if (other.doc.getText().toString().includes("First")) resolve(performance.now() - at);
    });
  });
  first.doc.getText().insert(0, "First");
  other.doc.getText().insert(0, "Second");
  const cursor = { anchor: [1, 3], head: [5, 8] };
  first.provider.awareness.setLocalStateField("cursor", cursor);
  const elapsed = await heard;
  console.info(`In-process relay, edit to peer in ${elapsed.toFixed(2)} ms`);
  expect(elapsed).toBeLessThan(300);
  await vi.waitFor(() => expect(other.doc.getText().toString()).toContain("First"));
  expect(first.doc.getText().toString()).toContain("Second");
  expect(first.doc.getText().toString()).toBe(other.doc.getText().toString());
  expect(
    other.provider.awareness.getStates().get(first.provider.awareness.clientID)?.cursor,
  ).toEqual(cursor);
  expect(await members(storage, container)).toEqual([]);
  await first.flush();
  expect(await members(storage, container)).toHaveLength(1);
});

it("requires an editor ticket for changes even when a reader sends a valid update", async () => {
  const { join, container } = await fixture();
  const writer = join("writer");
  await vi.waitFor(() => expect(writer.mode).toBe("live"));
  writer.doc.getText().insert(0, "Kept");
  await vi.waitFor(() => expect(relay.room(container).doc.getText().toString()).toBe("Kept"));
  const response = await relay.fetch(relay.endpoint, {
    method: "POST",
    headers: { "x-agent": "reader" },
    body: JSON.stringify({ room: container }),
  });
  const ticket = await response.json();
  const socket = new relay.socketClass(ticket.url);
  await vi.waitFor(() => expect(socket.readyState).toBe(1));
  const stranger = new Doc();
  stranger.getText().insert(0, "Changed");
  const update = encodeStateAsUpdate(stranger);
  expect(update.length).toBeLessThan(128);
  socket.send(Uint8Array.of(0, 2, update.length, ...update));
  await vi.waitFor(() => expect(socket.readyState).toBe(3));
  expect(writer.doc.getText().toString()).toBe("Kept");
  expect(relay.room(container).doc.getText().toString()).toBe("Kept");
  const reused = new relay.socketClass(ticket.url);
  await vi.waitFor(() => expect(reused.readyState).toBe(3));
  expect(reused.peer).toBeUndefined();
  stranger.destroy();
});

it("keeps edits in the log when a ticket is refused or the endpoint belongs to a different server", async () => {
  const { join, storage, container } = await fixture();
  relay.ticketResponses.push(() => new Response(null, { status: 403 }));
  const first = join("one");
  const other = join("two", "https://elsewhere.example/tickets");
  await Promise.all([first.whenSynced, other.whenSynced]);
  await vi.waitFor(() => expect(first.provider.status).toBe("denied"));
  expect([first.mode, other.mode]).toEqual(["poll", "poll"]);
  expect(relay.ticketRequests).toBe(1);
  expect(relay.sockets).toHaveLength(0);
  first.doc.getText().insert(0, "In the log");
  await first.flush();
  await other.sync();
  expect(other.doc.getText().toString()).toBe("In the log");
  expect(await members(storage, container)).toHaveLength(1);
});

it("keeps presence separate from updates and scopes the channel to the account and resource", async () => {
  const { storage, container } = await makeStorage();
  const channel = vi.fn(() => ({
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  }));
  const session = {
    webId: "https://example.org/#me",
    storageUrl: "https://example.org/",
    mode: "solid" as const,
  };
  const first = openPresence(session, container, { channel });
  const other = openPresence({ ...session, webId: "https://other.example/#me" }, container, {
    channel,
  });
  const room = new LiveRoom({ doc: new Doc(), container, services: { storage } });
  rooms.push(room);
  try {
    await room.whenSynced;
    expect(channel.mock.calls[0]).not.toEqual(channel.mock.calls[1]);
    const local = channel.mock.results[0]?.value as ReturnType<typeof channel>;
    room.doc.getText().insert(0, "Private words");
    const stranger = new Doc();
    stranger.getText().insert(0, "Something else");
    const update = encodeStateAsUpdate(stranger);
    for (const data of [update, { from: "other", text: JSON.stringify({ data: update }) }, "who"])
      local.onmessage?.(new MessageEvent("message", { data }));
    expect(first.awareness.doc).not.toBe(room.doc);
    expect(room.doc.getText().toString()).toBe("Private words");
    for (const [data] of local.postMessage.mock.calls) {
      expect(typeof data === "string" ? data : new TextDecoder().decode(data)).not.toContain(
        "Private words",
      );
    }
    stranger.destroy();
    first.destroy();
    expect(local.close).toHaveBeenCalledOnce();
  } finally {
    first.destroy();
    other.destroy();
  }
});

it("shows one plain, bounded name and announces only arrivals and departures", () => {
  const wireColour = `#${Buffer.from([170, 51, 255]).toString("hex")}`;
  for (const invalid of [
    null,
    {},
    "words",
    { webId: "javascript:void(0)", name: "Who" },
    { webId: "https://user:password@example.org/", name: "Who" },
    { webId: "https://example.org/", name: "  " },
    { webId: "https://example.org/", name: "Valid", color: { red: true } },
    { webId: "https://example.org/", name: "Valid", color: "var(--background)" },
    { webId: "https://example.org/", name: "Valid", color: `${wireColour}; red` },
  ])
    expect(livePerson(invalid)).toBeUndefined();
  const webId = "https://example.org/#me";
  expect(livePerson({ webId, name: "  Blue\n\u202eSky  " })).toEqual({
    id: webId,
    name: "Blue Sky",
  });
  expect(livePerson({ webId, name: "Valid", color: wireColour.toUpperCase() })?.name).toBe("Valid");
  expect(livePerson({ webId, name: "x".repeat(100) })?.name).toHaveLength(80);
  const before = new Map([["a", "One"]]);
  const after = new Map([
    ["b", "Two"],
    ["c", "Three"],
  ]);
  expect(presenceNews(before, before)).toBe("");
  expect(presenceNews(before, after)).toBe("Two and Three are here too. One left.");
  expect(presenceNews(after, before)).toBe("One is here too. Two and Three left.");
});

it.each([
  "wss://pod.example/.sync/rooms/somewhere-else?ticket=example",
  "wss://elsewhere.example/.sync/rooms/room?ticket=example",
  "wss://name@pod.example/.sync/rooms/room?ticket=example",
  "ws://pod.example/.sync/rooms/room?ticket=example",
])("keeps edits in storage when a ticket names an ineligible socket (case %#)", async (url) => {
  const { join, storage, container } = await fixture();
  relay.ticketResponses.push(() => Response.json({ url }));
  const writer = join("writer");
  await writer.whenSynced;
  await vi.waitFor(() => expect(writer.provider.mode).toBe("log"));
  expect(relay.ticketRequests).toBe(1);
  writer.doc.getText().insert(0, "Kept locally");
  await writer.flush();
  expect(await members(storage, container)).toHaveLength(1);
  expect(relay.sockets).toEqual([]);
});

it("validates a proposed change on a replica before updating the app", async () => {
  const { join, storage, container } = await fixture();
  const writer = join("writer");
  const errors = vi.fn();
  const doc = new Doc();
  const reader = new LiveRoom({
    doc,
    container,
    services: { storage },
    validate: (replica) => {
      if (replica.getMap("meta").get("kind") !== "text") throw new Error("Unknown file type");
    },
  });
  rooms.push(reader);
  reader.on("error", errors);
  await Promise.all([reader.whenSynced, writer.whenSynced]);
  writer.doc.transact(() => {
    writer.doc.getMap("meta").set("kind", "text");
    writer.doc.getText().insert(0, "Hello");
  });
  await writer.flush();
  await reader.sync();
  expect(doc.getText().toString()).toBe("Hello");
  writer.doc.transact(() => {
    writer.doc.getMap("meta").set("kind", "other");
    writer.doc.getText().insert(5, " there");
  });
  await writer.flush();
  await reader.sync();
  expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: "Unknown file type" }));
  expect(reader.destroyed).toBe(true);
  expect(doc.getMap("meta").get("kind")).toBe("text");
  expect(doc.getText().toString()).toBe("Hello");
});

it("lets a separate presence room exchange locations without applying any text", async () => {
  const { join, storage, container } = await fixture();
  const writer = join("writer");
  const session = {
    webId: "https://example.org/#me",
    storageUrl: "https://example.org/",
    mode: "solid" as const,
  };
  const viewer = openPresence(session, container, {
    services: {
      storage: withRealtime(storage, relay.endpoint),
      fetch: (url, init) => relay.fetch(url, { ...init, headers: { "x-agent": "reader" } }),
    },
    webSocket: relay.socketClass,
  });
  try {
    await vi.waitFor(() => {
      expect(viewer.connected).toBe(true);
      expect(writer.mode).toBe("live");
    });
    const active = { column: 7, row: 32 };
    viewer.awareness.setLocalState({ active });
    writer.doc.getText().insert(0, "Content");
    await vi.waitFor(() => {
      expect(writer.provider.awareness.getStates().get(viewer.awareness.clientID)).toEqual({
        active,
      });
      expect(relay.room(container).doc.getText().toString()).toBe("Content");
    });
    expect(viewer.awareness.doc.getText().toString()).toBe("");
    viewer.destroy();
    await vi.waitFor(() => {
      expect(writer.provider.awareness.getStates().has(viewer.awareness.clientID)).toBe(false);
    });
  } finally {
    viewer.destroy();
  }
});

it("keeps words in the authorised log until the relay advertises how to check the room", async () => {
  const { storage, container } = await makeStorage();
  const room = new LiveRoom({
    doc: new Doc(),
    container,
    services: {
      storage: withRealtime(storage, relay.endpoint),
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass },
    },
  });
  rooms.push(room);
  await room.whenSynced;
  room.doc.getText().insert(0, "Notes");
  await room.flush();
  expect(room.provider.mode).toBe("log");
  expect(relay.ticketRequests).toBe(0);
  expect(relay.sockets).toHaveLength(0);
  expect(await members(storage, container)).toHaveLength(1);
});

it("uses the storage service's room template for immediate updates", async () => {
  const { storage, container } = await makeStorage();
  const described = withRealtime(storage, relay.endpoint);
  const feature = described.features.realtimeCollab;
  if (feature.state !== "available") throw new Error("Expected a live service");
  const room = new LiveRoom({
    doc: new Doc(),
    container,
    services: {
      storage: {
        ...described,
        features: {
          ...described.features,
          realtimeCollab: {
            ...feature,
            detail: { ...feature.detail, roomTemplate: relay.roomTemplate },
          },
        },
      },
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass },
    },
  });
  rooms.push(room);
  await vi.waitFor(() => expect(room.mode).toBe("live"));
  room.doc.getText().insert(0, "Notes");
  await vi.waitFor(() => expect(relay.room(container).doc.getText().toString()).toBe("Notes"));
});

it("keeps a room address tied to the exact log after URL normalisation", async () => {
  const { storage, container } = await makeStorage();
  const room = new LiveRoom({
    doc: new Doc(),
    container,
    services: {
      storage: withRealtime(storage, relay.endpoint),
      fetch: relay.fetch,
      live: { WebSocket: relay.socketClass, roomTemplate: `${relay.roomTemplate}/../same` },
    },
  });
  rooms.push(room);
  await room.whenSynced;
  expect(room.provider.mode).toBe("log");
  expect(relay.ticketRequests).toBe(0);
});

it("releases the provider when initial checks stop a room from opening", async () => {
  const { storage, container } = await makeStorage();
  const doc = new Doc();
  let provider: LiveRoom["provider"] | undefined;
  let signal: AbortSignal | undefined;
  expect(
    () =>
      new LiveRoom({
        doc,
        container,
        services: { storage },
        prepare: (next, stop) => {
          provider = next;
          signal = stop;
          throw new Error("No longer open");
        },
      }),
  ).toThrow("No longer open");
  try {
    expect(provider?.destroyed).toBe(true);
    expect(signal?.aborted).toBe(true);
    expect(doc.isDestroyed).toBe(false);
  } finally {
    await provider?.destroy();
    doc.destroy();
  }
});

it.each([
  "local",
  "remote",
])("ends the open socket before a %s edit can cross an account switch", async (direction) => {
  const { join, storage, container } = await fixture();
  let active = true;
  const tab = join("one", relay.endpoint, () => active);
  const peer = join("two");
  await vi.waitFor(() => expect([tab.mode, peer.mode]).toEqual(["live", "live"]));
  const [from, to] = direction === "local" ? [tab, peer] : [peer, tab];
  if (!from || !to) throw Error("Both writers should be connected");
  active = false;
  from.doc.getText().insert(0, "After switching accounts");
  await vi.waitFor(() => expect(tab.destroyed).toBe(true));
  expect(from.doc.getText().toString()).toBe("After switching accounts");
  expect(to.doc.getText().toString()).toBe("");
  expect(await members(storage, container)).toHaveLength(0);
});

it("requires the original account before joining either kind of room", async () => {
  const { storage, container } = await makeStorage();
  const services = { storage, active: () => false };
  const doc = new Doc();
  try {
    expect(() => {
      rooms.push(new LiveRoom({ doc, container, services }));
    }).toThrow(/account/i);
    const session = {
      mode: "solid" as const,
      webId: "https://test.example/#me",
      storageUrl: "https://test.example/",
    };
    expect(() => openPresence(session, container, { services }).destroy()).toThrow(/account/i);
  } finally {
    doc.destroy();
  }
});

it.each([
  "flush",
  "sync",
] as const)("keeps %s with the account that opened the log", async (method) => {
  let active = true;
  const { join, storage, container } = await fixture();
  const tab = join("one", relay.endpoint, () => active);
  await tab.whenSynced;
  tab.doc.getText().insert(0, "Here");
  active = false;
  await expect(tab[method]()).rejects.toMatchObject({ name: "AbortError" });
  expect(tab.destroyed).toBe(true);
  expect(await members(storage, container)).toHaveLength(0);
});

it("stops a late request for the original text after sign-out", async () => {
  const { storage, container } = await makeStorage();
  const doc = new Doc();
  doc.getText().insert(0, "Text in this tab");
  let active = true;
  relay.holdStep1 = true;
  const room = new LiveRoom({
    doc,
    container,
    services: {
      storage: withRealtime(storage, relay.endpoint),
      live: { WebSocket: relay.socketClass, roomTemplate: relay.roomTemplate },
      fetch: relay.fetch,
      active: () => active,
    },
  });
  rooms.push(room);
  await vi.waitFor(() => expect(room.mode).toBe("live"));
  const socket = relay.sockets[0];
  if (!socket) throw Error("Expected a connected tab");
  const sent = socket.sent.length;
  active = false;
  relay.sendStep1(socket);
  await vi.waitFor(() => expect(room.destroyed || socket.sent.length > sent).toBe(true));
  expect(socket.sent).toHaveLength(sent);
  expect(room.destroyed).toBe(true);
  expect(relay.room(container).doc.getText().toString()).toBe("");
});

it("signals only that a local copy is ready and stops as soon as its account changes", async () => {
  let current = true;
  const sent = vi.fn(),
    close = vi.fn(),
    fresh = vi.fn();
  let announce: ((...args: unknown[]) => void) | null = null;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      set onmessage(handler: typeof announce) {
        announce = handler;
      }
      postMessage = sent;
      close = close;
    },
  );
  const channel = watchLocalEdits("local copy", fresh, () => current);
  channel?.saved();
  expect(sent.mock.calls).toEqual([[null]]);
  const receive = () =>
    (announce as ((...args: unknown[]) => void) | null)?.({ data: { content: "Ignore" } });
  receive();
  expect(fresh.mock.calls).toEqual([[]]);
  current = false;
  receive();
  channel?.saved();
  await Promise.resolve();
  expect(fresh).toHaveBeenCalledOnce();
  expect(sent).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(announce).toBeNull();
  channel?.close();
  expect(close).toHaveBeenCalledOnce();
});

it("requires the same account for relay positions and reconnection tickets", async () => {
  const { storage, container } = await makeStorage();
  let current = true;
  const session = {
    mode: "solid" as const,
    webId: "https://test.example/#me",
    storageUrl: "https://test.example/",
    active: () => current,
  };
  const services = {
    storage: withRealtime(storage, relay.endpoint),
    fetch: relay.fetch,
    active: () => true,
  };
  const room = openPresence(session, container, { services, webSocket: relay.socketClass });
  try {
    await vi.waitFor(() => expect(room.connected).toBe(true));
    vi.useFakeTimers();
    relay.dropAll();
    current = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(relay.ticketRequests).toBe(1);
    expect(room.connected).toBe(false);
    expect(() => openPresence(session, container, { services }).destroy()).toThrow(/account/i);
  } finally {
    vi.useRealTimers();
    room.destroy();
  }
});

it("stops publishing positions in other tabs after an account switch", async () => {
  let current = true;
  const session = {
    mode: "solid" as const,
    webId: "https://test.example/#me",
    storageUrl: "https://test.example/",
    active: () => current,
  };
  const channel = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
  const room = openPresence(session, "https://test.example/item/", { channel: () => channel });
  try {
    room.awareness.setLocalState({ row: 5 });
    expect(channel.postMessage).toHaveBeenCalledTimes(2);
    current = false;
    room.awareness.setLocalState({ row: 12 });
    await Promise.resolve();
    expect(channel.postMessage).toHaveBeenCalledTimes(2);
    expect(channel.close).toHaveBeenCalledOnce();
  } finally {
    room.destroy();
  }
});
