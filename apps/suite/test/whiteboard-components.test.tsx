// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import { addElement, emptyScene, rectangle } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardList } from "../src/apps/whiteboard/components/board-list";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import { WhiteboardApp } from "../src/apps/whiteboard/components/whiteboard-app";
import { Deletions } from "../src/apps/whiteboard/lib/deletions";
import {
  activateDraftOwner,
  BoardDrafts,
  type DraftStorage,
} from "../src/apps/whiteboard/lib/drafts";
import type { Board } from "../src/apps/whiteboard/lib/repository";
import type { StillOpen } from "../src/apps/whiteboard/lib/trash";
import { BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import { closeOpenCopies } from "../src/lib/session/open-copies";

const readDrafts = (storage: DraftStorage, owner: string, root: string) =>
  new BoardDrafts(storage, owner, root).read();
const writeDrafts = (storage: DraftStorage, owner: string, root: string, boards: Board[]) => {
  const drafts = new BoardDrafts(storage, owner, root);
  for (const board of boards) drafts.write(board);
};

// Exercise app callbacks and effects without a browser dependency. Each driver owns its hooks.
const runtime = vi.hoisted(() => ({
  current: null as unknown as Driver,
  accounts: null as unknown,
}));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => runtime.current.state(initial),
    useRef: (initial: unknown) => runtime.current.ref(initial),
    useEffect: (effect: () => undefined | (() => void), deps: unknown[]) =>
      runtime.current.effect(effect, deps),
    useLayoutEffect: (effect: () => undefined | (() => void), deps: unknown[]) =>
      runtime.current.effect(effect, deps),
    useMemo: (fn: () => unknown, deps: unknown[]) => runtime.current.memo(fn, deps),
    useCallback: (fn: unknown, deps: unknown[]) => runtime.current.memo(() => fn, deps),
    useSyncExternalStore: (_watch: unknown, read: () => unknown) => read(),
  };
});
const pod = vi.hoisted(() => ({
  webId: "https://fictional.example/me",
  storageUrl: "https://fictional.example/pod/",
  mode: "solid",
}));
const repo = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(),
  create: vi.fn(),
  save: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  closeTrashed: vi.fn(),
  goesToTrash: (): boolean => false,
  versions: {
    folderOf: () => null,
    saved: vi.fn(),
    capture: vi.fn(async (): Promise<string[]> => []),
  },
  unreadable: [],
  truncated: false,
  registration: { state: "registered" } as { state: string; reason?: string },
}));
// A deleted board's files go at once here: the wait for Undo has its own test in a browser.
vi.mock("../src/apps/whiteboard/lib/undo-time", () => ({ UNDO_MS: 0 }));
const notices = vi.hoisted(() =>
  Object.assign(
    vi.fn().mockImplementation((_message, options) => {
      if (options?.onAutoClose) setTimeout(options.onAutoClose, options.duration);
    }),
    { error: vi.fn(), warning: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
  ),
);
vi.mock("@jeswr/suite-ui", () =>
  Object.fromEntries([
    ...[
      "Button",
      "Dialog",
      "DialogContent",
      "DialogDescription",
      "DialogFooter",
      "DialogTitle",
      "EmptyState",
      "ErrorState",
      "LoadingSkeleton",
      "Toaster",
      "IconButton",
      "Input",
      "DropdownMenu",
      "DropdownMenuContent",
      "DropdownMenuItem",
      "DropdownMenuSeparator",
      "DropdownMenuSub",
      "DropdownMenuSubContent",
      "DropdownMenuSubTrigger",
      "DropdownMenuTrigger",
      "ContextMenu",
      "ContextMenuContent",
      "ContextMenuItem",
      "ContextMenuSeparator",
      "ContextMenuShortcut",
      "ContextMenuTrigger",
    ].map((name) => [name, name]),
    ["toast", notices],
  ]),
);
vi.mock("next/navigation", () => ({ useSearchParams: () => null }));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: "app-frame",
  AppHeading: "h1",
  AppSessionGuard: "session-guard",
}));
vi.mock("@/shell/lib/leave-warning", () => ({ warnBeforeLeaving: () => () => {} }));
vi.mock("@/shell/session/accounts-context", () => ({
  useOptionalAccounts: () => runtime.accounts,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: "pod-session",
  usePodSessionState: () => ({ status: "ready", session: pod }),
}));
vi.mock("../src/apps/whiteboard/lib/repository", async (original) => ({
  ...(await original<typeof import("../src/apps/whiteboard/lib/repository")>()),
  openWhiteboards: async () => repo,
}));

class Driver {
  slots: unknown[] = [];
  index = 0;
  effects: (() => void)[] = [];
  cleanups = new Map<number, () => void>();
  render<P>(component: (props: P) => ReactNode, props: P): ReactNode {
    runtime.current = this;
    this.index = 0;
    const tree = component(props);
    for (const run of this.effects.splice(0)) run();
    return tree;
  }
  state(initial: unknown) {
    const index = this.index++;
    if (!(index in this.slots))
      this.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      this.slots[index],
      (value: unknown) => {
        this.slots[index] = typeof value === "function" ? value(this.slots[index]) : value;
      },
    ];
  }
  ref(initial: unknown) {
    const index = this.index++;
    if (!(index in this.slots)) this.slots[index] = { current: initial };
    return this.slots[index];
  }
  memo(fn: () => unknown, deps: unknown[]) {
    const index = this.index++;
    const old = this.slots[index] as { deps: unknown[]; value: unknown } | undefined;
    if (!old || deps.some((v, i) => !Object.is(v, old.deps[i])))
      this.slots[index] = { deps, value: fn() };
    return (this.slots[index] as { value: unknown }).value;
  }
  effect(fn: () => undefined | (() => void), deps: unknown[]) {
    const index = this.index++;
    const old = this.slots[index] as unknown[] | undefined;
    if (!old || deps.some((v, i) => !Object.is(v, old[i]))) {
      this.slots[index] = deps;
      this.effects.push(() => {
        this.cleanups.get(index)?.();
        const cleanup = fn();
        if (cleanup) this.cleanups.set(index, cleanup);
      });
    }
  }
  unmount() {
    for (const cleanup of this.cleanups.values()) cleanup();
  }
}
type Node = ReactElement<Record<string, unknown>>;
function nodes(tree: ReactNode): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const element = tree as Node;
  return [element, ...nodes(element.props.children as ReactNode)];
}
function find(tree: ReactNode, type: unknown, text?: string): Node {
  const node = nodes(tree).find(
    (n) => n.type === type && (text === undefined || n.props.children === text),
  );
  if (!node) throw new Error(`Missing component ${String(type)} ${text ?? ""}`);
  return node;
}
const board: Board = {
  id: "board",
  title: "Ideas",
  scene: emptyScene(),
  descriptor: "board",
  blob: "blob",
  etag: '"canvas"',
  descriptorEtag: '"metadata"',
  metadata: { sceneDocument: "blob" },
};
function storage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}
async function mount({
  local = storage(),
  loaded = board,
  expected = loaded,
}: {
  local?: ReturnType<typeof storage>;
  loaded?: Board;
  expected?: Board | null;
} = {}) {
  vi.stubGlobal("localStorage", local);
  repo.list.mockResolvedValue([loaded]);
  const outer = new Driver().render(WhiteboardApp, {});
  const gate = nodes(outer).find(
    (n) => typeof n.type === "function" && n.type.name === "SessionGate",
  ) as Node;
  const child = new Driver().render(gate.type as () => ReactNode, {}) as Node;
  const driver = new Driver();
  const render = () => driver.render(child.type as (props: unknown) => ReactNode, child.props);
  let tree = render();
  await vi.waitFor(() => {
    tree = render();
    const { boards, ready } = find(tree, BoardList).props;
    expect(ready).toBe(true);
    expect(boards).toEqual(expected ? [expected] : []);
  });
  return { driver, render };
}
it("keeps waiting replies by account, pod and message without opening them as drawings", () => {
  const local = storage();
  const copy = { id: board.id, title: board.title, messageId: "reply", text: "My answer" };
  const other = { ...copy, messageId: "later", text: "Another answer" };
  const drafts = new BoardDrafts(local, pod.webId, pod.storageUrl);
  expect(drafts.keepReply(copy)).toBe(true);
  expect(drafts.keepReply(other)).toBe(true);
  expect(drafts.keepReply({ ...copy, text: "Changed" })).toBe(false);
  const again = new BoardDrafts(local, pod.webId, pod.storageUrl);
  expect(again.read()).toEqual([]);
  expect(again.replies()).toEqual([copy, other]);
  expect(new BoardDrafts(local, "other", pod.storageUrl).replies()).toEqual([]);
  expect(new BoardDrafts(local, pod.webId, "elsewhere").replies()).toEqual([]);
  activateDraftOwner(local, null);
  expect(drafts.keepReply({ ...copy, messageId: "late" })).toBe(false);
  expect(again.clearReply({ ...copy, text: "Changed" })).toBe(false);
  expect(drafts.clearReply(copy)).toBe(true);
  expect(again.clearReply(copy)).toBe(true);
  expect(again.replies()).toEqual([other]);
  const key = local.key(0) as string;
  const raw = JSON.parse(local.getItem(key) as string);
  for (const broken of [
    "{",
    "null",
    JSON.stringify({ ...raw, boards: [] }),
    JSON.stringify({ ...raw, owner: "other" }),
    JSON.stringify({ ...raw, boards: [{ ...other, text: {} }] }),
  ]) {
    local.setItem(key, broken);
    expect(drafts.replies()).toEqual([]);
  }
  local.getItem = () => {
    throw new Error("Blocked");
  };
  expect(drafts.keepReply(copy)).toBe(false);
  expect(drafts.replies()).toEqual([]);
  expect(drafts.clearReply(copy)).toBe(false);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  runtime.accounts = null;
});

// AUTHORED-BY Claude Opus 5.5
type ListProps = ComponentProps<typeof BoardList>;
const listOf = (tree: ReactNode) => find(tree, BoardList).props as unknown as ListProps;
const click = (tree: ReactNode, label: string) =>
  (find(tree, "Button", label).props.onClick as () => void)();
const notFound = () => new StorageError("not-found", { method: "GET", url: board.id });
const stale = () => new StorageError("precondition-failed", { method: "PUT", url: board.id });
const deletedDialog = (render: () => ReactNode) =>
  vi.waitFor(() => {
    const tree = render();
    expect(find(tree, "Dialog").props.open).toBe(true);
    expect(find(tree, "DialogTitle").props.children).toBe("This board was deleted elsewhere");
  });

it("keeps a remotely deleted board's renamed draft until the user explicitly dismisses it", async () => {
  const { render } = await mount();
  repo.rename.mockRejectedValueOnce(stale());
  repo.read.mockRejectedValueOnce(notFound());
  listOf(render()).onRename(board, "New name");
  await deletedDialog(render);
  const renamed = { ...board, title: "New name" };
  expect(listOf(render()).boards).toEqual([renamed]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([renamed]);
  expect(find(render(), "Button", "Keep a copy").props.disabled).not.toBe(true);
  expect(find(render(), "DialogContent").props.onEscapeKeyDown).toBeUndefined();
  // Escape or an outside click closes the dialog without choosing.
  (find(render(), "Dialog").props.onOpenChange as (open: boolean) => void)(false);
  expect(find(render(), "Dialog").props.open).toBe(false);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([renamed]);
  repo.rename.mockRejectedValueOnce(stale());
  repo.read.mockRejectedValueOnce(notFound());
  listOf(render()).onRename(renamed, "New name");
  await deletedDialog(render);
  click(render(), "Dismiss");
  const tree = render();
  expect(find(tree, "Dialog").props.open).toBe(false);
  expect(listOf(tree).boards).toEqual([]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("copies a remotely deleted board's latest draft into a new board, then forgets the original", async () => {
  const { render } = await mount();
  repo.rename.mockRejectedValueOnce(stale());
  repo.read.mockRejectedValueOnce(notFound());
  listOf(render()).onRename(board, "Local name");
  await deletedDialog(render);
  const copy = { ...board, id: "copy", descriptor: "copy", title: "Copy of Local name" };
  repo.create.mockResolvedValueOnce(copy);
  click(render(), "Keep a copy");
  await vi.waitFor(() => expect(listOf(render()).boards).toEqual([copy]));
  expect(repo.create).toHaveBeenCalledWith(
    "Copy of Local name",
    board.scene,
    expect.stringMatching(/^[0-9a-f-]{36}$/),
  );
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it.each([
  ["a 404 from the delete itself", () => repo.remove.mockRejectedValueOnce(notFound())],
  [
    "a 412 whose descriptor is gone",
    () => {
      repo.remove.mockRejectedValueOnce(stale());
      repo.read.mockRejectedValueOnce(notFound());
    },
  ],
] as const)("treats %s as a quiet, successful deletion", async (_name, arrange) => {
  const { render } = await mount();
  arrange();
  listOf(render()).onDelete(board);
  await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 0));
  const tree = render();
  expect(find(tree, "Dialog").props.open).toBe(false);
  expect(listOf(tree).boards).toEqual([]);
  expect(notices.error).not.toHaveBeenCalled();
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("dismissing a rename conflict on a board that still exists reloads it and clears the draft", async () => {
  const { render } = await mount();
  const remote = { ...board, title: "Their name", descriptorEtag: '"theirs"' };
  repo.rename.mockRejectedValueOnce(stale());
  repo.read.mockResolvedValueOnce(remote);
  listOf(render()).onRename(board, "My name");
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([
    { ...board, title: "My name" },
  ]);
  await vi.waitFor(() =>
    expect(find(render(), "Button", "Reload board").props.disabled).toBe(false),
  );
  click(render(), "Dismiss");
  const tree = render();
  expect(find(tree, "Dialog").props.open).toBe(false);
  expect(listOf(tree).boards).toEqual([remote]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("enables Dismiss only after a rename conflict's pod read resolves", async () => {
  const { render } = await mount();
  const read = Promise.withResolvers<Board>();
  repo.rename.mockRejectedValueOnce(stale());
  repo.read.mockReturnValueOnce(read.promise);
  listOf(render()).onRename(board, "My name");
  await vi.waitFor(() => expect(find(render(), "Dialog").props.open).toBe(true));
  expect(find(render(), "Button", "Dismiss").props.disabled).toBe(true);

  const remote = { ...board, title: "Their name", descriptorEtag: '"theirs"' };
  read.resolve(remote);
  await vi.waitFor(() => expect(find(render(), "Button", "Dismiss").props.disabled).toBe(false));
  click(render(), "Dismiss");
  expect(listOf(render()).boards).toEqual([remote]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("restores a board after a delete 412 without a draft, and Dismiss adopts the pod version", async () => {
  const { render } = await mount();
  const remote = { ...board, title: "Changed elsewhere", etag: '"theirs"' };
  repo.remove.mockRejectedValueOnce(stale());
  repo.read.mockResolvedValueOnce(remote);
  listOf(render()).onDelete(board);
  await vi.waitFor(() =>
    expect(find(render(), "Button", "Reload board").props.disabled).toBe(false),
  );
  expect(find(render(), "DialogTitle").props.children).toBe("This board changed elsewhere");
  expect(listOf(render()).boards).toEqual([board]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
  click(render(), "Dismiss");
  expect(listOf(render()).boards).toEqual([remote]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("keeps an unsaved drawing after a delete 412, Escape, and reload", async () => {
  const local = storage();
  const { driver, render } = await mount({ local });
  listOf(render()).onOpen(board);
  const editor = find(render(), BoardEditor).props as unknown as ComponentProps<typeof BoardEditor>;
  const scene = addElement(board.scene, rectangle(10, 20, 100, 80, { id: "unsaved" }));
  const draft = { ...board, scene };
  const writer = new BoardAutosave(repo, board, (status, change) => {
    editor.retain(change, status !== "saved");
    editor.onChange(change);
  });
  editor.onWriter?.(board.id, writer);
  repo.save.mockRejectedValueOnce(new Error("offline"));
  writer.update(scene);
  await writer.flush();
  editor.onBack();

  // The last edit is sent once more while the board can still come back, and fails again.
  repo.save.mockRejectedValueOnce(new Error("offline"));
  const remote = { ...board, title: "Changed elsewhere", descriptorEtag: '"theirs"' };
  repo.remove.mockRejectedValueOnce(stale());
  repo.read.mockResolvedValueOnce(remote);
  listOf(render()).onDelete(draft);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([draft]);
  await vi.waitFor(() =>
    expect(find(render(), "Button", "Reload board").props.disabled).toBe(false),
  );
  (find(render(), "Dialog").props.onOpenChange as (open: boolean) => void)(false);
  expect(find(render(), "Dialog").props.open).toBe(false);
  expect(listOf(render()).boards).toEqual([draft]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([draft]);

  driver.unmount();
  const { render: reopened } = await mount({ local, loaded: remote, expected: draft });
  repo.remove.mockRejectedValueOnce(stale());
  repo.read.mockResolvedValueOnce(remote);
  listOf(reopened()).onDelete(draft);
  await vi.waitFor(() =>
    expect(find(reopened(), "Button", "Reload board").props.disabled).toBe(false),
  );
  click(reopened(), "Dismiss");
  expect(listOf(reopened()).boards).toEqual([remote]);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]);
});

it("clears a retained draft when deletion succeeds", async () => {
  const local = storage();
  const scene = addElement(board.scene, rectangle(10, 20, 100, 80, { id: "unsaved" }));
  const draft = { ...board, scene };
  writeDrafts(local, pod.webId, pod.storageUrl, [draft]);
  const { render } = await mount({ local, expected: draft });
  const deletion = Promise.withResolvers<void>();
  repo.remove.mockReturnValueOnce(deletion.promise);
  listOf(render()).onDelete(draft);
  expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([draft]);
  deletion.resolve();
  await vi.waitFor(() => expect(readDrafts(localStorage, pod.webId, pod.storageUrl)).toEqual([]));
  expect(listOf(render()).boards).toEqual([]);
});

it("brings a deleted board back as it was, and makes a copy once its files have gone", async () => {
  const { driver, render } = await mount();
  const undo = () => {
    const [, options] = notices.mock.lastCall as [string, { action: { onClick: () => void } }];
    options.action.onClick();
  };
  listOf(render()).onDelete(board);
  expect(listOf(render()).boards).toEqual([]);
  undo();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(listOf(render()).boards).toEqual([board]);
  expect(repo.remove).not.toHaveBeenCalled();
  // Asked again, and left before the time is up: it goes.
  listOf(render()).onDelete(board);
  driver.unmount();
  await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
  undo();
  await vi.waitFor(() => expect(repo.create).toHaveBeenCalled());
});

it("another page waits for an open Undo notification before resuming a deletion", async () => {
  const local = storage();
  const { render } = await mount({ local });
  const goes = vi.spyOn(repo, "goesToTrash").mockReturnValue(true);
  vi.useFakeTimers();
  try {
    notices.mockImplementationOnce(() => "still open");
    listOf(render()).onDelete(board);
    const [, options] = notices.mock.lastCall as [string, { action: { onClick: () => void } }];
    repo.read.mockResolvedValueOnce(board);
    const again = await mount({ local, expected: null });
    await vi.advanceTimersByTimeAsync(9000);
    expect(repo.remove).not.toHaveBeenCalled();
    options.action.onClick();
    await vi.waitFor(() => expect(listOf(again.render()).boards).toEqual([board]));
    expect(listOf(render()).boards).toEqual([board]);
    expect(new Deletions(local, pod.webId, pod.storageUrl).list()).toEqual([]);
  } finally {
    goes.mockRestore();
    vi.useRealTimers();
  }
});

it("each dismissal commits only its own board deletion, once", async () => {
  const { render } = await mount();
  const remove = () => {
    notices.mockImplementationOnce(() => "open");
    listOf(render()).onDelete(board);
    return notices.mock.lastCall?.[1] as {
      action: { onClick: () => void };
      onDismiss: () => void;
      onAutoClose: () => void;
    };
  };
  const first = remove();
  first.action.onClick();
  const second = remove();
  first.onDismiss();
  first.onAutoClose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(repo.remove).not.toHaveBeenCalled();
  second.onDismiss();
  second.onAutoClose();
  await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
});

it("says that a board went to Trash, and where to find it once Undo has passed", async () => {
  const { render } = await mount();
  const goes = vi.spyOn(repo, "goesToTrash").mockReturnValue(true);
  type Told = [string, { action: { onClick: () => void } }];
  try {
    listOf(render()).onDelete(board);
    const [message, options] = notices.mock.lastCall as unknown as Told;
    expect(message).toBe(`“${board.title}” moved to Trash`);
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
    render();
    options.action.onClick();
    // It used to make a second board, while the first one can be restored.
    expect(repo.create).not.toHaveBeenCalled();
    expect(notices.mock.lastCall?.[0]).toContain("already in Trash");
    // Someone may still open its drawing: said until it is closed.
    const stillOpen = repo.remove.mock.lastCall?.[1] as StillOpen;
    for (const [answer, notice, words] of [
      ["open", notices.error, "may still be able to open"],
      ["back", notices, "restored"],
      ["closed", notices.success, "Only you"],
      ["left", notices.error, "private files"],
      ["removed", notices.success, "Removed the remaining files"],
    ] as const) {
      stillOpen(async () => answer);
      const [, again] = notices.error.mock.lastCall as unknown as Told;
      notice.mockClear();
      again.action.onClick();
      await vi.waitFor(() => expect(notice.mock.lastCall?.[0]).toContain(words));
    }
    stillOpen(() => Promise.reject(new Error("offline")));
    const [, again] = notices.error.mock.lastCall as unknown as Told;
    notices.error.mockClear();
    again.action.onClick();
    await vi.waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
  } finally {
    goes.mockRestore();
  }
});

describe("a deletion that an earlier page announced", () => {
  const Deleting = `whiteboard.deleting.v1:${JSON.stringify([pod.webId, pod.storageUrl])}`;
  const { id, etag, descriptorEtag } = board;
  /** Opens Whiteboard as it is after a reload, with a drawing the pod does not have. */
  async function reopen(etagThen = etag, at = 0) {
    const local = storage();
    const drawn = { ...board, scene: addElement(emptyScene(), rectangle(0, 0, 10, 10)) };
    writeDrafts(local, pod.webId, pod.storageUrl, [drawn]);
    local.setItem(Deleting, JSON.stringify([{ id, etag: etagThen, descriptorEtag, at }]));
    vi.stubGlobal("localStorage", local);
    const listing = Promise.withResolvers<Board[]>();
    repo.list.mockReturnValueOnce(listing.promise);
    const gate = nodes(new Driver().render(WhiteboardApp, {})).find(
      (n) => typeof n.type === "function" && n.type.name === "SessionGate",
    ) as Node;
    const child = new Driver().render(gate.type as () => ReactNode, {}) as Node;
    const driver = new Driver();
    const render = () => driver.render(child.type as (props: unknown) => ReactNode, child.props);
    render();
    return { local, drawn, render, listing };
  }
  it("is finished, and the board is not on offer while the pod is asked", async () => {
    const { local, render, listing } = await reopen();
    // With nothing to show yet there is no list at all.
    const shown = nodes(render()).filter((n) => n.type === BoardList);
    expect(shown.flatMap((n) => n.props.boards)).toEqual([]);
    listing.resolve([board]);
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(local.getItem(Deleting)).toBeNull());
    expect(listOf(render()).boards).toEqual([]);
    expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([]);
  });
  it("gives the board back with its unsent drawing when the pod refuses", async () => {
    const { drawn, render, listing } = await reopen();
    repo.remove.mockRejectedValueOnce(new Error("Refused"));
    listing.resolve([board]);
    await vi.waitFor(() => expect(listOf(render()).boards).toHaveLength(1));
    expect(listOf(render()).boards[0]?.scene.elements).toHaveLength(1);
    expect(readDrafts(localStorage, pod.webId, pod.storageUrl)[0]?.scene).toEqual(drawn.scene);
  });
  it("is dropped for a board that has changed since", async () => {
    const { local, render, listing } = await reopen('"older"');
    listing.resolve([board]);
    await vi.waitFor(() => expect(listOf(render()).boards).toHaveLength(1));
    expect(repo.remove).not.toHaveBeenCalled();
    expect(local.getItem(Deleting)).toBeNull();
  });
  it("retires a move for a different draft and keeps the newer work", async () => {
    const { local, drawn, render, listing } = await reopen();
    local.setItem(
      Deleting,
      JSON.stringify([{ id, etag, descriptorEtag, at: 0, revision: "earlier" }]),
    );
    listing.resolve([board]);
    await vi.waitFor(() => expect(listOf(render()).boards).toEqual([drawn]));
    expect(repo.remove).not.toHaveBeenCalled();
    expect(local.getItem(Deleting)).toBeNull();
    expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([drawn]);
  });
  it("offers to keep the last drawing when another device moves the board before this tab can save", async () => {
    const { local, drawn, render, listing } = await reopen();
    const copies = new BoardDrafts(local, pod.webId, pod.storageUrl);
    copies.read();
    local.setItem(
      Deleting,
      JSON.stringify([{ id, etag, descriptorEtag, at: 0, revision: copies.revision(id) }]),
    );
    repo.read.mockRejectedValueOnce(notFound());
    listing.resolve([]);
    await vi.waitFor(() => expect(local.getItem(Deleting)).toBeNull());
    expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([drawn]);
    expect(listOf(render()).boards).toEqual([drawn]);
    await deletedDialog(render);
    expect(repo.remove).not.toHaveBeenCalled();
  });
  it("keeps the unsaved drawing through another interruption while closing the other files", async () => {
    const { local, drawn, render, listing } = await reopen();
    const copies = new BoardDrafts(local, pod.webId, pod.storageUrl);
    copies.read();
    const marker = new Deletions(local, pod.webId, pod.storageUrl);
    marker.add(drawn, 0, copies.revision(id));
    repo.read.mockRejectedValueOnce(notFound());
    repo.closeTrashed.mockRejectedValueOnce(new Error("offline"));
    listing.resolve([]);
    await vi.waitFor(() => expect(notices.warning).toHaveBeenCalled());
    expect(listOf(render()).boards).toEqual([drawn]);
    expect(marker.list()[0]?.closing).toBe(true);
    expect(marker.matches(id, copies.revision(id))).toBeUndefined();
    expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([drawn]);
  });
  it("continues closing the other files on the next visit and keeps a retry until they are private", async () => {
    const { local, listing } = await reopen();
    repo.read.mockRejectedValueOnce(notFound());
    const retry = vi.fn().mockResolvedValue("closed");
    repo.closeTrashed.mockImplementationOnce(async (_id: string, warn: StillOpen) => warn(retry));
    listing.resolve([]);
    await vi.waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
    expect(repo.closeTrashed).toHaveBeenCalledWith(
      id,
      expect.any(Function),
      undefined,
      etag,
      undefined,
    );
    expect(JSON.parse(local.getItem(Deleting) as string)).toMatchObject([
      { id, closing: true, drawingVersion: etag },
    ]);
    expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([]);
    const [, options] = notices.error.mock.lastCall as [
      string,
      { action: { onClick: () => void } },
    ];
    options.action.onClick();
    await vi.waitFor(() => expect(local.getItem(Deleting)).toBeNull());
    expect(retry).toHaveBeenCalledOnce();
  });
  it("is finished for a board past the end of the list, and forgotten for one that has gone", async () => {
    repo.read.mockResolvedValueOnce(board);
    const past = await reopen();
    past.listing.resolve([]);
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
    repo.read.mockRejectedValueOnce(notFound());
    const gone = await reopen();
    gone.listing.resolve([]);
    await vi.waitFor(() => expect(gone.local.getItem(Deleting)).toBeNull());
    expect(repo.remove).toHaveBeenCalledOnce();
  });
});

it("warns, without blocking the boards, when Type Index registration failed", async () => {
  repo.registration = { state: "failed", reason: "forbidden" };
  try {
    await mount();
    expect(notices.warning).toHaveBeenCalledOnce();
    expect(String(notices.warning.mock.calls[0]?.[0])).toMatch(
      /Boards.*other apps may not find them yet/,
    );
  } finally {
    repo.registration = { state: "registered" };
  }
});
it("warns about a registration that fails later, unless Whiteboard has closed", async () => {
  for (const closed of [false, true]) {
    let settle!: () => void;
    Object.assign(repo, {
      registration: { state: "pending" },
      registered: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    });
    try {
      const { driver } = await mount();
      expect(notices.warning).toHaveBeenCalledTimes(closed ? 1 : 0);
      if (closed) driver.unmount();
      repo.registration = { state: "failed", reason: "forbidden" };
      settle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(notices.warning).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(repo, { registration: { state: "registered" }, registered: undefined });
    }
  }
});
it("stays quiet about registration when it succeeded", async () => {
  await mount();
  expect(notices.warning).not.toHaveBeenCalled();
});

it("keeps a writer registered when Strict Mode re-registers it before the first release runs", async () => {
  const { render } = await mount();
  (find(render(), BoardList).props.onOpen as (b: Board) => void)(board);
  const editor = find(render(), BoardEditor).props as unknown as ComponentProps<typeof BoardEditor>;
  const writer = new BoardAutosave(repo, { ...board, etag: '"writer"' }, vi.fn());
  const finish = vi.spyOn(writer, "finish");
  const first = editor.onWriter?.(board.id, writer);
  const second = editor.onWriter?.(board.id, writer);
  first?.();
  editor.onBack();
  repo.remove.mockResolvedValueOnce(undefined);
  listOf(render()).onDelete(board);
  await vi.waitFor(() =>
    expect(repo.remove).toHaveBeenCalledWith(
      { ...board, etag: '"writer"' },
      expect.any(Function),
      expect.any(Function),
      [],
    ),
  );
  expect(finish).toHaveBeenCalledOnce();
  second?.();
});

it("keeps unsaved boards of accounts that signed out while Whiteboard was closed", () => {
  vi.stubGlobal("localStorage", storage());
  activateDraftOwner(localStorage, "carol");
  writeDrafts(localStorage, "carol", pod.storageUrl, [board]);
  activateDraftOwner(localStorage, "bob:x");
  writeDrafts(localStorage, "bob:x", pod.storageUrl, [board]);
  runtime.accounts = { status: "loading", accounts: [], active: null };
  const driver = new Driver();
  driver.render(WhiteboardApp, {});
  runtime.accounts = {
    status: "ready",
    accounts: [{ webId: "bob:x" }],
    active: { webId: "bob:x" },
  };
  driver.render(WhiteboardApp, {});
  expect(readDrafts(localStorage, "bob:x", pod.storageUrl)).toEqual([board]);
  // The sign-out notice counted them and offered to discard them.
  expect(readDrafts(localStorage, "carol", pod.storageUrl)).toEqual([board]);
});

it("keeps copying available when the remote version cannot be read", async () => {
  const { render } = await mount();
  repo.rename.mockRejectedValueOnce(
    new StorageError("precondition-failed", { method: "PUT", url: board.id }),
  );
  repo.read.mockRejectedValueOnce(new Error("offline"));
  const list = find(render(), BoardList).props as unknown as ComponentProps<typeof BoardList>;
  list.onRename(board, "Local name");
  await vi.waitFor(() => expect(find(render(), "Dialog").props.open).toBe(true));
  const copy = find(render(), "Button", "Keep a copy");
  expect(copy.props.disabled).not.toBe(true);
  repo.create.mockResolvedValueOnce({ ...board, id: "copy" });
  (copy.props.onClick as () => void)();
  await vi.waitFor(() =>
    expect(repo.create).toHaveBeenCalledWith(
      "Copy of Local name",
      board.scene,
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    ),
  );
});

it("removes a retired writer without removing a newer registration for the same board", async () => {
  const { render } = await mount();
  (find(render(), BoardList).props.onOpen as (b: Board) => void)(board);
  const editor = find(render(), BoardEditor).props as unknown as ComponentProps<typeof BoardEditor>;
  const stale = new BoardAutosave(repo, board, vi.fn());
  const fresh = new BoardAutosave(repo, { ...board, etag: '"fresh"' }, vi.fn());
  const staleFinish = vi.spyOn(stale, "finish");
  const freshFinish = vi.spyOn(fresh, "finish");
  const unregister = editor.onWriter?.(board.id, stale);
  const unregisterFresh = editor.onWriter?.(board.id, fresh);
  unregister?.();
  editor.onBack();
  repo.remove.mockResolvedValueOnce(undefined);
  (find(render(), BoardList).props.onDelete as (b: Board) => void)(board);
  await vi.waitFor(() =>
    expect(repo.remove).toHaveBeenCalledWith(
      { ...board, etag: '"fresh"' },
      expect.any(Function),
      expect.any(Function),
      [],
    ),
  );
  expect(staleFinish).not.toHaveBeenCalled();
  expect(freshFinish).toHaveBeenCalledOnce();
  unregisterFresh?.();
});

it("does not call a stale writer or show quota errors after account fencing", async () => {
  const { render } = await mount();
  (find(render(), BoardList).props.onOpen as (b: Board) => void)(board);
  const editor = find(render(), BoardEditor).props as unknown as ComponentProps<typeof BoardEditor>;
  activateDraftOwner(localStorage, "other");
  editor.retain(board, true);
  expect(notices.error).not.toHaveBeenCalledWith(
    "Local storage is full. Keep this tab open or export your board.",
  );
});

it("keeps both signed-in accounts' drafts on switch, and when one signs out", () => {
  vi.stubGlobal("localStorage", storage());
  const alice = { webId: "alice" },
    bob = { webId: "bob" };
  activateDraftOwner(localStorage, "alice");
  writeDrafts(localStorage, "alice", pod.storageUrl, [board]);
  activateDraftOwner(localStorage, "bob");
  writeDrafts(localStorage, "bob", pod.storageUrl, [board]);
  const driver = new Driver();
  runtime.accounts = { status: "ready", accounts: [alice, bob], active: alice };
  driver.render(WhiteboardApp, {});
  runtime.accounts = { status: "ready", accounts: [alice, bob], active: bob };
  driver.render(WhiteboardApp, {});
  expect(readDrafts(localStorage, "alice", pod.storageUrl)).toEqual([board]);
  expect(readDrafts(localStorage, "bob", pod.storageUrl)).toEqual([board]);
  runtime.accounts = { status: "ready", accounts: [bob], active: bob };
  driver.render(WhiteboardApp, {});
  expect(readDrafts(localStorage, "bob", pod.storageUrl)).toEqual([board]);
  expect(readDrafts(localStorage, "alice", pod.storageUrl)).toEqual([board]);
});

it("saves the open board before its account signs out", async () => {
  const { render } = await mount();
  (find(render(), BoardList).props.onOpen as (b: Board) => void)(board);
  const editor = find(render(), BoardEditor).props as unknown as ComponentProps<typeof BoardEditor>;
  const writer = new BoardAutosave(repo, board, vi.fn());
  const flush = vi.spyOn(writer, "flush");
  const release = editor.onWriter?.(board.id, writer);
  await closeOpenCopies(pod.webId);
  release?.();
  expect(flush).toHaveBeenCalledOnce();
});

it("memoises thumbnail SVGs across unrelated list rerenders and regenerates edited scenes", async () => {
  const sceneModule = await import("@jeswr/excalidraw-scene");
  const svg = vi.spyOn(sceneModule, "sceneToSvg");
  const list = new Driver();
  const props: ComponentProps<typeof BoardList> = {
    boards: [board],
    ready: true,
    keyOf: ({ id }: Board) => id,
    query: "",
    onSearch() {},
    onNew() {},
    onOpen() {},
    onCreate() {},
    onExport() {},
    onRename() {},
    onDelete() {},
  };
  const thumbnail = (tree: ReactNode) =>
    nodes(tree).find((n) => n.type && typeof n.type === "object" && "type" in n.type) as Node;
  const component = thumbnail(list.render(BoardList, props));
  const image = new Driver();
  const render = (element: Node) =>
    image.render(
      (element.type as unknown as { type: (props: unknown) => ReactNode }).type,
      element.props,
    );
  render(component);
  render(thumbnail(list.render(BoardList, { ...props, ready: false })));
  expect(svg).toHaveBeenCalledTimes(1);
  render(
    thumbnail(
      list.render(BoardList, {
        ...props,
        boards: [
          { ...board, scene: { ...emptyScene(), appState: { viewBackgroundColor: "red" } } },
        ],
      }),
    ),
  );
  expect(svg).toHaveBeenCalledTimes(2);
  svg.mockRestore();
});

it("unregisters an unmounted editor after its teardown flush settles", async () => {
  vi.stubGlobal("document", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("removeEventListener", vi.fn());
  const unregister = vi.fn();
  let writer: BoardAutosave | undefined;
  const props: ComponentProps<typeof BoardEditor> = {
    board,
    repository: repo,
    onBack() {},
    onChange() {},
    retain() {},
    onCopy() {},
    hasDraft: false,
    onWriter(_id, value) {
      writer = value;
      return unregister;
    },
  };
  const driver = new Driver();
  driver.render(BoardEditor, props);
  const gate = Promise.withResolvers<Board>();
  repo.save.mockReturnValueOnce(gate.promise);
  writer?.update({ ...emptyScene(), appState: { viewBackgroundColor: "white" } });
  driver.unmount();
  expect(unregister).not.toHaveBeenCalled();
  gate.resolve({ ...board, etag: '"saved"' });
  await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
});

it("unregisters an editor writer when its conflict is resolved before returning to the list", async () => {
  vi.stubGlobal("document", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("removeEventListener", vi.fn());
  const unregister = vi.fn();
  let writer: BoardAutosave | undefined;
  const props: ComponentProps<typeof BoardEditor> = {
    board,
    repository: repo,
    onBack: vi.fn(),
    onChange() {},
    retain() {},
    onCopy() {},
    // Its unsaved work is from an earlier visit, so the two versions can only be chosen between.
    hasDraft: true,
    onWriter(_id, value) {
      writer = value;
      return unregister;
    },
  };
  const driver = new Driver();
  const render = () => driver.render(BoardEditor, props);
  render();
  repo.save.mockRejectedValueOnce(
    new StorageError("precondition-failed", { method: "PUT", url: board.id }),
  );
  repo.read.mockResolvedValueOnce({ ...board, etag: '"remote"' });
  writer?.update(emptyScene());
  await writer?.flush();
  await vi.waitFor(() =>
    expect(find(render(), "Button", "Reload board").props.disabled).toBe(false),
  );
  (find(render(), "Button", "Reload board").props.onClick as () => void)();
  await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
  expect(props.onBack).toHaveBeenCalledOnce();
  driver.unmount();
});

describe("finishing a move to Trash", () => {
  const key = `whiteboard.deleting.v1:${JSON.stringify([pod.webId, pod.storageUrl])}`;
  const drawn = { ...board, scene: addElement(board.scene, rectangle(0, 0, 60, 20)) };
  function withTrash() {
    // The legacy descriptor in this fixture has no title. A retained draft carries it.
    repo.rename.mockImplementation(async (b: Board, title: string) => ({ ...b, title }));
    const goes = vi.spyOn(repo, "goesToTrash").mockReturnValue(true);
    return () => {
      goes.mockRestore();
      repo.rename.mockReset();
    };
  }
  it("records the files present when Delete is chosen and uses only those after reload", async () => {
    const local = storage();
    const { render } = await mount({ local });
    const parts = [JSON.stringify([`${board.id}.comments/one.json`, '"abc"'])];
    repo.versions.capture.mockResolvedValueOnce(parts);
    const resumed = storage();
    repo.remove.mockImplementationOnce(async () => {
      const [marker] = JSON.parse(local.getItem(key) as string);
      resumed.setItem(key, JSON.stringify([{ ...marker, at: 0 }]));
    });
    listOf(render()).onDelete(board);
    expect(repo.versions.capture).toHaveBeenCalledWith(board);
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
    expect(repo.remove.mock.lastCall?.[3]).toEqual(parts);
    expect(JSON.parse(resumed.getItem(key) as string)[0].parts).toEqual(parts);
    await mount({ local: resumed, expected: null });
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledTimes(2));
    expect(repo.versions.capture).toHaveBeenCalledOnce();
    expect(repo.remove.mock.lastCall?.[3]).toEqual(parts);
  });
  it("never replays a move after a restore of identical bytes in another tab", async () => {
    const restore = withTrash();
    try {
      const local = storage();
      const after = storage();
      const { render } = await mount({ local });
      repo.remove.mockImplementationOnce(async (_board, _warn, prepared) => {
        prepared?.();
        // The page goes away before the pod's reply. Another device restores the board.
        const [pending] = JSON.parse(local.getItem(key) as string);
        after.setItem(key, JSON.stringify([{ ...pending, at: 0 }]));
      });
      listOf(render()).onDelete(board);
      await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
      expect(JSON.parse(after.getItem(key) as string)).toMatchObject([
        { id: board.id, closing: true, etag: null, descriptorEtag: null },
      ]);
      const reopened = await mount({ local: after });
      expect(listOf(reopened.render()).boards).toEqual([board]);
      expect(after.getItem(key)).toBeNull();
      expect(repo.remove).toHaveBeenCalledOnce();
    } finally {
      restore();
    }
  });
  it("recognises the last save when a page closes before the answer", async () => {
    const restore = withTrash();
    try {
      const local = storage();
      const { render } = await mount({ local });
      listOf(render()).onOpen(board);
      const editor = find(render(), BoardEditor).props as unknown as ComponentProps<
        typeof BoardEditor
      >;
      const writer = new BoardAutosave(repo, board, vi.fn());
      editor.onWriter?.(board.id, writer);
      writer.update(drawn.scene);
      editor.retain?.(drawn, true);
      editor.onBack();
      const saving = Promise.withResolvers<Board>();
      repo.save.mockReturnValueOnce(saving.promise);
      listOf(render()).onDelete(drawn);
      const received = { ...drawn, etag: '"3"' };
      const recovered = storage();
      for (let i = 0; i < local.length; i++) {
        const name = local.key(i) as string;
        const contents = local.getItem(name) as string;
        recovered.setItem(
          name,
          name === key ? JSON.stringify([{ ...JSON.parse(contents)[0], at: 0 }]) : contents,
        );
      }
      // Undo in the original page so it cannot finish the move for this reload.
      const [, options] = notices.mock.lastCall as [string, { action: { onClick: () => void } }];
      options.action.onClick();
      saving.resolve(received);
      repo.list.mockResolvedValue([received]);
      vi.stubGlobal("localStorage", recovered);
      const gate = nodes(new Driver().render(WhiteboardApp, {})).find(
        (n) => typeof n.type === "function" && n.type.name === "SessionGate",
      ) as Node;
      const child = new Driver().render(gate.type as () => ReactNode, {}) as Node;
      const driver = new Driver();
      const again = () => driver.render(child.type as (props: unknown) => ReactNode, child.props);
      again();
      await vi.waitFor(() =>
        expect(repo.remove).toHaveBeenCalledWith(
          received,
          expect.any(Function),
          expect.any(Function),
          [],
        ),
      );
      expect(listOf(again()).boards).toEqual([]);
      expect(recovered.getItem(key)).toBeNull();
      expect(readDrafts(recovered, pod.webId, pod.storageUrl)).toEqual([]);
    } finally {
      restore();
    }
  });
  it("saves the retained drawing before the board goes to Trash", async () => {
    const restore = withTrash();
    try {
      const local = storage();
      writeDrafts(local, pod.webId, pod.storageUrl, [drawn]);
      const { render } = await mount({ local, expected: drawn });
      const saved = { ...drawn, etag: '"3"' };
      repo.save.mockResolvedValueOnce(saved);
      listOf(render()).onDelete(drawn);
      await vi.waitFor(() =>
        expect(repo.remove).toHaveBeenCalledWith(
          saved,
          expect.any(Function),
          expect.any(Function),
          [],
        ),
      );
      expect(repo.save).toHaveBeenCalledOnce();
      expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([]);
    } finally {
      restore();
    }
  });
  it("keeps the board and its draft if saving the last edit is refused", async () => {
    const restore = withTrash();
    try {
      const local = storage();
      writeDrafts(local, pod.webId, pod.storageUrl, [drawn]);
      const { render } = await mount({ local, expected: drawn });
      repo.save.mockRejectedValueOnce(new Error("offline"));
      listOf(render()).onDelete(drawn);
      await vi.waitFor(() => expect(notices.error).toHaveBeenCalled());
      expect(repo.remove).not.toHaveBeenCalled();
      expect(listOf(render()).boards).toEqual([drawn]);
      expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([drawn]);
      expect(local.getItem(key)).toBeNull();
    } finally {
      restore();
    }
  });
  it.each([
    "gone",
    "changed",
  ] as const)("offers a copy when the board is %s before the last edit can be saved", async (why) => {
    const restore = withTrash();
    try {
      const local = storage();
      writeDrafts(local, pod.webId, pod.storageUrl, [drawn]);
      const { render } = await mount({ local, expected: drawn });
      repo.save.mockRejectedValueOnce(why === "gone" ? notFound() : stale());
      repo.read.mockRejectedValueOnce(notFound());
      listOf(render()).onDelete(drawn);
      await deletedDialog(render);
      expect(repo.remove).not.toHaveBeenCalled();
      expect(listOf(render()).boards).toEqual([drawn]);
      expect(readDrafts(local, pod.webId, pod.storageUrl)).toEqual([drawn]);
      expect(local.getItem(key)).toBeNull();
    } finally {
      restore();
    }
  });
  it("recovers separate drafts even when more than one hundred boards need saving", () => {
    const local = storage();
    const boards = Array.from({ length: 105 }, (_, index) => ({ ...drawn, id: `b${index}` }));
    writeDrafts(local, pod.webId, pod.storageUrl, boards);
    expect(readDrafts(local, pod.webId, pod.storageUrl).map((b) => b.id)).toEqual(
      boards.map((b) => b.id),
    );
  });
  it("says to keep the tab open while a move cannot be recorded", async () => {
    const local = storage();
    const { render } = await mount({ local });
    local.setItem = () => {
      throw new Error("Full");
    };
    listOf(render()).onDelete(board);
    expect(notices.warning.mock.calls.flat().join(" ")).toMatch(/keep this tab open/i);
    await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
  });
  it("stops before committing a move if the browser cannot retire the request", async () => {
    const restore = withTrash();
    try {
      const local = storage();
      const { render } = await mount({ local });
      const commit = vi.fn();
      repo.remove.mockImplementationOnce(async (_board, _warn, prepared) => {
        local.setItem = local.removeItem = () => {
          throw new Error("Blocked");
        };
        prepared();
        commit();
      });
      listOf(render()).onDelete(board);
      await vi.waitFor(() => expect(notices.error).toHaveBeenCalled());
      await vi.waitFor(() => expect(listOf(render()).boards).toEqual([board]));
      expect(commit).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
  it.each([
    "claimed",
    "finished",
  ])("leaves an identical restore alone once another tab has %s the move", async (stage) => {
    const restore = withTrash();
    try {
      const local = storage();
      const { render } = await mount({ local });
      const commit = vi.fn();
      repo.remove.mockImplementationOnce(async (_board, _warn, prepared) => {
        if (stage === "claimed") {
          const [marker] = JSON.parse(local.getItem(key) as string);
          local.setItem(key, JSON.stringify([{ ...marker, closing: true }]));
        } else local.removeItem(key);
        prepared();
        commit();
      });
      listOf(render()).onDelete(board);
      await vi.waitFor(() => expect(repo.remove).toHaveBeenCalledOnce());
      expect(commit).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(listOf(render()).boards).toEqual([board]));
      if (stage === "claimed")
        expect(JSON.parse(local.getItem(key) as string)[0].closing).toBe(true);
    } finally {
      restore();
    }
  });
});
