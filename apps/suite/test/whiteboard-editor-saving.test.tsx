// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { addElement, emptyScene, rectangle } from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { BoardEditor, type CarriedEditor } from "../src/apps/whiteboard/components/editor";
import { WhiteboardApp } from "../src/apps/whiteboard/components/whiteboard-app";
import { activateDraftOwner, writeDrafts } from "../src/apps/whiteboard/lib/drafts";
import { BoardCanvasError } from "../src/apps/whiteboard/lib/drawing-io";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";

const session = vi.hoisted(() => ({
  webId: "https://pod.example/me",
  storageUrl: "https://pod.example/",
  mode: "solid",
}));
const pod = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  create: vi.fn(),
  save: vi.fn(async (saved: object, scene: object) => ({ ...saved, scene })),
  unreadable: [],
  truncated: false,
  registration: { state: "registered" },
}));
vi.mock("../src/apps/whiteboard/lib/repository", async (original) => ({
  ...(await original<typeof import("../src/apps/whiteboard/lib/repository")>()),
  openWhiteboards: async () => pod,
}));
vi.mock("@/shell/app-frame", async () => {
  const { createElement } = await import("react");
  type Children = { children?: import("react").ReactNode };
  return {
    AppFrame: ({ children }: Children) => createElement("main", null, children),
    AppHeading: ({ children }: Children) => createElement("h1", null, children),
    AppSessionGuard: ({ children }: Children) => children,
  };
});
vi.mock("@/shell/session/accounts-context", () => ({ useOptionalAccounts: () => null }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: unknown }) => children,
  usePodSessionState: () => ({ status: "ready", session }),
}));

const { act, cleanup, fireEvent, render, screen } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(cleanup);

const board = {
  id: "https://pod.example/whiteboards/plan.ttl",
  title: "Plan",
  descriptor: "https://pod.example/whiteboards/plan.ttl",
  scene: addElement(emptyScene(), rectangle(0, 0, 10, 10)),
} as unknown as Board;

it("saves a draft once, not again each time saving changes the draft's state", async () => {
  const save = vi.fn(async (saved: Board, scene: Board["scene"]) => ({ ...saved, scene }));
  const editor = (hasDraft: boolean) => (
    <BoardEditor
      board={board}
      repository={{ save } as unknown as BoardAccess}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={hasDraft}
    />
  );
  const { rerender } = render(editor(true));
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
  // The app reports the board as saved, then as a draft, as each save settles.
  for (const hasDraft of [false, true, false]) rerender(editor(hasDraft));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(save).toHaveBeenCalledTimes(1);
});

it("keeps the selection and undo history when a new board gets its address in the pod", () => {
  // The editor used to start afresh: an open text box closed and undo had nothing to undo.
  const carry: { current: CarriedEditor | null } = { current: null };
  const editor = (shown: Board, replaces?: string) => (
    <BoardEditor
      key={shown.id}
      board={shown}
      replaces={replaces}
      carry={carry}
      repository={{ save: vi.fn() } as unknown as BoardAccess}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
    />
  );
  const { rerender } = render(editor({ ...board, id: "local:1", descriptor: "" }));
  const canvas = () => screen.getByRole("application", { name: "Whiteboard canvas" });
  fireEvent.keyDown(canvas(), { key: "r" });
  fireEvent.keyDown(canvas(), { key: "Enter" });
  expect(screen.getByLabelText("Shape height")).toHaveProperty("value", "80");
  const before = screen.getAllByRole("button", { name: /^\d+\. / }).length;

  rerender(editor(board, "local:1"));
  expect(screen.getByLabelText("Shape height")).toHaveProperty("value", "80");
  fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
  expect(screen.getAllByRole("button", { name: /^\d+\. / })).toHaveLength(before - 1);

  // Any other board opens as itself.
  rerender(editor({ ...board, id: "https://pod.example/whiteboards/other.ttl" }));
  expect(screen.getByLabelText("Shape height")).toHaveProperty("disabled", true);
});

const canvas = () => screen.getByRole("application", { name: "Whiteboard canvas" });
const shapes = () => screen.queryAllByRole("button", { name: /^\d+\. / }).length;
const undo = () =>
  fireEvent.keyDown(document.activeElement as Element, { key: "z", ctrlKey: true });
const draw = () => {
  fireEvent.keyDown(canvas(), { key: "r" });
  fireEvent.keyDown(canvas(), { key: "Enter" });
};
const stored = (title: string, scene: Board["scene"]) => {
  const url = `https://pod.example/whiteboards/${title}.ttl`;
  return {
    ...board,
    id: url,
    descriptor: url,
    title,
    scene,
    blob: "",
    etag: null,
    descriptorEtag: null,
    metadata: { sceneDocument: "" },
  } as unknown as Board;
};

it("keeps the keyboard, the pen and undo in place while a new board is first saved", async () => {
  let settle!: (saved: Board) => void;
  pod.create.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)));
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New board" }));
  fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "Fresh" } });
  fireEvent.click(screen.getByRole("button", { name: "Create board" }));
  canvas().focus();
  fireEvent.change(screen.getByLabelText("Stroke width"), { target: { value: "8" } });
  draw();
  const before = canvas();
  await act(async () => settle(stored("Fresh", emptyScene())));

  expect(canvas()).not.toBe(before);
  expect(document.activeElement).toBe(canvas());
  expect(screen.getByLabelText("Stroke width")).toHaveProperty("value", "8");
  await vi.waitFor(
    () => expect((pod.save.mock.lastCall?.[1] as Board["scene"])?.elements).toHaveLength(1),
    { timeout: 3000 },
  );
  undo();
  expect(shapes()).toBe(0);
});

it("keeps an open board open while other boards kept in this browser are still being saved", async () => {
  // The list used to show between the two saves, and the board came back with no undo.
  const local = (id: string) => ({
    ...stored(id, emptyScene()),
    id: `local:${id}`,
    descriptor: "",
  });
  activateDraftOwner(localStorage, session.webId);
  writeDrafts(localStorage, session.webId, session.storageUrl, [local("A"), local("B")]);
  const settle: ((saved: Board) => void)[] = [];
  pod.create.mockImplementation(() => new Promise((resolve) => settle.push(resolve)));
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open A" }));
  draw();
  await act(async () => settle[0]?.(stored("A", emptyScene())));
  expect(shapes()).toBe(1);
  await act(async () => settle[1]?.(stored("B", emptyScene())));
  fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
  expect(shapes()).toBe(0);
});

it("offers a new board when the canvas a board names can't be saved to", async () => {
  const onCopy = vi.fn();
  const onChange = vi.fn();
  const onBack = vi.fn();
  const retain = vi.fn();
  const other = { ...board, title: "Stored" };
  render(
    <BoardEditor
      board={board}
      repository={{
        save: vi.fn().mockRejectedValue(new BoardCanvasError()),
        read: vi.fn().mockResolvedValue(other),
      }}
      onBack={onBack}
      onChange={onChange}
      retain={retain}
      onCopy={onCopy}
      hasDraft={false}
    />,
  );
  draw();
  const save = await screen.findByRole(
    "button",
    { name: "Save as a new board" },
    { timeout: 3000 },
  );
  await act(async () => fireEvent.click(save));
  expect(onCopy.mock.calls[0]?.[0].elements).toHaveLength(2);
  // The board itself keeps what the pod has, and its unsaved copy goes.
  expect(retain).toHaveBeenLastCalledWith(board, false);
  expect(onChange).toHaveBeenLastCalledWith(other, true);
  expect(onBack).toHaveBeenCalled();
});
