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
import { SheetPresence } from "../src/apps/sheets/components/sheet-presence";
import type { GridLayout, SheetEngine } from "../src/apps/sheets/lib/contract";
import { a1, cellsOf, peers, placeOf } from "../src/apps/sheets/lib/presence/people";
import { openRoom } from "../src/apps/sheets/lib/presence/room";
import type { PodSession } from "../src/lib/session/pod-session";

const services = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("@/apps/docs/editor/collaboration", () => ({
  documentServices: async () => {
    if (!services.current) throw new Error("Offline");
    return services.current;
  },
}));
vi.mock("@/shell/environment", () => ({ useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: {} }) }));

const container = "https://pod.example/sheets/plan/";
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
});
afterEach(() => {
  cleanup();
  for (const room of rooms.splice(0)) room.destroy();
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
    rooms.push(await openRoom({} as PodSession, container, {}));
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
  offer({ state: "available", detail });
  await join();
  expect(asked.length + sockets.length).toBeGreaterThan(0);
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
  const other = await openRoom({} as PodSession, container, {});
  rooms.push(other);
  const place = { sheet: "s1", rows: ["r2", "r2"], columns: ["b", "c"] };
  other.awareness.setLocalState({ user: bob, editing: true, at: place });
  const g = grid();
  const view = render(
    <SheetPresence session={session} container={container} engine={g.engine} editing />,
  );
  await settle(100);
  expect(g.host.children).toHaveLength(1);
  expect(screen.getByRole("list").textContent).toContain("Bob");
  const mark = () => g.host.querySelector<HTMLElement>("[data-person]");
  expect(mark()?.dataset.cells).toBe("B2:C2");
  expect(mark()?.textContent).toBe("Bob");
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
  expect(mark()).toBeNull();
  expect(screen.getByRole("list")).toBeTruthy();
  act(() => other.destroy());
  expect(screen.queryByRole("list")).toBeNull();
  view.unmount();
});

it("leaves the room when the spreadsheet closes, even while it is still opening", async () => {
  const props = { session, container, engine: null, editing: false };
  const view = render(<SheetPresence {...props} />);
  await settle(100);
  expect(Channel.open.size).toBe(1);
  view.unmount();
  expect(Channel.open.size).toBe(0);
  render(<SheetPresence {...props} />).unmount();
  await settle(20);
  expect(Channel.open.size).toBe(0);
});
