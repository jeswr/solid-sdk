// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import {
  addElement,
  emptyScene,
  imageReference,
  rectangle,
  serializeScene,
  text,
} from "@jeswr/excalidraw-scene";
import { serializeScene as describeScene } from "@jeswr/solid-drawing";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import "./drive-ui-dom";
// After the page above: menus and dialogs look for one as they load.
import { Toaster } from "@jeswr/suite-ui";
import * as boardFiles from "../src/apps/whiteboard/components/board-file";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import { useReplyCopies } from "../src/apps/whiteboard/components/reply-copies";
import { SharedBoardView } from "../src/apps/whiteboard/components/shared-board";
import { WhiteboardApp } from "../src/apps/whiteboard/components/whiteboard-app";
import { editMessage, reply, startThread, threadsOf } from "../src/apps/whiteboard/lib/comments";
import { activateDraftOwner, BoardDrafts, PICTURE_ROOM } from "../src/apps/whiteboard/lib/drafts";
import { BoardCanvasError } from "../src/apps/whiteboard/lib/drawing-io";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { BoardRemarks, remarksOf } from "../src/apps/whiteboard/lib/remarks";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";
import { liveServices } from "../src/lib/live/services";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";

const session = vi.hoisted(() => ({
  webId: "https://pod.example/me",
  subscribe: () => () => {},
  storageUrl: "https://pod.example/",
  mode: "solid",
}));
const pod = vi.hoisted(() => ({
  list: vi.fn(async (): Promise<object[]> => []),
  create: vi.fn(),
  save: vi.fn(async (saved: object, scene: object) => ({ ...saved, scene })),
  rename: vi.fn(),
  remove: vi.fn(),
  goesToTrash: (): boolean => false,
  versions: { folderOf: () => null, saved: vi.fn(), capture: async () => [] },
  unreadable: [],
  truncated: false,
  registration: { state: "registered" },
  container: "https://pod.example/whiteboards/",
  read: vi.fn(),
}));
const connection = vi.hoisted(() => ({ state: "online" }));
vi.mock("@/lib/live/services", () => ({
  liveServices: vi.fn(async () => {
    throw new Error("Discovery unavailable");
  }),
}));
vi.mock("../src/apps/whiteboard/lib/repository", async (original) => ({
  ...(await original<typeof import("../src/apps/whiteboard/lib/repository")>()),
  openWhiteboards: async () => pod,
}));
const route = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(route.search) }));
vi.mock("@/shell/app-frame", async () => {
  const { createElement } = await import("react");
  type Children = { children?: import("react").ReactNode };
  return {
    AppFrame: ({ children, sidebar }: Children & { sidebar?: import("react").ReactNode }) =>
      createElement("main", null, sidebar, children),
    AppHeading: ({ children }: Children) => createElement("h1", null, children),
    AppSessionGuard: ({ children }: Children) => children,
  };
});
vi.mock("@/shell/session/accounts-context", () => ({ useOptionalAccounts: () => null }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => connection.state }));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: unknown }) => children,
  usePodSessionState: () => ({ status: "ready", session }),
}));

const { act, cleanup, fireEvent, render, screen, waitFor, within } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
// The open board is kept in the address, which the shared DOM harness leaves out.
beforeEach(() => {
  vi.mocked(liveServices).mockClear();
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("history", window.history);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  connection.state = "online";
  route.search = "";
  window.history.replaceState(null, "", "/");
});

const board = {
  id: "https://pod.example/whiteboards/plan.ttl",
  title: "Plan",
  descriptor: "https://pod.example/whiteboards/plan.ttl",
  scene: addElement(emptyScene(), rectangle(0, 0, 10, 10)),
} as unknown as Board;

it("lets a commenter correct and remove their own reply using only new posts", async () => {
  const scene = startThread(
    board.scene,
    { id: "post", x: 5, y: 5, resolved: false },
    session.webId,
    "Older message",
  );
  const remarks = new BoardRemarks(remarksOf(board.id), vi.fn());
  await remarks.prepareAuthor(session.webId);
  vi.spyOn(remarks, "list").mockResolvedValue({ remarks: [], whole: true });
  const post = vi.spyOn(remarks, "post").mockResolvedValue();
  const save = vi.fn();
  render(
    <BoardEditor
      board={{ ...board, scene }}
      repository={{ save, read: vi.fn() }}
      readOnly
      owner={false}
      remarks={remarks}
      me={session.webId}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Older message/ }));
  const card = within(screen.getByRole("region", { name: "Comment" }));
  expect(card.queryByRole("button", { name: "Edit comment" })).toBeNull();
  expect(card.queryByRole("button", { name: "Delete comment" })).toBeNull();
  const reply = card.getByRole("textbox", { name: "Reply" });
  fireEvent.change(reply, { target: { value: "Thursday" } });
  fireEvent.keyDown(reply, { key: "Enter", ctrlKey: true });
  await card.findByText("Thursday");
  fireEvent.click(await card.findByRole("button", { name: "Edit comment" }));
  const edit = card.getByRole("textbox", { name: "Edit your comment" });
  fireEvent.change(edit, { target: { value: "Friday" } });
  fireEvent.keyDown(edit, { key: "Enter", ctrlKey: true });
  await card.findByText("Friday");
  expect(card.queryByText("Thursday")).toBeNull();
  fireEvent.click(await card.findByRole("button", { name: "Delete comment" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  expect(card.getByText("Older message")).toBeTruthy();
  expect(card.queryByText("Friday")).toBeNull();
  expect(card.queryByRole("button", { name: "Resolve" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("keeps unsent corrections through access changes and retries without touching the drawing", async () => {
  const place = { id: "start", x: 1, y: 2, resolved: false };
  const remarks = new BoardRemarks(remarksOf(board.id), vi.fn());
  await remarks.prepareAuthor(session.webId);
  if (!remarks.author) throw new Error("Expected a signing key");
  const signed = await remarks.author.write(place.id, "A first thought");
  const scene = startThread(
    board.scene,
    place,
    session.webId,
    signed.text,
    new Date(signed.at),
    signed.id,
  );
  vi.spyOn(remarks, "list").mockResolvedValue({ whole: true, remarks: [] });
  const denied = new StorageError("forbidden", { url: remarks.folder, method: "POST" });
  const post = vi
    .spyOn(remarks, "post")
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(denied)
    .mockResolvedValue();
  const save = vi.fn();
  const keepReply = vi.fn(() => vi.fn());
  render(
    <>
      <BoardEditor
        board={{ ...board, scene, etag: '"t"' }}
        readOnly
        owner={false}
        me={session.webId}
        remarks={remarks}
        keepReply={keepReply}
        repository={{ save, read: vi.fn() }}
        onBack={() => {}}
        onChange={() => {}}
        retain={() => {}}
        onCopy={() => {}}
        hasDraft={false}
      />
      <Toaster />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  fireEvent.click(
    within(screen.getByRole("region", { name: "Comments on this board" })).getByRole("button", {
      name: /A first thought/,
    }),
  );
  const card = within(screen.getByRole("region", { name: "Comment" }));
  const change = async () =>
    fireEvent.click(await card.findByRole("button", { name: "Edit comment" }));
  await change();
  fireEvent.click(card.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(screen.getByRole("region", { name: "Comment" }));
  await change();
  const field = card.getByRole("textbox", { name: "Edit your comment" }) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "Another thought" } });
  const signing = vi.spyOn(remarks.author, "write").mockRejectedValueOnce(new Error("Unavailable"));
  const submit = () => fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  submit();
  await waitFor(() => expect(field.readOnly).toBe(false));
  expect(field.value).toEqual("Another thought");
  expect(post).not.toHaveBeenCalled();
  submit();
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(keepReply).toHaveBeenCalledWith(expect.objectContaining({ text: "Another thought" }));
  expect(keepReply.mock.results[0]?.value).not.toHaveBeenCalled();
  await card.findByText("A first thought");
  fireEvent.click(await card.findByRole("button", { name: "Delete comment" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(keepReply).toHaveBeenCalledOnce();
  const pin = await screen.findByRole("button", { name: /^Comment by .*A first thought/ });
  fireEvent.click(pin);
  fireEvent.click(await screen.findByRole("button", { name: "Delete comment" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  expect(screen.queryByRole("button", { name: /^Comment by / })).toBeNull();
  const notice = await screen.findByText("Deleted the comment");
  const toast = notice.closest("[data-sonner-toast]") as HTMLElement;
  await act(async () => void fireEvent.click(within(toast).getByRole("button", { name: "Undo" })));
  expect(signing).toHaveBeenCalledTimes(5);
  expect(signing).toHaveBeenLastCalledWith(expect.any(String), "A first thought");
  await waitFor(() => expect(post).toHaveBeenCalledTimes(4));
  expect(post.mock.calls[3]?.[0].message).toMatchObject({ text: "A first thought" });
  expect(post.mock.calls[3]?.[0].message.id).not.toBe(signed.id);
  expect(save).not.toHaveBeenCalled();
});

it("keeps a correction separate when the same words change on another device", async () => {
  const place = { id: "talk", x: 2, y: 2, resolved: false };
  const initial = startThread(board.scene, place, session.webId, "Next week");
  const other = editMessage(
    initial,
    place.id,
    threadsOf(initial)[0]?.messages[0]?.id as string,
    "In June",
  );
  const version = vi.fn(async () => '"1"');
  const keepReply = vi.fn(() => vi.fn());
  const save = vi.fn();
  let refresh = () => {};
  render(
    <BoardEditor
      board={{ ...board, scene: initial, etag: '"1"' }}
      repository={{ save, read: async () => ({ ...board, scene: other, etag: '"2"' }), version }}
      me={session.webId}
      onBack={() => {}}
      onChange={() => {}}
      keepReply={keepReply}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
      watch={(look) => {
        refresh = look;
        return () => {};
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Next week/ }));
  fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
  const edit = screen.getByRole("textbox", { name: "Edit your comment" });
  fireEvent.change(edit, { target: { value: "In July" } });
  version.mockResolvedValue('"2"');
  await act(async () => refresh());
  expect(keepReply).toHaveBeenCalledWith(expect.objectContaining({ text: "In July", draft: true }));
  expect(screen.queryByRole("textbox", { name: "Edit your comment" })).toBeNull();
  expect(within(screen.getByRole("region", { name: "Comment" })).getByText("In June")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it("keeps both corrections when another writer saves the same comment during a save", async () => {
  const place = { id: "plans", x: 0, y: 0, resolved: false };
  const initial = startThread(board.scene, place, session.webId, "Early");
  const old = threadsOf(initial)[0]?.messages[0];
  if (!old) throw new Error("Expected opening comment");
  const other = editMessage(initial, place.id, old.id, "After noon");
  const retain = vi.fn();
  const save = vi.fn(async (original: Board, scene: Board["scene"]) => ({ ...original, scene }));
  render(
    <BoardEditor
      board={{ ...board, scene: initial, etag: '"t"' }}
      repository={{ save, read: vi.fn() }}
      me={session.webId}
      retain={retain}
      onBack={() => {}}
      onChange={() => {}}
      onCopy={() => {}}
      hasDraft={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Early/ }));
  const card = within(screen.getByRole("region", { name: "Comment" }));
  fireEvent.click(card.getByRole("button", { name: "Edit comment" }));
  const edit = card.getByRole("textbox", { name: "Edit your comment" });
  fireEvent.change(edit, { target: { value: "Before noon" } });
  fireEvent.keyDown(edit, { key: "Enter", ctrlKey: true });
  const current = retain.mock.calls.at(-1)?.[0].scene;
  const together = mergeScenes(initial, current, other);
  expect(
    threadsOf(together)[0]
      ?.messages.map((m) => m.text)
      .sort(),
  ).toEqual(["After noon", "Before noon"]);
  const field = card.getByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: "On Wednesday" } });
  const send = card.getByRole("button", { name: "Reply" });
  send.focus();
  fireEvent.click(send);
  expect(document.activeElement).toBe(field);
});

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

it("tells the app what someone else's drawing has replaced, for the board's history", async () => {
  const theirs = { ...board, etag: '"2"', scene: emptyScene() };
  const replaced = vi.fn();
  let check = () => {};
  render(
    <BoardEditor
      board={{ ...board, etag: '"1"' }}
      repository={{ save: vi.fn(), version: async () => '"2"', read: async () => theirs, replaced }}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
      watch={(look) => {
        check = look;
        return () => {};
      }}
    />,
  );
  await act(async () => check());
  await vi.waitFor(() => expect(replaced).toHaveBeenCalledTimes(1));
  const [, before, now] = replaced.mock.calls[0] as [Board, Board["scene"], Board["scene"]];
  expect([before.elements.length, now.elements.length]).toEqual([1, 0]);
});

it("lets an answer show in the open conversation without a message over it", async () => {
  // The message once covered the box for the answer on a phone.
  const place = { id: "t", x: 5, y: 5, resolved: false };
  const asked = startThread(board.scene, place, session.webId, "Why here?");
  const version = vi.fn(async () => '"1"');
  const read = vi.fn();
  let check = () => {};
  render(
    <>
      <Toaster />
      <BoardEditor
        board={{ ...board, scene: asked, etag: '"1"' }}
        repository={{ save: vi.fn(), version, read }}
        onBack={() => {}}
        onChange={() => {}}
        retain={() => {}}
        onCopy={() => {}}
        hasDraft={false}
        watch={(look) => {
          check = look;
          return () => {};
        }}
      />
    </>,
  );
  const arrives = async (etag: string, scene: Board["scene"]) => {
    version.mockResolvedValue(etag);
    read.mockResolvedValue({ ...board, etag, scene });
    await act(async () => check());
  };
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Why here/ }));
  await arrives('"2"', reply(asked, "t", session.webId, "It faces south"));
  expect(await screen.findByText("It faces south")).toBeTruthy();
  expect(screen.queryByText("New changes were added to this board.")).toBeNull();
  await arrives('"3"', emptyScene());
  expect(await screen.findByText("New changes were added to this board.")).toBeTruthy();
});

it("keeps an unfinished reply through page suspension and sign-out without posting it", async () => {
  const id = board.id.replace("plan", "trip");
  const scene = startThread(
    board.scene,
    { id: "t", x: 5, y: 5, resolved: false },
    session.webId,
    "Which route?",
  );
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  const save = vi.fn();
  function Writing() {
    const { keepReply } = useReplyCopies(drafts);
    return (
      <BoardEditor
        board={{ ...board, id, descriptor: id, scene }}
        repository={{ save, read: vi.fn() }}
        me={session.webId}
        keepReply={keepReply}
        retain={() => {}}
        onBack={() => {}}
        onCopy={() => {}}
        onChange={() => {}}
        hasDraft={false}
      />
    );
  }
  const { unmount } = render(<Writing />);
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Which route/ }));
  const box = screen.getByRole("textbox", { name: "Reply" });
  fireEvent.change(box, { target: { value: "Via the ferry" } });
  fireEvent(window, new window.Event("pagehide"));
  fireEvent(window, new window.Event("pagehide"));
  expect(drafts.replies()).toMatchObject([{ id, draft: true, text: "Via the ferry" }]);
  fireEvent(window, new window.Event("pageshow"));
  expect(drafts.replies()).toHaveLength(0);
  expect((box as HTMLTextAreaElement).value).toBe("Via the ferry");
  fireEvent.change(box, { target: { value: "Via the ferry at noon" } });
  await act(async () => closeOpenCopies(session.webId));
  await act(async () => closeOpenCopies(session.webId));
  unmount();
  expect(drafts.replies()).toMatchObject([{ id, draft: true, text: "Via the ferry at noon" }]);
  expect(new BoardDrafts(localStorage, "someone else", session.storageUrl).replies()).toEqual([]);
  expect(save).not.toHaveBeenCalled();
  pod.list.mockResolvedValue([]);
  render(<WhiteboardApp />);
  fireEvent.click(await screen.findByText("1 comment to check"));
  expect(screen.getByText(/hasn't been posted/)).toBeTruthy();
  const draft = screen.getByRole("textbox", { name: "Draft on Plan" }) as HTMLTextAreaElement;
  expect(draft.value).toBe("Via the ferry at noon");
});

it("keeps an unfinished reply on the list and returns it only to the same conversation", async () => {
  const plan = stored(
    "Plan",
    startThread(
      emptyScene(),
      { id: "plan-site", x: 7, y: 5, resolved: false },
      session.webId,
      "Which site?",
    ),
  );
  pod.list.mockResolvedValueOnce([plan]);
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  render(<WhiteboardApp />);
  const reopen = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Open Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
    const list = screen.getByRole("region", { name: "Comments on this board" });
    fireEvent.click(within(list).getByRole("button", { name: /Which site/ }));
    return screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
  };
  const leave = () => fireEvent.click(screen.getByRole("button", { name: "All boards" }));
  fireEvent.change(await reopen(), { target: { value: "Near the station" } });
  leave();
  expect(drafts.replies()).toMatchObject([{ draft: true, text: "Near the station" }]);
  fireEvent.click(screen.getByText("1 comment to check"));
  expect(
    (screen.getByRole("textbox", { name: "Draft on Plan" }) as HTMLTextAreaElement).value,
  ).toBe("Near the station");
  expect((await reopen()).value).toBe("Near the station");
  expect(drafts.replies()).toHaveLength(0);
  leave();
  fireEvent.click(screen.getByText("1 comment to check"));
  fireEvent.click(screen.getByRole("button", { name: "Remove copy" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect((await reopen()).value).toBe("");
  expect(drafts.replies()).toHaveLength(0);
});

it.each([
  "Reply",
  "Edit your comment",
])("keeps the words from %s when the conversation is removed elsewhere", async (field) => {
  const scene = startThread(
    board.scene,
    { id: "new", x: 5, y: 5, resolved: false },
    session.webId,
    "A question",
  );
  const version = vi.fn(async () => '"1"');
  const read = vi.fn(async () => ({ ...board, scene: emptyScene(), etag: '"2"' }));
  const keepReply = vi.fn(() => vi.fn());
  const save = vi.fn();
  let check = () => {};
  render(
    <BoardEditor
      board={{ ...board, scene, etag: '"1"' }}
      repository={{ save, read, version }}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
      me={session.webId}
      keepReply={keepReply}
      watch={(look) => {
        check = look;
        return () => {};
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /A question/ }));
  if (field !== "Reply") fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
  const text = "Please leave this space free";
  fireEvent.change(screen.getByRole("textbox", { name: field }), { target: { value: text } });
  expect(leavingNeedsWarning()).toBe(true);
  version.mockResolvedValue('"2"');
  await act(async () => check());
  expect(keepReply).toHaveBeenCalledExactlyOnceWith({
    id: board.id,
    title: board.title,
    messageId: expect.any(String),
    text,
    draft: true,
  });
  expect(leavingNeedsWarning()).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: field })).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("application", { name: "Whiteboard canvas" }),
  );
});

it("keeps the selection and undo history when a new board gets its address in the pod", () => {
  // The editor used to start afresh: an open text box closed and undo had nothing to undo.
  const editor = (shown: Board, key = "plan") => (
    <BoardEditor
      key={key}
      board={shown}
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

  rerender(editor(board));
  expect(screen.getByLabelText("Shape height")).toHaveProperty("value", "80");
  fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
  expect(screen.getAllByRole("button", { name: /^\d+\. / })).toHaveLength(before - 1);

  // Any other board opens as itself.
  rerender(editor({ ...board, id: "https://pod.example/whiteboards/other.ttl" }, "other"));
  expect(screen.queryByLabelText("Shape height")).toBeNull();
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
  fireEvent.click(screen.getAllByRole("button", { name: "New board" })[0] as Element);
  fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "Fresh" } });
  fireEvent.click(screen.getByRole("button", { name: "Create board" }));
  canvas().focus();
  fireEvent.keyDown(canvas(), { key: "r" });
  fireEvent.click(screen.getByRole("button", { name: "Extra thick" }));
  draw();
  const before = canvas();
  await act(async () => settle(stored("Fresh", emptyScene())));

  expect(canvas()).toBe(before);
  expect(document.activeElement).toBe(canvas());
  expect(screen.getByRole("button", { name: "Extra thick" }).ariaPressed).toBe("true");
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
  for (const draft of [local("A"), local("B")])
    new BoardDrafts(localStorage, session.webId, session.storageUrl).write(draft);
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

it("joins what another tab saved for the same new board, instead of making a second one", async () => {
  // Each tab used to make its own copy of a board that had not reached the pod yet.
  const id = "ef7bfa01-b3e3-41a7-88b0-3d444432258d";
  const at = (scene: Board["scene"]) => ({ ...stored(id, scene), title: "Offline" });
  const here = addElement(emptyScene(), rectangle(0, 0, 10, 10, { id: "here" }));
  const there = addElement(emptyScene(), rectangle(50, 0, 10, 10, { id: "there" }));
  activateDraftOwner(localStorage, session.webId);
  new BoardDrafts(localStorage, session.webId, session.storageUrl).write({
    ...at(here),
    id: `local:${id}`,
    descriptor: "",
  });
  pod.create.mockReset().mockResolvedValue(at(there));
  pod.save.mockClear();
  history.replaceState(null, "", `/?board=local%3A${id}`);
  render(<WhiteboardApp />);
  await act(async () => {});
  await vi.waitFor(() => expect(shapes()).toBe(2));
  expect(pod.create).toHaveBeenCalledTimes(1);
  expect(pod.create.mock.calls[0]?.[2]).toBe(id);
  await vi.waitFor(
    () =>
      expect(
        (pod.save.mock.lastCall?.[1] as Board["scene"] | undefined)?.elements
          .map((e) => e.id)
          .sort(),
      ).toEqual(["here", "there"]),
    { timeout: 3000 },
  );
});

it("opens a new board from the address it had before it was saved", async () => {
  const id = "ef7bfa01-b3e3-41a7-88b0-3d444432258d";
  onTestFinished(() => void pod.read.mockReset());
  pod.list.mockResolvedValueOnce([stored(id, emptyScene())]);
  pod.read.mockResolvedValueOnce(stored(id, emptyScene()));
  history.replaceState(null, "", `/?board=local%3A${id}`);
  render(<WhiteboardApp />);
  await act(async () => {});
  await act(async () => {});
  expect(canvas()).toBeTruthy();
  expect(new URLSearchParams(location.search).get("board")).toBe(
    `https://pod.example/whiteboards/${id}.ttl`,
  );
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

const rename = (title: string) => {
  fireEvent.click(screen.getByTitle("Rename"));
  const box = screen.getByLabelText("Board name");
  fireEvent.change(box, { target: { value: title } });
  fireEvent.keyDown(box, { key: "Enter" });
};
const drafts = () => new BoardDrafts(localStorage, session.webId, session.storageUrl).read();

it("keeps a board's new name when the drawing is changed after renaming it", async () => {
  // The draft of the drawing carried the name the board had when it was opened.
  pod.list.mockResolvedValueOnce([stored("Plan", emptyScene())]);
  pod.rename.mockImplementationOnce(async (saved: object, title: string) => ({ ...saved, title }));
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  rename("Harbour plan");
  await act(async () => {});
  draw();
  expect(drafts().map((draft) => draft.title)).toEqual(["Harbour plan"]);
});

it("renames twice in a row without the second meeting the first as someone else's change", async () => {
  pod.list.mockResolvedValueOnce([stored("Plan", emptyScene())]);
  const settle: (() => void)[] = [];
  pod.rename.mockImplementation(
    (saved: object, title: string) =>
      new Promise((resolve) =>
        settle.push(() => resolve({ ...saved, title, descriptorEtag: `after ${title}` })),
      ),
  );
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  rename("One");
  await act(async () => {});
  rename("Two");
  await act(async () => settle[0]?.());
  expect(screen.getByTitle("Rename").textContent).toBe("Two");
  expect(drafts().map((draft) => draft.title)).toEqual(["Two"]);
  expect(pod.rename.mock.lastCall?.[0]).toMatchObject({ descriptorEtag: "after One" });
  await act(async () => settle[1]?.());
  expect(drafts()).toEqual([]);
});

it("opens the board in the address, follows Back, and says when a board is gone", async () => {
  // It is read by itself, so it opens without waiting for a long list.
  let listed = (_boards: object[]) => {};
  pod.list.mockReturnValue(new Promise((resolve) => (listed = resolve)));
  pod.read.mockResolvedValueOnce(stored("Plan", emptyScene()));
  history.replaceState(null, "", "/?board=https%3A%2F%2Fpod.example%2Fwhiteboards%2FPlan.ttl");
  render(<WhiteboardApp />);
  await act(async () => {});
  expect(canvas()).toBeTruthy();
  await act(async () => listed([stored("Plan", emptyScene())]));
  expect(canvas()).toBeTruthy();
  history.replaceState(null, "", "/");
  await act(async () => void fireEvent.popState(window));
  expect(screen.getByRole("heading", { name: "Whiteboards" })).toBeTruthy();
  history.replaceState(null, "", "/?board=https%3A%2F%2Fpod.example%2Fgone.ttl");
  await act(async () => void fireEvent.popState(window));
  // It used to be a passing message over the list.
  expect(screen.getByText("This board isn't here")).toBeTruthy();
  expect(pod.read).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("link", { name: "See all boards" }));
  expect(location.search).toBe("");
  expect(screen.getByRole("heading", { name: "Whiteboards" })).toBeTruthy();
});

it("keeps a directly opened drawing when its first list ends on an earlier page", async () => {
  const later = stored("Upstream", emptyScene());
  pod.list.mockResolvedValueOnce([stored("Downstream", emptyScene())]);
  pod.read.mockReset();
  onTestFinished(() => void pod.read.mockReset());
  pod.read.mockResolvedValueOnce(later).mockRejectedValue(new Error("Offline"));
  history.replaceState(null, "", `/?board=${encodeURIComponent(later.id)}`);
  render(<WhiteboardApp />);
  await act(async () => {});
  expect(pod.read).toHaveBeenCalledExactlyOnceWith(later.id);
  expect(screen.getByTitle("Rename").textContent).toBe(later.title);
  expect(canvas()).toBeTruthy();
});

it("opens another board, or the list, when a link is followed while a board is open", async () => {
  const plan = stored("Plan", emptyScene());
  const sketch = stored("Sketch", addElement(emptyScene(), rectangle(0, 0, 10, 10)));
  pod.list.mockResolvedValue([plan, sketch]);
  const { rerender } = render(<WhiteboardApp />);
  await act(async () => {});
  // The router changes the address without a popstate, then reports it.
  const follow = async (search: string) => {
    history.pushState(null, "", `/${search}`);
    route.search = search;
    await act(async () => rerender(<WhiteboardApp />));
  };
  await follow(`?board=${encodeURIComponent(plan.id)}`);
  expect(canvas()).toBeTruthy();
  expect(shapes()).toBe(0);
  await follow(`?board=${encodeURIComponent(sketch.id)}`);
  expect(shapes()).toBe(1);
  await follow("");
  expect(screen.getByRole("heading", { name: "Whiteboards" })).toBeTruthy();
});

it("opens a linked board the list leaves out, and tells a missing one from one it can't read", async () => {
  // Only the first 100 boards are listed; a link to any other said it was gone.
  pod.list.mockResolvedValue([]);
  const link = async (name: string) => {
    history.replaceState(null, "", `/?board=${encodeURIComponent(`${pod.container}${name}.ttl`)}`);
    await act(async () => void fireEvent.popState(window));
  };
  render(<WhiteboardApp />);
  await act(async () => {});
  pod.read.mockResolvedValueOnce(stored("Far", emptyScene()));
  await link("Far");
  expect(canvas()).toBeTruthy();
  pod.read.mockRejectedValueOnce(new StorageError("not-found", { method: "GET", url: "x" }));
  await link("Gone");
  expect(screen.getByRole("heading", { name: "Board not found" })).toBeTruthy();
  expect(screen.queryByRole("article")).toBeNull();
  // The sidebar leads back too.
  fireEvent.click(screen.getByRole("link", { name: "All boards" }));
  expect(screen.getByRole("heading", { name: "Whiteboards" })).toBeTruthy();
  pod.read.mockRejectedValueOnce(new Error("offline"));
  await link("Unread");
  expect(screen.getByText("This board couldn't be opened. Try again.")).toBeTruthy();
});

it("offers the suite's actions on a board's menu, in the suite's order", async () => {
  const plan = {
    ...stored("Plan", emptyScene()),
    blob: "https://pod.example/whiteboards/Plan.excalidraw",
  };
  pod.list.mockResolvedValue([plan]);
  Object.assign(session, { fetch: async () => new Response(null, { status: 404 }) });
  onTestFinished(() => void Reflect.deleteProperty(session, "fetch"));
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const copied = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", Object.assign(window.navigator, { clipboard: { writeText: copied } }));
  render(
    <ShortcutsProvider>
      <WhiteboardApp />
    </ShortcutsProvider>,
  );
  await act(async () => {});
  const menu = () =>
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan" }), { key: "Enter" });
  menu();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Open",
    "Share",
    "Copy link",
    "Download",
    "Rename",
    "Make a copy",
    "Delete",
  ]);
  await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" })));
  expect(copied).toHaveBeenCalledWith(
    `${location.origin}/whiteboard?board=${encodeURIComponent(plan.id)}`,
  );
  menu();
  // The dialog an open board has.
  fireEvent.click(screen.getByRole("menuitem", { name: "Share" }));
  const dialog = await screen.findByRole("dialog", undefined, { timeout: 10_000 });
  expect(dialog.textContent).toContain("Plan");
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  menu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
  expect(canvas()).toBeTruthy();
  expect(liveServices).toHaveBeenCalledWith(session, expect.any(Object), plan.blob);
});

async function listedPlan() {
  const plan = stored("Plan", emptyScene());
  pod.list.mockResolvedValueOnce([plan]);
  pod.create
    .mockReset()
    .mockImplementation(async (title: string, scene: Board["scene"]) => stored(title, scene));
  pod.read.mockReset();
  const download = vi.spyOn(boardFiles, "saveBoardFile").mockResolvedValue();
  onTestFinished(() => {
    download.mockRestore();
    pod.create.mockReset();
    pod.read.mockReset();
  });
  const { unmount } = render(<WhiteboardApp />);
  await act(async () => {});
  const choose = async (name: "Make a copy" | "Excalidraw file") => {
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan" }), { key: "Enter" });
    if (name === "Excalidraw file")
      fireEvent.keyDown(screen.getByRole("menuitem", { name: "Download" }), { key: "ArrowRight" });
    await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name })));
  };
  return { plan, choose, download, unmount };
}

it("downloads the drawing and title saved since the board list opened", async () => {
  const { plan, choose, download } = await listedPlan();
  const scene = addElement(plan.scene, text(0, 0, "A late label"));
  pod.read.mockResolvedValueOnce({ ...plan, title: "New title", scene });
  await choose("Excalidraw file");
  expect(download.mock.lastCall?.[0]).toMatchObject({ title: "New title", scene });
  expect(pod.read).toHaveBeenCalledWith(plan.descriptor);
});

it("copies the drawing and title saved since the board list opened", async () => {
  const { plan, choose } = await listedPlan();
  const scene = addElement(plan.scene, text(0, 0, "A late label"));
  pod.read.mockResolvedValueOnce({ ...plan, title: "New title", scene });
  await choose("Make a copy");
  expect(pod.create.mock.lastCall?.slice(0, 2)).toEqual(["Copy of New title", scene]);
  expect(pod.read).toHaveBeenCalledWith(plan.descriptor);
});

it("asks to retry when the list cannot confirm the saved drawing", async () => {
  const { choose, download } = await listedPlan();
  pod.read.mockRejectedValue(new Error("offline"));
  await choose("Excalidraw file");
  await choose("Make a copy");
  expect(download).not.toHaveBeenCalled();
  expect(pod.create).not.toHaveBeenCalled();
  expect(screen.getAllByText(/Couldn't load the latest board/).length).toBeGreaterThan(0);
});

it("limits a pending board copy to the session that requested it", async () => {
  const { plan, choose, unmount } = await listedPlan();
  const read = Promise.withResolvers<Board>();
  pod.read.mockReturnValueOnce(read.promise);
  await choose("Make a copy");
  unmount();
  await act(async () => read.resolve(plan));
  expect(pod.create).not.toHaveBeenCalled();
});

it("identifies an unsaved drawing exported from this device and keeps its draft", async () => {
  const scene = addElement(emptyScene(), text(0, 0, "Only on this device"));
  activateDraftOwner(localStorage, session.webId);
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  expect(drafts.write(stored("Plan", scene))).toBe(true);
  const { choose, download } = await listedPlan();
  await choose("Excalidraw file");
  expect(download.mock.lastCall?.[0].scene).toEqual(scene);
  expect(screen.getByText(/Using the unsaved drawing on this device/)).toBeTruthy();
  expect(drafts.read()[0]?.scene).toEqual(scene);
});

it("starts a new board with C on the list, and leaves C to the open board", async () => {
  const plan = stored("Plan", emptyScene());
  pod.list.mockResolvedValue([plan]);
  render(
    <ShortcutsProvider>
      <WhiteboardApp />
    </ShortcutsProvider>,
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  fireEvent.keyDown(document.body, { key: "c" });
  expect(screen.queryByLabelText("Board name")).toBeNull();
  history.replaceState(null, "", "/");
  await act(async () => void fireEvent.popState(window));
  fireEvent.keyDown(document.body, { key: "c" });
  expect(screen.getByLabelText("Board name")).toBeTruthy();
});

const newBoard = async () => {
  let settle!: (saved: Board) => void;
  pod.create.mockReset();
  pod.create.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)));
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getAllByRole("button", { name: "New board" })[0] as Element);
  fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "Fresh" } });
  fireEvent.click(screen.getByRole("button", { name: "Create board" }));
  return () => act(async () => settle(stored("Fresh", emptyScene())));
};
const sent = () => pod.save.mock.lastCall?.[1] as Board["scene"] | undefined;
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const status = () => document.querySelector(".wb-save")?.textContent;

it("leaves no hidden copy behind when words are typed as a new board gets its address", async () => {
  // The copy came back as a second board of the same name on the next visit.
  pod.list.mockResolvedValue([]);
  const settle = await newBoard();
  fireEvent.keyDown(canvas(), { key: "t" });
  fireEvent.keyDown(canvas(), { key: "Enter" });
  const box = screen.getByLabelText("Text");
  fireEvent.change(box, { target: { value: "Half" } });
  await settle();
  expect(screen.getByLabelText("Text")).toBe(box);
  fireEvent.change(box, { target: { value: "Half a thought" } });
  fireEvent.keyDown(box, { key: "Escape" });
  await wait(1500);
  expect(status()).toBe("Saved");
  expect(sent()?.elements).toMatchObject([{ text: "Half a thought" }]);
  expect(drafts()).toEqual([]);
});

it("keeps a stroke that is being drawn when a new board gets its address", async () => {
  HTMLElement.prototype.setPointerCapture = () => {};
  const settle = await newBoard();
  const at = (x: number, y: number) => ({ button: 0, pointerId: 1, clientX: x, clientY: y });
  fireEvent.keyDown(canvas(), { key: "p" });
  fireEvent.pointerDown(canvas(), at(100, 100));
  fireEvent.pointerMove(canvas(), at(200, 150));
  await settle();
  fireEvent.pointerMove(canvas(), at(300, 200));
  fireEvent.pointerUp(canvas(), at(300, 200));
  expect(shapes()).toBe(1);
  await wait(1000);
  expect(sent()?.elements).toHaveLength(1);
});

it("saves the edit after a failed save, and asks to retry again if that fails too", async () => {
  pod.list.mockResolvedValue([stored("Plan", emptyScene())]);
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  pod.save.mockClear();
  pod.save.mockRejectedValueOnce(new Error("503"));
  draw();
  await wait(900);
  expect(screen.getByRole("button", { name: "Retry save" })).toBeTruthy();
  draw();
  await wait(1600);
  expect(pod.save).toHaveBeenCalledTimes(2);
  expect(status()).toBe("Saved");
});

it("keeps an open board, and its undo, when the connection comes back", async () => {
  pod.list.mockResolvedValue([stored("Plan", emptyScene())]);
  const { rerender } = render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  draw();
  await wait(900);
  const before = canvas();
  for (const state of ["offline", "online"]) {
    connection.state = state;
    rerender(<WhiteboardApp />);
    await act(async () => {});
  }
  expect(canvas()).toBe(before);
  fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
  expect(shapes()).toBe(0);
});

it("reads a heavy draft's pictures back from the pod before saving it", async () => {
  const heavy = { p: { dataURL: `data:image/png;base64,${"A".repeat(PICTURE_ROOM)}` } };
  const whole = {
    ...addElement(emptyScene(), imageReference(0, 0, 10, 10, "p")),
    files: heavy,
  };
  const kept = { ...stored("Plan", whole), title: "Plan" };
  activateDraftOwner(localStorage, session.webId);
  new BoardDrafts(localStorage, session.webId, session.storageUrl).write(
    { ...kept, scene: addElement(whole, rectangle(0, 0, 5, 5)) },
    new Set(["p"]),
  );
  expect(drafts()[0]?.scene.files).toEqual({});
  let list!: (boards: object[]) => void;
  pod.list.mockReturnValueOnce(new Promise((resolve) => (list = resolve)));
  pod.save.mockClear();
  history.replaceState(null, "", `/?board=${encodeURIComponent(kept.id)}`);
  render(<WhiteboardApp />);
  await act(async () => {});
  // Drawn on before the pod answers; nothing may be sent without the picture.
  draw();
  await wait(900);
  expect(pod.save).not.toHaveBeenCalled();
  await act(async () => list([kept]));
  await wait(100);
  expect(document.querySelector(".wb-svg image")).toBeTruthy();
  expect(sent()?.elements).toHaveLength(3);
  expect(sent()?.files).toEqual(heavy);
});

const heavyDraft = () => {
  const files = { p: { dataURL: `data:image/png;base64,${"A".repeat(PICTURE_ROOM)}` } };
  const scene = { ...addElement(emptyScene(), imageReference(0, 0, 10, 10, "p")), files };
  activateDraftOwner(localStorage, session.webId);
  const whole = stored("Plan", scene);
  new BoardDrafts(localStorage, session.webId, session.storageUrl).write(whole, new Set(["p"]));
  return whole;
};
const missing = () => new StorageError("not-found", { method: "GET", url: "x" });

it("asks about a heavy draft whose board was deleted elsewhere, and copies what is left", async () => {
  // Every save failed before reaching the pod, so the question never came.
  heavyDraft();
  pod.list.mockResolvedValue([]);
  pod.read.mockReset();
  pod.read.mockRejectedValue(missing());
  pod.save.mockClear();
  pod.create.mockReset();
  pod.create.mockImplementation(async (title: string, scene: Board["scene"]) =>
    stored(title, scene),
  );
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  await wait(900);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  const dialog = screen.getByRole("dialog", { name: "This board was deleted elsewhere" });
  expect(dialog.textContent).toContain("pictures were only in your pod");
  expect(pod.save).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Keep a copy" })));
  expect(screen.getByRole("article", { name: "Copy of Plan" })).toBeTruthy();
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(screen.getByText(/the copy leaves gaps/)).toBeTruthy();
  expect(drafts()).toEqual([]);
});

it("reads a heavy draft's pictures again on Retry", async () => {
  const whole = heavyDraft();
  pod.list.mockResolvedValue([]);
  pod.read.mockReset();
  pod.read.mockRejectedValue(new Error("503"));
  pod.save.mockClear();
  render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  await wait(900);
  expect(pod.save).not.toHaveBeenCalled();
  pod.read.mockResolvedValue(whole);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Retry save" })));
  await wait(900);
  expect(sent()?.files).toEqual(whole.scene.files);
  expect(status()).toBe("Saved");
  expect(document.querySelector(".wb-svg image")).toBeTruthy();
});

it("keeps the drawing of a closed tab when the same board is changed here", async () => {
  // This tab's next edit replaced the closed tab's copy, and its clean save removed it.
  const plan = stored("Plan", emptyScene());
  pod.list.mockResolvedValue([plan]);
  const { rerender } = render(<WhiteboardApp />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
  const theirs = addElement(emptyScene(), rectangle(0, 0, 77, 77));
  new BoardDrafts(localStorage, session.webId, session.storageUrl).write({
    ...plan,
    scene: theirs,
  });
  // Reconnecting reads the stored drafts, but not over the board open here.
  for (const state of ["offline", "online"]) {
    connection.state = state;
    rerender(<WhiteboardApp />);
    await act(async () => {});
  }
  draw();
  await wait(900);
  expect(status()).toBe("Saved");
  expect(drafts()).toMatchObject([{ scene: { elements: [{ width: 77 }] } }]);
});

it.each([
  "to the list",
  "to another app",
])("sends strokes on a new board after going back %s before it has an address", async (where) => {
  pod.list.mockResolvedValue([]);
  pod.save.mockClear();
  const settle = await newBoard();
  draw();
  if (where === "to another app") cleanup();
  else fireEvent.click(screen.getByRole("button", { name: "All boards" }));
  await settle();
  await wait(50);
  expect(pod.save).toHaveBeenCalledOnce();
  expect(sent()?.elements).toHaveLength(1);
  expect(drafts()).toEqual([]);
});

it("sends a board that was made just as the pod opened", async () => {
  // It was too late to be found and too early to be sent, so it stayed in this browser.
  const gone = "https://pod.example/whiteboards/gone.ttl";
  localStorage.setItem(
    `whiteboard.deleting.v1:${JSON.stringify([session.webId, session.storageUrl])}`,
    JSON.stringify([{ id: gone, etag: null, descriptorEtag: null, at: 1 }]),
  );
  let look!: (error: Error) => void;
  pod.read.mockReturnValueOnce(new Promise((_, reject) => (look = reject)));
  pod.list.mockResolvedValue([]);
  const settle = await newBoard();
  expect(pod.create).not.toHaveBeenCalled();
  await act(async () => look(new StorageError("not-found", { url: gone, method: "GET" })));
  await vi.waitFor(() => expect(pod.create).toHaveBeenCalledOnce());
  await settle();
  await vi.waitFor(() => expect(document.querySelector(".wb-save")?.textContent).toBe("Saved"));
});

it("keeps a board's menu open when the board gets its address", async () => {
  // It used to close by itself, a moment after the page opened with a board still to be sent.
  pod.list.mockResolvedValue([]);
  const settle = await newBoard();
  // It also said "Saved" from the start.
  expect(document.querySelector(".wb-save")?.textContent).toBe("Unsaved changes");
  fireEvent.click(screen.getByRole("button", { name: "All boards" }));
  const menu = screen.getByRole("button", { name: "Actions for Fresh" });
  menu.focus();
  fireEvent.keyDown(menu, { key: "Enter" });
  const remove = screen.getByRole("menuitem", { name: "Delete" });
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  await settle();
  expect(screen.getByRole("menuitem", { name: "Delete" })).toBe(remove);
  expect(remove.getAttribute("aria-disabled")).toBeNull();
});

it("keeps strokes on a new board in this browser when sending them fails", async () => {
  pod.list.mockResolvedValue([]);
  const settle = await newBoard();
  draw();
  cleanup();
  pod.save.mockRejectedValueOnce(new Error("503"));
  await settle();
  await wait(50);
  expect(drafts()).toMatchObject([{ title: "Fresh", scene: { elements: [{}] } }]);
});

it.each([
  ["one copy", 1],
  ["no copy", 0],
])("leaves nothing behind when browser storage has room for %s of a new board", async (_, room) => {
  // The first copy stayed: the next visit made a second board of it, or leaving kept on warning.
  pod.list.mockResolvedValue([]);
  const real = localStorage;
  const copies = () =>
    Array.from({ length: real.length }, (_, i) => real.key(i) as string).filter((key) =>
      key.startsWith("whiteboard.drafts.v1:"),
    );
  onTestFinished(() => void vi.stubGlobal("localStorage", real));
  vi.stubGlobal("localStorage", {
    get length() {
      return real.length;
    },
    key: (index: number) => real.key(index),
    getItem: (key: string) => real.getItem(key),
    removeItem: (key: string) => real.removeItem(key),
    clear: () => real.clear(),
    setItem: (key: string, value: string) => {
      const others = copies().filter((copy) => copy !== key);
      if (key.startsWith("whiteboard.drafts.v1:") && others.length >= room)
        throw new DOMException("Full", "QuotaExceededError");
      real.setItem(key, value);
    },
  });
  const settle = await newBoard();
  draw();
  expect(copies()).toHaveLength(room);
  expect(leavingNeedsWarning()).toBe(!room);
  let arrive!: () => void;
  pod.save.mockImplementationOnce(async (saved, scene) => {
    await new Promise<void>((resolve) => (arrive = resolve));
    return { ...saved, scene };
  });
  await settle();
  await wait(900);
  // Until the pod has the newer strokes, what is stored is still the only copy.
  expect(copies()).toHaveLength(room);
  arrive();
  await wait(50);
  expect(status()).toBe("Saved");
  expect(sent()?.elements).toHaveLength(1);
  expect(copies()).toEqual([]);
  expect(leavingNeedsWarning()).toBe(false);
});

it("deletes at once, names the board and can undo", async () => {
  pod.list.mockResolvedValue([stored("Plan", emptyScene())]);
  pod.create.mockReset();
  pod.create.mockImplementation(async (title: string, scene: Board["scene"]) =>
    stored(title, scene),
  );
  render(<WhiteboardApp />);
  await act(async () => {});
  const menu = screen.getByRole("button", { name: "Actions for Plan" });
  menu.focus();
  fireEvent.keyDown(menu, { key: "Enter" });
  await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Delete" })));
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.getByText("Deleted “Plan”")).toBeTruthy();
  expect(document.activeElement?.textContent).toBe("New board");
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Undo" })));
  expect(screen.getByRole("article", { name: "Plan" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open Plan" }));
});

it("keeps the original board available for Undo while its notification is hovered", async () => {
  const plan = stored("Plan", emptyScene());
  pod.list.mockResolvedValueOnce([plan]);
  pod.remove.mockReset();
  const trash = vi.spyOn(pod, "goesToTrash").mockReturnValue(true);
  render(<WhiteboardApp />);
  await act(async () => {});
  vi.useFakeTimers();
  try {
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan" }), { key: "Enter" });
    await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Delete" })));
    await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
    const undo = screen.getByRole("button", { name: "Undo" });
    fireEvent.mouseOver(undo);
    await act(async () => void (await vi.advanceTimersByTimeAsync(9000)));
    expect(screen.getByRole("button", { name: "Undo" })).toBe(undo);
    await act(async () => void fireEvent.click(undo));
    expect(pod.remove).not.toHaveBeenCalled();
    expect(screen.getByRole("article", { name: "Plan" })).toBeTruthy();
    expect(screen.queryByText(/already in Trash/)).toBeNull();
  } finally {
    trash.mockRestore();
    vi.useRealTimers();
  }
});

it("moves focus to the neighbouring board when a menu action removes its card", async () => {
  pod.list.mockResolvedValue([
    stored("A", emptyScene()),
    stored("B", emptyScene()),
    stored("C", emptyScene()),
  ]);
  render(<WhiteboardApp />);
  await act(async () => {});
  const menu = screen.getByRole("button", { name: "Actions for B" });
  menu.focus();
  fireEvent.keyDown(menu, { key: "Enter" });
  await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Delete" })));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open C" }));
  const notice = screen.getByText("Deleted “B”").closest("[data-sonner-toast]") as HTMLElement;
  await act(async () => void fireEvent.click(within(notice).getByRole("button", { name: "Undo" })));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open B" }));
});

it("lets the menu and Undo return focus before focusing the right board", async () => {
  // A browser will not focus a card while the menu still has the rest of the page inert.
  const focus = HTMLElement.prototype.focus;
  const respectInert = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (!this.closest("[inert]")) focus.call(this, options);
  });
  onTestFinished(() => void respectInert.mockRestore());
  pod.list.mockResolvedValueOnce([stored("A", emptyScene()), stored("B", emptyScene())]);
  render(<WhiteboardApp />);
  const menu = await screen.findByRole("button", { name: "Actions for A" });
  menu.focus();
  await act(async () => void fireEvent.keyDown(menu, { key: "Enter" }));
  expect(menu.closest("[inert]")).not.toBeNull();
  await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Delete" })));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open B" }));
  const notice = (await screen.findByText("Deleted “A”")).closest(
    "[data-sonner-toast]",
  ) as HTMLElement;
  const undo = within(notice).getByRole("button", { name: "Undo" });
  await act(async () => undo.focus());
  await act(async () => void fireEvent.click(undo));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open A" }));
});

it("makes a local comment available to copy even when the board cannot be opened", async () => {
  const writeText = vi.fn().mockRejectedValue(new Error("Clipboard unavailable"));
  const previous = Object.getOwnPropertyDescriptor(window.navigator, "clipboard");
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  onTestFinished(() => {
    if (previous) Object.defineProperty(window.navigator, "clipboard", previous);
    else Reflect.deleteProperty(window.navigator, "clipboard");
  });
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  drafts.keepReply({ id: board.id, title: "Planning", messageId: "1", text: "Please check this" });
  pod.list.mockRejectedValueOnce(new Error("offline"));
  render(<WhiteboardApp />);
  fireEvent.click(await screen.findByText("1 comment to check"));
  const text = screen.getByRole("textbox", { name: "Comment on Planning" }) as HTMLTextAreaElement;
  expect(text.value).toBe("Please check this");
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy text" })));
  expect(writeText).toHaveBeenCalledWith(text.value);
  expect(document.activeElement).toBe(text);
  expect(text.selectionEnd - text.selectionStart).toEqual(text.value.length);
  fireEvent.click(screen.getByRole("button", { name: "Remove copy" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove copy" }));
  expect(drafts.replies()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Remove copy" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(drafts.replies()).toEqual([]);
  expect(screen.queryByText("1 comment to check")).toBeNull();
});

it.each([
  ["acknowledged", 201, false],
  ["refused", 403, false],
  ["refused with storage full", 403, true],
] as const)("keeps a reply until its own post is acknowledged (%s)", async (_, status, full) => {
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  if (full) vi.spyOn(drafts, "keepReply").mockReturnValue(false);
  const sent = Promise.withResolvers<Response>();
  const remarks = new BoardRemarks(remarksOf(board.id), async (_, init) =>
    init?.method === "POST" ? sent.promise : new Response(null, { status: 404 }),
  );
  const save = vi.fn();
  const asked = startThread(
    board.scene,
    { id: "t", x: 1, y: 1, resolved: false },
    session.webId,
    "Why here?",
  );
  function Commenting() {
    const copies = useReplyCopies(drafts);
    return (
      <>
        {copies.list}
        <BoardEditor
          board={{ ...board, scene: asked, etag: '"1"' }}
          repository={{ save, read: vi.fn() }}
          onBack={() => {}}
          onChange={() => {}}
          retain={() => {}}
          onCopy={() => {}}
          hasDraft={false}
          readOnly
          owner={false}
          me={session.webId}
          remarks={remarks}
          keepReply={copies.keepReply}
        />
      </>
    );
  }
  render(<Commenting />);
  fireEvent.click(screen.getByRole("button", { name: "Comments (1)" }));
  const list = screen.getByRole("region", { name: "Comments on this board" });
  fireEvent.click(within(list).getByRole("button", { name: /Why here/ }));
  const text = "There is more room";
  fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Reply" }));
  expect(leavingNeedsWarning()).toBe(true);
  expect(drafts.replies().map((reply) => reply.text)).toEqual(full ? [] : [text]);
  await act(async () => {
    sent.resolve(new Response(null, { status }));
  });
  expect(save).not.toHaveBeenCalled();
  expect(leavingNeedsWarning()).toBe(full);
  if (status === 201) {
    expect(screen.queryByText("1 comment to check")).toBeNull();
    expect(drafts.replies()).toEqual([]);
    expect(screen.getByText(text)).toBeTruthy();
  } else {
    if (full) {
      const warning = screen.getByText(/Copy the text before leaving/);
      expect(warning.closest("details:not([open])")).toBeNull();
      expect(warning.getAttribute("role")).toBe("status");
    }
    fireEvent.click(screen.getByText("1 comment to check"));
    expect(
      (screen.getByRole("textbox", { name: "Comment on Plan" }) as HTMLTextAreaElement).value,
    ).toBe(text);
    if (full) expect(screen.getByText(/Copy the text before leaving/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove copy" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(leavingNeedsWarning()).toBe(false);
  }
});

it("sends the last edit to someone else's board before letting go of their pod", async () => {
  const id = "https://bob.example/whiteboards/b1.ttl";
  const files = [id, id.replace(".ttl", ".excalidraw")] as const;
  const description = describeScene(id, { sceneDocument: files[1], title: "Bob’s plan" } as never);
  const order: string[] = [];
  const signedIn = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    if (init.method === "PUT") {
      order.push("saved");
      return new Response(null, { status: 204, headers: { etag: '"2"' } });
    }
    return String(url) === id
      ? new Response(await description, { headers: { "content-type": "text/turtle" } })
      : new Response(serializeScene(board.scene), {
          headers: { etag: '"1"', "wac-allow": 'user="read write"' },
        });
  }) as typeof fetch;
  // Bob has shared it with this person alone.
  vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
  const approved: string[] = [];
  const other = {
    ...session,
    fetch: signedIn,
    grantResource: async (url: string) => {
      approved.push(url);
      return { revoke: () => order.push("let go") };
    },
  } as unknown as Parameters<typeof SharedBoardView>[0]["session"];
  const settled = vi.fn(() => [...order]);
  const { unmount } = render(
    <SharedBoardView
      files={files}
      session={other}
      headerSlot={null}
      onBack={() => {}}
      onOpened={() => {}}
      onSettled={settled}
      onCopy={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /with (my|your) account/i }));
  await screen.findByRole("application", { name: "Whiteboard canvas" });
  expect(liveServices).toHaveBeenCalledWith(other, expect.any(Object), files[1]);
  expect(shapes()).toBe(1);
  draw();
  expect(shapes()).toBe(2);
  unmount();
  await vi.waitFor(() => expect(order).toContain("let go"));
  // Consent covers the board, drawing, pending comments and version folder.
  expect(approved).toEqual([...files, remarksOf(id), id.replace(/\.ttl$/, ".versions/")]);
  expect(order).toEqual(["saved", "let go", "let go", "let go", "let go"]);
  expect(settled).toHaveReturnedWith(order);
});

it("lets a reader return to all boards before sharing their sign-in", async () => {
  const back = vi.fn();
  const grantResource = vi.fn();
  const authenticated = vi.fn();
  vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
  render(
    <SharedBoardView
      files={["https://other.example/one.ttl", "https://other.example/one.excalidraw"]}
      session={{ ...session, fetch: authenticated, grantResource } as never}
      headerSlot={null}
      onBack={back}
      onOpened={vi.fn()}
      onCopy={vi.fn()}
    />,
  );
  await screen.findByRole("button", { name: "Open with your account" });
  expect(screen.getByRole("heading", { name: "Open a shared board" })).toBeTruthy();
  for (const ending of [".ttl", ".excalidraw", ".comments/", ".versions/"])
    expect(screen.getByText(`other.example/one${ending}`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "All boards" }));
  expect(back).toHaveBeenCalledOnce();
  expect(grantResource).not.toHaveBeenCalled();
  expect(authenticated).not.toHaveBeenCalled();
});

it("releases partial consent at once if a board cannot finish opening", async () => {
  vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
  const release = vi.fn();
  const grantResource = vi.fn(async (url: string) => {
    if (url.endsWith(".versions/")) throw new Error("Unavailable");
    return { revoke: release };
  });
  render(
    <SharedBoardView
      files={["https://other.example/one.ttl", "https://other.example/one.excalidraw"]}
      session={{ ...session, fetch: vi.fn(), grantResource } as never}
      headerSlot={null}
      onBack={vi.fn()}
      onOpened={vi.fn()}
      onCopy={vi.fn()}
    />,
  );
  const button = await screen.findByRole("button", { name: "Open with your account" });
  expect(screen.getByText("other.example/one.versions/")).toBeTruthy();
  fireEvent.click(button);
  await screen.findByText("Couldn't open this board with your account.");
  expect(release).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole("application")).toBeNull();
});

it.each([
  ["takes the board away", 403, "isn’t shared with you any more"],
  ["only lets it be read", 200, "You can no longer change this board"],
])("closes an open board when its owner %s, and offers the last edit", async (_, status, says) => {
  // The board used to stay open, saying again and again that it could not be saved.
  const id = "https://bob.example/whiteboards/b1.ttl";
  const files = [id, id.replace(".ttl", ".excalidraw")] as const;
  const description = describeScene(id, { sceneDocument: files[1], title: "Bob’s plan" } as never);
  let over = false;
  let asked = 0;
  const signedIn = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (over && String(url) === id) asked++;
    if (over && (init.method === "PUT" || status === 403))
      return new Response("no", { status: 403 });
    if (String(url).endsWith("/")) return new Response("no", { status: 403 });
    return String(url) === id
      ? new Response(await description, { headers: { "content-type": "text/turtle" } })
      : new Response(serializeScene(board.scene), {
          headers: { etag: '"1"', "wac-allow": over ? 'user="read"' : 'user="read write"' },
        });
  }) as typeof fetch;
  vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
  const [onOpened, onCopy] = [vi.fn(), vi.fn()];
  render(
    <SharedBoardView
      files={files}
      session={
        { ...session, fetch: signedIn, grantResource: async () => ({ revoke() {} }) } as never
      }
      headerSlot={null}
      onBack={() => {}}
      onOpened={onOpened}
      onCopy={onCopy}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /with (my|your) account/i }));
  await screen.findByRole("application", { name: "Whiteboard canvas" });
  expect(onOpened).toHaveBeenLastCalledWith(id, "Bob’s plan");
  over = true;
  draw();
  expect(await screen.findByText(new RegExp(says), {}, { timeout: 5000 })).toBeTruthy();
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 200))));
  // The closing editor's last try to save once brought the board back, to be drawn on until the pod
  // had been asked again.
  expect(asked).toBe(1);
  expect(screen.queryByRole("button", { name: /^Rectangle/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Keep them as my own board" }));
  const [title, scene] = onCopy.mock.calls[0] as [string, Board["scene"]];
  expect([title, scene.elements.length]).toEqual(["Copy of Bob’s plan", 2]);
});

it("can only be looked at when its owner lets anyone read it, and is never saved", async () => {
  const id = "https://bob.example/whiteboards/b1.ttl";
  const files = [id, id.replace(".ttl", ".excalidraw")] as const;
  const description = describeScene(id, { sceneDocument: files[1], title: "Bob’s plan" } as never);
  const http = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) =>
    String(url) === id
      ? new Response(await description, { headers: { "content-type": "text/turtle" } })
      : new Response(serializeScene(board.scene), {
          headers: { etag: '"1"', "wac-allow": 'user="read", public="read"' },
        }),
  );
  vi.stubGlobal("fetch", http);
  render(
    <SharedBoardView
      files={files}
      session={{ ...session, fetch: vi.fn() } as never}
      headerSlot={null}
      onBack={() => {}}
      onOpened={() => {}}
      onCopy={() => {}}
    />,
  );
  await screen.findByRole("application", { name: "Whiteboard canvas" });
  draw();
  expect(shapes()).toBe(1);
  expect(screen.queryByRole("button", { name: "Rectangle" })).toBeNull();
  expect(http.mock.calls.every(([, init]) => (init?.method ?? "GET") !== "PUT")).toBe(true);
  expect(liveServices).not.toHaveBeenCalled();
});

it("styles what a tool will draw, not what was chosen before it", () => {
  // The pen's colour used to go to the shape that was still selected.
  render(
    <BoardEditor
      board={board}
      repository={{ save: vi.fn() } as unknown as BoardAccess}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={false}
    />,
  );
  draw();
  expect(screen.getByLabelText("Shape height")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Pen (P)" }));
  expect(screen.queryByLabelText("Shape height")).toBeNull();
  expect(screen.queryByRole("group", { name: "Fill colour" })).toBeNull();
});

it("offers Drive's Trash at a deleted board's own link", async () => {
  const find = vi.fn(async () => "Garden");
  Object.assign(pod, { inTrash: find });
  onTestFinished(() => void Reflect.deleteProperty(pod, "inTrash"));
  pod.list.mockResolvedValue([]);
  pod.read.mockRejectedValue(new StorageError("not-found", { method: "GET", url: board.id }));
  history.replaceState(null, "", `/?board=${encodeURIComponent(board.id)}`);
  render(<WhiteboardApp />);
  const trash = await screen.findByRole("link", { name: "Open Trash" });
  expect(trash.getAttribute("href")).toBe("/drive/trash");
  expect(screen.getByRole("heading", { name: "Board not found" })).toBeTruthy();
  expect(screen.getByText(/Restore “Garden”/)).toBeTruthy();
  expect(screen.getByText(/30 days after deletion/)).toBeTruthy();
  expect(screen.getByText(/Share it again/)).toBeTruthy();
  expect(find).toHaveBeenCalledWith(board.id);
  fireEvent.click(screen.getByRole("link", { name: "See all boards" }));
  expect(screen.getByRole("heading", { name: "Whiteboards" })).toBeTruthy();
  expect(document.querySelector(".wb-sidebar a[href='/drive/trash']")).toBeTruthy();
});

it("shows the way back when Trash cannot be checked and ignores a late answer", async () => {
  const first = Promise.withResolvers<string>();
  const find = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error("offline"));
  Object.assign(pod, { inTrash: find });
  onTestFinished(() => void Reflect.deleteProperty(pod, "inTrash"));
  pod.list.mockResolvedValue([]);
  pod.read.mockRejectedValue(new StorageError("not-found", { method: "GET", url: board.id }));
  render(<WhiteboardApp />);
  const follow = async (id: string) => {
    history.replaceState(null, "", `/?board=${encodeURIComponent(id)}`);
    await act(async () => void fireEvent.popState(window));
  };
  await follow(board.id);
  await follow(`${pod.container}other.ttl`);
  await act(async () => first.resolve("The first one"));
  expect(find).toHaveBeenCalledTimes(2);
  expect(screen.getByText("This board isn't here")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Open Trash" })).toBeNull();
  expect(screen.getByRole("link", { name: "See all boards" })).toBeTruthy();
});

it("offers reconnection in a new board when opening the pod fails", async () => {
  const listing = Promise.withResolvers<object[]>();
  pod.list.mockReturnValueOnce(listing.promise).mockResolvedValue([]);
  const settle = await newBoard();
  draw();
  await act(async () => listing.reject(new Error("offline")));
  expect(drafts()).toMatchObject([{ title: "Fresh", scene: { elements: [{}] } }]);
  const reconnect = await screen.findByRole("button", { name: "Reconnect" });
  expect(screen.getByText(/kept in this browser/i)).toBeTruthy();
  await act(async () => void fireEvent.click(reconnect));
  await vi.waitFor(() => expect(pod.create).toHaveBeenCalledOnce());
  await settle();
  await vi.waitFor(() => expect(status()).toBe("Saved"), { timeout: 3000 });
  expect(sent()?.elements).toHaveLength(1);
  expect(drafts()).toEqual([]);
});

it.each([
  true,
  false,
])("retries a new board once when the pod first opens, success %s", async (success) => {
  const listing = Promise.withResolvers<object[]>();
  pod.list.mockReturnValueOnce(listing.promise);
  await newBoard();
  draw();
  pod.create.mockReset().mockRejectedValueOnce(new Error("busy"));
  if (success)
    pod.create.mockImplementationOnce(async (title: string, scene: Board["scene"]) =>
      stored(title, scene),
    );
  else pod.create.mockRejectedValueOnce(new Error("offline"));
  await act(async () => listing.resolve([]));
  await vi.waitFor(() => expect(pod.create).toHaveBeenCalledTimes(2));
  expect(pod.create.mock.calls[0]?.[2]).toBe(pod.create.mock.calls[1]?.[2]);
  if (success) {
    expect(status()).toBe("Saved");
    expect(drafts()).toEqual([]);
  } else {
    expect(await screen.findByRole("button", { name: "Reconnect" })).toBeTruthy();
    expect(drafts()).toMatchObject([{ title: "Fresh", scene: { elements: [{}] } }]);
    expect(status()).toBe("Unsaved changes");
  }
});

it("sends only the shapes still on a new board when the pod opens", async () => {
  const listing = Promise.withResolvers<object[]>();
  pod.list.mockReturnValueOnce(listing.promise);
  await newBoard();
  draw();
  expect(shapes()).toBe(1);
  fireEvent.keyDown(canvas(), { key: "Delete" });
  expect(shapes()).toBe(0);
  pod.create
    .mockReset()
    .mockImplementationOnce(async (title: string, scene: Board["scene"]) => stored(title, scene));
  await act(async () => listing.resolve([]));
  await vi.waitFor(() => expect(pod.create).toHaveBeenCalledOnce());
  expect(pod.create.mock.calls[0]?.[1].elements).toEqual([]);
  expect(drafts()).toEqual([]);
});

it("leaves erased shapes out of the first pod copy of a resumed local board", async () => {
  const draft = {
    ...stored("Draft", emptyScene()),
    id: `local:${crypto.randomUUID()}`,
    descriptor: "",
  };
  const drafts = new BoardDrafts(localStorage, session.webId, session.storageUrl);
  drafts.write(draft);
  const name = Object.keys(localStorage).find((key) =>
    key.startsWith("whiteboard.drafts.v1:"),
  ) as string;
  const envelope = JSON.parse(localStorage.getItem(name) as string);
  envelope.boards[0].json = serializeScene({
    ...emptyScene(),
    elements: [{ ...rectangle(0, 0, 60, 20), isDeleted: true }],
  });
  localStorage.setItem(name, JSON.stringify(envelope));
  pod.create
    .mockReset()
    .mockImplementationOnce(async (title: string, scene: Board["scene"]) => stored(title, scene));
  pod.list.mockResolvedValue([]);
  render(<WhiteboardApp />);
  await act(async () => {});
  expect(pod.create).toHaveBeenCalledOnce();
  expect(pod.create.mock.calls[0]?.[1].elements).toEqual([]);
  expect(drafts.read()).toEqual([]);
});

it.each([
  false,
  true,
])("counts a shared board as a match while searching the list (more pages %s)", async (truncated) => {
  const { OpenedBoards } = await import("../src/apps/whiteboard/lib/opened-boards");
  new OpenedBoards(session.webId, session.storageUrl).remember(
    "https://other.example/whiteboards/steps.ttl",
    "Next steps",
  );
  pod.truncated = truncated;
  onTestFinished(() => {
    pod.truncated = false;
  });
  pod.list.mockResolvedValueOnce([stored("Plan", emptyScene())]);
  history.replaceState(null, "", "/?q=steps");
  render(<WhiteboardApp />);
  expect(await screen.findByRole("link", { name: "Next steps" })).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByText(/No boards match|No matches/)).toBeNull();
  expect(!!screen.queryByRole("button", { name: "Search more boards" })).toBe(truncated);
  fireEvent.click(screen.getByRole("button", { name: "Remove Next steps from this list" }));
  expect(screen.getByText(/No boards match|No matches/)).toBeTruthy();
});

it("keeps the current boards and the search while fetching more from the pod", async () => {
  const plan = stored("Plan", emptyScene());
  const match = stored("Next steps", emptyScene());
  const page = Promise.withResolvers<Board[]>();
  const more = vi.fn().mockRejectedValueOnce(new Error("busy")).mockReturnValueOnce(page.promise);
  Object.assign(pod, { truncated: true, more });
  onTestFinished(() => {
    pod.truncated = false;
    Reflect.deleteProperty(pod, "more");
  });
  pod.list.mockResolvedValue([plan]);
  history.replaceState(null, "", "/?q=steps");
  render(<WhiteboardApp />);
  await act(async () => {});
  expect(screen.queryByText("No boards match")).toBeNull();
  const next = screen.getByRole("button", { name: "Search more boards" });
  next.focus();
  await act(async () => void fireEvent.click(next));
  expect(await screen.findByText(/Couldn't load more boards/)).toBeTruthy();
  fireEvent.click(next);
  fireEvent.click(next);
  expect(more).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/Loading more boards/)).toBeTruthy();
  pod.truncated = false;
  await act(async () => page.resolve([match, { ...plan, title: "An old copy" }]));
  expect(screen.getByRole("article", { name: "Next steps" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Search more boards" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open Next steps" }));
  fireEvent.click(screen.getByRole("button", { name: /Clear search/ }));
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(screen.getByRole("article", { name: "Plan" })).toBeTruthy();
});
