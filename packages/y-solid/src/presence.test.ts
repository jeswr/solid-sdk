// AUTHORED-BY Claude Opus 5.6
import * as encoding from "lib0/encoding";
import { afterEach, expect, it, vi } from "vitest";
import { writePermissionDenied } from "y-protocols/auth";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { type PresenceChannel, PresenceRoom, type PresenceRoomOptions } from "./presence.js";
import { FakeRelay, type FakeSocket } from "./testRelay.js";

const container = "https://pod.example/sheets/plan/";
const rooms: PresenceRoom[] = [];
afterEach(() => {
  for (const room of rooms.splice(0)) room.destroy();
  vi.useRealTimers();
});

function join(options: Partial<PresenceRoomOptions> = {}) {
  const room = new PresenceRoom({
    container,
    channel: false,
    reconnect: { initialMs: 5, maxMs: 20 },
    ...options,
  });
  rooms.push(room);
  return room;
}
const through = (relay: FakeRelay, extra: Partial<PresenceRoomOptions> = {}) =>
  join({
    relay: { endpoint: relay.endpoint, roomTemplate: relay.roomTemplate, fetch: relay.fetch },
    webSocket: relay.socketClass,
    ...extra,
  });
const others = (room: PresenceRoom) =>
  [...room.awareness.getStates()].flatMap(([id, state]) =>
    id === room.awareness.clientID ? [] : [state.name],
  );
const socketOf = (relay: FakeRelay, at = -1) => relay.openSockets().at(at) as FakeSocket;

/** Tabs that hear each other but not themselves. */
function tabs() {
  const open = new Set<PresenceChannel>();
  return {
    open,
    channel: () => {
      const channel: PresenceChannel = {
        onmessage: null,
        postMessage(data) {
          for (const other of open)
            if (other !== channel) other.onmessage?.({ data } as MessageEvent);
        },
        close: () => open.delete(channel),
      };
      open.add(channel);
      return channel;
    },
  };
}
const encoded = (state: Record<string, unknown>) => {
  const awareness = new Awareness(new Y.Doc());
  awareness.setLocalState(state);
  const bytes = encodeAwarenessUpdate(awareness, [awareness.clientID]);
  awareness.destroy();
  return bytes;
};

it("shows people on other devices to each other, and that one left, writing nothing", async () => {
  const relay = new FakeRelay();
  const anna = through(relay);
  anna.awareness.setLocalState({ name: "Anna" });
  const ben = through(relay);
  await vi.waitFor(() => expect(ben.connected && anna.connected).toBe(true));
  ben.awareness.setLocalState({ name: "Ben" });
  await vi.waitFor(() => expect([others(anna), others(ben)]).toEqual([["Ben"], ["Anna"]]));
  ben.awareness.setLocalStateField("cell", "B2");
  await vi.waitFor(() =>
    expect(anna.awareness.getStates().get(ben.awareness.clientID)).toEqual({
      name: "Ben",
      cell: "B2",
    }),
  );
  // Awareness alone: the document of the relay's room is neither asked for nor added to.
  expect(relay.received.every((bytes) => bytes[0] === 1)).toBe(true);
  ben.destroy();
  ben.destroy();
  await vi.waitFor(() => expect(others(anna)).toEqual([]));
  relay.destroy();
});

it("answers a relay that asks who is here, once it has something to say", async () => {
  const relay = new FakeRelay();
  const anna = through(relay);
  await vi.waitFor(() => expect(anna.connected).toBe(true));
  const ask = Uint8Array.of(3);
  relay.received.length = 0;
  anna.awareness.meta.clear();
  socketOf(relay).deliver(ask);
  await new Promise((done) => setTimeout(done));
  expect(relay.received).toEqual([]);
  anna.awareness.setLocalState({ name: "Anna" });
  await vi.waitFor(() => expect(relay.received).toHaveLength(1));
  socketOf(relay).deliver(ask);
  await vi.waitFor(() => expect(relay.received).toHaveLength(2));
  relay.destroy();
});

it("ignores messages that are not presence, or far too large", async () => {
  const relay = new FakeRelay();
  const anna = through(relay);
  await vi.waitFor(() => expect(anna.connected).toBe(true));
  const socket = socketOf(relay);
  const send = (bytes: Uint8Array) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarUint8Array(encoder, bytes);
    socket.deliver(encoding.toUint8Array(encoder));
  };
  socket.deliver("text");
  socket.deliver(new Uint8Array());
  send(Uint8Array.of(9, 9, 9));
  send(encoded({ name: "x".repeat(70_000) }));
  send(encoded({ name: "Ben" }));
  await vi.waitFor(() => expect(others(anna)).toEqual(["Ben"]));
  relay.destroy();
});

it("comes back after the relay went, and forgets who it knew through it meanwhile", async () => {
  const relay = new FakeRelay();
  const anna = through(relay);
  const ben = through(relay);
  await vi.waitFor(() => expect(ben.connected && anna.connected).toBe(true));
  anna.awareness.setLocalState({ name: "Anna" });
  ben.awareness.setLocalState({ name: "Ben" });
  await vi.waitFor(() => expect(others(anna)).toEqual(["Ben"]));
  relay.refuseOpen = 1013;
  for (const socket of relay.openSockets()) socket.serverClose(1006);
  expect(others(anna)).toEqual([]);
  await vi.waitFor(() => expect(relay.ticketRequests).toBeGreaterThan(4));
  relay.refuseOpen = undefined;
  await vi.waitFor(() => expect(others(anna)).toEqual(["Ben"]));
  // Only Anna's connection breaks: Ben, who has nothing new to say, is there again at once.
  socketOf(relay, 0).serverClose(1006);
  await vi.waitFor(() => expect(others(anna)).toEqual(["Ben"]));
  await vi.waitFor(() => expect(others(ben)).toEqual(["Anna"]));
  relay.destroy();
});

it("does not ask again when the relay refuses this person", async () => {
  const relay = new FakeRelay();
  relay.ticketResponses.push(() => new Response(null, { status: 403 }));
  const refused = through(relay);
  await vi.waitFor(() => expect(relay.ticketRequests).toBe(1));
  await new Promise((done) => setTimeout(done, 40));
  expect(relay.ticketRequests).toBe(1);
  expect(refused.connected).toBe(false);
  const anna = through(relay);
  await vi.waitFor(() => expect(anna.connected).toBe(true));
  socketOf(relay).serverClose(4403);
  const ben = through(relay);
  await vi.waitFor(() => expect(ben.connected).toBe(true));
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 2);
  writePermissionDenied(encoder, "no");
  socketOf(relay).deliver(encoding.toUint8Array(encoder));
  await vi.waitFor(() => expect(ben.connected).toBe(false));
  await new Promise((done) => setTimeout(done, 40));
  expect(relay.ticketRequests).toBe(3);
  relay.destroy();
});

it("tries again after a failure that may pass, and not once it was left", async () => {
  const relay = new FakeRelay();
  relay.ticketResponses.push(
    () => new Response(null, { status: 503 }),
    () => Promise.reject(new Error("offline")),
  );
  const anna = through(relay);
  await vi.waitFor(() => expect(anna.connected).toBe(true));
  expect(relay.ticketRequests).toBe(3);
  const broken = vi.fn(function Broken() {
    throw new Error("blocked");
  });
  const ben = through(relay, { webSocket: broken as never });
  await vi.waitFor(() => expect(broken.mock.calls.length).toBeGreaterThan(1));
  ben.destroy();
  let answer = (_: Response) => {};
  relay.ticketResponses.push(() => new Promise((resolve) => (answer = resolve)));
  const left = through(relay);
  const before = relay.ticketRequests;
  await vi.waitFor(() => expect(relay.ticketRequests).toBe(before));
  left.destroy();
  answer(Response.json({ url: `${relay.roomBase}${encodeURIComponent(container)}?ticket=1` }));
  await new Promise((done) => setTimeout(done, 40));
  expect(relay.ticketRequests).toBe(before);
  relay.destroy();
});

it("shows the tabs of one browser to each other without a relay", () => {
  const browser = tabs();
  const first = join({ channel: browser.channel });
  first.awareness.setLocalState({ name: "First" });
  const second = join({ channel: browser.channel });
  second.awareness.setLocalState({ name: "Second" });
  expect([others(first), others(second)]).toEqual([["Second"], ["First"]]);
  for (const channel of browser.open) channel.onmessage?.({ data: { any: 1 } } as MessageEvent);
  second.destroy();
  expect(others(first)).toEqual([]);
  expect(browser.open.size).toBe(1);
});

it("uses the browser's own channel and socket when it has them", async () => {
  const relay = new FakeRelay();
  vi.stubGlobal("WebSocket", relay.socketClass);
  try {
    const service = { endpoint: relay.endpoint, fetch: relay.fetch };
    const anna = new PresenceRoom({ container, relay: service });
    const ben = new PresenceRoom({ container: `${container}other/` });
    rooms.push(anna, ben);
    await vi.waitFor(() => expect(anna.connected).toBe(true));
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.stubGlobal("WebSocket", undefined);
    const plain = new PresenceRoom({ container, relay: service });
    rooms.push(plain);
    expect(plain.connected).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    relay.destroy();
  }
});

it("goes when its page is left, and is back if the browser brings the page back", () => {
  const page = new EventTarget();
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
  const { channel } = tabs();
  const ada = join({ channel });
  vi.unstubAllGlobals();
  const bob = join({ channel });
  ada.awareness.setLocalState({ name: "Ada" });
  expect(others(bob)).toEqual(["Ada"]);
  page.dispatchEvent(new Event("pagehide"));
  expect(others(bob)).toEqual([]);
  page.dispatchEvent(new Event("pageshow"));
  expect(others(bob)).toEqual(["Ada"]);
  // Shown for the first time: nothing was left.
  page.dispatchEvent(new Event("pageshow"));
  expect(others(bob)).toEqual(["Ada"]);
});
