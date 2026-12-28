// AUTHORED-BY GPT-6.3 Astra
import { newDeck, type Slide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { closeOpenCopies } from "@/lib/session/open-copies";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";
import type { SlideComments } from "../../src/apps/slides/components/use-slide-comments";
import { slideAnchor } from "../../src/apps/slides/lib/slide-comments";
import { act, click, h, key, mount } from "../drive-ui-dom";

vi.mock("@/components/chips", () => ({ useChipSearch: () => vi.fn() }));
vi.mock("@/components/open-shared-link", () => ({ OpenSharedLink: () => null }));
vi.mock("@/shell/lib/use-online", () => ({ useOnline: () => true }));
vi.mock("@/shell/unsaved/use-left-unsaved", () => ({ useLeftUnsaved: () => vi.fn() }));
vi.mock("../../src/apps/docs/hooks/use-comment-authors", () => ({
  useCommentAuthors: () => () => "Reader",
}));
vi.mock("../../src/apps/docs/lib/sharing/comment-access", () => ({ notifyMentioned: vi.fn() }));
const session = vi.hoisted(() => ({
  mode: "demo",
  webId: "https://pod.example/me",
  storageUrl: "https://pod.example/",
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => ({ session }),
}));

// Radix measures its menu against the browser installed by the DOM harness.
const { default: CommentsPanel } = await import("../../src/apps/slides/components/comments-panel");
const deck = newDeck("Talk");
const slide = deck.slides[0] as Slide;
const url = "https://pod.example/slides/talk.ttl";
const topic = {
  root: {
    url: "https://pod.example/slides/comments/talk/one.ttl",
    text: "Ready?",
    created: new Date().toISOString(),
    creator: "https://pod.example/reader",
    target: url,
    kind: "root",
    anchor: slideAnchor(slide),
    resolved: false,
    etag: "one",
  },
  replies: [],
};
const words = "Please add a map";
it("shows an unsent mention alongside its words when the composer opens again", async () => {
  const { CommentDraftContext, Drafts } = await import(
    "../../src/apps/docs/components/comment-drafts"
  );
  const { CommentComposer } = await import("../../src/apps/docs/components/comments-sidebar");
  const drafts = new Drafts(vi.fn());
  const recipient = { webId: topic.root.creator, displayName: "Reader" };
  drafts.keep({ kind: "new" }, { text: words, mentions: [recipient] });
  const submit = vi.fn(async () => true);
  const view = await mount(
    h(
      CommentDraftContext,
      { value: { drafts, close: vi.fn() } },
      h(CommentComposer, {
        label: "Comment",
        search: async () => [],
        reason: undefined,
        submit,
        cancel: vi.fn(),
      }),
    ),
  );
  expect(view.host.querySelector("textarea")?.value).toBe(words);
  expect(view.host.textContent).toContain("Reader");
  expect(view.host.querySelector('[role="combobox"]')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  await click(
    [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Comment",
    ) as HTMLButtonElement,
  );
  expect(submit).toHaveBeenCalledExactlyOnceWith(words, [recipient.webId]);
  expect(drafts.items.size).toBe(0);
  await view.unmount();
});
async function writing(reply: boolean | "edit", several = false, saved = true) {
  const other = { ...topic, root: { ...topic.root, url: `${topic.root.url}-two`, text: "Time?" } };
  let first =
    reply === "edit" || several
      ? { ...topic, root: { ...topic.root, creator: "https://pod.example/me" } }
      : topic;
  const refresh = vi.fn(async () => {});
  const send = vi.fn(async () => ({ url: "https://pod.example/slides/comments/talk/reply.ttl" }));
  const onClose = vi.fn();
  const show = (refused?: number, missing = false, open = true, deleted = false) =>
    h(CommentsPanel, {
      url,
      deck: deleted ? { ...deck, slides: [] } : deck,
      slide,
      open,
      comments: {
        threads: missing ? [] : several ? [first, other] : [first],
        refused,
        refresh,
        own: true,
        may: { add: !refused, change: !refused },
        store: saved ? Promise.resolve({ comments: { reply: send } }) : undefined,
      } as unknown as SlideComments,
      linked: undefined,
      onLinked: vi.fn(),
      writing: reply ? undefined : slide.id,
      setWriting: vi.fn(),
      onSelect: vi.fn(),
      onConsent: vi.fn(),
      onClose,
    });
  const view = await mount(show());
  const button = (label: string) =>
    [...view.host.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    ) as HTMLButtonElement;
  const startEdit = async () => {
    const menu = view.host.querySelector('[aria-label="Comment options"]') as HTMLElement;
    await act(() => menu.focus());
    await key(menu, "Enter");
    const edit = () =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === "Edit",
      );
    await vi.waitFor(() => expect(edit()).toBeDefined());
    await click(edit() as HTMLElement);
    await vi.waitFor(() => expect(view.host.querySelector("textarea")).not.toBeNull());
  };
  if (reply === "edit") await startEdit();
  else if (reply) await click(button("Reply to thread"));
  const text = () => view.host.querySelector("textarea");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      text(),
      words,
    );
    text()?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(text()?.value).toBe(words);
  return {
    text,
    button,
    refresh,
    send,
    host: view.host,
    onClose,
    startEdit,
    saved: () => {
      saved = true;
      return view.render(show());
    },
    reopen: async () => {
      await closeOpenCopies(session.webId);
      await view.unmount();
      return mount(show());
    },
    reused: () => {
      first = { ...first, root: { ...first.root, created: new Date(0).toISOString() } };
      return view.render(show());
    },
    changed: () => {
      first = { ...first, root: { ...first.root, text: "Where shall we meet?", etag: "two" } };
      return view.render(show());
    },
    show: (status?: number, missing = false, open = true, deleted = false) =>
      view.render(show(status, missing, open, deleted)),
  };
}
it("keeps words started before the presentation received its address", async () => {
  const view = await writing(false, false, false);
  expect(view.button("Comment").getAttribute("aria-disabled")).toBe("true");
  await view.saved();
  expect(view.text()?.value).toBe(words);
  const again = await view.reopen();
  await vi.waitFor(() =>
    expect(again.host.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value).toBe(words),
  );
  await again.unmount();
});
it("keeps a reply available when this browser cannot store a local draft", async () => {
  const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  try {
    const view = await writing(true);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    await view.show(undefined, false, false);
    expect(leavingNeedsWarning()).toBe(true);
    await view.show();
    expect(view.text()?.value).toBe(words);
    await click(view.button("Reply"));
    expect(view.send).toHaveBeenCalledOnce();
    expect(leavingNeedsWarning()).toBe(false);
  } finally {
    open.mockRestore();
  }
});
it.each([
  [true, "reply"],
  [false, "comment"],
  ["edit", "edit"],
] as const)("keeps the text on this device for review after reopening, %s", async (reply, kind) => {
  const view = await writing(reply);
  const again = await view.reopen();
  const earlier = () => again.host.querySelector<HTMLTextAreaElement>("textarea[readonly]");
  await vi.waitFor(() => expect(earlier()?.value).toBe(words));
  expect(earlier()?.closest("label")?.textContent).toContain(`Saved ${kind}`);
  expect(view.send).not.toHaveBeenCalled();
  expect(leavingNeedsWarning()).toBe(false);
  await again.unmount();
});
it("keeps a reply bound to its own conversation when the address is reused", async () => {
  const view = await writing(true);
  await view.reused();
  expect(view.text()?.value).toBe(words);
  expect(view.button("Reply").getAttribute("aria-disabled")).toBe("true");
  expect(view.host.textContent).toContain("Copy your reply");
  await click(view.button("Reply"));
  expect(view.send).not.toHaveBeenCalled();
  await click(view.button("Cancel"));
  expect(view.text()).toBeNull();
});
it.each([
  true,
  false,
])("keeps the writing in place until comment access returns, reply %s", async (reply) => {
  const view = await writing(reply);
  await view.show(403);
  expect(view.text()?.value).toBe(words);
  const name = reply ? "Reply" : "Comment";
  expect(view.button(name).getAttribute("aria-disabled")).toBe("true");
  await click(view.button("Check comment access"));
  expect(view.refresh).toHaveBeenCalledOnce();
  await view.show();
  expect(view.text()?.value).toBe(words);
  if (reply) {
    await click(view.button(name));
    expect(view.send).toHaveBeenCalledOnce();
    expect(view.send.mock.calls[0]?.at(1)).toBe(words);
  }
});
it("keeps an unfinished reply in its original thread while choosing another", async () => {
  const view = await writing(true, true);
  const other = [...view.host.querySelectorAll("article")][1] as Element;
  const another = [...other.querySelectorAll("button")].find(
    (button) => button.textContent === "Reply to thread",
  ) as HTMLElement;
  await click(another);
  expect(view.text()?.value).toBe(words);
  expect(view.text()?.closest("article")?.dataset.thread).toBe(topic.root.url);
  expect(document.activeElement).toBe(view.text());
  await view.startEdit();
  await vi.waitFor(() => expect(document.activeElement).toBe(view.text()));
  expect(view.host.querySelectorAll("textarea")).toHaveLength(1);
  await click(view.button("Cancel"));
  await click(another);
  expect(view.text()?.value).toBe("");
  expect(other.contains(view.text())).toBe(true);
});
it("keeps an edit available to copy when its conversation disappears", async () => {
  const view = await writing("edit");
  await view.show(undefined, true);
  expect(view.text()?.value).toBe(words);
  expect(view.button("Save").getAttribute("aria-disabled")).toBe("true");
  await click(view.button("Cancel"));
  expect(view.host.querySelector("article")).toBeNull();
});
it("holds on to an edit without writing over words that changed elsewhere", async () => {
  const view = await writing("edit");
  await view.changed();
  expect(view.text()?.value).toBe(words);
  expect(view.button("Save").getAttribute("aria-disabled")).toBe("true");
  expect(view.host.textContent).toContain("Copy your changes");
  await click(view.button("Cancel"));
  expect(view.host.textContent).toContain("Where shall we meet?");
});
it("keeps the edit while a reply is chosen and when Escape closes the conversation", async () => {
  const view = await writing("edit");
  await click(view.button("Reply to thread"));
  expect(view.text()?.value).toBe(words);
  expect(view.host.querySelectorAll("textarea")).toHaveLength(1);
  expect(view.host.textContent).toContain("Finish or cancel");
  await key(view.button("Cancel"), "Escape");
  expect(view.text()?.value).toBe(words);
  expect(view.onClose).toHaveBeenCalledOnce();
});
it("keeps a reply available to copy when its conversation disappears", async () => {
  const view = await writing(true);
  await view.show(undefined, true);
  expect(view.text()?.value).toBe(words);
  expect(view.host.textContent).toMatch(/copy your reply/i);
  expect(view.button("Reply").getAttribute("aria-disabled")).toBe("true");
  expect(view.send).not.toHaveBeenCalled();
  await click(view.button("Cancel"));
  expect(view.text()).toBeNull();
  expect(view.host.querySelector("article")).toBeNull();
});
it("protects the reply while comments are closed and offers the same words on return", async () => {
  const view = await writing(true);
  expect(leavingNeedsWarning()).toBe(true);
  await view.show(undefined, false, false);
  expect(view.host.querySelector(".sld-comments")?.hasAttribute("hidden")).toBe(true);
  expect(leavingNeedsWarning()).toBe(true);
  await view.show();
  expect(view.text()?.value).toBe(words);
  expect(document.activeElement).toBe(view.text());
  await click(view.button("Cancel"));
  expect(leavingNeedsWarning()).toBe(false);
});
it("keeps the reply in place while the slide it describes is removed or restored", async () => {
  const view = await writing(true);
  await view.show(undefined, false, true, true);
  expect(view.text()?.value).toBe(words);
  await view.show();
  expect(view.text()?.value).toBe(words);
  await click(view.button("Reply"));
  expect(view.send).toHaveBeenCalledOnce();
  expect(leavingNeedsWarning()).toBe(false);
});
it("keeps an unfinished comment on Escape until the author explicitly cancels", async () => {
  const view = await writing(false);
  await act(() => {
    view
      .text()
      ?.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
  });
  expect(view.onClose).toHaveBeenCalledOnce();
  expect(view.text()?.value).toBe(words);
});
