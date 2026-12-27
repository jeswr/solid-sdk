// AUTHORED-BY GPT-6.3 Astra
import { addElement, emptyScene, rectangle } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeRelay } from "../../../packages/y-solid/src/testRelay";
import { makeStorage, ROOT, withRealtime } from "../../../packages/y-solid/src/testStorage";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";
import type { BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import { openPresence } from "../src/lib/live/presence";
import { liveServices, type Services } from "../src/lib/live/services";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, deferred, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/live/services", () => ({ liveServices: vi.fn() }));

const descriptor = `${ROOT}whiteboards/plan.ttl`;
const blob = descriptor.replace(".ttl", ".excalidraw");
const board = {
  descriptor,
  blob,
  id: descriptor,
  title: "Private title",
  etag: '"1"',
  descriptorEtag: '"d"',
  scene: addElement(emptyScene(), rectangle(12, 34, 100, 50)),
  metadata: { sceneDocument: blob },
} as Board;
const other = { webId: "https://elsewhere.example/#me", name: "River" };
const originalSocket = globalThis.WebSocket;
let session: PodSession;
let relay: FakeRelay;
let services: Services;
let peer: ReturnType<typeof openPresence> | undefined;
let writer: BoardAutosave;
const registered = (_id: string, next: BoardAutosave) => {
  writer = next;
  return () => {};
};

beforeEach(async () => {
  relay = new FakeRelay();
  vi.stubGlobal("WebSocket", relay.socketClass);
  services = { storage: withRealtime((await makeStorage()).storage), fetch: relay.fetch };
  session = {
    mode: "solid",
    webId: `${ROOT}me#id`,
    displayName: "Ash",
    storageUrl: ROOT,
    fetch: relay.fetch,
    publicFetch: relay.fetch,
    subscribe: () => () => {},
  };
  vi.mocked(liveServices).mockReset().mockResolvedValue(services);
});
afterEach(() => {
  peer?.destroy();
  peer = undefined;
  relay.destroy();
  vi.stubGlobal("WebSocket", originalSocket);
  vi.restoreAllMocks();
});

const repository = () => ({
  read: vi.fn(async () => board),
  version: vi.fn(async () => board.etag),
  save: vi.fn(async (before: Board, scene: Board["scene"]) => ({ ...before, scene, etag: '"2"' })),
});
function editor(access: BoardAccess, account: PodSession | undefined = session) {
  return (
    <BoardEditor
      board={board}
      repository={access}
      liveSession={account}
      hasDraft={false}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      onWriter={registered}
    />
  );
}
async function join() {
  const joined = openPresence({ ...session, webId: other.webId }, blob, { services });
  peer = joined;
  await act(async () => {
    await vi.waitFor(() => expect(joined.connected).toBe(true));
  });
  return joined.awareness;
}
const state = () =>
  [...relay.room(blob).awareness.getStates().values()].find(
    (value) => value.user?.webId === session.webId,
  );
const move = (canvas: Element, x: number, y: number) =>
  canvas.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y }));

it("sends only board coordinates, a label and a save counter through the drawing’s room", async () => {
  const { host, unmount } = await mount(editor(repository()));
  const canvas = host.querySelector(".wb-canvas") as HTMLElement;
  expect(liveServices).toHaveBeenCalledWith(session, expect.any(Object), blob);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(14, 22, 640, 480));
  await key(canvas, "a", false, true);
  await act(() => {
    for (let x = 0; x <= 200; x++) move(canvas, x, 150);
  });
  await vi.waitFor(() =>
    expect(state()).toEqual({
      user: { webId: session.webId, name: "Ash" },
      pointer: [106, 48],
      selection: { x: 12, y: 34, width: 100, height: 50 },
      saved: 0,
    }),
  );
  expect(relay.received.length).toBeLessThan(10);
  await act(() => {
    canvas.dispatchEvent(new window.WheelEvent("wheel", { deltaX: 20, deltaY: -10 }));
  });
  await vi.waitFor(() => expect(state()?.pointer).toEqual([126, 38]));
  await act(() => {
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
  });
  await key(canvas, "Escape");
  await vi.waitFor(() => expect(state()).toMatchObject({ pointer: null, selection: null }));
  await unmount();
  await vi.waitFor(() => expect(relay.openSockets()).toHaveLength(0));
  expect(state()).toBeUndefined();
});

it("draws other people’s pointers and selections in the current view and clears them on disconnect", async () => {
  const { host } = await mount(editor(repository()));
  const awareness = await join();
  const canvas = host.querySelector(".wb-canvas") as HTMLElement;
  const selection = { x: 15, y: 30, width: 60, height: 80 };
  await act(() => awareness.setLocalState({ user: other, pointer: [100, 120], selection }));
  const pointer = () => host.querySelector<HTMLElement>(".wb-peer-pointer");
  const bounds = () => host.querySelector<HTMLElement>(".wb-peer-selection");
  await vi.waitFor(() => expect(pointer()?.textContent).toContain("River"));
  expect(pointer()?.style.left).toBe("180px");
  expect(pointer()?.style.top).toBe("200px");
  expect(bounds()?.style.left).toBe("95px");
  expect(bounds()?.style.width).toBe("60px");
  await act(() => {
    canvas.dispatchEvent(
      new window.WheelEvent("wheel", {
        ctrlKey: true,
        deltaY: -Math.log(2) * 100,
        clientX: 80,
        clientY: 80,
      }),
    );
  });
  expect(pointer()?.style.left).toBe("280px");
  expect(pointer()?.style.top).toBe("320px");
  expect(bounds()?.style.left).toBe("110px");
  expect(bounds()?.style.width).toBe("120px");
  expect(host.querySelector(".wb-peer-news")?.textContent).toContain("River is here too.");
  await act(() => awareness.setLocalStateField("pointer", null));
  await vi.waitFor(() => expect(pointer()).toBeNull());
  expect(bounds()).not.toBeNull();
  await act(() => relay.dropAll(4403));
  expect(bounds()).toBeNull();
});

it("ignores invalid coordinates, unsafe labels and content supplied in a presence message", async () => {
  const access = repository();
  const { host } = await mount(editor(access));
  const awareness = await join();
  const send = (user: unknown, pointer: unknown, selection: unknown) =>
    act(() =>
      awareness.setLocalState({ user, pointer, selection, scene: emptyScene(), saved: "new" }),
    );
  await send({ ...other, webId: "data:text/html,bad" }, [20, 30], null);
  await send(other, ["5", 1], { x: 0, y: 5, width: -1, height: 1 });
  await send(other, [1e18, 3], { x: 0, y: 0, width: 20, height: 1e18 });
  expect(host.querySelector(".wb-peer-pointer, .wb-peer-selection")).toBeNull();
  expect(access.read).not.toHaveBeenCalled();
  expect(access.version).not.toHaveBeenCalled();
  expect(access.save).not.toHaveBeenCalled();
  expect(writer.saved.scene).toEqual(board.scene);
  await send({ ...other, name: "  River\u202e  <b> " }, [30, 40], null);
  await vi.waitFor(() =>
    expect(host.querySelector(".wb-peer-pointer")?.textContent).toContain("River <b>"),
  );
  expect(host.querySelector(".wb-peer-pointer b")).toBeNull();
});

it("alerts peers only after a completed save and checks the pod once for each new hint", async () => {
  const access = repository();
  const save = deferred<Board>();
  access.save.mockImplementationOnce(() => save.promise);
  await mount(editor(access));
  const awareness = await join();
  await act(() => {
    writer.update(emptyScene());
    void writer.flush();
  });
  expect(state()?.saved).toBe(0);
  await act(async () => {
    save.resolve({ ...board, scene: emptyScene(), etag: '"2"' });
    await writer.flush();
  });
  await vi.waitFor(() => expect(state()?.saved).toBe(1));
  access.version.mockResolvedValue('"3"');
  access.read.mockResolvedValue({ ...board, etag: '"3"' });
  await act(() => awareness.setLocalState({ user: other, saved: 1 }));
  await vi.waitFor(() => expect(access.read).toHaveBeenCalledTimes(1));
  expect(writer.saved.etag).toBe('"3"');
  await act(() => {
    for (let i = 0; i < 40; ++i) awareness.setLocalStateField("pointer", [0, i]);
  });
  expect(access.version).toHaveBeenCalledTimes(1);
  expect(access.save).toHaveBeenCalledTimes(1);
  expect(state()?.saved).toBe(1);
  await act(() => {
    for (let i = 2; i < 40; ++i) awareness.setLocalStateField("saved", i);
  });
  await vi.waitFor(() => expect(access.version).toHaveBeenCalledTimes(2));
  expect(access.read).toHaveBeenCalledTimes(1);
});

it("leaves the relay when the pod withdraws access, including during discovery", async () => {
  const access = repository();
  const { render } = await mount(editor(access));
  const awareness = await join();
  access.version.mockRejectedValue(new StorageError("forbidden", { method: "HEAD", url: blob }));
  await act(() => awareness.setLocalState({ user: other, saved: 1 }));
  await vi.waitFor(() => expect(state()).toBeUndefined());
  const discovery = deferred<Services>();
  vi.mocked(liveServices).mockReturnValueOnce(discovery.promise);
  let active = true;
  await render(<div />);
  await render(editor(access, { ...session, active: () => active }));
  active = false;
  await act(() => {
    discovery.resolve(services);
  });
  expect(relay.ticketRequests).toBe(2);
});

it("keeps regular checks without presence on a demo, with no relay or with a refused ticket", async () => {
  const access = repository();
  const { host, render } = await mount(
    editor(access, { ...session, mode: "demo", reset: async () => {} }),
  );
  expect(liveServices).not.toHaveBeenCalled();
  vi.mocked(liveServices).mockResolvedValueOnce({ storage: (await makeStorage()).storage });
  await render(editor(access));
  expect(relay.ticketRequests).toBe(0);
  relay.ticketResponses.push(() => new Response(null, { status: 403 }));
  await render(editor(access, { ...session }));
  expect(relay.ticketRequests).toBe(1);
  expect(relay.openSockets()).toHaveLength(0);
  await act(async () => {
    await writer.refresh();
  });
  expect(access.version).toHaveBeenCalledOnce();
  expect(host.querySelector(".wb-peer-pointer, .wb-peer-selection, .wb-peer-news")).toBeNull();
});

it("checks again for a save that came while an earlier check was in flight", async () => {
  const access = repository();
  const before = deferred<string | null>();
  access.version.mockImplementationOnce(() => before.promise).mockResolvedValue('"2"');
  access.read.mockResolvedValue({ ...board, etag: '"2"', scene: emptyScene() });
  await mount(editor(access));
  const awareness = await join();
  const regular = writer.refresh();
  expect(access.version).toHaveBeenCalledOnce();
  await act(() => awareness.setLocalState({ user: other, saved: 1 }));
  await act(async () => {
    before.resolve('"1"');
    await regular;
  });
  expect(access.version).toHaveBeenCalledTimes(2);
  expect(writer.saved.etag).toBe('"2"');
});

it("the last pointer leaves with the tab and a hidden tab waits for its regular check", async () => {
  const access = repository();
  const { host } = await mount(editor(access));
  const awareness = await join();
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const show = (visible: boolean) =>
    act(() => {
      visibility.mockReturnValue(visible ? "visible" : "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
  await act(() => {
    move(host.querySelector(".wb-canvas") as HTMLElement, 100, 120);
  });
  await vi.waitFor(() => expect(state()?.pointer).toEqual([20, 40]));
  await show(false);
  await act(() => awareness.setLocalState({ user: other, saved: 1 }));
  expect(access.version).not.toHaveBeenCalled();
  expect(state()).toBeUndefined();
  await show(true);
  expect(state()?.pointer).toBeNull();
});

it("a relay disconnect clears the names as well as the drawings over the canvas", async () => {
  const { host } = await mount(editor(repository()));
  const awareness = await join();
  await act(() => awareness.setLocalState({ user: other, pointer: [22, 33] }));
  expect(host.querySelector(".wb-peer")).not.toBeNull();
  await act(() => relay.dropAll(4403));
  expect(host.querySelector(".wb-peer")).toBeNull();
  expect(host.textContent).not.toContain("River");
});
