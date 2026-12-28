// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { toast } from "@jeswr/suite-ui";
import { Editor, EditorContent, getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { DataFactory, Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import userEvent from "../../../packages/suite-ui/node_modules/@testing-library/user-event";
import { saveChat } from "../src/apps/chat/lib/model/io";
import { ChatNode, NS } from "../src/apps/chat/lib/model/rdf";
import { CommentDraftContext, Drafts } from "../src/apps/docs/components/comment-drafts";
import {
  type CommentActions,
  CommentComposer,
  CommentsSidebar,
  type MentionSearch,
} from "../src/apps/docs/components/comments-sidebar";
import { EditorMenubar } from "../src/apps/docs/components/editor-menubar";
import { CommentButton } from "../src/apps/docs/components/editor-toolbar";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocumentComments } from "../src/apps/docs/hooks/use-document-comments";
import * as anchors from "../src/apps/docs/lib/editor/comment-anchors";
import { commentKey, restoreCommentMarks } from "../src/apps/docs/lib/editor/comment-decorations";
import {
  type CommentAnchor,
  type CommentThread,
  DocumentCommentStore,
} from "../src/apps/docs/lib/model/comments";
import { ResourceDeleteError, ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import * as commentAccess from "../src/apps/docs/lib/sharing/comment-access";
import * as chips from "../src/components/chips";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { settleCopies } from "../src/lib/session/device-databases";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import type { Unsaved } from "../src/shell/lib/unsaved";
import * as unsavedNotice from "../src/shell/unsaved/use-left-unsaved";

const resource = "https://pod.example/docs/plan.ttl";
const webId = "https://pod.example/profile#me";
let runtime: DocumentPersistence;
let editor: Editor;
let anchor: CommentAnchor;
let root: CommentThread["root"];
let thread: CommentThread;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const menuItem = (name: string) => screen.getByRole("menuitem", { name });
const openMenu = (trigger: HTMLElement) => {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
};
function Harness({ target = editor }: { target?: Editor | null }) {
  const comments = useDocumentComments(runtime, target);
  return (
    <>
      <EditorContent editor={target} />
      <CommentButton label="Add comment" run={comments.add} reason={comments.reason} />
      {comments.controls}
      {comments.sidebar}
    </>
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.getClientRects = () => [] as unknown as DOMRectList;
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const doc = prosemirrorJSONToYDoc(getSchema(baseExtensions(fetch)), {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Before word after" }] }],
  });
  editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  editor.commands.setTextSelection({ from: 8, to: 12 });
  anchor = anchors.captureCommentAnchor(editor.state);
  const pod = createDemoPod({ root: "https://pod.example/", seed: [] });
  runtime = {
    doc,
    store: new DocsStore("https://pod.example/", webId, pod.fetch),
    stored: { url: resource },
    online: true,
    readOnly: true,
    session: {
      mode: "solid",
      webId,
      storageUrl: "https://pod.example/",
      displayName: "Alice",
      fetch: pod.fetch,
      publicFetch: vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
    },
  } as unknown as DocumentPersistence;
  root = {
    url: "https://pod.example/docs/plan/comments/one.ttl",
    etag: '"one"',
    text: "Discuss",
    creator: webId,
    created: "2026-11-10T10:00:00Z",
    kind: "root",
    target: resource,
    anchor,
    resolved: false,
  };
  thread = {
    root,
    replies: [
      {
        ...root,
        url: "reply",
        kind: "reply",
        text: "Another opinion",
        creator: "https://bob.example/#me",
        anchor: undefined,
        target: root.url,
      },
    ],
  };
});
const { watch, stopWatch } = vi.hoisted(() => ({ watch: vi.fn(), stopWatch: vi.fn() }));
vi.mock("../src/lib/session/watch-live", () => ({ watchLive: watch }));
beforeEach(() => {
  watch.mockReset().mockReturnValue(stopWatch);
});
afterEach(() => {
  cleanup();
  editor.destroy();
  runtime.doc.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("shows profile names for comment authors and replies, retaining the WebID as a description", async () => {
  const profile = new Store();
  new ChatNode(webId, profile, DataFactory).setText(`${NS.FOAF}name`, "Alice Profile");
  await saveChat(runtime.session.fetch, runtime.session.storageUrl, webId, profile, {
    ifNoneMatch: "*",
  });
  const mentioned = "https://pod.example/bob#me";
  const bob = new Store();
  new ChatNode(mentioned, bob, DataFactory).setText(`${NS.FOAF}name`, "Bob Profile");
  await saveChat(runtime.session.fetch, runtime.session.storageUrl, mentioned, bob, {
    ifNoneMatch: "*",
  });
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([
    {
      root: { ...root, mentions: [mentioned] },
      replies: [{ ...root, url: "reply", kind: "reply", mentions: [mentioned] }],
    },
  ]);
  render(<Harness />);
  fireEvent.click(button("Comments, 0 open"));
  await waitFor(() => expect(screen.getAllByText("Alice Profile")).toHaveLength(2));
  for (const author of screen.getAllByText("Alice Profile")) {
    expect(author.title).toBe(webId);
    expect(author.getAttribute("aria-description")).toBe(webId);
  }
  expect(screen.getByRole("article").getAttribute("aria-label")).toBe("Alice Profile: word");
  expect(screen.queryByText(webId, { exact: true })).toBeNull();
  const chips = await screen.findAllByText("@Bob Profile");
  expect(chips.map((chip) => chip.title)).toEqual([mentioned, mentioned]);
});
it("creates, highlights and persists a comment on a read-only document; replies, edits, resolves and reopens", async () => {
  const view = render(<Harness />);
  const before = runtime.doc.store.clients.size;
  fireEvent.click(button("Add comment"));
  expect(screen.getByRole("complementary", { name: "Comments" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Add comment" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "Discuss" },
  });
  fireEvent.click(button("Comment"));
  await screen.findByText("Discuss");
  expect(screen.queryByRole("textbox", { name: "Add comment" })).toBeNull();
  expect(editor.view.dom.querySelector(".docs-comment-anchor")?.textContent).toBe("word");
  expect(runtime.doc.store.clients.size).toBe(before);
  expect(button("Comments, 1 open")).toBeTruthy();
  fireEvent.click(button("Reply to thread"));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Agreed" } });
  fireEvent.keyDown(screen.getByLabelText("Reply"), { key: "Enter", metaKey: true });
  await screen.findByText("Agreed");
  openMenu(screen.getAllByRole("button", { name: "Comment options" })[1] as HTMLElement);
  fireEvent.click(menuItem("Edit"));
  await screen.findByRole("textbox", { name: "Edit comment" });
  fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "Updated reply" } });
  fireEvent.click(button("Save"));
  await screen.findByText("Updated reply");
  fireEvent.click(button("Resolve"));
  await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
  expect(button("Comments, 0 open")).toBeTruthy();
  expect(editor.view.dom.querySelector(".docs-comment-anchor")).toBeNull();
  expect(button("Open").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button("All"));
  expect(button("All").getAttribute("aria-pressed")).toBe("true");
  await screen.findByText("Resolved", { selector: "p" });
  openMenu(screen.getAllByRole("button", { name: "Comment options" })[0] as HTMLElement);
  fireEvent.click(menuItem("Reopen"));
  await waitFor(() => expect(screen.queryByText("Resolved", { selector: "p" })).toBeNull());
  fireEvent.click(button("Close comments"));
  fireEvent.click(button("Comments, 1 open"));
  await screen.findByText("Discuss");
  fireEvent.click(button("word"));
  expect(editor.state.selection.from).toBe(8);
  openMenu(screen.getAllByRole("button", { name: "Comment options" })[1] as HTMLElement);
  fireEvent.click(menuItem("Delete"));
  await waitFor(() => expect(screen.queryByText("Updated reply")).toBeNull());
  openMenu(button("Comment options"));
  fireEvent.click(menuItem("Delete"));
  await screen.findByText("No comments yet");
  view.unmount();
  render(<Harness />);
  fireEvent.click(button("Comments, 0 open"));
  await screen.findByText("No open comments");
});
it("activates from highlights, follows edits, labels orphan threads, and supports Escape and focus restoration", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 1 open")).toBeTruthy());
  await act(async () => commentKey.getState(editor.state)?.activate?.(root.url));
  const article = await screen.findByRole("article", { name: "pod.example: word" });
  expect(article).toBe(document.activeElement);
  fireEvent.keyDown(article, { key: "a" });
  fireEvent.keyDown(article, { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  button("Comments, 1 open").focus();
  fireEvent.click(button("Comments, 1 open"));
  fireEvent.click(button("Comments, 1 open"));
  expect(document.activeElement).toBe(button("Comments, 1 open"));
  fireEvent.click(button("Add comment"));
  // Ctrl+Enter sends, as elsewhere, but not an empty comment.
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Add comment" }), {
    key: "Enter",
    ctrlKey: true,
  });
  expect(screen.getByRole("textbox", { name: "Add comment" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Add comment" }), { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Add comment" })).toBeNull();
  fireEvent.click(button("Add comment"));
  fireEvent.keyDown(screen.getByRole("heading", { name: "Comments" }), { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Add comment" })).toBeNull();
  await act(async () => editor.commands.deleteRange({ from: 8, to: 12 }));
  expect(screen.getByRole("region", { name: "Unanchored" }).textContent).toContain("word");
  fireEvent.click(button("word"));
  openMenu(button("Comment options"));
  fireEvent.keyDown(menuItem("Edit"), { key: "Escape" });
  expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button("Comment options")));
  openMenu(button("Comment options"));
  fireEvent.click(menuItem("Edit"));
  await screen.findByRole("textbox", { name: "Edit comment" });
  fireEvent.click(button("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(button("Comment options")));
});
it("explains unsaved, offline and empty selection actions; reports permission and anchor failures", async () => {
  runtime.stored = undefined;
  const view = render(<Harness />);
  expect(button("Add comment").getAttribute("aria-disabled")).toBe("true");
  expect(
    document.getElementById(button("Add comment").getAttribute("aria-describedby") as string)
      ?.textContent,
  ).toContain("Save this document");
  fireEvent.click(button("Add comment"));
  expect(screen.queryByRole("complementary")).toBeNull();
  runtime.stored = { url: resource } as DocumentPersistence["stored"];
  runtime.online = false;
  view.rerender(<Harness />);
  expect(
    document.getElementById(button("Add comment").getAttribute("aria-describedby") as string)
      ?.textContent,
  ).toContain("Reconnect");
  runtime.online = true;
  view.rerender(<Harness />);
  await act(async () => editor.commands.setTextSelection(1));
  expect(button("Add comment").getAttribute("aria-disabled")).toBe("true");
  await act(async () => editor.commands.setTextSelection({ from: 8, to: 12 }));
  const create = vi
    .spyOn(DocumentCommentStore.prototype, "create")
    .mockRejectedValue(new ResourceWriteError(resource, 403));
  fireEvent.click(button("Add comment"));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "Discuss" },
  });
  fireEvent.click(button("Comment"));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "You don't have permission to comment on this document.",
  );
  expect(screen.getByRole("textbox", { name: "Add comment" })).toBeTruthy();
  create.mockRestore();
  fireEvent.click(button("Comment"));
  await screen.findByText("Discuss");
  expect(screen.getByRole("alert").textContent).toContain("Comment saved");
  expect(screen.queryByRole("textbox", { name: "Add comment" })).toBeNull();
  fireEvent.click(button("Add comment"));
  fireEvent.click(button("Cancel"));
  const binding = vi.spyOn(editor.state.doc, "textBetween").mockImplementationOnce(() => {
    throw new Error("anchor failed");
  });
  // The action checks the saved selection first; changing the capture after render exercises its failure boundary.
  fireEvent.click(button("Add comment"));
  binding.mockRestore();
  expect(screen.getByRole("alert").textContent).toBe("anchor failed");
});
// Someone may comment without being allowed to read the others' comments.
it("says that a comment was added when the list can't be read", async () => {
  runtime.readOnly = false;
  vi.spyOn(DocumentCommentStore.prototype, "list").mockRejectedValue(
    new ResourceWriteError(resource, 403),
  );
  vi.spyOn(DocumentCommentStore.prototype, "create").mockResolvedValue(root);
  vi.spyOn(commentAccess, "afterCommentPosted").mockResolvedValue(undefined);
  const said = vi.spyOn(toast, "success");
  render(<Harness />);
  await act(async () => editor.commands.setTextSelection({ from: 8, to: 12 }));
  fireEvent.click(button("Add comment"));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "Discuss" },
  });
  fireEvent.click(button("Comment"));
  await waitFor(() => expect(said).toHaveBeenCalledWith("Comment added"));
});
it("checks a posted reply against the document and ignores warnings after sign-out", async () => {
  let active = true;
  runtime.session.active = () => active;
  const pending = Promise.withResolvers<string>();
  const posted = vi.spyOn(commentAccess, "afterCommentPosted").mockReturnValue(pending.promise);
  const store = new DocumentCommentStore(
    "https://pod.example/docs/plan/comments/",
    resource,
    runtime.session.fetch,
  );
  const parent = await store.create("Discuss", webId, anchor);
  render(<Harness />);
  fireEvent.click(button("Comments, 0 open"));
  fireEvent.click(await screen.findByRole("button", { name: "Reply to thread" }));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Agreed" } });
  fireEvent.click(button("Reply"));
  await waitFor(() => expect(posted).toHaveBeenCalledOnce());
  expect(posted.mock.calls[0]?.[1]).toBe(resource);
  expect(posted.mock.calls[0]?.[2]).toMatchObject({ kind: "reply", target: parent.url });
  active = false;
  await act(async () => pending.resolve("Delivery failed"));
  await screen.findByText("Agreed");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("offers commenting on a read-only page only while the folder confirms posting access", async () => {
  const folder = "https://pod.example/docs/plan/comments/";
  const pod = createDemoPod({ root: "https://pod.example/", seed: [] });
  await pod.fetch(folder, { method: "PUT", body: "" });
  let rule = 'user="read append"';
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (rule === "refused") return new Response(null, { status: 403 });
    const answer = await pod.fetch(input, init);
    const headers = new Headers(answer.headers);
    if (rule) headers.set("wac-allow", rule);
    else headers.delete("wac-allow");
    return new Response(answer.body, { status: answer.status, headers });
  });
  Object.assign(runtime, { session: { ...runtime.session, fetch } });
  const hook = renderHook(() => useDocumentComments(runtime, editor));
  await waitFor(() => expect(hook.result.current.canPost).toBe(true));
  expect(hook.result.current.offerPost).toBe(true);
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([folder]);
  for (const [current, allowed] of [
    ['user="read"', false],
    ['user="read write"', true],
    ["", false],
    ['user="read append"', true],
    ["malformed", false],
    ['user="read append"', true],
    ["refused", false],
  ] as const) {
    rule = current;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(hook.result.current.canPost).toBe(allowed));
    // A readable folder on ACP may not advertise any modes. Only an
    // explicit user action can ask the server to accept their comment.
    expect(hook.result.current.offerPost).toBe(allowed || current === "");
  }
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("prevents new comments and quote updates on a legacy read-only document", async () => {
  runtime.stored = {
    url: `${runtime.store.legacyContainer}plan.ttl`,
  } as DocumentPersistence["stored"];
  runtime.state = "saved";
  runtime.lastSaved = 1;
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const refresh = vi.spyOn(DocumentCommentStore.prototype, "refreshAnchor");
  const view = render(<Harness />);
  await screen.findByRole("button", { name: "Comments, 1 open" });
  const add = button("Add comment");
  expect(add.getAttribute("aria-disabled")).toBe("true");
  expect(
    document.getElementById(add.getAttribute("aria-describedby") as string)?.textContent,
  ).toContain("This document is read-only.");
  act(() => {
    editor.commands.insertContentAt(10, "r");
  });
  runtime.lastSaved = 2;
  view.rerender(<Harness />);
  expect(refresh).not.toHaveBeenCalled();
});

// The other person's comment appeared only once the list was opened or the page got the focus.
it("shows others' comments as they are posted, with the list closed", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([]);
  const view = render(<Harness />);
  await waitFor(() => expect(list).toHaveBeenCalled());
  const [, folder, posted] = watch.mock.calls.at(-1) as [unknown, string, () => void];
  expect(folder).toMatch(/\/comments\/$/);
  list.mockResolvedValue([thread]);
  posted();
  await waitFor(() => expect(button("Comments, 1 open")).toBeTruthy());
  view.unmount();
  expect(stopWatch).toHaveBeenCalled();
});
// Each hint threw away the reading under way, so a list that took longer than the time between
// two hints was never shown.
it("shows comments that take longer to read than the time between two changes", async () => {
  const reads: PromiseWithResolvers<CommentThread[]>[] = [];
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([]);
  const view = render(<Harness />);
  await waitFor(() => expect(list).toHaveBeenCalled());
  list.mockReset().mockImplementation(() => {
    const read = Promise.withResolvers<CommentThread[]>();
    reads.push(read);
    return read.promise;
  });
  const posted = watch.mock.calls.at(-1)?.[2] as () => void;
  for (let hint = 0; hint < 5; hint++) posted();
  expect(reads).toHaveLength(1);
  await act(async () => reads[0]?.resolve([thread]));
  expect(button("Comments, 1 open")).toBeTruthy();
  // One more, for what came meanwhile.
  expect(reads).toHaveLength(2);
  // An answer that is older than what is shown never replaces it, nor does its failure.
  fireEvent.click(button("Comments, 1 open"));
  expect(reads).toHaveLength(3);
  await act(async () =>
    reads[2]?.resolve([thread, { root: { ...root, url: "two" }, replies: [] }]),
  );
  expect(button("Comments, 2 open")).toBeTruthy();
  await act(async () => reads[1]?.resolve([]));
  expect(button("Comments, 2 open")).toBeTruthy();
  posted();
  fireEvent.focus(window);
  expect(reads).toHaveLength(5);
  await act(async () => reads[4]?.resolve([thread]));
  await act(async () => reads[3]?.reject(new Error("late")));
  expect(button("Comments, 1 open")).toBeTruthy();
  expect(screen.queryByText("late")).toBeNull();
  // Nothing more is read once the document has closed.
  posted();
  posted();
  expect(reads).toHaveLength(6);
  view.unmount();
  reads[5]?.resolve([]);
  await new Promise((resolve) => setTimeout(resolve));
  expect(reads).toHaveLength(6);
});
it("refreshes on open, focus and visible polling, retains rows on failures, and ignores late results", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const interval = vi.spyOn(window, "setInterval");
  const view = render(<Harness />);
  await waitFor(() => expect(button("Comments, 1 open")).toBeTruthy());
  fireEvent.click(button("Comments, 1 open"));
  await screen.findByText("Discuss");
  const tick = interval.mock.calls.findLast(([, time]) => time === 30_000)?.[0] as () => void;
  const before = list.mock.calls.length;
  await act(async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    tick();
  });
  expect(list).toHaveBeenCalledTimes(before);
  await act(async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    tick();
  });
  expect(list).toHaveBeenCalledTimes(before + 1);
  list.mockRejectedValueOnce(new Error("network"));
  fireEvent.focus(window);
  await screen.findByRole("alert");
  expect(screen.getByText("Discuss")).toBeTruthy();
  let finish!: (rows: CommentThread[]) => void;
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.focus(window);
  view.unmount();
  await act(async () => finish([]));
  let fail!: (error: Error) => void;
  list.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const late = render(<Harness />);
  late.unmount();
  await act(async () => fail(new Error("late")));
});
it("renders without an editor and handles roots without anchors", async () => {
  const list = vi
    .spyOn(DocumentCommentStore.prototype, "list")
    .mockResolvedValue([{ root: { ...root, anchor: undefined }, replies: [] }, thread]);
  const view = render(<Harness target={null} />);
  fireEvent.click(button("Comments, 0 open"));
  expect(list).not.toHaveBeenCalled();
  view.rerender(<Harness />);
  await screen.findByRole("heading", { name: "Unanchored" });
  expect(screen.getAllByRole("article")).toHaveLength(2);
});
it("manages composer failure, submit, empty text, cancel and duplicate submissions", async () => {
  const cancel = vi.fn();
  const submit = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(false);
  const view = render(
    <CommentComposer
      label="Add comment"
      reason={undefined}
      quote="word"
      submit={submit}
      cancel={cancel}
    />,
  );
  fireEvent.submit(
    screen.getByRole("textbox", { name: "Add comment" }).closest("form") as HTMLElement,
  );
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: " Text " },
  });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Add comment" }), { key: "a" });
  fireEvent.click(button("Comment"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("Text"));
  expect(cancel).not.toHaveBeenCalled();
  view.rerender(
    <CommentComposer label="Add comment" reason="Reconnect" submit={submit} cancel={cancel} />,
  );
  fireEvent.submit(
    screen.getByRole("textbox", { name: "Add comment" }).closest("form") as HTMLElement,
  );
  expect(submit).toHaveBeenCalledTimes(1);
  let finish!: (result: boolean) => void;
  submit.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  view.rerender(
    <CommentComposer label="Add comment" reason={undefined} submit={submit} cancel={cancel} />,
  );
  fireEvent.click(button("Comment"));
  fireEvent.submit(
    screen.getByRole("textbox", { name: "Add comment" }).closest("form") as HTMLElement,
  );
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Add comment" }), { key: "Escape" });
  expect(cancel).not.toHaveBeenCalled();
  await act(async () => finish(true));
  expect(cancel).toHaveBeenCalledOnce();
  fireEvent.click(button("Cancel"));
  expect(cancel).toHaveBeenCalledTimes(2);
});
it("keeps a host’s active reply or edit until cancellation or a successful post", async () => {
  let active = false;
  const draft = {
    start: vi.fn(() => {
      if (active) return false;
      active = true;
      return true;
    }),
    end: vi.fn(() => {
      active = false;
    }),
  };
  const reply = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const actions: CommentActions = {
    draft,
    reply,
    edit: vi.fn(),
    delete: vi.fn(),
    resolve: vi.fn(),
    copyLink: vi.fn(),
  };
  render(
    <CommentsSidebar
      threads={[{ root, replies: [] }]}
      authorName={(creator) => creator}
      active={undefined}
      composer={undefined}
      reason={undefined}
      error={undefined}
      webId={webId}
      filter="all"
      setFilter={vi.fn()}
      select={vi.fn()}
      close={vi.fn()}
      cancel={vi.fn()}
      create={vi.fn()}
      actions={actions}
      orphan={() => false}
    />,
  );
  const edit = async () => {
    openMenu(button("Comment options"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    await waitFor(() => expect(draft.start).toHaveBeenLastCalledWith(root, "edit"));
  };
  fireEvent.click(button("Reply to thread"));
  expect(draft.start).toHaveBeenCalledWith(root, "reply");
  const field = screen.getByLabelText("Reply") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "On the way" } });
  await edit();
  expect(screen.queryByLabelText("Edit comment")).toBeNull();
  await act(async () => {
    fireEvent.click(button("Reply"));
  });
  expect(draft.end).not.toHaveBeenCalled();
  expect(field.value).toBe("On the way");
  await act(async () => {
    fireEvent.click(button("Reply"));
  });
  expect(draft.end).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText("Reply")).toBeNull();
  await edit();
  const editing = await screen.findByLabelText("Edit comment");
  fireEvent.change(editing, { target: { value: "Tomorrow" } });
  fireEvent.click(button("Reply to thread"));
  expect(draft.start).toHaveBeenLastCalledWith(root, "reply");
  expect(screen.queryByLabelText("Reply")).toBeNull();
  expect((editing as HTMLTextAreaElement).value).toBe("Tomorrow");
  fireEvent.click(button("Cancel"));
  expect(draft.end).toHaveBeenCalledTimes(2);
});
it("supports pure sidebar replies, resolved threads by another author and menu Escape", async () => {
  const actions: CommentActions = {
    reply: vi.fn().mockResolvedValue(true),
    edit: vi.fn().mockResolvedValue(true),
    delete: vi.fn().mockResolvedValue(true),
    resolve: vi.fn().mockResolvedValue(true),
    copyLink: vi.fn(),
  };
  const props = {
    threads: [{ root: { ...root, resolved: true, creator: "Bob" }, replies: [] }],
    authorName: (creator: string) => creator,
    active: undefined,
    composer: undefined,
    reason: undefined,
    error: undefined,
    webId,
    filter: "all" as const,
    setFilter: vi.fn(),
    select: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
    create: vi.fn(),
    actions,
    orphan: () => false,
  };
  render(<CommentsSidebar {...props} />);
  fireEvent.click(screen.getByText("Discuss"));
  expect(props.select).toHaveBeenCalledWith(props.threads[0]?.root);
  openMenu(button("Comment options"));
  fireEvent.keyDown(menuItem("Reopen"), { key: "a" });
  expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
  fireEvent.click(menuItem("Reopen"));
  await waitFor(() => expect(actions.resolve).toHaveBeenCalledWith(props.threads[0]?.root, false));
});
it("offers Insert Comment independently of edit access and describes unavailable selections", async () => {
  const addComment = vi.fn();
  const noop = () => {};
  const props = {
    editor,
    actions: [],
    mac: false,
    online: true,
    readOnly: true,
    draft: false,
    outline: false,
    setOutline: noop,
    zoom: 100,
    setZoom: noop,
    rename: noop,
    copy: noop,
    remove: noop,
    importFile: noop,
    print: noop,
    download: noop,
    help: noop,
    share: noop,
    shareDisabledReason: undefined,
    addComment,
  };
  const view = render(<EditorMenubar {...props} />);
  async function openInsert() {
    const insert = screen.getByRole("menuitem", { name: "Insert" });
    await act(async () => insert.focus());
    fireEvent.keyDown(insert, { key: "ArrowDown" });
    return screen.findByRole("menuitem", { name: /^Comment/ });
  }
  fireEvent.click(await openInsert());
  await waitFor(() => expect(addComment).toHaveBeenCalledOnce());
  view.rerender(<EditorMenubar {...props} commentReason="Select text" />);
  const item = await openInsert();
  expect(item.getAttribute("aria-disabled")).toBe("true");
  expect(
    document.getElementById(item.getAttribute("aria-describedby") as string)?.textContent,
  ).toBe("Select text");
});

it("guards stale controller callbacks, overlapping actions and teardown, and orders orphan anchors last", async () => {
  const list = vi
    .spyOn(DocumentCommentStore.prototype, "list")
    .mockImplementation(async (position) => {
      position?.(root);
      position?.({ ...root, anchor: undefined });
      return [
        thread,
        {
          root: {
            ...root,
            url: "lost",
            anchor: { ...anchor, start: "!", end: "!", exact: "lost" },
          },
          replies: [],
        },
      ];
    });
  const hook = renderHook(({ target }) => useDocumentComments(runtime, target), {
    initialProps: { target: editor as Editor | null },
  });
  await waitFor(() => expect(hook.result.current.controls.props.count).toBe(2));
  await act(async () => hook.result.current.controls.props.toggle());
  await act(async () => {
    expect(await hook.result.current.sidebar?.props.create("No composer")).toBe(true);
  });
  // The mounted composer may have captured callbacks just before connectivity or selection changes.
  const initial = hook.result.current;
  runtime.online = false;
  hook.rerender({ target: editor });
  await act(async () => hook.result.current.add());
  await act(async () =>
    expect(await hook.result.current.sidebar?.props.actions.reply(root, "offline")).toBe(false),
  );
  runtime.online = true;
  hook.rerender({ target: editor });
  let finish!: () => void;
  const reply = vi.spyOn(DocumentCommentStore.prototype, "reply").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(root);
      }),
  );
  let first!: Promise<boolean>;
  await act(async () => {
    first = hook.result.current.sidebar?.props.actions.reply(root, "one");
  });
  await act(async () =>
    expect(await hook.result.current.sidebar?.props.actions.reply(root, "two")).toBe(false),
  );
  await act(async () => {
    finish();
    await first;
  });
  expect(reply).toHaveBeenCalledOnce();
  await act(async () => editor.commands.setTextSelection(1));
  await act(async () => hook.result.current.add());
  hook.rerender({ target: null });
  await act(async () => initial.sidebar?.props.select({ ...root, anchor: undefined }));
  editor.destroy();
  hook.rerender({ target: editor });
  hook.unmount();
  expect(list).toHaveBeenCalled();
});

it("merges people with thread authors, excluding self and retaining authors when search fails", async () => {
  const bob = "https://bob.example/#me";
  const searchPeople = vi
    .fn<ReturnType<typeof chips.useChipSearch>>()
    .mockResolvedValueOnce([
      { kind: "person", iri: bob, label: "Bob" },
      { kind: "person", iri: webId, label: "Alice" },
      { kind: "doc", iri: resource, label: "Plan" },
      { kind: "person", iri: "https://carol.example/#me", label: "Carol" },
    ])
    .mockRejectedValueOnce(new Error("Contacts unavailable"));
  vi.spyOn(chips, "useChipSearch").mockReturnValue(searchPeople);
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const hook = renderHook(() => useDocumentComments(runtime, editor));
  await act(async () => hook.result.current.toggle());
  const search: MentionSearch = hook.result.current.sidebar?.props.search;
  const { signal } = new AbortController();
  expect(await search("", signal)).toEqual([
    { webId: bob, displayName: "Bob" },
    { webId: "https://carol.example/#me", displayName: "Carol" },
  ]);
  expect(await search("bob", signal)).toEqual([{ webId: bob, displayName: "bob.example" }]);
  expect(searchPeople).toHaveBeenLastCalledWith("bob", signal);
});

it("ignores stale mention searches and clears suggestions only for a current failure", async () => {
  const bob = { webId: "https://bob.example/#me", displayName: "Bob" };
  const first = Promise.withResolvers<(typeof bob)[]>();
  const second = Promise.withResolvers<(typeof bob)[]>();
  const search = vi
    .fn<MentionSearch>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValueOnce([bob])
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue([bob]);
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <CommentComposer
      label="Reply"
      reason={undefined}
      submit={submit}
      cancel={vi.fn()}
      search={search}
    />,
  );
  const reply = screen.getByLabelText("Reply");
  fireEvent.change(reply, { target: { value: "Review" } });
  fireEvent.click(button("@ Mention"));
  const picker = screen.getByRole("combobox", { name: "Mention people" });
  const query = (value: string) => fireEvent.change(picker, { target: { value } });
  query("b");
  query("bo");
  await screen.findByRole("option", { name: /Bob/ });
  await act(async () => first.resolve([]));
  expect(screen.getByRole("option", { name: /Bob/ })).toBeTruthy();
  await act(async () => second.reject(new Error("Late failure")));
  expect(screen.getByRole("option", { name: /Bob/ })).toBeTruthy();
  query("bob");
  await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  query("b");
  fireEvent.click(await screen.findByRole("option", { name: /Bob/ }));
  fireEvent.click(button("Reply"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("Review", [bob.webId]));
});

it("opens PeoplePicker on @ and submits the selected WebID exactly once", async () => {
  const submit = vi.fn().mockResolvedValue(true);
  const bob = "https://bob.example/#me";
  render(
    <CommentComposer
      label="Add comment"
      reason={undefined}
      submit={submit}
      cancel={() => {}}
      search={async () => [{ webId: bob, displayName: "Bob" }]}
    />,
  );
  const composer = screen.getByRole("textbox", { name: "Add comment" }) as HTMLTextAreaElement;
  fireEvent.change(composer, { target: { value: "Please review @" } });
  expect(document.activeElement).toBe(composer);
  expect(composer.value).toBe("Please review @");
  expect(screen.getByText(/Mention picker opened/).getAttribute("aria-live")).toBe("polite");
  expect(screen.getByText(/sends the document address/).textContent).toContain("do not grant");
  const picker = screen.getByRole("combobox", { name: "Mention people" });
  await userEvent.setup().tab();
  expect(document.activeElement).toBe(picker);
  fireEvent.change(picker, { target: { value: "Bob" } });
  fireEvent.click(await screen.findByRole("option"));
  expect(document.activeElement).toBe(composer);
  expect(screen.queryByText(/Mention picker opened/)).toBeNull();
  fireEvent.click(button("Comment"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("Please review", [bob]));
  expect(submit).toHaveBeenCalledOnce();
});

it("leaves a literal @ in the comment if no person is selected", async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <CommentComposer
      label="Reply"
      reason={undefined}
      submit={submit}
      cancel={() => {}}
      search={async () => []}
    />,
  );
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Meet @" } });
  fireEvent.click(button("Reply"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("Meet @"));
});

it("moves focus into the picker when opened with the mention button", async () => {
  render(
    <CommentComposer
      label="Reply"
      reason={undefined}
      submit={vi.fn()}
      cancel={() => {}}
      search={async () => []}
    />,
  );
  await userEvent.setup().click(button("@ Mention"));
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Mention people" }));
});

it("decorates existing exact and fuzzy quotes without writing marks or refreshing a guessed selector", async () => {
  runtime.readOnly = false;
  runtime.state = "saved";
  runtime.lastSaved = 1;
  const fuzzy = { ...anchor, start: "!", end: "!", exact: "word aftex", suffix: "" };
  const guessed = { ...root, url: "guessed", anchor: fuzzy };
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([
    thread,
    { root: guessed, replies: [] },
  ]);
  const refresh = vi.spyOn(DocumentCommentStore.prototype, "refreshAnchor");
  const update = vi.fn();
  runtime.doc.on("update", update);
  const view = render(<Harness />);
  await waitFor(() => expect(commentKey.getState(editor.state)?.comments).toHaveLength(2));
  expect(editor.view.dom.querySelector('[data-comment-id="guessed"]')).toBeTruthy();
  runtime.lastSaved = 2;
  view.rerender(<Harness />);
  expect(refresh).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

async function editQuotedText() {
  runtime.readOnly = false;
  runtime.state = "saved";
  runtime.lastSaved = 1;
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const view = render(<Harness />);
  await act(async () => fireEvent.click(button("Comments, 0 open")));
  await screen.findByText("Discuss");
  act(() => {
    editor.commands.insertContentAt(10, "r");
  });
  expect(editor.getText()).toBe("Before worrd after");
  list.mockClear();
  return {
    list,
    save() {
      runtime.lastSaved++;
      view.rerender(<Harness />);
    },
  };
}

it("skips unmappable quotes and stops writing if the session ends before the next save", async () => {
  const { save } = await editQuotedText();
  const update = vi.spyOn(DocumentCommentStore.prototype, "refreshAnchor");
  const capture = vi.spyOn(anchors, "captureCommentAnchor").mockImplementationOnce(() => {
    throw new Error("Binding replaced");
  });
  save();
  expect(capture).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  runtime.session.active = () => false;
  save();
  expect(capture).toHaveBeenCalledTimes(2);
  expect(update).not.toHaveBeenCalled();
  expect(screen.getByText("Discuss")).toBeTruthy();
});

it.each([
  "current",
  "superseded",
])("handles a failed quote update for a %s comment list", async (state) => {
  const { list, save } = await editQuotedText();
  const pending = Promise.withResolvers<void>();
  const update = vi
    .spyOn(DocumentCommentStore.prototype, "refreshAnchor")
    .mockReturnValue(pending.promise);
  save();
  expect(update).toHaveBeenCalledWith(root, expect.objectContaining({ exact: "worrd" }), webId);
  list.mockResolvedValue([{ root: { ...root, text: "New version" }, replies: [] }]);
  if (state === "superseded") {
    fireEvent.focus(window);
    await screen.findByText("New version");
  }
  await act(async () => pending.reject(new Error("Comment changed")));
  expect(list).toHaveBeenCalledOnce();
  expect(screen.getByText("New version")).toBeTruthy();
  if (state === "current")
    expect(screen.getByRole("alert").textContent).toBe(
      "Document saved. A comment quote could not be updated.",
    );
  else expect(screen.queryByRole("alert")).toBeNull();
});

it("marks new overlapping annotations in Yjs and conditionally refreshes edited quotes after a snapshot", async () => {
  runtime.readOnly = false;
  runtime.state = "saved";
  runtime.lastSaved = 1;
  const store = new DocumentCommentStore(
    "https://pod.example/docs/plan/comments/",
    resource,
    runtime.session.fetch,
  );
  const other = await store.create("Second", "https://bob.example/#me", anchor);
  restoreCommentMarks(editor, [other]);
  const view = render(<Harness />);
  fireEvent.click(button("Add comment"));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "First" },
  });
  fireEvent.click(button("Comment"));
  await screen.findByText("First");
  const own = (await store.list()).find(({ root }) => root.creator === webId)?.root;
  if (!own) throw new Error("Expected the new comment to be stored");
  const mark = (id: string) => ({ type: "comment", attrs: { id } });
  await waitFor(() =>
    expect(yDocToProsemirrorJSON(runtime.doc)).toMatchObject({
      content: [
        {
          content: expect.arrayContaining([
            expect.objectContaining({
              text: "word",
              marks: expect.arrayContaining([mark(own.url), mark(other.url)]),
            }),
          ]),
        },
      ],
    }),
  );
  act(() => {
    editor.commands.insertContentAt(10, "r");
  });
  expect(editor.getText()).toBe("Before worrd after");
  expect((await store.list()).map(({ root }) => root.anchor?.exact)).toEqual(["word", "word"]);
  runtime.lastSaved = 2;
  view.rerender(<Harness />);
  await waitFor(async () => {
    const threads = await store.list();
    expect(threads.find(({ root }) => root.url === own.url)?.root.anchor?.exact).toBe("worrd");
    expect(threads.find(({ root }) => root.url === other.url)?.root.anchor?.exact).toBe("word");
  });
  await expect(store.refreshAnchor(own, anchor, webId)).rejects.toThrow(/changed/);
  await expect(store.refreshAnchor(other, anchor, webId)).rejects.toThrow(/your own/);
  view.unmount();
  render(<Harness />);
  await waitFor(() =>
    expect(editor.view.dom.querySelector(".docs-comment-anchor")?.textContent).toBe("worrd"),
  );
  fireEvent.click(button("Comments, 2 open"));
  const article = screen.getByText("First").closest("article") as HTMLElement;
  openMenu(within(article).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Delete"));
  await screen.findByRole("button", { name: "Comments, 1 open" });
  expect(anchors.markedRange(editor.state.doc, own.url)).toBeUndefined();
  expect(anchors.markedRange(editor.state.doc, other.url)).toEqual({ from: 8, to: 13 });
});

it("does not truncate an annotation across a block that disallows comment marks", () => {
  editor.commands.setContent({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "First" }] },
      { type: "codeBlock", content: [{ type: "text", text: "Second" }] },
    ],
  });
  editor.commands.setTextSelection({ from: 1, to: 14 });
  const spanning = anchors.captureCommentAnchor(editor.state);
  expect(spanning.exact).toBe("First\nSecond");
  const previous = editor.getJSON();
  restoreCommentMarks(editor, [{ ...root, anchor: spanning }]);
  expect(editor.getJSON()).toEqual(previous);
});

it("puts the threads back in the order of the text once typing pauses", async () => {
  const at = (from: number, to: number, url: string, text: string): CommentThread => {
    editor.commands.setTextSelection({ from, to });
    return {
      root: { ...root, url, text, anchor: anchors.captureCommentAnchor(editor.state) },
      replies: [],
    };
  };
  const first = at(1, 7, "https://pod.example/docs/plan/comments/a.ttl", "About Before");
  const last = at(13, 18, "https://pod.example/docs/plan/comments/b.ttl", "About after");
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([last, first]);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 2 open" }));
  const order = () =>
    screen.getAllByRole("article").map((article) => article.textContent?.match(/About \w+/)?.[0]);
  expect(order()).toEqual(["About Before", "About after"]);
  act(() => {
    editor.commands.insertContentAt(1, "Now ");
    editor.commands.insertContentAt(1, "And ");
  });
  await waitFor(() =>
    expect(
      [...editor.view.dom.querySelectorAll(".docs-comment-anchor")].map((e) => e.textContent),
    ).toEqual(["Before", "after"]),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 260)));
  expect(order()).toEqual(["About Before", "About after"]);
});

it("distinguishes readers and commenters from the current folder response", async () => {
  const rights = { value: 'user="read append"' };
  const get = vi.spyOn(runtime.session, "fetch").mockImplementation(
    async () =>
      new Response("", {
        headers: {
          "content-type": "text/turtle",
          ...(rights.value ? { "WAC-Allow": rights.value } : {}),
        },
      }),
  );
  const hook = renderHook(() => useDocumentComments(runtime, editor));
  await waitFor(() => expect(hook.result.current.canPost).toBe(true));
  expect(hook.result.current.reason).toBeUndefined();
  expect(get).toHaveBeenCalledOnce();
  rights.value = 'user="read"';
  fireEvent.focus(window);
  await waitFor(() => expect(hook.result.current.canPost).toBe(false));
  expect(hook.result.current.reason).toContain("Ask the owner");
  rights.value = 'user="read write"';
  fireEvent.focus(window);
  await waitFor(() => expect(hook.result.current.canPost).toBe(true));
  rights.value = "";
  fireEvent.focus(window);
  // A server that says nothing: offer it, and let the server decide.
  await waitFor(() => expect(hook.result.current.canPost).toBe(false));
  expect(hook.result.current.offerPost).toBe(true);
  expect(hook.result.current.reason).toBeUndefined();
});

it("keeps an edit based on the version the writer actually opened", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const edit = vi
    .spyOn(DocumentCommentStore.prototype, "edit")
    .mockRejectedValue(new ResourceWriteError(root.url, 412));
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  await act(async () =>
    openMenu(screen.getAllByRole("button", { name: "Comment options" })[0] as HTMLElement),
  );
  fireEvent.click(menuItem("Edit"));
  const field = await screen.findByRole("textbox", { name: "Edit comment" });
  fireEvent.change(field, { target: { value: "My words" } });
  const newer = { ...root, text: "Later words", etag: '"two"' };
  list.mockResolvedValue([{ root: newer, replies: [] }]);
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByText("Another opinion")).toBeNull());
  fireEvent.click(button("Save"));
  await waitFor(() => expect(edit).toHaveBeenCalledWith(root, "My words", webId));
  expect((field as HTMLTextAreaElement).value).toBe("My words");
  expect(screen.getByText("Later words")).toBeTruthy();
  fireEvent.click(button("Cancel"));
  expect(screen.getByText("Later words")).toBeTruthy();
});
it("keeps a reply with its conversation as other people resolve it", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "These words stay" } });
  list.mockResolvedValue([{ ...thread, root: { ...root, resolved: true } }]);
  fireEvent.focus(window);
  await screen.findByRole("button", { name: "Comments, 0 open" });
  expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe("These words stay");
  fireEvent.click(button("Cancel"));
  await screen.findByText("No open comments");
});

it("uses a refreshed version only after the writer checks it", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const edit = vi.spyOn(DocumentCommentStore.prototype, "edit").mockResolvedValue(undefined);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  await act(async () =>
    openMenu(screen.getAllByRole("button", { name: "Comment options" })[0] as HTMLElement),
  );
  fireEvent.click(menuItem("Edit"));
  const field = await screen.findByRole("textbox", { name: "Edit comment" });
  fireEvent.change(field, { target: { value: "My words" } });
  const newer = { ...root, text: "Later words", etag: '"two"' };
  list.mockResolvedValue([{ root: newer, replies: [] }]);
  fireEvent.focus(window);
  await screen.findByText("Later words");
  fireEvent.click(button("I have checked this version"));
  expect((field as HTMLTextAreaElement).value).toBe("My words");
  fireEvent.click(button("Save"));
  await waitFor(() => expect(edit).toHaveBeenCalledWith(newer, "My words", webId));
});

it("keeps a pending reply when the comments panel closes, until it is posted or cancelled", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const view = render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "For later" } });
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.click(button("Close comments"));
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.click(button("Comments, 1 open"));
  expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe("For later");
  fireEvent.click(button("Cancel"));
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.click(button("Reply to thread"));
  expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe("");
  view.unmount();
  expect(leavingNeedsWarning()).toBe(false);
});
it("leaves the words to copy when a conversation is no longer available", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "My reply" } });
  list.mockResolvedValue([]);
  fireEvent.focus(window);
  const input = await screen.findByRole("textbox", { name: "Unsent reply" });
  expect(input.hasAttribute("readonly")).toBe(true);
  expect((input as HTMLTextAreaElement).value).toBe("My reply");
  expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
  fireEvent.click(button("Discard reply"));
  expect(leavingNeedsWarning()).toBe(false);
  expect(screen.queryByRole("textbox", { name: "Unsent reply" })).toBeNull();
});
it("keeps the selected quote when returning to an unsent comment", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([]);
  const create = vi.spyOn(DocumentCommentStore.prototype, "create").mockResolvedValue(root);
  vi.spyOn(commentAccess, "afterCommentPosted").mockResolvedValue(undefined);
  render(<Harness />);
  fireEvent.click(button("Add comment"));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "Still here" },
  });
  fireEvent.click(button("Close comments"));
  await act(async () => editor.commands.setTextSelection({ from: 1, to: 6 }));
  fireEvent.click(button("Add comment"));
  expect((screen.getByRole("textbox", { name: "Add comment" }) as HTMLTextAreaElement).value).toBe(
    "Still here",
  );
  expect(screen.getByText("word")).toBeTruthy();
  fireEvent.click(button("Comment"));
  await waitFor(() => expect(leavingNeedsWarning()).toBe(false));
  expect(create).toHaveBeenCalledWith("Still here", webId, anchor, undefined, undefined);
});

it("waits for the same post after reopening a reply", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  const posting = Promise.withResolvers<typeof root>();
  const send = vi.spyOn(DocumentCommentStore.prototype, "reply").mockReturnValue(posting.promise);
  vi.spyOn(commentAccess, "afterCommentPosted").mockResolvedValue(undefined);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "One reply" } });
  fireEvent.click(button("Reply"));
  fireEvent.click(button("Close comments"));
  fireEvent.click(button("Comments, 1 open"));
  const field = screen.getByLabelText("Reply");
  expect(field.hasAttribute("disabled")).toBe(true);
  fireEvent.submit(field.closest("form") as HTMLElement);
  expect(send).toHaveBeenCalledOnce();
  await act(async () => posting.resolve(root));
  await waitFor(() => expect(screen.queryByLabelText("Reply")).toBeNull());
  expect(leavingNeedsWarning()).toBe(false);
});
it("restores a draft edit with its earlier version until the writer decides", async () => {
  const list = vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  await act(async () =>
    openMenu(screen.getAllByRole("button", { name: "Comment options" })[0] as HTMLElement),
  );
  fireEvent.click(menuItem("Edit"));
  const field = await screen.findByRole("textbox", { name: "Edit comment" });
  fireEvent.change(field, { target: { value: "Still in progress" } });
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  list.mockResolvedValue([{ ...thread, root: { ...root, text: "Updated", etag: '"new"' } }]);
  fireEvent.click(button("Comments, 1 open"));
  await screen.findByText("Updated");
  expect((screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement).value).toBe(
    "Still in progress",
  );
  fireEvent.click(button("Cancel"));
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps a comment and its original quote when Escape closes the panel from a filter", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([]);
  render(<Harness />);
  fireEvent.click(button("Add comment"));
  fireEvent.change(screen.getByRole("textbox", { name: "Add comment" }), {
    target: { value: "Keep this thought" },
  });
  fireEvent.keyDown(button("All"), { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(leavingNeedsWarning()).toBe(true);
  await act(async () => editor.commands.setTextSelection({ from: 1, to: 6 }));
  fireEvent.click(button("Comments, 0 open"));
  expect(screen.getByText("word")).toBeTruthy();
  expect((screen.getByRole("textbox", { name: "Add comment" }) as HTMLTextAreaElement).value).toBe(
    "Keep this thought",
  );
  fireEvent.click(button("Cancel"));
  expect(leavingNeedsWarning()).toBe(false);
});

function localReplies() {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  Object.assign(runtime.stored as object, { data: { instanceId: "one" } });
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([thread]);
  return async () => (await settleCopies([runtime.session], { remove: true })).queued;
}

it("keeps unsent words on this device across sign-out and asks the writer to review them", async () => {
  const queued = localReplies();
  const send = vi.spyOn(DocumentCommentStore.prototype, "reply");
  const first = render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  const reply = screen.getByRole("textbox", { name: "Reply" });
  fireEvent.change(reply, { target: { value: "Early words" } });
  fireEvent.change(reply, { target: { value: "Words I want to keep" } });
  await closeOpenCopies(webId);
  first.unmount();
  expect(await queued()).toBe(1);
  const view = render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  const recovered = await screen.findByRole("textbox", { name: "Saved reply" });
  expect((recovered as HTMLTextAreaElement).value).toBe("Words I want to keep");
  expect(recovered.hasAttribute("readonly")).toBe(true);
  expect(send).not.toHaveBeenCalled();
  button("Discard draft").focus();
  fireEvent.click(button("Discard draft"));
  expect(document.activeElement).toBe(button("Keep draft"));
  fireEvent.click(button("Keep draft"));
  expect(document.activeElement).toBe(button("Discard draft"));
  expect(await queued()).toBe(1);
  fireEvent.click(button("Discard draft"));
  fireEvent.click(button("Discard permanently"));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Saved reply" })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Comments" }));
  expect(await queued()).toBe(0);
  view.unmount();
});

it("removes only this editor's saved words after it posts a reply", async () => {
  const queued = localReplies();
  const send = vi.spyOn(DocumentCommentStore.prototype, "reply").mockResolvedValue(root);
  vi.spyOn(commentAccess, "afterCommentPosted").mockResolvedValue(undefined);
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  fireEvent.click(button("Reply to thread"));
  fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Ready to share" } });
  await waitFor(async () => expect(await queued()).toBe(1));
  fireEvent.click(button("Reply"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  await waitFor(async () => expect(await queued()).toBe(0));
});

it("shows the people already mentioned when a writer reopens a draft", async () => {
  const drafts = new Drafts(vi.fn());
  drafts.keep({ kind: "new" }, { text: "Please check", mentions: [{ webId }] });
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <CommentDraftContext.Provider value={{ drafts, close: vi.fn() }}>
      <CommentComposer
        label="Add comment"
        reason={undefined}
        submit={submit}
        cancel={vi.fn()}
        search={async () => []}
      />
    </CommentDraftContext.Provider>,
  );
  expect(screen.getByRole("combobox", { name: "Mention people" })).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(button("Comment"));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("Please check", [webId]));
  expect(drafts.items.size).toBe(0);
});

it.each([
  "removed",
  "gone",
])("keeps a comment deletion available for retry until it is confirmed as %s", async (result) => {
  const lost = vi.fn<(item: Unsaved) => void>();
  vi.spyOn(unsavedNotice, "useLeftUnsaved").mockReturnValue(lost);
  vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([{ root, replies: [] }]);
  const remove = vi
    .spyOn(DocumentCommentStore.prototype, "delete")
    .mockRejectedValueOnce(new Error("Connection closed"))
    .mockRejectedValueOnce(new ResourceDeleteError(root.url, 503));
  if (result === "gone") remove.mockRejectedValueOnce(new ResourceDeleteError(root.url, 410));
  else remove.mockResolvedValueOnce("removed");
  const view = render(<Harness />);
  await act(async () => {
    editor.commands.setTextSelection(1);
    editor.commands.setTextSelection(2);
  });
  fireEvent.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
  openMenu(button("Comment options"));
  fireEvent.click(menuItem("Delete"));
  await waitFor(() => expect(lost).toHaveBeenCalledOnce());
  expect(screen.getByText("Discuss")).toBeTruthy();
  view.unmount();
  const next = await lost.mock.calls[0]?.[0].retry?.();
  expect(next?.act).toBe("delete");
  expect(await next?.retry?.()).toBeUndefined();
  expect(remove).toHaveBeenCalledTimes(3);
  for (const [comment, author] of remove.mock.calls) {
    expect(comment).toBe(root);
    expect(author).toBe(webId);
  }
});

it("holds mentions with their words until the post finishes", async () => {
  const request = Promise.withResolvers<boolean>();
  const user = userEvent.setup();
  render(
    <CommentComposer
      label="Add comment"
      reason={undefined}
      submit={() => request.promise}
      cancel={vi.fn()}
      search={async () => []}
    />,
  );
  const composer = screen.getByRole("textbox", { name: "Add comment" });
  fireEvent.change(composer, { target: { value: "One more thought @" } });
  const picker = screen.getByRole("combobox", { name: "Mention people" }) as HTMLInputElement;
  await user.click(button("Comment"));
  expect(composer.matches(":disabled")).toBe(true);
  expect(picker.matches(":disabled")).toBe(true);
  await user.type(picker, "later");
  await act(async () => request.resolve(false));
  expect(picker.value).toBe("");
  expect(picker.matches(":disabled")).toBe(false);
});
