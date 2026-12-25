// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc, encodeStateAsUpdate } from "yjs";
import { FakeRelay } from "../../../packages/y-solid/src/testRelay";
import { makeStorage, members, withRealtime } from "../../../packages/y-solid/src/testStorage";
import { livePerson, openPresence, presenceNews } from "../src/lib/live/presence";
import { LiveRoom } from "../src/lib/live/room";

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
  const join = (agent: string, endpoint = relay.endpoint) => {
    const room = new LiveRoom({
      doc: new Doc(),
      container,
      services: {
        storage: withRealtime(storage, endpoint),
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
  for (const invalid of [
    null,
    {},
    "words",
    { webId: "javascript:void(0)", name: "Who" },
    { webId: "https://user:password@example.org/", name: "Who" },
    { webId: "https://example.org/", name: "  " },
    { webId: "https://example.org/", name: "Valid", color: { red: true } },
  ])
    expect(livePerson(invalid)).toBeUndefined();
  const webId = "https://example.org/#me";
  expect(livePerson({ webId, name: "  Blue\n\u202eSky  " })).toEqual({
    id: webId,
    name: "Blue Sky",
  });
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
