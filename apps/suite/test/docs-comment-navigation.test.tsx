// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { toast } from "@jeswr/suite-ui";
import { Editor, EditorContent, getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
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
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocumentComments } from "../src/apps/docs/hooks/use-document-comments";
import { captureCommentAnchor } from "../src/apps/docs/lib/editor/comment-anchors";
import {
  adjacentComment,
  commentFromHash,
  commentId,
  commentLink,
  commentNavigationKey,
  filterThreads,
} from "../src/apps/docs/lib/editor/comment-navigation";
import { shortcuts } from "../src/apps/docs/lib/editor/logic";
import { type CommentThread, DocumentCommentStore } from "../src/apps/docs/lib/model/comments";

const resource = "https://pod.example/docs/plan.ttl";
const comments = "https://pod.example/docs/plan/comments/";
const webId = "https://pod.example/profile#me";
let runtime: DocumentPersistence;
let editor: Editor;
let threads: CommentThread[];
let api: ReturnType<typeof useDocumentComments>;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const menuItem = (name: string) => screen.getByRole("menuitem", { name });
const openMenu = (trigger: HTMLElement) => {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
};
function Harness() {
  api = useDocumentComments(runtime, editor);
  return (
    <>
      <EditorContent editor={editor} />
      {api.controls}
      {api.sidebar}
    </>
  );
}
function thread(id: string, from: number, to: number, extra: Partial<CommentThread["root"]> = {}) {
  editor.commands.setTextSelection({ from, to });
  return {
    root: {
      url: `${comments}${id}.ttl`,
      etag: `"${id}"`,
      text: `About ${id}`,
      creator: "https://bob.example/#me",
      created: "2026-11-10T10:00:00Z",
      kind: "root" as const,
      target: resource,
      anchor: captureCommentAnchor(editor.state),
      resolved: false,
      ...extra,
    },
    replies: [],
  };
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.getClientRects = () => [] as unknown as DOMRectList;
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () =>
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
    content: [{ type: "paragraph", content: [{ type: "text", text: "alpha beta gamma delta" }] }],
  });
  editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  runtime = {
    doc,
    stored: { url: resource },
    online: true,
    readOnly: false,
    session: {
      mode: "solid",
      webId,
      storageUrl: "https://pod.example/",
      displayName: "Alice",
      fetch: vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
      publicFetch: vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
      subscribe: () => () => {},
    },
  } as unknown as DocumentPersistence;
  threads = [
    thread("gamma", 12, 17),
    thread("alpha", 1, 6),
    thread("beta", 7, 11, { resolved: true }),
    thread("lost", 18, 23, {
      anchor: { exact: "zzzz qqqq xxxx", prefix: "", suffix: "", start: "!", end: "!" },
    }),
  ];
  vi.spyOn(DocumentCommentStore.prototype, "list").mockImplementation(async () => threads);
  window.history.replaceState(null, "", "/docs/d/ref");
});
afterEach(() => {
  cleanup();
  editor.destroy();
  runtime.doc.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const articles = () => screen.getAllByRole("article").map((item) => item.dataset.thread);

it("filters threads with Open, Resolved and All chips and groups unanchored threads last", async () => {
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  fireEvent.click(button("Comments, 3 open"));
  const group = screen.getByRole("group", { name: "Filter comments" });
  expect(
    within(group)
      .getAllByRole("button")
      .map((chip) => chip.textContent),
  ).toEqual(["Open", "Resolved", "All"]);
  expect(articles()).toEqual([
    `${comments}alpha.ttl`,
    `${comments}gamma.ttl`,
    `${comments}lost.ttl`,
  ]);
  const unanchored = screen.getByRole("region", { name: "Unanchored" });
  expect(within(unanchored).getAllByRole("article")).toHaveLength(1);
  expect(unanchored.textContent).toContain("zzzz qqqq xxxx");
  expect(editor.view.dom.querySelectorAll(".docs-comment-anchor")).toHaveLength(2);
  fireEvent.click(button("Resolved"));
  expect(articles()).toEqual([`${comments}beta.ttl`]);
  expect(screen.queryByRole("region", { name: "Unanchored" })).toBeNull();
  expect(editor.view.dom.querySelectorAll(".docs-comment-anchor")).toHaveLength(1);
  fireEvent.click(button("All"));
  expect(articles()).toHaveLength(4);
  const resolvedOnly = threads.filter(({ root }) => root.resolved);
  threads = threads.filter(({ root }) => !root.resolved);
  await act(async () => window.dispatchEvent(new Event("focus")));
  fireEvent.click(button("Resolved"));
  await screen.findByText("No resolved comments");
  // Only resolved threads under the default Open filter: not "No comments yet" (L3).
  threads = resolvedOnly;
  await act(async () => window.dispatchEvent(new Event("focus")));
  fireEvent.click(button("Open"));
  await screen.findByText("No open comments");
  expect(screen.queryByText("No comments yet")).toBeNull();
  threads = [];
  await act(async () => window.dispatchEvent(new Event("focus")));
  fireEvent.click(button("All"));
  await screen.findByText("No comments yet");
});

it("opens the thread named by #comment=<uuid>, widening the filter when it is hidden", async () => {
  window.history.replaceState(null, "", "/docs/d/ref#comment=beta");
  render(<Harness />);
  const article = await screen.findByRole("article", { name: /beta/ });
  await waitFor(() => expect(article).toBe(document.activeElement));
  expect(button("All").getAttribute("aria-pressed")).toBe("true");
  expect(editor.state.selection.from).toBe(7);
  expect(article.className).toContain("docs-comment-thread-active");
  // Later navigations are followed; a visible thread keeps the chosen filter.
  fireEvent.click(button("Open"));
  window.history.replaceState(null, "", "/docs/d/ref#comment=alpha");
  await act(async () => window.dispatchEvent(new Event("hashchange")));
  await waitFor(() =>
    expect(screen.getByRole("article", { name: /alpha/ })).toBe(document.activeElement),
  );
  expect(button("Open").getAttribute("aria-pressed")).toBe("true");
  // Unknown ids wait without effect; an unanchored thread still opens.
  window.history.replaceState(null, "", "/docs/d/ref#comment=missing");
  await act(async () => window.dispatchEvent(new Event("hashchange")));
  window.history.replaceState(null, "", "/docs/d/ref#comment=lost");
  await act(async () => window.dispatchEvent(new Event("hashchange")));
  await waitFor(() =>
    expect(screen.getByRole("article", { name: /zzzz/ })).toBe(document.activeElement),
  );
  window.history.replaceState(null, "", "/docs/d/ref#other");
  await act(async () => window.dispatchEvent(new Event("hashchange")));
});

it("steps to the next and previous anchored comment without leaving the document", async () => {
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
  let moved = false;
  await act(async () => {
    moved = api.step(1);
  });
  expect(moved).toBe(true);
  expect(editor.state.selection.from).toBe(1);
  const first = screen.getByRole("article", { name: /alpha/ });
  expect(first.className).toContain("docs-comment-thread-active");
  expect(document.activeElement).not.toBe(first);
  expect(scroll).toHaveBeenCalled();
  await act(async () => void api.step(1));
  expect(editor.state.selection.from).toBe(12);
  await act(async () => void api.step(1));
  expect(editor.state.selection.from).toBe(1);
  await act(async () => void api.step(-1));
  expect(editor.state.selection.from).toBe(12);
  threads = [];
  await act(async () => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(button("Comments, 0 open")).toBeTruthy());
  await act(async () => {
    moved = api.step(1);
  });
  expect(moved).toBe(false);
});

// Resolve and Delete used to drop the keyboard to the top of the page without a word.
it("moves to the next comment, or the heading, when one is resolved or deleted, and says so", async () => {
  const own = threads.map((item) => ({ ...item, root: { ...item.root, creator: webId } }));
  threads = own;
  vi.spyOn(DocumentCommentStore.prototype, "setResolved").mockImplementation(async (root) => {
    threads = threads.map((item) =>
      item.root.url === root.url ? { ...item, root: { ...item.root, resolved: true } } : item,
    );
    return root;
  });
  vi.spyOn(DocumentCommentStore.prototype, "delete").mockImplementation(async (gone) => {
    threads = threads.filter(({ root }) => root.url !== gone.url);
    return "removed";
  });
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  await act(async () => api.toggle());
  const news = () => screen.getByRole("status").textContent;
  const article = (name: RegExp) => screen.getByRole("article", { name });
  const press = async (control: HTMLElement) => {
    control.focus();
    await act(async () => fireEvent.click(control));
  };
  await press(within(article(/alpha/)).getByRole("button", { name: "Resolve" }));
  await waitFor(() => expect(document.activeElement).toBe(article(/gamma/)));
  expect(news()).toBe("Comment resolved");
  openMenu(within(article(/gamma/)).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Delete"));
  await waitFor(() => expect(document.activeElement).toBe(article(/zzzz/)));
  expect(news()).toBe("Comment deleted");
  // Where resolved comments stay listed, so does the keyboard.
  fireEvent.click(button("All"));
  await press(within(article(/zzzz/)).getByRole("button", { name: "Resolve" }));
  await waitFor(() => expect(document.activeElement).toBe(article(/zzzz/)));
  openMenu(within(article(/zzzz/)).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Delete"));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Comments" })),
  );
  openMenu(within(article(/beta/)).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Reopen"));
  await waitFor(() => expect(news()).toBe("Comment reopened"));
  // Somebody who has gone on to something else is left there.
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(DocumentCommentStore.prototype.delete).mockImplementationOnce(async () => {
    await waiting;
    threads = [];
    return "removed";
  });
  openMenu(within(article(/beta/)).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Delete"));
  await waitFor(() => expect(DocumentCommentStore.prototype.delete).toHaveBeenCalledTimes(3));
  button("Close comments").focus();
  await act(async () => finish());
  await screen.findByText("No comments yet");
  expect(document.activeElement).toBe(button("Close comments"));
});

it("leaves everything where it is when a comment can't be resolved, and says why offline", async () => {
  vi.spyOn(DocumentCommentStore.prototype, "setResolved").mockRejectedValue(new Error("No"));
  threads = threads.map((item) => ({ ...item, root: { ...item.root, creator: webId } }));
  const view = render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  await act(async () => api.toggle());
  const alpha = screen.getByRole("article", { name: /alpha/ });
  const resolve = within(alpha).getByRole("button", { name: "Resolve" });
  resolve.focus();
  await act(async () => fireEvent.click(resolve));
  expect(screen.getByRole("alert").textContent).toBe("No");
  expect(document.activeElement).toBe(resolve);
  expect(screen.getByRole("status").textContent).toBe("");
  runtime.online = false;
  view.rerender(<Harness />);
  openMenu(within(alpha).getByRole("button", { name: "Comment options" }));
  const remove = menuItem("Delete");
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  expect(
    document.getElementById(remove.getAttribute("aria-describedby") as string)?.textContent,
  ).toBe("Reconnect to comment on this document.");
});

it("says which comment it has gone to, who wrote it and what they said", async () => {
  threads = threads.filter(({ root }) => !root.resolved);
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  const news = () => screen.getByRole("status").textContent;
  await act(async () => void api.step(1));
  expect(news()).toBe("Comment 1 of 2, bob.example: About alpha");
  await act(async () => void api.step(1));
  expect(news()).toBe("Comment 2 of 2, bob.example: About gamma");
  // With only one to go to, going there again is still read out.
  threads = threads.slice(0, 1);
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => void api.step(1));
  const once = news();
  await act(async () => void api.step(1));
  expect(news()).not.toBe(once);
  expect(news()?.trim()).toBe("Comment 1 of 1, bob.example: About gamma");
});

it("toggles the pane and copies a thread link from the comment menu", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const success = vi.spyOn(toast, "success").mockImplementation(() => "");
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  render(<Harness />);
  await waitFor(() => expect(button("Comments, 3 open")).toBeTruthy());
  await act(async () => api.toggle());
  const article = screen.getByRole("article", { name: /alpha/ });
  // Another author's thread still offers the link, but not Edit or Delete.
  openMenu(within(article).getByRole("button", { name: "Comment options" }));
  expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
  fireEvent.click(menuItem("Copy link"));
  await waitFor(() => expect(success).toHaveBeenCalledWith("Link copied"));
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/docs/d/ref#comment=alpha`);
  expect(screen.queryByRole("menuitem", { name: "Copy link" })).toBeNull();
  // Focus returns to the menu trigger instead of falling to <body> (L4).
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(article).getByRole("button", { name: "Comment options" }),
    ),
  );
  writeText.mockRejectedValueOnce(new Error("denied"));
  openMenu(within(article).getByRole("button", { name: "Comment options" }));
  fireEvent.click(menuItem("Copy link"));
  await waitFor(() => expect(error).toHaveBeenCalledOnce());
  await act(async () => api.toggle());
  expect(screen.queryByRole("complementary")).toBeNull();
});

it("derives ids, links, filters, neighbours and navigation keys", () => {
  expect(commentId(`${comments}abc-123.ttl`)).toBe("abc-123");
  expect(commentId("https://pod.example/c/plain?x#y")).toBe("plain");
  expect(commentId("")).toBe("");
  expect(commentFromHash("#comment=abc-123")).toBe("abc-123");
  expect(commentFromHash("comment=a%20b&x=1")).toBe("a b");
  expect(commentFromHash("#comment=")).toBeUndefined();
  expect(commentFromHash("#heading")).toBeUndefined();
  expect(commentLink("https://suite.example/docs/d/ref?x=1#old", `${comments}abc.ttl`)).toBe(
    "https://suite.example/docs/d/ref?x=1#comment=abc",
  );
  expect(filterThreads(threads, "open")).toHaveLength(3);
  expect(filterThreads(threads, "resolved")).toHaveLength(1);
  expect(filterThreads(threads, "all")).toHaveLength(4);
  expect(adjacentComment([], undefined, 1)).toBeUndefined();
  expect(adjacentComment(["a", "b"], undefined, 1)).toBe("a");
  expect(adjacentComment(["a", "b"], "gone", -1)).toBe("b");
  expect(adjacentComment(["a", "b"], "b", 1)).toBe("a");
  expect(adjacentComment(["a", "b"], "a", -1)).toBe("b");
  const key = (code: string, extra: object = {}) =>
    commentNavigationKey({
      code,
      ctrlKey: true,
      metaKey: false,
      altKey: true,
      shiftKey: false,
      getModifierState: () => false,
      ...extra,
    });
  expect(key("KeyN")).toBe(1);
  expect(key("KeyP", { ctrlKey: false, metaKey: true })).toBe(-1);
  expect(key("KeyM")).toBeNull();
  expect(key("KeyN", { ctrlKey: false })).toBeNull();
  expect(key("KeyN", { altKey: false })).toBeNull();
  expect(key("KeyN", { shiftKey: true })).toBeNull();
  expect(key("KeyN", { getModifierState: () => true })).toBeNull();
  expect(shortcuts.map(([keys]) => keys)).toEqual(
    expect.arrayContaining(["Mod+Alt+M", "Mod+Alt+N / P", "]"]),
  );
});
