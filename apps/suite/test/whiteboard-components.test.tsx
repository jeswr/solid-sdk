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
  goesToTrash: (): boolean => false,
  versions: { folderOf: () => null, saved: vi.fn() },
  unreadable: [],
  truncated: false,
  registration: { state: "registered" } as { state: string; reason?: string },
}));
// A deleted board's files go at once here: the wait for Undo has its own test in a browser.
vi.mock("../src/apps/whiteboard/lib/undo-time", () => ({ UNDO_MS: 0 }));
const notices = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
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
  expected?: Board;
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
    expect(boards).toEqual([expected]);
  });
  return { driver, render };
}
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
  const copy = { ...board, id: "copy", descriptor: "copy", title: "Local name — copy" };
  repo.create.mockResolvedValueOnce(copy);
  click(render(), "Keep a copy");
  await vi.waitFor(() => expect(listOf(render()).boards).toEqual([copy]));
  expect(repo.create).toHaveBeenCalledWith(
    "Local name — copy",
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
    expect(repo.remove).toHaveBeenCalledWith({ ...board, etag: '"writer"' }, expect.any(Function)),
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
      "Local name — copy",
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
    expect(repo.remove).toHaveBeenCalledWith({ ...board, etag: '"fresh"' }, expect.any(Function)),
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
