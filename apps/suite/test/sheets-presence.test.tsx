// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type PresenceRoom, Y_PROTOCOL_V1 } from "@jeswr/y-solid/presence";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FakeRelay } from "../../../packages/y-solid/src/testRelay";
import { SheetPresence } from "../src/apps/sheets/components/sheet-presence";
import type { GridLayout, SheetEngine } from "../src/apps/sheets/lib/contract";
import { a1, cellsOf, peers, placeOf } from "../src/apps/sheets/lib/presence/people";
import { openRelayPresence } from "../src/lib/live/presence";
import type { Services } from "../src/lib/live/services";
import type { PodSession } from "../src/lib/session/pod-session";

const services = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("@/lib/live/services", () => ({
  liveServices: async () => {
    if (!services.current) throw new Error("Offline");
    return services.current;
  },
}));
vi.mock("@/shell/environment", () => ({ useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: {} }) }));

const container = "https://pod.example/sheets/plan/collab/instance/";
let relay: FakeRelay;
let access: AbortController;
function advertise() {
  const detail = {
    endpoint: relay.endpoint,
    protocols: [Y_PROTOCOL_V1],
    roomTemplate: relay.roomTemplate,
  };
  services.current = {
    storage: { features: { realtimeCollab: { state: "available", detail } } },
    fetch: relay.fetch,
  };
  vi.stubGlobal("WebSocket", relay.socketClass);
  return services.current as Services;
}
const bob = { webId: "https://bob.example/#me", name: "Bob" };
const axes = { rowIds: ["r1", "r2", "r3"], colIds: ["a", "b", "c"], initial: {} } as never;
const axesOf = (id: string) => (id === "s1" ? axes : undefined);
const rooms: PresenceRoom[] = [];

/** Tabs of one browser. */
class Channel {
  static open = new Set<Channel>();
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor(readonly name: string) {
    Channel.open.add(this);
  }
  postMessage(data: unknown) {
    for (const other of Channel.open)
      if (other !== this && other.name === this.name) other.onmessage?.({ data } as MessageEvent);
  }
  close() {
    Channel.open.delete(this);
  }
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  services.current = undefined;
  relay = new FakeRelay();
  access = new AbortController();
});
afterEach(() => {
  cleanup();
  for (const room of rooms.splice(0)) room.destroy();
  relay.destroy();
  vi.unstubAllGlobals();
});

it("names a selection by its rows and columns, and finds it again after they move", () => {
  const place = placeOf("s1", "B2:C3", axesOf);
  expect(place).toEqual({ sheet: "s1", rows: ["r2", "r3"], columns: ["b", "c"] });
  const moved = { rowIds: ["r1", "new", "r2", "r3"], colIds: ["a", "b", "c"] } as never;
  const cells = cellsOf(place as NonNullable<typeof place>, () => moved);
  expect(a1(cells as NonNullable<typeof cells>)).toBe("B3:C4");
  // One end deleted leaves the other; both gone leaves nothing to outline.
  const cut = { rowIds: ["r1", "r3"], colIds: ["a", "b", "c"] } as never;
  expect(a1(cellsOf(place as never, () => cut) as never)).toBe("B2:C2");
  expect(cellsOf(place as never, () => ({ rowIds: ["r1"], colIds: ["b"] }) as never)).toBe(
    undefined,
  );
  expect(cellsOf(place as never, () => undefined)).toBe(undefined);
  expect(placeOf("s1", "A1", axesOf)).toMatchObject({ rows: ["r1", "r1"], columns: ["a", "a"] });
  expect(placeOf("s1", "A:A", axesOf)).toMatchObject({ rows: ["r1", "r3"] });
  expect(placeOf("s1", "A9", axesOf)).toBe(undefined);
  expect(placeOf("elsewhere", "A1", axesOf)).toBe(undefined);
});

it("shows only what is a person and a place", () => {
  const at = { sheet: "s1", rows: ["r1", "r1"], columns: ["a", "a"] };
  const read = (state: unknown) => peers(new Map([[2, state as Record<string, unknown>]]), 1);
  expect(read({ user: { ...bob, name: ` ${"B".repeat(200)} ` }, editing: true, at })).toEqual([
    { client: 2, webId: bob.webId, name: "B".repeat(80), editing: true, at },
  ]);
  expect(read({ user: bob, editing: "yes", at: { ...at, rows: [1, 2] } })).toEqual([
    { client: 2, ...bob, editing: false },
  ]);
  for (const at of [null, 7, { sheet: "s1" }, { sheet: "s1", rows: ["r1"], columns: ["a", "a"] }])
    expect(read({ user: bob, at })[0]?.at).toBe(undefined);
  for (const state of [
    null,
    "x",
    {},
    { user: { ...bob, name: " " } },
    { user: { ...bob, name: {} } },
    { user: { ...bob, webId: "javascript:alert(1)" } },
    { user: { ...bob, webId: `https://${"x".repeat(3000)}` } },
  ])
    expect(read(state)).toEqual([]);
  expect(peers(new Map([[1, { user: bob }]]), 1)).toEqual([]);
  const crowd = new Map(Array.from({ length: 90 }, (_, id) => [id + 2, { user: bob }] as const));
  expect(peers(crowd, 1)).toHaveLength(50);
});

it("meets through a relay only where the spreadsheet's server offers one", async () => {
  const sockets: unknown[] = [];
  const asked: string[] = [];
  const offer = (realtimeCollab: unknown, mode = "auto") => {
    services.current = {
      storage: { features: { realtimeCollab } },
      mode,
      fetch: async (url: string) => {
        asked.push(String(url));
        return new Response(null, { status: 403 });
      },
    };
  };
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor(url: unknown) {
        sockets.push(url);
      }
    },
  );
  const join = async () => {
    const room = openRelayPresence(container, services.current as Services);
    if (room) rooms.push(room);
    expect(Channel.open.size).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const detail = { endpoint: "https://pod.example/relay", protocols: [Y_PROTOCOL_V1] };
  await join();
  offer({ state: "unavailable" });
  await join();
  offer({ state: "available", detail }, "log");
  await join();
  offer({ state: "available", detail: { ...detail, protocols: ["other"] } });
  await join();
  offer({ state: "available", detail: { protocols: detail.protocols } });
  await join();
  expect(asked).toEqual([]);
  expect(rooms).toHaveLength(0);
  offer({ state: "available", detail });
  await join();
  expect(asked.length + sockets.length).toBeGreaterThan(0);
  expect(asked).toEqual([detail.endpoint]);
  expect(sockets).toHaveLength(0);
  expect(rooms).toHaveLength(1);
  expect(rooms[0]?.connected).toBe(false);
});

function grid() {
  const host = document.body.appendChild(document.createElement("div"));
  const layout: { current: GridLayout | undefined } = {
    current: {
      sheetId: "s1",
      scale: 1,
      rows: [20, 40, 60],
      columns: [100, 200, 300],
      cells: { left: 40, top: 20, width: 300, height: 60 },
      frozen: { left: 0, top: 0, width: 0, height: 0 },
      scroll: { left: 0, top: 0 },
    },
  };
  const told = { layout: () => {}, change: () => {}, select: () => {} };
  let at = { sheetId: "s1", range: "A1" };
  let rowIds = ["r1", "r2", "r3"];
  const engine = {
    axes: (id: string) => (id === "s1" ? { rowIds, colIds: ["a", "b", "c"] } : undefined),
    selection: () => at,
    onSelection: (listener: () => void) => {
      told.select = listener;
      return () => {};
    },
    onChange: (listener: () => void) => {
      told.change = listener;
      return () => {};
    },
    view: () => ({
      host,
      layout: () => layout.current,
      onLayout: (listener: () => void) => {
        told.layout = listener;
        return () => {};
      },
    }),
  } as unknown as SheetEngine;
  return {
    engine,
    host,
    layout,
    told,
    select: (range: string) => {
      at = { sheetId: "s1", range };
      told.select();
    },
    rows: (ids: string[]) => {
      rowIds = ids;
      told.change();
    },
  };
}
const session = { webId: "https://alice.example/#me", displayName: "Alice" } as PodSession;
const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

it("shows who is here and outlines their cells, which follow their rows", async () => {
  const other = openRelayPresence(container, advertise());
  if (!other) throw new Error("Expected a relay room");
  rooms.push(other);
  const place = { sheet: "s1", rows: ["r2", "r2"], columns: ["b", "c"] };
  other.awareness.setLocalState({ user: bob, editing: true, at: place });
  const g = grid();
  const view = render(
    <SheetPresence
      session={session}
      signal={access.signal}
      container={container}
      engine={g.engine}
      editing
    />,
  );
  await settle(100);
  expect(g.host.children).toHaveLength(1);
  expect(screen.getByRole("list").textContent).toContain("Bob");
  const mark = () => g.host.querySelector<HTMLElement>("[data-person]");
  expect(mark()?.dataset.cells).toBe("B2:C2");
  expect(mark()?.textContent).toBe("Bob");
  expect(screen.getByText("Bob selected B2:C2")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Bob is here too.");
  expect(Array.from(relay.rooms.keys())).toEqual([container]);
  expect(Channel.open.size).toBe(0);
  expect(mark()?.style).toMatchObject({
    left: "140px",
    top: "40px",
    width: "200px",
    height: "20px",
  });
  // What this screen tells: its own cell, by name, and not on every step of a drag.
  const alice = () => peers(other.awareness.getStates(), other.awareness.clientID)[0];
  expect(alice()).toMatchObject({ name: "Alice", editing: true, at: { rows: ["r1", "r1"] } });
  act(() => {
    g.select("B2");
    g.select("C3");
  });
  await settle(150);
  expect(alice()?.at).toEqual({ sheet: "s1", rows: ["r3", "r3"], columns: ["c", "c"] });
  act(() => g.rows(["r1", "new", "r2"]));
  expect(mark()?.dataset.cells).toBe("B3:C3");
  // Scrolled away, on another sheet, gone.
  act(() => {
    g.layout.current = { ...(g.layout.current as GridLayout), scroll: { left: 0, top: 500 } };
    g.told.layout();
  });
  expect(mark()).toBeNull();
  act(() => {
    g.layout.current = { ...(g.layout.current as GridLayout), scroll: { left: 0, top: 0 } };
    g.told.layout();
  });
  expect(mark()).not.toBeNull();
  act(() => other.awareness.setLocalState({ user: bob, at: { ...place, sheet: "s2" } }));
  await settle();
  expect(mark()).toBeNull();
  expect(screen.getByRole("list")).toBeTruthy();
  act(() => other.destroy());
  await settle();
  expect(screen.queryByRole("list")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Bob left.");
  expect(relay.received.every((message) => message[0] === 1)).toBe(true);
  view.unmount();
});

it("leaves the room when the spreadsheet closes, even while it is still opening", async () => {
  advertise();
  const props = {
    session,
    container,
    signal: access.signal,
    engine: grid().engine,
    editing: false,
  };
  const view = render(<SheetPresence {...props} />);
  await settle(100);
  expect(relay.room(container).conns.size).toBe(1);
  view.unmount();
  await settle();
  expect(relay.room(container).conns.size).toBe(0);
  render(<SheetPresence {...props} />).unmount();
  await settle(20);
  expect(relay.room(container).conns.size).toBe(0);
  expect(relay.ticketRequests).toBe(1);
  expect(Channel.open.size).toBe(0);
});

it("keeps selections off the browser channel without a relay", async () => {
  const g = grid();
  render(
    <SheetPresence
      session={session}
      signal={access.signal}
      container={container}
      engine={g.engine}
      editing
    />,
  );
  await settle(50);
  expect(Channel.open.size).toBe(0);
  expect(screen.queryByRole("list")).toBeNull();
});

it("leaves an idle sheet's relay before answering a selection query after sign-out", async () => {
  let active = true;
  advertise();
  render(
    <SheetPresence
      session={{ ...session, active: () => active }}
      signal={access.signal}
      container={container}
      engine={grid().engine}
      editing
    />,
  );
  await settle(40);
  const socket = relay.sockets[0];
  if (!socket) throw new Error("Expected a relay connection");
  expect(socket.readyState).toBe(1);
  const sent = socket.sent.length;
  expect(sent).toBeGreaterThan(0);
  active = false;
  socket.deliver(Uint8Array.of(3)); // Query awareness, without a change to the grid.
  await settle();
  expect(socket.sent).toHaveLength(sent);
  expect(socket.readyState).toBe(3);
  expect(screen.queryByRole("list")).toBeNull();
});

it("keeps a relay-only room within the account that discovered the service", async () => {
  let active = true;
  const offer = { ...advertise(), active: () => active };
  const room = openRelayPresence(container, offer);
  if (!room) throw new Error("Expected a relay room");
  rooms.push(room);
  await vi.waitFor(() => expect(room.connected).toBe(true));
  const socket = relay.sockets[0];
  if (!socket) throw new Error("Expected a relay connection");
  const sent = socket.sent.length;
  active = false;
  room.awareness.setLocalState({ user: bob });
  await settle();
  expect(socket.sent).toHaveLength(sent);
  expect(socket.readyState).toBe(3);
  expect(() => openRelayPresence(container, offer)?.destroy()).toThrow(/account/i);
  expect(relay.ticketRequests).toBe(1);
});

it("shows a plain label and accepts only public identities", () => {
  const read = (user: unknown) => peers(new Map([[2, { user }]]), 1);
  expect(read({ ...bob, name: "Bob\u202e Jones" })[0]?.name).toBe("Bob Jones");
  expect(read({ ...bob, webId: "https://pass@pod.example/me" })).toEqual([]);
  expect(read({ ...bob, name: "\u2068" })).toEqual([]);
});

it("leaves as soon as the grid loses access and cancels a pending selection", async () => {
  const g = grid();
  const other = openRelayPresence(container, advertise());
  if (!other) throw new Error("Expected a relay room");
  rooms.push(other);
  other.awareness.setLocalState({ user: bob });
  const selection = vi.spyOn(g.engine, "selection");
  render(
    <SheetPresence
      session={session}
      signal={access.signal}
      container={container}
      engine={g.engine}
      editing
    />,
  );
  await settle(40);
  expect(screen.getByRole("list").textContent).toContain("Bob");
  expect(selection).toHaveBeenCalledOnce();
  act(() => {
    g.select("B2");
    access.abort();
  });
  await settle(150);
  expect(screen.queryByRole("list")).toBeNull();
  expect(selection).toHaveBeenCalledOnce();
  expect(relay.room(container).conns.size).toBe(1);
  expect(peers(other.awareness.getStates(), other.awareness.clientID)).toEqual([]);
});

it("checks the active account again after discovering a relay", async () => {
  const g = grid();
  const found = Promise.withResolvers<Services>();
  const offer = advertise();
  services.current = found.promise;
  let active = true;
  const signedIn = { ...session, active: () => active };
  render(
    <SheetPresence
      session={signedIn}
      signal={access.signal}
      container={container}
      engine={g.engine}
      editing
    />,
  );
  await settle(20);
  active = false;
  found.resolve(offer);
  await settle();
  expect(relay.ticketRequests).toBe(0);
  expect(Channel.open.size).toBe(0);
});
