// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import {
  CellComments,
  COMMENTS_GLANCE_MS,
  WorkbookComments,
} from "../src/apps/sheets/components/cell-comments";
import { WorkbookCommentAnchors } from "../src/apps/sheets/lib/comments/anchors";
import type { CellAnchor } from "../src/apps/sheets/lib/comments/selector";
import { type CellComment, CellCommentStore } from "../src/apps/sheets/lib/comments/store";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import type { StructuralEdit } from "../src/apps/sheets/lib/refs/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const sessionState = vi.hoisted(() => ({
  current: { status: "loading" } as Record<string, unknown>,
}));
vi.mock("@/lib/session/pod-session", () => ({ usePodSessionState: () => sessionState.current }));
const container = "https://pod.example/sheets/book/";
const webId = "https://pod.example/profile#me";
const anchor = { sheetId: "stable", cell: "B3", deleted: false };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** Icon buttons stay focusable while they can't be used, so they say so with aria-disabled. */
const isDisabled = (element: HTMLElement) =>
  (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true";
let store: CellCommentStore;
let engine: SheetEngine;
let select: (anchor: CellAnchor | undefined) => void;
let structure: (edit: StructuralEdit) => void;
let unselect: ReturnType<typeof vi.fn>;
let unstructure: ReturnType<typeof vi.fn>;
let pod: ReturnType<typeof createDemoPod>;
let root: CellComment;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  pod = createDemoPod({ root: "https://pod.example/", seed: [] });
  await writeRdf(container, new Store(), { fetchImpl: pod.fetch, createOnly: true });
  store = new CellCommentStore(container, pod.fetch);
  unselect = vi.fn();
  unstructure = vi.fn();
  const anchors = new WorkbookCommentAnchors({});
  let commentsLoading = false;
  let changed: () => void = () => {};
  structure = (edit) => {
    if (commentsLoading) return;
    anchors.shift(edit);
    changed();
  };
  engine = {
    setCommentsLoading: vi.fn((value: boolean) => {
      commentsLoading = value;
    }),
    registerCommentAnchors: (values: Record<string, CellAnchor>) => anchors.register(values),
    trackCommentDraft: (anchor: CellAnchor) => anchors.track(anchor),
    onChange: (listener: () => void) => {
      changed = listener;
      return unstructure;
    },
    selectedCell: () => anchor,
    selectCell: vi.fn(),
    onSelection: (listener: (anchor: CellAnchor | undefined) => void) => {
      select = listener;
      return unselect;
    },
    snapshot: () => ({ sheets: { stable: { name: "Renamed sheet" } }, ...anchors.snapshot() }),
  } as unknown as SheetEngine;
  sessionState.current = {
    status: "ready",
    session: { storageUrl: "https://pod.example/", webId, fetch: pod.fetch },
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mount(local = true) {
  const view = render(<CellComments store={store} engine={engine} webId={webId} local={local} />);
  if (local) await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  return view;
}
async function add(text = "Discuss") {
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByLabelText("Comment on B3"), { target: { value: text } });
  fireEvent.click(button("Send"));
  await saved(text);
}
// The composer's controlled textarea mirrors its value into its text content, so a bare
// findByText(text) can match the draft before it is saved. Wait for the saved thread entry
// and for the post-save refresh to settle (Refresh is disabled while busy).
async function saved(text: string) {
  await waitFor(() => {
    expect(
      within(screen.getByRole("list", { name: "Comment threads" })).getByText(text),
    ).toBeTruthy();
    expect(isDisabled(button("Refresh comments"))).toBe(false);
  });
}
async function seed() {
  root = await store.create("Root", webId, anchor);
}
// The panel is drawn again for every edit and move of the selection. Copying a workbook of 20,000
// rows each time made every one of them wait.
it("reads the open workbook and never copies it", async () => {
  const copy = vi.fn();
  const live = engine.snapshot;
  engine = { ...engine, peek: live, snapshot: copy } as unknown as SheetEngine;
  await mount();
  await add();
  act(() => select({ sheetId: "stable", cell: "C4", deleted: false }));
  expect(copy).not.toHaveBeenCalled();
});

it("adds, replies, edits, resolves, reopens and deletes own comments through real RDF storage", async () => {
  const view = await mount();
  await add('<script>alert("x")</script>');
  expect(document.querySelector(".sht-comments script")).toBeNull();
  expect(screen.getByRole("region", { name: "Comments" })).toBeTruthy();
  expect(screen.getByRole("list", { name: "Comment threads" }).children).toHaveLength(1);
  expect(button("Comments (1 on this sheet)")).toBeTruthy();
  expect(
    screen.getByText('<script>alert("x")</script>').closest("li")?.getAttribute("aria-current"),
  ).toBe("location");
  fireEvent.click(button("Renamed sheet!B3"));
  expect(engine.selectCell).toHaveBeenCalledWith(anchor);
  fireEvent.click(button("Reply"));
  expect(document.activeElement).toBe(screen.getByLabelText("Reply text"));
  fireEvent.change(screen.getByLabelText("Reply text"), { target: { value: "Agreed" } });
  fireEvent.click(button("Send"));
  await saved("Agreed");
  fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1] as HTMLElement);
  fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "Updated reply" } });
  fireEvent.click(button("Send"));
  await saved("Updated reply");
  fireEvent.click(button("Resolve"));
  await screen.findByText("Resolved");
  fireEvent.click(button("Reopen"));
  await waitFor(() => expect(screen.queryByText("Resolved")).toBeNull());
  fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1] as HTMLElement);
  await waitFor(() => expect(screen.queryByText("Updated reply")).toBeNull());
  fireEvent.click(button("Delete"));
  await screen.findByText(/^No comments yet/);
  fireEvent.click(button("Close comments"));
  expect(document.activeElement).toBe(button("Comments (0 on this sheet)"));
  view.unmount();
  expect(unselect).toHaveBeenCalledOnce();
  expect(unstructure).toHaveBeenCalledOnce();
});
it("captures selected cell when composing, supports keyboard shortcut and highlights cell selections", async () => {
  await seed();
  await mount();
  fireEvent.keyDown(window, { key: "x" });
  fireEvent.keyDown(window, { key: "M", ctrlKey: true, altKey: true });
  expect(screen.getByLabelText("Comment on B3")).toBe(document.activeElement);
  await act(async () => select({ ...anchor, cell: "C4" }));
  fireEvent.change(screen.getByLabelText("Comment on B3"), { target: { value: "Captured cell" } });
  fireEvent.click(button("Send"));
  await saved("Captured cell");
  expect((await store.list()).every(({ root: r }) => r.anchor?.cell === "B3")).toBe(true);
  expect(screen.getByText("Root").closest("li")?.getAttribute("aria-current")).toBeNull();
  await act(async () => select(anchor));
  expect(screen.getByText("Root").closest("li")?.getAttribute("aria-current")).toBe("location");
  fireEvent.click(button("Comment"));
  fireEvent.click(button("Cancel"));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(button("Comments (2 on this sheet)"));
  expect(screen.queryByRole("region")).toBeNull();
});
it("shifts through row and column mutations, retains deleted cells and counts by stable sheet ID", async () => {
  await seed();
  await mount();
  fireEvent.click(button("Comments (1 on this sheet)"));
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 2, count: 2 }),
  );
  await screen.findByRole("button", { name: "Renamed sheet!B5" });
  await act(async () =>
    structure({ sheet: "stable", axis: "column", kind: "delete", index: 2, count: 1 }),
  );
  await screen.findByText("Cell deleted");
  expect(isDisabled(button("Renamed sheet!B3"))).toBe(true);
  await act(async () => select({ ...anchor, sheetId: "other" }));
  expect(button("Comments (0 on this sheet)")).toBeTruthy();
});

it("holds structural edits until the first load registers a collaborator's missing anchor", async () => {
  const setCommentsLoading = engine.setCommentsLoading;
  root = await store.create("Collaborator comment", "https://collaborator.example/#me", anchor);
  const list = store.list.bind(store);
  let finish: () => Promise<void> = async () => {};
  vi.spyOn(store, "list").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = async () => resolve(await list());
      }),
  );
  render(<CellComments store={store} engine={engine} webId={webId} local />);
  expect(setCommentsLoading).toHaveBeenLastCalledWith(true);
  expect(engine.snapshot().commentAnchors).toBeUndefined();
  const insert = { sheet: "stable", axis: "row", kind: "insert", index: 2, count: 1 } as const;
  await act(async () => structure(insert));
  await act(async () => finish());
  await waitFor(() => expect(setCommentsLoading).toHaveBeenLastCalledWith(false));
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { [root.url]: { sheetId: "stable", cell: "B3" } },
  });
  fireEvent.click(button("Comments (1 on this sheet)"));
  expect(button("Renamed sheet!B3")).toBeTruthy();
  await act(async () => structure(insert));
  expect(button("Renamed sheet!B4")).toBeTruthy();
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { [root.url]: { sheetId: "stable", cell: "B4" } },
  });
  expect((await store.list())[0]?.root.anchor).toEqual(anchor);
});
it("keeps editing available during later refreshes while registered anchors follow edits", async () => {
  await seed();
  await mount();
  const pending = Promise.withResolvers<Awaited<ReturnType<CellCommentStore["list"]>>>();
  vi.spyOn(store, "list").mockReturnValueOnce(pending.promise);
  vi.mocked(engine.setCommentsLoading)?.mockClear();
  fireEvent.focus(window);
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 1, count: 1 }),
  );
  expect(engine.setCommentsLoading).not.toHaveBeenCalled();
  await act(async () => pending.resolve([{ root, replies: [] }]));
  fireEvent.click(button("Comments (1 on this sheet)"));
  expect(button("Renamed sheet!B4")).toBeTruthy();
});
it("allows append-only comments on view-only grids while disabling changes to existing comments", async () => {
  await seed();
  store = new CellCommentStore(container, async (url, init) => {
    const response = await pod.fetch(url, init);
    response.headers.set("wac-allow", 'user="read append"');
    return response;
  });
  await mount();
  fireEvent.click(button("Comments (1 on this sheet)"));
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  expect(button("Resolve").title).toContain("Only people who can edit");
  await add("Append allowed");
  fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[0] as HTMLElement);
  fireEvent.change(screen.getByLabelText("Reply text"), { target: { value: "Append reply" } });
  fireEvent.click(button("Send"));
  await saved("Append reply");
});
it("keeps comments readable without Append, with foreign authors and deleted sheets", async () => {
  await seed();
  await store.reply(root, "Other reply", "https://bob.example/#me");
  vi.spyOn(store, "permissions").mockResolvedValue({ append: false, write: false });
  engine.snapshot = () => ({ sheets: {} });
  await mount(false);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Other reply");
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(isDisabled(button("Comment"))).toBe(true);
  expect(button("Comment").parentElement?.title).toContain("only people the owner lets comment");
  expect(button("Reply").title).toContain("only people the owner lets comment");
  fireEvent.keyDown(window, { key: "m", ctrlKey: true, altKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByText("Cell deleted")).toBeTruthy();
});
it("requires a selected cell and explains offline controls", async () => {
  const view = render(<CellComments store={store} engine={null} webId={webId} local />);
  await waitFor(() => expect(button("Comment").parentElement?.title).toBe("Select a cell first."));
  fireEvent.keyDown(window, { key: "m", ctrlKey: true, altKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  view.rerender(<CellComments store={store} engine={engine} webId={webId} local />);
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  view.rerender(<CellComments store={store} engine={engine} webId={webId} local />);
  expect(button("Comment").parentElement?.title).toBe("Reconnect to comment.");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
// A Mac says Option+Command+M, which did nothing: only Control was looked for.
it("starts a comment by the Mac's own keys", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await mount();
  const press = (init: KeyboardEventInit) =>
    fireEvent.keyDown(window, { key: "µ", code: "KeyM", altKey: true, ...init });
  press({ ctrlKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  press({ metaKey: true });
  expect(screen.getByLabelText("Comment on B3")).toBeTruthy();
});
// Insert > Comment and a phone's toolbar offered a form that never came.
it("tells the editor why nobody can comment now", async () => {
  const onBlocked = vi.fn();
  vi.spyOn(store, "permissions").mockResolvedValue({ append: false, write: false });
  const comments = () => (
    <CellComments store={store} engine={engine} webId={webId} local onBlocked={onBlocked} />
  );
  const view = render(comments());
  await waitFor(() =>
    expect(onBlocked).toHaveBeenLastCalledWith(
      expect.stringContaining("only people the owner lets comment"),
    ),
  );
  vi.mocked(store.permissions).mockResolvedValue({ append: true, write: true });
  fireEvent.focus(window);
  await waitFor(() => expect(onBlocked).toHaveBeenLastCalledWith(undefined));
  view.unmount();
});
it("retains drafts after failures, rejects empty/double submissions and refreshes on focus", async () => {
  await mount();
  const create = vi.spyOn(store, "create").mockRejectedValueOnce(new Error("Permission changed"));
  fireEvent.click(button("Comment"));
  const input = screen.getByRole("textbox");
  const form = input.closest("form") as HTMLFormElement;
  fireEvent.submit(form);
  expect(create).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "Draft" } });
  fireEvent.click(button("Send"));
  await screen.findByText("Permission changed");
  expect((input as HTMLTextAreaElement).value).toBe("Draft");
  create.mockRejectedValueOnce("offline");
  fireEvent.click(button("Send"));
  await screen.findByText("Couldn't save this comment.");
  let finish: (value: CellComment) => void = () => {};
  create.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(button("Send"));
  fireEvent.submit(form);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
  await act(async () => {
    await seed();
    finish(root);
  });
  await screen.findByText("Root");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  const list = vi.spyOn(store, "list");
  fireEvent.focus(window);
  await waitFor(() => expect(list).toHaveBeenCalled());
  fireEvent.click(button("Refresh comments"));
  await waitFor(() => expect(isDisabled(button("Refresh comments"))).toBe(false));
});
it.each([
  new Error("Can't load"),
  "offline",
])("releases editing after a load failure (%s) and permits retrying", async (cause) => {
  const list = vi.spyOn(store, "list").mockRejectedValueOnce(cause);
  const onLoadingChange = vi.fn();
  const view = render(
    <CellComments
      store={store}
      engine={engine}
      webId={webId}
      local
      onLoadingChange={onLoadingChange}
    />,
  );
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText(cause instanceof Error ? cause.message : "Couldn't load comments.");
  expect(engine.setCommentsLoading).toHaveBeenLastCalledWith(false);
  expect(onLoadingChange).toHaveBeenLastCalledWith(false);
  expect(isDisabled(button("Comment"))).toBe(true);
  fireEvent.keyDown(window, { key: "m", ctrlKey: true, altKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(button("Retry"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  // Retry clears the alert before its refresh finishes; wait for the reload to enable Comment.
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  expect(engine.setCommentsLoading).toHaveBeenLastCalledWith(false);
  let finish: (rows: []) => void = () => {};
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.focus(window);
  view.unmount();
  await act(async () => finish([]));
  list.mockRejectedValueOnce(new Error("Late"));
  const late = render(<CellComments store={store} engine={engine} webId={webId} local />);
  late.unmount();
  await act(async () => {});
});

it.each([
  "list",
  "permissions",
] as const)("disables comment actions after rejected %s refreshes while registered anchors keep following edits", async (method) => {
  await seed();
  await mount();
  fireEvent.click(button("Comments (1 on this sheet)"));
  fireEvent.click(button("Edit"));
  fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "Draft edit" } });
  const edit = vi.spyOn(store, "edit");
  vi.spyOn(store, method).mockRejectedValueOnce(new Error("Comments unavailable"));
  fireEvent.focus(window);
  await screen.findByText("Comments unavailable");
  expect(engine.setCommentsLoading).toHaveBeenLastCalledWith(false);
  for (const name of ["Comment", "Reply", "Edit", "Delete", "Resolve", "Send"])
    expect(isDisabled(button(name)), name).toBe(true);
  fireEvent.submit(screen.getByRole("textbox").closest("form") as HTMLFormElement);
  expect(edit).not.toHaveBeenCalled();
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 1, count: 1 }),
  );
  expect(button("Renamed sheet!B4")).toBeTruthy();
  fireEvent.click(button("Retry"));
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("Renamed sheet!B4")).toBeTruthy();
  for (const name of ["Comment", "Reply", "Edit", "Delete", "Resolve", "Send"])
    expect(isDisabled(button(name)), name).toBe(false);
});
it("renders session-bound comments and uses the anonymous read transport for public views", async () => {
  sessionState.current = { status: "loading" };
  const view = render(<WorkbookComments container={container} engine={engine} />);
  expect(screen.queryByRole("toolbar")).toBeNull();
  sessionState.current = {
    status: "ready",
    session: { storageUrl: "https://pod.example/", webId, fetch: pod.fetch },
  };
  view.rerender(<WorkbookComments container={container} engine={engine} />);
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  view.unmount();
  await seed();
  const publicFetch = vi.fn(pod.fetch);
  sessionState.current = {
    status: "ready",
    session: { storageUrl: "https://pod.example/other/", webId, fetch: vi.fn(), publicFetch },
  };
  render(<WorkbookComments container={container} engine={engine} />);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Root");
  expect(isDisabled(button("Comment"))).toBe(true);
  expect(publicFetch.mock.calls.every(([, init]) => init?.credentials === "omit")).toBe(true);
});

it("reads a demo friend's comments from this browser, never the network", async () => {
  await seed();
  const demoFetch = vi.fn(pod.fetch);
  sessionState.current = {
    status: "ready",
    session: { mode: "demo", storageUrl: "https://pod.example/other/", webId, fetch: demoFetch },
  };
  render(<WorkbookComments container={container} engine={engine} />);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Root");
  expect(demoFetch).toHaveBeenCalled();
  expect(demoFetch.mock.calls.every(([, init]) => init?.credentials === "omit")).toBe(true);
});

it("can reply with no grid selection, including rapid duplicate refreshes", async () => {
  await seed();
  await mount();
  fireEvent.click(button("Comments (1 on this sheet)"));
  await act(async () => select(undefined));
  fireEvent.click(button("Reply"));
  fireEvent.change(screen.getByLabelText("Reply text"), {
    target: { value: "No selection needed" },
  });
  fireEvent.click(button("Send"));
  await saved("No selection needed");
  let finish: (rows: []) => void = () => {};
  const list = vi.spyOn(store, "list").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = button("Refresh comments");
  act(() => {
    refresh.click();
    refresh.click();
  });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  await act(async () => finish([]));
});

it("isolates late successful and failed writes across store/account changes and does no post-unmount refresh", async () => {
  await seed();
  for (const fail of [false, true]) {
    const previous = store;
    const list = vi.spyOn(previous, "list");
    const view = await mount();
    let finish: () => void = () => {};
    vi.spyOn(previous, "create").mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () => (fail ? reject(new Error("Old account write")) : resolve(root));
        }),
    );
    fireEvent.click(button("Comment"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Old draft" } });
    fireEvent.click(button("Send"));
    const next = new CellCommentStore(container, pod.fetch);
    view.rerender(
      <CellComments store={next} engine={engine} webId="https://next.example/#me" local />,
    );
    await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
    fireEvent.click(button("Comment"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "New draft" } });
    list.mockClear();
    const register = vi.spyOn(engine, "registerCommentAnchors").mockClear();
    await act(async () => finish());
    expect(list).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("New draft");
    expect(screen.queryByText("Comment sent.")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(isDisabled(button("Send"))).toBe(false);
    view.unmount();
    store = next;
  }
  const list = vi.spyOn(store, "list");
  const view = await mount();
  let finish: () => void = () => {};
  vi.spyOn(store, "create").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(root);
      }),
  );
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Pending" } });
  fireEvent.click(button("Send"));
  view.unmount();
  list.mockClear();
  await act(async () => finish());
  expect(list).not.toHaveBeenCalled();
});

it("isolates late loads and errors across WebID changes even when the store is reused", async () => {
  await seed();
  let finish: (rows: Awaited<ReturnType<CellCommentStore["list"]>>) => void = () => {};
  const list = vi.spyOn(store, "list").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<CellComments store={store} engine={engine} webId={webId} local />);
  list.mockResolvedValueOnce([]);
  view.rerender(
    <CellComments store={store} engine={engine} webId="https://next.example/#me" local />,
  );
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  fireEvent.click(button("Comments (0 on this sheet)"));
  await act(async () => finish([{ root, replies: [] }]));
  expect(screen.queryByText("Root")).toBeNull();
  expect(button("Comments (0 on this sheet)")).toBeTruthy();
  let reject: (error: Error) => void = () => {};
  list.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  fireEvent.focus(window);
  list.mockResolvedValueOnce([]);
  view.rerender(
    <CellComments store={store} engine={engine} webId="https://third.example/#me" local />,
  );
  await act(async () => reject(new Error("Old account load")));
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([
  "resolve",
  "reject",
] as const)("keeps editing locked when a superseded list settles (%s) before the current list", async (outcome) => {
  await seed();
  const list = vi.spyOn(store, "list");
  let first: () => void = () => {};
  let second: () => void = () => {};
  list.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        first = () =>
          outcome === "resolve"
            ? resolve([{ root, replies: [] }])
            : reject(new Error("Superseded load"));
      }),
  );
  render(<CellComments store={store} engine={engine} webId={webId} local />);
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        second = () => resolve([{ root, replies: [] }]);
      }),
  );
  fireEvent.focus(window);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await act(async () => first());
  expect(engine.setCommentsLoading).toHaveBeenLastCalledWith(true);
  expect(engine.snapshot().commentAnchors).toBeUndefined();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => second());
  expect(engine.setCommentsLoading).toHaveBeenLastCalledWith(false);
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { [root.url]: { sheetId: "stable", cell: "B3" } },
  });
});

it("falls back to credential-free global fetch for shared reads and refuses every mutation", async () => {
  await seed();
  const publicFetch = vi.fn(pod.fetch);
  const permissions = vi.spyOn(CellCommentStore.prototype, "permissions");
  vi.stubGlobal("fetch", publicFetch);
  sessionState.current = {
    status: "ready",
    session: { storageUrl: "https://pod.example/other/", webId, fetch: vi.fn() },
  };
  render(<WorkbookComments container={container} engine={engine} />);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Root");
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 1, count: 1 }),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  const scoped = permissions.mock.contexts[0] as CellCommentStore;
  await expect(scoped.create("Blocked", webId, anchor)).rejects.toThrow(
    "This shared spreadsheet is view only.",
  );
  expect(
    publicFetch.mock.calls.every(
      ([, init]) => !init?.method || ["GET", "HEAD"].includes(init.method),
    ),
  ).toBe(true);
  expect(publicFetch.mock.calls.every(([, init]) => init?.credentials === "omit")).toBe(true);
});

it("exposes the Append permission tooltip when its wrapper receives keyboard focus", async () => {
  await seed();
  vi.spyOn(store, "permissions").mockResolvedValue({ append: false, write: false });
  await mount(false);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Root");
  // Tooltips open on focus that a key moved.
  fireEvent.keyDown(document.body, { key: "Tab" });
  await act(async () => button("Comment").parentElement?.focus());
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "only people the owner lets comment",
  );
});

it("keeps a half-written comment when Comment is pressed again, for the cell now selected", async () => {
  await mount();
  fireEvent.click(button("Comment"));
  const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(box(), { target: { value: "Check this bill" } });
  act(() => select({ ...anchor, cell: "C5" }));
  fireEvent.click(button("Comment"));
  // It used to be wiped without a word.
  expect(box().value).toBe("Check this bill");
  fireEvent.click(button("Send"));
  await waitFor(async () => expect((await store.list())[0]?.root.text).toBe("Check this bill"));
  expect((await store.list())[0]?.root.anchor?.cell).toBe("C5");
});

it("keeps a reply and a new comment separate while the shared grid changes", async () => {
  await seed();
  const view = await mount();
  fireEvent.click(button(/^Comments/));
  fireEvent.click(button("Reply"));
  const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(box(), { target: { value: "Reply for this thread" } });
  fireEvent.click(button("Comment"));
  fireEvent.change(box(), { target: { value: "Still choosing a cell" } });
  view.rerender(<CellComments store={store} engine={null} webId={webId} local />);
  expect(box().value).toBe("Still choosing a cell");
  const other = { ...engine };
  view.rerender(<CellComments store={store} engine={other} webId={webId} local />);
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  expect(box().value).toBe("Still choosing a cell");
  expect(isDisabled(button("Send"))).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("Choose a cell");
  fireEvent.click(button("Continue reply"));
  expect(box().value).toBe("Reply for this thread");
  view.rerender(<CellComments store={store} engine={engine} webId={webId} local />);
  await waitFor(() => expect(isDisabled(button("Send"))).toBe(false));
  expect(box().value).toBe("Reply for this thread");
  fireEvent.click(button("Comment"));
  expect(box().value).toBe("Still choosing a cell");
  expect(isDisabled(button("Send"))).toBe(false);
  expect((await store.list())[0]?.replies).toEqual([]);
});

it("finishes a comment once when its reply arrives on a replacement grid", async () => {
  const view = await mount();
  const publish = store.create.bind(store);
  const gate = Promise.withResolvers<void>();
  const create = vi.spyOn(store, "create").mockImplementationOnce(async (...args) => {
    await gate.promise;
    return publish(...args);
  });
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Already sent" } });
  fireEvent.click(button("Send"));
  const next = { ...engine, registerCommentAnchors: vi.fn() };
  view.rerender(<CellComments store={store} engine={next} webId={webId} local />);
  expect(isDisabled(button("Send"))).toBe(true);
  await act(async () => gate.resolve());
  await saved("Already sent");
  expect(create).toHaveBeenCalledOnce();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect((await store.list()).map(({ root }) => root.text)).toEqual(["Already sent"]);
  expect(next.registerCommentAnchors).toHaveBeenLastCalledWith(
    expect.objectContaining({ [(await store.list())[0]?.root.url as string]: anchor }),
    "snapshot",
    expect.any(Object),
  );
});
// Starting a comment used to throw away a reply that was half written.
it("keeps each half-written form while another one is open", async () => {
  await seed();
  await mount();
  const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
  const type = (value: string) => fireEvent.change(box(), { target: { value } });
  fireEvent.click(button(/^Comments/));
  fireEvent.click(button("Reply"));
  type("I think that");
  fireEvent.click(button("Comment"));
  expect(box().value).toBe("");
  type("New one");
  fireEvent.click(button("Continue reply"));
  expect(box().value).toBe("I think that");
  // Resolving the thread leaves the words alone, and so does closing the panel.
  fireEvent.click(button("Resolve"));
  await waitFor(() => expect(button("Reopen")).toBeTruthy());
  expect(box().value).toBe("I think that");
  fireEvent.click(button("Close comments"));
  fireEvent.click(button(/^Comments/));
  await waitFor(() => expect(button("Continue reply")).toBeTruthy());
  fireEvent.click(button("Comment"));
  expect(box().value).toBe("New one");
  type(" ");
  fireEvent.click(button("Continue reply"));
  fireEvent.click(button("Cancel"));
  expect(button("Reply")).toBeTruthy();
  fireEvent.click(button("Reply"));
  expect(box().value).toBe("");
  fireEvent.click(button("Comment"));
  expect(box().value).toBe("");
});

it("moves an open draft with its cell and prevents sending after that cell is deleted", async () => {
  await mount();
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Moved draft" } });
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 1, count: 1 }),
  );
  expect((screen.getByLabelText("Comment on B4") as HTMLTextAreaElement).value).toBe("Moved draft");
  fireEvent.click(button("Send"));
  await saved("Moved draft");
  expect((await store.list())[0]?.root.anchor?.cell).toBe("B4");
  await waitFor(() => expect(isDisabled(button("Comment"))).toBe(false));
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Deleted draft" } });
  const create = vi.spyOn(store, "create");
  await act(async () =>
    structure({ sheet: "stable", axis: "column", kind: "delete", index: 2, count: 1 }),
  );
  expect(screen.getByRole("alert").textContent).toBe("Cell deleted");
  expect(isDisabled(button("Send"))).toBe(true);
  fireEvent.submit(screen.getByRole("textbox").closest("form") as HTMLFormElement);
  expect(create).not.toHaveBeenCalled();
});

it("clears a persisted draft before a failed refresh and retries only the refresh", async () => {
  await mount();
  const list = vi.spyOn(store, "list").mockRejectedValueOnce(new Error("Refresh failed"));
  const create = vi.spyOn(store, "create");
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Sent once" } });
  fireEvent.click(button("Send"));
  await screen.findByText("Refresh failed");
  expect(screen.getByRole("status").textContent).toBe("Comment sent.");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  fireEvent.click(button("Retry"));
  await screen.findByText("Sent once");
  expect(create).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(2);
  expect(await store.list()).toHaveLength(1);
});

it("uses each resource's Write hint for claimed authors, independently of container permissions", async () => {
  await seed();
  await store.reply(root, "Foreign creator", "https://other.example/#me");
  const original = store;
  store = new CellCommentStore(container, async (url, init) => {
    const response = await pod.fetch(url, init);
    if (String(url) === root.url)
      response.headers.set("wac-allow", 'public="read write",user="read append"');
    return response;
  });
  const view = await mount();
  fireEvent.click(button("Comments (1 on this sheet)"));
  await screen.findByText("Foreign creator");
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  view.unmount();
  store = original;
  vi.spyOn(store, "permissions").mockResolvedValue({ append: false, write: false });
  render(<CellComments store={store} engine={engine} webId={webId} local />);
  fireEvent.click(button("Comments (0 on this sheet)"));
  await screen.findByText("Root");
  expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  fireEvent.click(button("Edit"));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Root");
});

it("uses creation selectors when an engine has no draft tracker and explains an offline edit", async () => {
  delete engine.trackCommentDraft;
  await mount();
  await add("Legacy engine");
  fireEvent.click(button("Edit"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "Offline edit" } });
  expect(button("Send").title).toBe("Reconnect to comment.");
  expect(isDisabled(button("Send"))).toBe(true);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

it("retains an in-flight draft through panel closure and registers its moved location after creation", async () => {
  await mount();
  const publish = store.create.bind(store);
  let finish: () => void = () => {};
  vi.spyOn(store, "create").mockImplementationOnce(
    (text, actor, target) =>
      new Promise((resolve) => {
        finish = () => {
          void publish(text, actor, target).then(resolve);
        };
      }),
  );
  fireEvent.click(button("Comment"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "In flight" } });
  fireEvent.click(button("Send"));
  fireEvent.keyDown(window, { key: "m", ctrlKey: true, altKey: true });
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("In flight");
  fireEvent.click(button("Close comments"));
  await act(async () =>
    structure({ sheet: "stable", axis: "row", kind: "insert", index: 1, count: 1 }),
  );
  fireEvent.click(button("Comments (0 on this sheet)"));
  expect(screen.getByLabelText("Comment on B4")).toBeTruthy();
  await act(async () => finish());
  await screen.findByText("In flight");
  expect(button("Renamed sheet!B4")).toBeTruthy();
  expect((await store.list())[0]?.root.anchor?.cell).toBe("B3");
});

it("records the engine's saved revision on a new root and supplies it during discovery", async () => {
  const revision = '"workbook-revision"';
  engine.commentRevision = () => revision;
  const register = vi.spyOn(engine, "registerCommentAnchors");
  await mount();
  await add("Revision-aware comment");
  const root = (await store.list())[0]?.root as CellComment;
  expect(root?.workbookRevision).toBe(revision);
  await waitFor(() =>
    expect(register).toHaveBeenCalledWith({ [root.url]: root.anchor }, "snapshot", {
      [root.url]: revision,
    }),
  );
});

it("puts its buttons in the editor's header and starts a comment from the Insert menu", async () => {
  const header = document.createElement("div");
  document.body.append(header);
  const actions = { current: null as { start(): void } | null };
  const onOpenChange = vi.fn();
  const panel = (open: boolean) => (
    <CellComments
      store={store}
      engine={engine}
      webId={webId}
      local
      toolbar={header}
      open={open}
      onOpenChange={onOpenChange}
      actions={actions}
    />
  );
  const { rerender } = render(panel(false));
  await waitFor(() =>
    expect(isDisabled(within(header).getByRole("button", { name: "Comment" }))).toBe(false),
  );
  act(() => actions.current?.start());
  // The editor decides what is open: it may have another panel there.
  expect(onOpenChange).toHaveBeenCalledWith(true);
  expect(screen.queryByRole("region", { name: "Comments" })).toBeNull();
  rerender(panel(true));
  expect(screen.getByRole("region", { name: "Comments" })).toBeTruthy();
  expect(screen.getByLabelText("Comment on B3")).toBeTruthy();
  fireEvent.click(button("Close comments"));
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
  header.remove();
});
it("marks the cells of open comments, dates them, and says when some are left out", async () => {
  await seed();
  const done = await store.create("Settled", webId, anchor);
  await store.resolve(
    (await store.list()).find(({ root: r }) => r.url === done.url)?.root ?? done,
    true,
  );
  engine.markComments = vi.fn();
  const list = store.list.bind(store);
  vi.spyOn(store, "list").mockImplementation(async () => {
    const rows = await list();
    store.partial = true;
    return rows;
  });
  await mount();
  expect(engine.markComments).toHaveBeenLastCalledWith([root.url]);
  fireEvent.click(button("Comments (2 on this sheet)"));
  expect(screen.getAllByText("Just now")).toHaveLength(2);
  expect(screen.getByText(/more comments than can be shown/)).toBeTruthy();
});

/** Let the panel ask whether anything changed, and wait for its answer. */
async function glance(times = 1) {
  await act(() => vi.advanceTimersByTimeAsync(COMMENTS_GLANCE_MS * times));
}
it("shows other people's comments and replies within seconds, without a focus or a refresh", async () => {
  await seed();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await mount();
    fireEvent.click(button(/^Comments \(/));
    const list = vi.spyOn(store, "list");
    await glance(2);
    // Nothing changed: nothing is read again.
    expect(list).not.toHaveBeenCalled();
    fireEvent.click(button("Comment"));
    fireEvent.change(screen.getByLabelText("Comment on B3"), { target: { value: "My draft" } });
    const other = new CellCommentStore(container, pod.fetch);
    await other.reply(root, "From afar", "https://bob.example/#me");
    await glance();
    await waitFor(() => expect(screen.getByText("From afar")).toBeTruthy());
    // It didn't disturb what this person was doing.
    expect((screen.getByLabelText("Comment on B3") as HTMLTextAreaElement).value).toBe("My draft");
    expect(isDisabled(button("Send"))).toBe(false);
    await other.resolve(((await other.list())[0] as { root: CellComment }).root, true);
    await glance();
    await waitFor(() => expect(button("Reopen")).toBeTruthy());
  } finally {
    vi.useRealTimers();
  }
});
it("keeps the comments it has when a glance fails, and asks again", async () => {
  await seed();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await mount();
    fireEvent.click(button(/^Comments \(/));
    const changed = vi.spyOn(store, "changed").mockRejectedValueOnce(new Error("Offline"));
    await glance();
    expect(changed).toHaveBeenCalledOnce();
    expect(screen.queryByText("Offline")).toBeNull();
    changed.mockResolvedValueOnce(true);
    vi.spyOn(store, "list").mockRejectedValueOnce(new Error("Offline"));
    await glance();
    expect(screen.queryByText("Offline")).toBeNull();
    expect(isDisabled(button("Reply"))).toBe(false);
    // One question at a time, however slow the answer; and none with nobody there.
    let answer: (value: boolean) => void = () => {};
    changed.mockClear();
    changed.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await glance(3);
    expect(changed).toHaveBeenCalledOnce();
    await act(async () => answer(false));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await glance(3);
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
