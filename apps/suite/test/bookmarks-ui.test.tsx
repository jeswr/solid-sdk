// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BookmarksApp } from "../src/apps/bookmarks/components/bookmarks-app";
import type { DeletedBookmark } from "../src/apps/bookmarks/state/bin-store";
import type { LibrarySnapshot } from "../src/apps/bookmarks/state/library-store";
import { BinMovePendingError } from "../src/lib/bin";
import { useHandFile } from "../src/lib/handed-file";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { WebKeyboard } from "../src/shell/phone/keyboard";

let snapshot: LibrarySnapshot;
const retryImport = vi.hoisted(() => vi.fn());
const store = vi.hoisted(() => ({
  resourceFor: vi.fn((id: string) => id),
  add: vi.fn(async () => true),
  edit: vi.fn(async () => true),
  tag: vi.fn(async () => true),
  retag: vi.fn(async () => true),
  remove: vi.fn(() => () => {}),
  settled: vi.fn(async () => {}),
  importBookmarks: vi.fn(async () => {}),
  reload: vi.fn(async () => {}),
}));
const bin = vi.hoisted(() => ({
  folder: "https://me.example/bookmarks/.trash/",
  available: true,
  put: vi.fn(),
  list: vi.fn(),
  restore: vi.fn(async () => ""),
  remove: vi.fn(async (item: DeletedBookmark): Promise<DeletedBookmark | "gone"> => item),
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address) }));
let address = "";
vi.mock("../src/apps/bookmarks/state/bookmarks-context", () => ({
  BookmarksProvider: ({ children }: { children: ReactNode }) => children,
  useBookmarkSnapshot: () => snapshot,
  useBookmarks: () => ({ ...store, retryImport, getSnapshot: () => snapshot }),
  useBookmarkBin: () => bin,
}));
let signedIn = true;
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({
    status: "ready",
    session: {
      webId: "https://me.example/#i",
      storageUrl: "https://me.example/",
      active: () => signedIn,
    },
  }),
}));
vi.mock("../src/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: (props: ComponentProps<"h1">) => <h1 {...props} />,
  AppFrame: ({ children, sidebar, search }: FrameProps) => (
    <div>
      <button type="button" onClick={() => search.onSubmit(searched)}>
        Search from the header
      </button>
      <output>{search.query}</output>
      {sidebar}
      {children}
    </div>
  ),
}));
vi.mock("../src/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));

interface FrameProps {
  children: ReactNode;
  sidebar: ReactNode;
  search: { query: string; onSubmit: (words: string) => void };
}
let searched = "";
const searchFor = (words: string) => {
  searched = words;
  return click(button("Search from the header"));
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  signedIn = true;
  bin.available = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  snapshot = {
    items: [
      { id: "one", data: { url: "https://example.org/", title: "First" } },
      { id: "two", data: { url: "https://example.net/", title: "Second", archived: true } },
    ],
    skipped: [],
    registration: "registered",
    status: "ready",
    error: null,
    saving: 0,
    importRemaining: 0,
    progress: null,
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  address = "";
  history.replaceState(null, "", "/bookmarks");
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(<BookmarksApp />));
const click = (element: Element | null) => act(async () => (element as HTMLElement)?.click());
const liveCount = () => host.querySelector(".bkm-filter-notice")?.textContent;
const button = (name: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
  );
  if (!found) throw new Error(`Button missing: ${name}`);
  return found;
};
const link = (name: string) => {
  const found = [...host.querySelectorAll("nav a")].find((node) => node.textContent === name);
  if (!found) throw new Error(`Link missing: ${name}`);
  return found;
};
/** One bookmark's action, from its menu as on a phone. */
const rowAction = (title: string, action: string) => menuAction(`Actions for ${title}`, action);
const menuAction = async (menu: string, action: string) => {
  await act(async () => {
    button(menu).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = [...document.querySelectorAll("[role=menuitem]")].find(
    (node) => node.textContent === action,
  );
  await click(item ?? null);
};
const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = (label: string) => {
  const found = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`Field missing: ${label}`);
  return found;
};
const titles = () => [...host.querySelectorAll(".bkm-item h2")].map((node) => node.textContent);
const paste = (text: string, target: Element = document.body) =>
  act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    target.dispatchEvent(event);
  });

it("starts selecting from one bookmark, selects all and leaves with Done", async () => {
  await render();
  expect(host.querySelector(".bkm-selection")).toBeNull();
  await click(host.querySelector('[aria-label="Select First"]'));
  const bar = () => host.querySelector(".bkm-selection");
  expect(bar()?.textContent).toContain("1 selected");
  await click(button("Select all"));
  expect(bar()?.textContent).toContain("2 selected");
  await click(button("Select none"));
  expect(bar()?.textContent).toContain("0 selected");
  await click(button("Done"));
  expect(bar()).toBeNull();
});

it("warns before a typed link is lost by leaving", async () => {
  await render();
  expect(leavingNeedsWarning()).toBe(false);
  await type(field("Link to save"), "https://example.com/half-ty");
  expect(leavingNeedsWarning()).toBe(true);
  await type(field("Link to save"), "");
  expect(leavingNeedsWarning()).toBe(false);
});

const reopen = async () => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
};

it("keeps exactly what was typed through Back and never submits a draft", async () => {
  await render();
  const original = "example.com/half #earl";
  await type(field("Link to save"), original);
  await reopen();
  expect(field("Link to save").value).toBe(original);
  expect(store.add).not.toHaveBeenCalled();
  await type(field("Link to save"), `${original}y`);
  await click(button("Save"));
  await reopen();
  expect(field("Link to save").value).toBe("");
  expect(store.add).toHaveBeenCalledOnce();
  await type(field("Link to save"), "unfinished");
  await type(field("Link to save"), "");
  await reopen();
  expect(field("Link to save").value).toBe("");
});

it("doesn't replace an older draft when the first read of it fails", async () => {
  history.replaceState(null, "", "/bookmarks#note=Words&add=example.org");
  await render();
  await type(field("Notes"), "Only here");
  const read = Storage.prototype.getItem;
  const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
    this: Storage,
    key,
  ) {
    if (key.startsWith("suite.bookmarks.quick.")) throw new Error("Storage busy");
    return read.call(this, key);
  });
  try {
    await reopen();
  } finally {
    blocked.mockRestore();
  }
  await type(field("Link to save"), "example.net/next");
  expect(field("Link to save").value).toBe("example.net/next");
  const saved = sessionStorage.getItem(
    "suite.bookmarks.quick.v1:https://me.example/#i\u0000https://me.example/",
  );
  expect(saved).toContain("Only here");
  expect(host.querySelector(".bkm-quick [role=alert]")?.textContent).toContain("draft");
  await click(button("Save"));
  await reopen();
  expect(field("Link to save").value).toBe("example.org");
  expect(field("Notes").value).toBe("Only here");
  expect(store.add).toHaveBeenCalledOnce();
});

it("keeps a draft underneath an incoming shared address and its details", async () => {
  await render();
  await type(field("Link to save"), "example.com/half");
  history.replaceState(null, "", "/bookmarks#title=Shared&add=example.net%2Fnew&note=Words");
  await reopen();
  await type(field("Title"), "My title");
  await reopen();
  expect(field("Link to save").value).toBe("example.net/new");
  expect(field("Title").value).toBe("My title");
  expect(field("Notes").value).toBe("Words");
  expect(store.add).not.toHaveBeenCalled();
  await click(button("Save"));
  expect(field("Link to save").value).toBe("example.com/half");
  expect(document.querySelector('[aria-label="Title"]')).toBeNull();
  await reopen();
  expect(field("Link to save").value).toBe("example.com/half");
  expect(store.add).toHaveBeenCalledOnce();
});

it("keeps details through a half-typed tag and only the person's typing when changing address", async () => {
  history.replaceState(null, "", "/bookmarks#title=Shared&add=example.net%2Fnew&note=Words");
  await render();
  await type(field("Link to save"), "example.net/new #");
  await reopen();
  expect(field("Title").value).toBe("Shared");
  expect(field("Notes").value).toBe("Words");
  await type(field("Notes"), "Unfinished words");
  await type(field("Link to save"), "");
  await reopen();
  expect(field("Title").value).toBe("");
  expect(field("Notes").value).toBe("Unfinished words");
  await type(field("Title"), "My title");
  await type(field("Link to save"), "example.net/updated #link");
  await reopen();
  await click(button("Save"));
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      data: expect.objectContaining({
        title: "My title",
        notes: "Unfinished words",
        tags: ["link"],
      }),
    }),
  ]);
});

it("brings the older draft back when the last edited detail of a shared link is cleared", async () => {
  await render();
  await type(field("Link to save"), "example.com/unfinished");
  history.replaceState(null, "", "/bookmarks#note=Words&add=example.net");
  await reopen();
  await type(field("Notes"), "Typed here");
  await type(field("Link to save"), "");
  expect(field("Notes").value).toBe("Typed here");
  await type(field("Notes"), "");
  expect(field("Link to save").value).toBe("example.com/unfinished");
  await reopen();
  expect(field("Link to save").value).toBe("example.com/unfinished");
  expect(store.add).not.toHaveBeenCalled();
});

it("never submits the previous title from a duplicate notice after more typing", async () => {
  history.replaceState(null, "", "/bookmarks#title=Shared&add=https%3A%2F%2Fexample.org%2F%23top");
  await render();
  await click(button("Save"));
  expect(button("Save again")).toBeDefined();
  await type(field("Title"), "My own title");
  expect(host.querySelector(".bkm-duplicate")).toBeNull();
  await reopen();
  expect(field("Title").value).toBe("My own title");
  await click(button("Save"));
  await click(button("Save again"));
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ data: expect.objectContaining({ title: "My own title" }) }),
  ]);
});

it("keeps edits to a returned link as a draft instead of sending the old address", async () => {
  await render();
  await type(field("Link to save"), "example.com/first");
  store.add.mockResolvedValueOnce(false);
  await click(button("Save"));
  expect(field("Link to save").value).toBe("example.com/first");
  await type(field("Link to save"), "example.com/corrected");
  await reopen();
  expect(field("Link to save").value).toBe("example.com/corrected");
  expect(store.add).toHaveBeenCalledOnce();
});

it("keeps typed details when Show it opens an older bookmark for the same page", async () => {
  history.replaceState(null, "", "/bookmarks#note=Words&add=example.org");
  await render();
  await type(field("Notes"), "My unfinished note");
  await click(button("Save"));
  await click(button("Show it"));
  expect(titles()).toEqual(["First"]);
  await reopen();
  expect(field("Notes").value).toBe("My unfinished note");
  expect(store.add).not.toHaveBeenCalled();
});

it("retries Save again after a failed save even when an older bookmark has the same URL", async () => {
  history.replaceState(null, "", "/bookmarks#title=First&note=Words&add=example.org");
  await render();
  await type(field("Notes"), "Only on this device");
  await click(button("Save"));
  store.add.mockResolvedValueOnce(false);
  await click(button("Save again"));
  await reopen();
  expect(store.add).toHaveBeenCalledTimes(2);
  expect(store.add).toHaveBeenLastCalledWith([
    expect.objectContaining({ data: expect.objectContaining({ notes: "Only on this device" }) }),
  ]);
});

it("keeps both drafts if there is no room for a pending link and the pod refuses it", async () => {
  await render();
  await type(field("Link to save"), "example.com/half");
  history.replaceState(null, "", "/bookmarks#note=Words&add=example.org%2Fnew");
  await reopen();
  await type(field("Notes"), "Can't lose this");
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage full");
  });
  try {
    store.add.mockResolvedValueOnce(false);
    await click(button("Save"));
    expect(store.add).toHaveBeenCalledOnce();
    expect(field("Notes").value).toBe("Can't lose this");
    expect(host.querySelector(".bkm-quick [role=alert]")?.textContent).toContain("draft");
  } finally {
    blocked.mockRestore();
  }
  await click(button("Save"));
  expect(field("Link to save").value).toBe("example.com/half");
});

it("doesn't announce a private bookmark after its account has closed", async () => {
  await render();
  let answer = (_ok: boolean) => {};
  store.add.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answer = resolve)));
  await type(field("Link to save"), "example.com/private-name");
  await click(button("Save"));
  await reopen();
  await act(async () => answer(true));
  expect(toast).not.toHaveBeenCalled();
});

it("says when leaving could lose a draft and accepts a later edit", async () => {
  await render();
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage full");
  });
  try {
    await type(field("Link to save"), "example.com/half");
    expect(host.querySelector(".bkm-quick [role=alert]")?.textContent).toContain("draft");
    expect(leavingNeedsWarning()).toBe(true);
  } finally {
    blocked.mockRestore();
  }
  await type(field("Link to save"), "example.com/halfway");
  expect(host.querySelector(".bkm-quick [role=alert]")).toBeNull();
  await reopen();
  expect(field("Link to save").value).toBe("example.com/halfway");
});

it("saves a pasted link once, with a title from its address, and warns about a repeat", async () => {
  await render();
  await paste("not a link");
  await paste("example.org/bare-words");
  expect(store.add).not.toHaveBeenCalled();
  await paste("https://example.com/kitchen/lemon-drizzle-cake");
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      data: expect.objectContaining({
        url: "https://example.com/kitchen/lemon-drizzle-cake",
        title: "Lemon drizzle cake",
        archived: false,
      }),
    }),
  ]);
  // Pasting into a field is ordinary typing.
  await paste("https://example.com/another-long-page", field("Link to save"));
  expect(store.add).toHaveBeenCalledOnce();
  await paste("http://www.example.org");
  expect(store.add).toHaveBeenCalledOnce();
  expect(host.querySelector(".bkm-duplicate")?.textContent).toContain(
    "already saved this link as “First”",
  );
  await click(button("Show it"));
  expect(titles()).toEqual(["First"]);
});

it("adds typed tags, refuses text that is not a link and brings a failed link back", async () => {
  await render();
  const link = field("Link to save");
  const save = () => click(button("Save"));
  await type(link, "buy some bread");
  await save();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("doesn't look like a link");
  await type(link, "example.com/a #reading #weekend");
  vi.mocked(store.add).mockResolvedValueOnce(false);
  await save();
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      data: expect.objectContaining({ url: "https://example.com/a", tags: ["reading", "weekend"] }),
    }),
  ]);
  expect(link.value).toBe("example.com/a #reading #weekend");
  // Never "Saved" beside "Couldn't save your change".
  expect(toast).not.toHaveBeenCalled();
  vi.mocked(store.add).mockResolvedValueOnce(true);
  await save();
  expect(toast).toHaveBeenCalledExactlyOnceWith("Saved “example.com”", expect.anything());
});

it("fills in a link shared through the address but waits for Save", async () => {
  history.replaceState(
    null,
    "",
    "/bookmarks?add=https%3A%2F%2Fexample.com%2F&title=Shared&view=unread",
  );
  await render();
  expect(field("Link to save").value).toBe("https://example.com/");
  expect(location.search).toBe("?view=unread");
  expect(store.add).not.toHaveBeenCalled();
  await click(button("Save"));
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ data: expect.objectContaining({ title: "Shared" }) }),
  ]);
});

it("combines tags with a view, writes them to the address and follows Back", async () => {
  snapshot.items = [
    { id: "a", data: { url: "https://a.example/", title: "A", tags: ["x", "y"] } },
    { id: "b", data: { url: "https://b.example/", title: "B", tags: ["x"] } },
    { id: "c", data: { url: "https://c.example/", title: "C", tags: ["x", "y"], archived: true } },
  ];
  address = "view=unread&tag=x";
  history.replaceState(null, "", "/bookmarks?view=unread&tag=x");
  await render();
  expect(titles()).toEqual(["A", "B"]);
  await click(link("y1"));
  expect(titles()).toEqual(["A"]);
  expect(location.search).toBe("?view=unread&tag=x&tag=y");
  history.replaceState(null, "", "/bookmarks?tag=y");
  await act(async () => {
    dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(titles()).toEqual(["A", "C"]);
});

it("searches from the header, highlights it, and keeps the words out of the address", async () => {
  await render();
  await searchFor("fir");
  expect(titles()).toEqual(["First"]);
  expect(host.querySelector(".bkm-item mark")?.textContent).toBe("Fir");
  expect(location.search).toBe("");
  expect(host.querySelector("output")?.textContent).toBe("fir");
  // One search box: the header's.
  expect(host.querySelector("input[type=search]")).toBeNull();
  await click(link("Unread1"));
  expect(titles()).toEqual(["First"]);
  expect(location.search).toBe("?view=unread");
  await click(button("Clear search: fir"));
  expect(host.querySelector("output")?.textContent).toBe("");
});

it("marks as read with an Undo and offers the reverse in the Read view", async () => {
  await render();
  await click(button("Mark as read: First"));
  expect(store.edit).toHaveBeenLastCalledWith(["one"], { archived: true });
  const undo = toast.mock.lastCall?.[1] as { action: { onClick: () => void } };
  undo.action.onClick();
  expect(store.edit).toHaveBeenLastCalledWith(["one"], { archived: false });
  await click(button("Mark as unread: Second"));
  expect(store.edit).toHaveBeenLastCalledWith(["two"], { archived: false });
});

it("asks before closing an edited bookmark, and reopens the words after a failed save", async () => {
  await render();
  await rowAction("First", "Edit");
  const title = document.querySelector<HTMLInputElement>("#bkm-title") as HTMLInputElement;
  await type(title, "Better title");
  const leave = new Event("beforeunload", { cancelable: true });
  dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  await click(button("Cancel"));
  expect(document.body.textContent).toContain("Close without saving your changes?");
  await click(button("Keep editing"));
  // A tag still being typed counts as entered.
  const tags = document.querySelector<HTMLInputElement>(".suite-tag-query") as HTMLInputElement;
  await act(async () => tags.focus());
  await type(tags, "later");
  await act(async () => title.focus());
  vi.mocked(store.edit).mockResolvedValueOnce(false);
  await click(button("Save changes"));
  expect(store.edit).toHaveBeenLastCalledWith(
    ["one"],
    { title: "Better title", tags: ["later"] },
    snapshot.items[0]?.data,
  );
  expect(document.querySelector<HTMLInputElement>("#bkm-title")?.value).toBe("Better title");
});

it("renames, merges and deletes a tag, keeping an active tag filter in step", async () => {
  snapshot.items = [
    { id: "a", data: { url: "https://a.example/", tags: ["old", "kept"] } },
    { id: "b", data: { url: "https://b.example/", tags: ["kept"] } },
  ];
  address = "tag=old";
  await render();
  await click(button("Manage"));
  await click(button("Rename old"));
  await type(field("New name for old"), "kept");
  expect(document.body.textContent).toContain("“kept” is already on 2 bookmarks");
  await click(button("Merge"));
  expect(store.retag).toHaveBeenLastCalledWith("old", "kept");
  expect(host.querySelector("[aria-label='Stop filtering by kept']")).not.toBeNull();
  await click(button("Delete old"));
  expect(document.body.textContent).toContain("Take “old” off 1 bookmark?");
  await click(button("Delete tag"));
  expect(store.retag).toHaveBeenLastCalledWith("old", null);
});

it("shows a large library in steps", async () => {
  snapshot.items = Array.from({ length: 130 }, (_, index) => ({
    id: `item-${index}`,
    data: { url: `https://example.org/${index}` },
  }));
  await render();
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(50);
  await click(button("Show 50 more"));
  await click(button("Show 30 more"));
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(130);
});

it("brings the next bookmarks before the end of the list is reached", async () => {
  let reach: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof reach) {
        reach = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  snapshot.items = Array.from({ length: 130 }, (_, index) => ({
    id: `item-${index}`,
    data: { url: `https://example.org/${index}` },
  }));
  await render();
  await act(async () => reach?.([{ isIntersecting: false }]));
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(50);
  await act(async () => reach?.([{ isIntersecting: true }]));
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(100);
});

it("announces only debounced user filter count changes, keeping the message stable during reads and selection", async () => {
  vi.useFakeTimers();
  await render();
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
  expect(liveCount()).toBe("");
  await click(host.querySelector('[aria-label="Select First"]'));
  expect(liveCount()).toBe("");
  const unread = Array.from(host.querySelectorAll("nav[aria-label='Bookmark views'] a")).find(
    (button) => button.textContent?.startsWith("Unread"),
  );
  await click(unread ?? null);
  expect(liveCount()).toBe("");
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(liveCount()).toBe("1 bookmark");
  snapshot = {
    ...snapshot,
    items: [...snapshot.items, { id: "three", data: { url: "https://example.com/" } }],
  };
  await render();
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
  expect(liveCount()).toBe("1 bookmark");
  await click(unread ?? null);
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
  expect(liveCount()).toBe("1 bookmark");
});

it("keeps healthy bookmarks visible with a quiet child failure notice and dismissible registration hint", async () => {
  snapshot = {
    ...snapshot,
    registration: "failed",
    skipped: [{ url: "https://pod.example/denied", reason: "forbidden" }],
  };
  await render();
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(2);
  expect(host.textContent).toContain("1 item couldn't be read.");
  const dismiss = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Dismiss hint",
  );
  expect(host.textContent).toContain("Other apps may not find them yet");
  await click(dismiss ?? null);
  expect(host.textContent).not.toContain("Other apps may not find them yet");
  snapshot = {
    ...snapshot,
    skipped: [...snapshot.skipped, { url: "https://pod.example/network", reason: "network" }],
  };
  await render();
  expect(host.textContent).toContain("2 items couldn't be read.");
  expect(host.textContent).not.toContain("Other apps may not find them yet");
});

it("does not warn about removed or non-RDF children", async () => {
  snapshot = {
    ...snapshot,
    skipped: [
      { url: "https://pod.example/gone", reason: "not-found" },
      { url: "https://pod.example/marker", reason: "not-rdf" },
    ],
  };
  await render();
  expect(host.textContent).not.toContain("couldn't be read");
});

it("marks a rate-limited listing incomplete while keeping loaded bookmarks visible", async () => {
  snapshot = {
    ...snapshot,
    skipped: [{ url: "https://pod.example/limited", reason: "rate-limited" }],
  };
  await render();
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(2);
  expect(host.textContent).toContain("Some bookmarks are missing");
  expect(host.textContent).toContain("too many requests");
  expect(host.textContent).not.toContain("1 item couldn't be read.");
});

it("offers to retry only the remaining import after the batch has stopped", async () => {
  snapshot = { ...snapshot, saving: 1, importRemaining: 2 };
  await render();
  expect(host.textContent).not.toContain("Retry remaining bookmarks");
  snapshot = { ...snapshot, saving: 0 };
  await render();
  expect(host.textContent).toContain("2 bookmarks still need importing");
  const retry = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Retry remaining bookmarks",
  );
  await click(retry ?? null);
  expect(retryImport).toHaveBeenCalledOnce();
});

const reply = () => {
  let answer!: (saved: boolean) => void;
  return {
    promise: new Promise<boolean>((resolve) => {
      answer = resolve;
    }),
    answer: (saved: boolean) => act(async () => answer(saved)),
  };
};
const input = (id: string) => document.querySelector<HTMLInputElement>(id) as HTMLInputElement;

it("recovers an edit after reload alongside a quick link and never submits either draft", async () => {
  await render();
  await type(field("Link to save"), "example.com/half");
  await rowAction("First", "Edit");
  await type(input("#bkm-notes"), "A line\n  still typing ");
  await type(input("#bkm-description"), "More words");
  await type(input(".suite-tag-query"), "summ");
  await reopen();
  expect(field("Link to save").value).toBe("example.com/half");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await type(field("Link to save"), "example.com/next");
  await click(button("Continue editing"));
  expect(input("#bkm-notes").value).toBe("A line\n  still typing ");
  expect(input("#bkm-description").value).toBe("More words");
  expect(input(".suite-tag-query").value).toBe("summ");
  expect(store.edit).not.toHaveBeenCalled();
  expect(store.add).not.toHaveBeenCalled();
  await click(button("Save changes"));
  expect(store.edit).toHaveBeenCalledExactlyOnceWith(
    ["one"],
    { notes: "A line\n  still typing", description: "More words", tags: ["summ"] },
    snapshot.items[0]?.data,
  );
  await reopen();
  expect(host.textContent).not.toContain("Continue editing");
  expect(field("Link to save").value).toBe("example.com/next");
});

it("keeps an edit while its save is in flight and a newer edit after an earlier reply", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-title"), "First attempt");
  const saving = reply();
  store.edit.mockReturnValueOnce(saving.promise);
  await click(button("Save changes"));
  await reopen();
  await rowAction("First", "Edit");
  expect(input("#bkm-title").value).toBe("First attempt");
  await type(input("#bkm-title"), "Newer words");
  await saving.answer(true);
  await reopen();
  await click(button("Continue editing"));
  expect(input("#bkm-title").value).toBe("Newer words");
  await click(button("Cancel"));
  expect(document.body.textContent).toContain("can't be undone");
  await click(button("Discard changes"));
  await reopen();
  expect(host.textContent).not.toContain("Continue editing");
});

it("recovers by stored bookmark, shows conflicting words and adopts untouched fields", async () => {
  const resource = "https://me.example/bookmarks/one.ttl";
  store.resourceFor.mockImplementation((id) => (id === "one" ? resource : id));
  try {
    await render();
    await rowAction("First", "Edit");
    await type(input("#bkm-notes"), "My notes");
    const theirs = { url: "https://example.org/", title: "New title", notes: "From my phone" };
    snapshot.items = [
      { id: "unrelated", data: { url: theirs.url, title: "Same link" } },
      { id: resource, data: theirs },
    ];
    await reopen();
    await click(button("Continue editing"));
    expect(input("#bkm-title").value).toBe("New title");
    expect(input("#bkm-notes").value).toBe("My notes");
    expect(document.body.textContent).toContain("From my phone");
    await reopen();
    await click(button("Continue editing"));
    expect(document.body.textContent).toContain("From my phone");
    await type(input("#bkm-notes"), "My notes and From my phone");
    await click(button("Save changes"));
    expect(store.edit).toHaveBeenCalledExactlyOnceWith(
      [resource],
      { notes: "My notes and From my phone" },
      theirs,
    );
  } finally {
    store.resourceFor.mockImplementation((id) => id);
  }
});

it("offers the words to copy without recreating a missing bookmark or editing a duplicate", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-title"), "Don't lose this");
  snapshot.items = [{ id: "other", data: { title: "Other", url: "https://example.org/" } }];
  await reopen();
  await click(button("Continue editing"));
  expect(input("#bkm-title").value).toBe("Don't lose this");
  expect(document.body.textContent).toContain("Copy");
  expect(button("Save changes").disabled).toBe(true);
  await click(button("Cancel"));
  await click(button("Keep draft"));
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(host.textContent).toContain("until you close this tab or sign out");
  expect(leavingNeedsWarning()).toBe(true);
  snapshot.items.push({ id: "one", data: { title: "First", url: "https://example.org/" } });
  await click(button("Continue editing"));
  expect(input("#bkm-title").value).toBe("Don't lose this");
  expect(button("Save changes").disabled).toBe(false);
  expect(store.add).not.toHaveBeenCalled();
  expect(store.edit).not.toHaveBeenCalled();
});

it("keeps the changes visible if discarding from this tab is refused", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-notes"), "Look again");
  await click(button("Cancel"));
  const blocked = vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {});
  try {
    await click(button("Discard changes"));
    expect(document.body.textContent).toContain("Couldn't remove the draft");
    expect(input("#bkm-notes").value).toBe("Look again");
  } finally {
    blocked.mockRestore();
  }
  await click(button("Keep editing"));
  await type(input("#bkm-notes"), "");
  await click(button("Cancel"));
  await reopen();
  expect(host.textContent).not.toContain("Continue editing");
  expect(leavingNeedsWarning()).toBe(false);
});

it("does not put private notes back after sign-out clears this tab", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-notes"), "Before sign-out");
  signedIn = false;
  sessionStorage.clear();
  await type(input("#bkm-notes"), "After sign-out");
  await click(button("Save changes"));
  expect(store.edit).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it("warns if the latest edit couldn't be kept locally and keeps the form open during a save", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-notes"), "First words");
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  try {
    await type(input("#bkm-notes"), "Last words");
    expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toContain("draft");
    expect(leavingNeedsWarning()).toBe(true);
    const saving = reply();
    store.edit.mockReturnValueOnce(saving.promise);
    await click(button("Save changes"));
    expect(input("#bkm-notes").value).toBe("Last words");
    await saving.answer(false);
    expect(input("#bkm-notes").value).toBe("Last words");
  } finally {
    blocked.mockRestore();
  }
  await type(input("#bkm-notes"), "Recovered");
  await reopen();
  await click(button("Continue editing"));
  expect(input("#bkm-notes").value).toBe("Recovered");
});

it("warns at the first Undo when this pod can't keep deleted bookmarks", async () => {
  bin.available = false;
  await render();
  await rowAction("First", "Delete");
  const options = toast.mock.lastCall?.[1];
  expect(options.description).toContain("can't be undone");
  expect(options.description).not.toContain("30 days");
  expect(options.action.label).toBe("Undo");
  await click(link("Recently deleted"));
  expect(host.textContent).toContain("Your pod has no bin");
  expect(host.textContent).not.toContain("30 days");
  expect(bin.list).not.toHaveBeenCalled();
});

it("deletes at once, names the bookmark, and warns if the page closes before it is done", async () => {
  await render();
  await rowAction("First", "Delete");
  expect(store.remove).toHaveBeenCalledWith(["one"], expect.any(Function), expect.any(Function));
  expect(toast).toHaveBeenLastCalledWith(
    "Deleted 'First'",
    expect.objectContaining({ description: "It stays in Recently deleted for 30 days." }),
  );
  snapshot = { ...snapshot, saving: 1 };
  await render();
  const leave = new Event("beforeunload", { cancelable: true });
  dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  snapshot = { ...snapshot, saving: 0 };
  await render();
  const later = new Event("beforeunload", { cancelable: true });
  dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

it("reopens a refused edit over the newer version, keeping what the other device changed", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-title"), "Mine");
  const saving = reply();
  vi.mocked(store.edit).mockReturnValueOnce(saving.promise);
  await click(button("Save changes"));
  const theirs = { url: "https://example.org/", title: "First", notes: "From the phone" };
  snapshot = {
    ...snapshot,
    items: snapshot.items.map((item) => (item.id === "one" ? { ...item, data: theirs } : item)),
  };
  await saving.answer(false);
  expect(input("#bkm-title").value).toBe("Mine");
  expect(input("#bkm-notes").value).toBe("From the phone");
  await click(button("Save changes"));
  expect(store.edit).toHaveBeenLastCalledWith(["one"], { title: "Mine" }, theirs);
});

it("carries on from the newer version when it arrives while the editor is open", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-title"), "Mine");
  const theirs = { url: "https://example.org/", title: "Theirs", notes: "From the phone" };
  const others = snapshot.items.slice(1);
  snapshot = { ...snapshot, items: [{ id: "one", data: theirs }, ...others] };
  const refuse = () => {
    throw new Error("This bookmark changed while you were editing it.");
  };
  vi.mocked(store.edit).mockImplementationOnce(refuse);
  await click(button("Save changes"));
  expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toContain("changed");
  expect(input("#bkm-notes").value).toBe("From the phone");
  // Deleted elsewhere instead: the words stay to be copied.
  snapshot = { ...snapshot, items: others };
  vi.mocked(store.edit).mockImplementationOnce(refuse);
  await click(button("Save changes"));
  expect(document.body.textContent).toContain("deleted somewhere else");
  expect(input("#bkm-title").value).toBe("Mine");
});

it("keeps a failed edit until the editor that is open closes", async () => {
  await render();
  await rowAction("First", "Edit");
  await type(input("#bkm-title"), "Must come back");
  const saving = reply();
  vi.mocked(store.edit).mockReturnValueOnce(saving.promise);
  await click(button("Save changes"));
  await rowAction("Second", "Edit");
  await saving.answer(false);
  expect(input("#bkm-title").value).toBe("Second");
  await click(button("Cancel"));
  expect(input("#bkm-title").value).toBe("Must come back");
});

it("closes tag suggestions with the first Escape and the dialog with the next", async () => {
  snapshot.items = [
    { id: "one", data: { url: "https://example.org/", title: "First" } },
    { id: "two", data: { url: "https://example.net/", title: "Second", tags: ["garden"] } },
  ];
  await render();
  await rowAction("First", "Edit");
  const tags = input(".suite-tag-query");
  const pressEscape = () =>
    act(async () => {
      tags.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
  await act(async () => tags.focus());
  expect(document.querySelector("[role=listbox]")).not.toBeNull();
  await pressEscape();
  expect(document.querySelector("[role=listbox]")).toBeNull();
  expect(document.querySelector("[role=dialog]")).not.toBeNull();
  await pressEscape();
  expect(document.querySelector("[role=dialog]")).toBeNull();
});

it("adds several tags in one change and forgets the tags of a cancelled dialog", async () => {
  await render();
  await click(host.querySelector('[aria-label="Select First"]'));
  const addTag = async (tag: string) => {
    await act(async () => input(".suite-tag-query").focus());
    await type(input(".suite-tag-query"), `${tag},`);
  };
  await click(button("Add tags"));
  await addTag("stale");
  await click(button("Cancel"));
  await click(button("Add tags"));
  expect(document.querySelector(".suite-tag")).toBeNull();
  await addTag("a");
  await addTag("b");
  await click(button("Add tags", document.querySelector("[role=dialog]") as Element));
  expect(store.tag).toHaveBeenCalledExactlyOnceWith(["one"], ["a", "b"]);
});

it("puts the tag filter back when a rename could not be finished", async () => {
  snapshot.items = [{ id: "a", data: { url: "https://a.example/", tags: ["old"] } }];
  address = "tag=old";
  history.replaceState(null, "", "/bookmarks?tag=old");
  await render();
  const saving = reply();
  vi.mocked(store.retag).mockReturnValueOnce(saving.promise);
  await click(button("Manage"));
  await click(button("Rename old"));
  await type(field("New name for old"), "new");
  await click(button("Rename"));
  expect(location.search).toBe("?tag=new");
  await saving.answer(false);
  expect(location.search).toBe("?tag=old");
});

it("shows the title a shared link brings and drops it with the link", async () => {
  history.replaceState(null, "", "/bookmarks?add=https%3A%2F%2Fexample.com%2F&title=Your%20bank");
  await render();
  expect(field("Title").value).toBe("Your bank");
  await type(field("Link to save"), "https://example.com/other-page-here");
  expect(document.querySelector('[aria-label="Title"]')).toBeNull();
  await click(button("Save"));
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ data: expect.objectContaining({ title: "Other page here" }) }),
  ]);
});

it("leaves a half-typed link alone when another is pasted on the page", async () => {
  await render();
  await type(field("Link to save"), "example.com/half");
  await paste("https://example.com/a-whole-link");
  expect(store.add).toHaveBeenCalledOnce();
  expect(field("Link to save").value).toBe("example.com/half");
  // Already saved: "Save again" means the pasted one.
  await paste("https://example.org/#top");
  await click(button("Save again"));
  expect(store.add).toHaveBeenLastCalledWith([
    expect.objectContaining({ data: expect.objectContaining({ url: "https://example.org/#top" }) }),
  ]);
  expect(field("Link to save").value).toBe("example.com/half");
});

it("starts a bookmark from the sidebar or the phone's button", async () => {
  await render();
  const [first, second] = [...host.querySelectorAll("button")].filter(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === "New bookmark",
  );
  await act(async () => {
    first?.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(document.activeElement).toBe(field("Link to save"));
  field("Link to save").blur();
  await click(second ?? null);
  expect(document.activeElement).toBe(field("Link to save"));
});

it("reads a file handed over by Connect, and adds nothing until told to", async () => {
  function Give() {
    const hand = useHandFile();
    const file = new File(
      ['<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://new.example/">New</A></DL>'],
      "bookmarks.html",
    );
    return <button type="button" aria-label="Give" onClick={() => hand("bookmarks", file)} />;
  }
  await act(async () => root.render(<Give />));
  await click(button("Give"));
  await render();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("1 bookmark to import.");
  });
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("bookmarks.html");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain(
    "read on this device without visiting the saved sites",
  );
  expect(store.importBookmarks).not.toHaveBeenCalled();
});

it("does not import a link that is already saved under another spelling", async () => {
  await render();
  await menuAction("Bookmark options", "Import");
  const html =
    '<DL><DT><A HREF="http://www.example.org">Same</A><DT><A HREF="https://example.com/new">New</A></DL>';
  const picker = input("#bkm-import");
  Object.defineProperty(picker, "files", {
    value: [
      {
        name: "bookmarks.html",
        size: html.length,
        arrayBuffer: async () => new TextEncoder().encode(html).buffer,
      },
    ],
  });
  await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() =>
    expect(document.querySelector("[role=dialog] p[role=status]")?.textContent).toBe(
      "1 bookmark to import. 1 already saved.",
    ),
  );
});

it("offers a separate copy only for different imported notes and never changes a saved link", async () => {
  await render();
  await menuAction("Bookmark options", "Import");
  const csv = "url,note\nhttps://example.org,Raindrop note\nhttps://example.net,";
  const picker = input("#bkm-import");
  Object.defineProperty(picker, "files", {
    value: [
      {
        name: "saved.csv",
        size: csv.length,
        arrayBuffer: async () => new TextEncoder().encode(csv).buffer,
      },
    ],
  });
  const choose = () =>
    act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
  const check = () => document.querySelector("[role=dialog] [role=checkbox]");
  const submit = () =>
    button("Import bookmarks", document.querySelector("[role=dialog]") as Element);
  await choose();
  await vi.waitFor(() => expect(check()?.getAttribute("aria-checked")).toBe("false"));
  expect(submit().disabled).toBe(true);
  await click(check());
  expect(submit().disabled).toBe(false);
  await choose();
  await vi.waitFor(() => expect(check()?.getAttribute("aria-checked")).toBe("false"));
  expect(submit().disabled).toBe(true);
  await click(check());
  await click(submit());
  expect(store.importBookmarks).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      id: expect.not.stringMatching(/^(one|two)$/),
      data: expect.objectContaining({ notes: "Raindrop note", url: "https://example.org/" }),
    }),
  ]);
  expect(store.edit).not.toHaveBeenCalled();
});

const unsentKey = "suite.bookmarks.unsent.v1:https://me.example/#i\u0000https://me.example/";
const leftBehind = (id: string, url: string, more = {}) => ({
  id,
  data: { url, tags: [], created: "2026-12-24T10:00:00.000Z", archived: false, ...more },
});
// The list showed the link at once, so a reload before the pod had it lost what looked saved.
it("keeps a link until the pod has it, also when the page closing is what failed it", async () => {
  await render();
  const kept = () => JSON.parse(sessionStorage.getItem(unsentKey) ?? "[]").length;
  let answer = (_ok: boolean) => {};
  const slow = () => new Promise<boolean>((resolve) => (answer = resolve));
  vi.mocked(store.add).mockImplementationOnce(slow);
  await type(field("Link to save"), "example.com/slow");
  await click(button("Save"));
  expect(kept()).toBe(1);
  await act(async () => answer(true));
  expect(kept()).toBe(0);
  vi.useFakeTimers();
  vi.mocked(store.add).mockImplementationOnce(slow);
  await type(field("Link to save"), "example.com/cut-off");
  await click(button("Save"));
  await act(async () => answer(false));
  expect(kept()).toBe(1);
  // The link is back in the box, and a reload would empty that: the copy stays as long.
  await act(async () => vi.advanceTimersByTime(1000));
  expect(kept()).toBe(1);
  expect(field("Link to save").value).toBe("example.com/cut-off");
  await type(field("Link to save"), "");
  expect(kept()).toBe(0);
});

it("keeps a failed link for next time when the box can't take it back", async () => {
  sessionStorage.setItem(
    unsentKey,
    JSON.stringify(["a", "b"].map((id) => leftBehind(id, `https://example.com/${id}`))),
  );
  vi.useFakeTimers();
  vi.mocked(store.add).mockResolvedValue(false);
  await render();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(store.add).toHaveBeenCalledTimes(2);
  expect(field("Link to save").value).toBe("https://example.com/a");
  const kept = () =>
    JSON.parse(sessionStorage.getItem(unsentKey) ?? "[]").map(({ id }: { id: string }) => id);
  expect(kept()).toEqual(["a", "b"]);
  // Opening another app or account closes the box while the links are still being saved.
  const answers: ((ok: boolean) => void)[] = [];
  vi.mocked(store.add).mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  expect(store.add).toHaveBeenCalledTimes(4);
  await act(async () => root.unmount());
  await act(async () => {
    for (const answer of answers) answer(false);
  });
  await act(async () => vi.advanceTimersByTime(1000));
  expect(kept()).toEqual(["a", "b"]);
  root = createRoot(host);
  vi.mocked(store.add).mockImplementation(async () => true);
  await render();
  expect(store.add).toHaveBeenCalledTimes(6);
  expect(kept()).toEqual([]);
});

it("does not bring back a link that was deleted while it was still being saved", async () => {
  sessionStorage.setItem(unsentKey, JSON.stringify([leftBehind("one", "https://example.com/x")]));
  const writing = Promise.withResolvers<boolean>();
  vi.mocked(store.add).mockImplementationOnce(() => writing.promise);
  await render();
  expect(sessionStorage.getItem(unsentKey)).not.toBeNull();
  await rowAction("First", "Delete");
  expect(store.remove).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem(unsentKey)).toBeNull();
  await act(async () => writing.resolve(false));
  expect(field("Link to save").value).toBe("");
});

it.each([
  "read",
  "remove",
  "update",
])("does not claim deletion if this tab can't clear the unsent link (%s)", async (step) => {
  const items = [leftBehind("one", "https://example.com/x")];
  if (step === "update") items.push(leftBehind("unrelated", "https://example.com/y"));
  sessionStorage.setItem(unsentKey, JSON.stringify(items));
  const writing = Promise.withResolvers<boolean>();
  store.add.mockImplementation(() => writing.promise);
  await render();
  const method = step === "read" ? "getItem" : step === "remove" ? "removeItem" : "setItem";
  const refusal = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new Error("Unavailable");
  });
  try {
    await rowAction("First", "Delete");
  } finally {
    refusal.mockRestore();
    await act(async () => writing.resolve(false));
    store.add.mockResolvedValue(true);
  }
  expect(store.remove).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("delete"));
  expect(JSON.parse(sessionStorage.getItem(unsentKey) ?? "[]")).toEqual(items);
});

it.each([
  "available",
  "full",
])("Undo recovers a failed deleted link over new typing with storage %s", async (storage) => {
  const link = leftBehind("one", "https://example.com/x", {
    title: "My draft",
    notes: "Important",
  });
  sessionStorage.setItem(unsentKey, JSON.stringify([link]));
  const writing = Promise.withResolvers<boolean>();
  store.add.mockImplementationOnce(() => writing.promise);
  await render();
  await rowAction("First", "Delete");
  const undo = toast.mock.lastCall?.[1] as { action: { onClick: () => void } };
  snapshot = { ...snapshot, items: snapshot.items.slice(1) };
  await act(async () => writing.resolve(false));
  await type(field("Link to save"), "example.com/half");
  const blocked =
    storage === "full"
      ? vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
          throw new Error("Storage full");
        })
      : undefined;
  try {
    await act(async () => undo.action.onClick());
  } finally {
    blocked?.mockRestore();
  }
  expect(field("Link to save").value).toBe("https://example.com/x");
  expect(field("Notes").value).toBe("Important");
  expect(field("Title").value).toBe("My draft");
  if (storage === "full") expect(host.querySelector(".bkm-quick [role=alert]")).not.toBeNull();
  await click(button("Save"));
  expect(field("Link to save").value).toBe("example.com/half");
});

it("doesn't recreate an unsent link from a late Undo after the deletion committed", async () => {
  sessionStorage.setItem(unsentKey, JSON.stringify([leftBehind("one", "https://example.com/x")]));
  const writing = Promise.withResolvers<boolean>();
  store.add.mockImplementationOnce(() => writing.promise);
  await render();
  await rowAction("First", "Delete");
  const undo = toast.mock.lastCall?.[1] as { action: { onClick: () => void } };
  const [, commit] = store.remove.mock.lastCall as unknown as [string[], () => void];
  await act(async () => commit());
  snapshot = { ...snapshot, items: snapshot.items.slice(1) };
  await act(async () => writing.resolve(false));
  await act(async () => undo.action.onClick());
  expect(field("Link to save").value).toBe("");
  expect(sessionStorage.getItem(unsentKey)).toBeNull();
  await reopen();
  expect(store.add).toHaveBeenCalledOnce();
});

it("doesn't delete the only draft while a quick save has no copy in the pending list", async () => {
  await render();
  await type(field("Link to save"), "example.com/pending");
  const writing = Promise.withResolvers<boolean>();
  store.add.mockImplementationOnce(() => writing.promise);
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage full");
  });
  try {
    await click(button("Save"));
  } finally {
    blocked.mockRestore();
  }
  const [sent] = store.add.mock.lastCall as unknown as [{ id: string }[]];
  const id = sent[0]?.id;
  if (!id) throw new Error("Not sending");
  snapshot = {
    ...snapshot,
    items: [{ id, data: { title: "Pending", url: "https://example.com/pending" } }],
  };
  await render();
  await rowAction("Pending", "Delete");
  await act(async () => writing.resolve(false));
  expect(field("Link to save").value).toBe("example.com/pending");
  expect(store.remove).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("delete"));
  await reopen();
  expect(field("Link to save").value).toBe("example.com/pending");
});

it("doesn't offer Add details for a save that finished after the person deleted the link", async () => {
  sessionStorage.setItem(unsentKey, JSON.stringify([leftBehind("one", "https://example.com/x")]));
  const writing = Promise.withResolvers<boolean>();
  store.add.mockImplementationOnce(() => writing.promise);
  await render();
  await rowAction("First", "Delete");
  await act(async () => writing.resolve(true));
  expect(toast).not.toHaveBeenCalledWith(expect.stringContaining("Saved"), expect.anything());
});

it("finishes saving the links that an earlier page left, once the list is known", async () => {
  const items = [
    leftBehind("saved", "https://example.org/"),
    leftBehind("lost", "https://example.com/lost", { title: "Lost", tags: ["later"], notes: "n" }),
  ];
  sessionStorage.setItem(unsentKey, JSON.stringify(items));
  snapshot.status = "loading";
  await render();
  expect(store.add).not.toHaveBeenCalled();
  snapshot = { ...snapshot, status: "ready" };
  vi.mocked(store.add).mockResolvedValueOnce(false);
  await render();
  // The first is in the list: only its answer was lost.
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    { id: "lost", data: { ...items[1]?.data, created: new Date("2026-12-24T10:00:00.000Z") } },
  ]);
  // It failed again, and comes back as it was typed.
  expect(field("Link to save").value).toBe("https://example.com/lost #later");
  expect(field("Title").value).toBe("Lost");
  expect(field("Notes").value).toBe("n");
});

it("takes a link from the browser's button, with its title and the words chosen there", async () => {
  const page = { add: "https://example.com/", title: "Bread", note: "Chosen words" };
  history.replaceState(null, "", "/bookmarks?view=unread");
  location.hash = new URLSearchParams(page).toString();
  await render();
  expect(location.href).toMatch(/\/bookmarks\?view=unread$/);
  expect(field("Notes").value).toBe("Chosen words");
  vi.mocked(store.add).mockResolvedValueOnce(false);
  await click(button("Save"));
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      data: expect.objectContaining({ title: "Bread", notes: "Chosen words" }),
    }),
  ]);
  // A failed save gives back all of it, not only the link.
  expect(field("Title").value).toBe("Bread");
  expect(field("Notes").value).toBe("Chosen words");
});

it("shows one site's links when its name is pressed, without naming it in the address", async () => {
  await render();
  await click(button("example.net"));
  expect(titles()).toEqual(["Second"]);
  expect(location.search).toBe("");
  await click(button("Stop showing only example.net"));
  expect(titles()).toHaveLength(2);
});

it("starts the sidebar with the most used tags and offers the rest", async () => {
  snapshot.items = Array.from({ length: 30 }, (_, index) => ({
    id: `${index}`,
    data: {
      url: `https://example.org/${index}`,
      tags: Array.from({ length: index + 1 }, (_, tag) => `tag-${`${tag}`.padStart(2, "0")}`),
    },
  }));
  await render();
  const names = () => host.querySelectorAll("[aria-label='Bookmark tags'] a").length;
  expect(names()).toBe(20);
  await click(button("Show all 30 tags"));
  expect(names()).toBe(30);
  await click(button("Show fewer tags"));
  expect(names()).toBe(20);
});

it("shows how far a long change has come, and the bookmarks that arrived while opening", async () => {
  snapshot = {
    ...snapshot,
    status: "loading",
    saving: 1,
    progress: { done: 1200, total: 3000 },
  };
  await render();
  expect(titles()).toHaveLength(2);
  expect(host.textContent).toContain("Loading more bookmarks…");
  expect(host.textContent).toContain("Saved 1,200 of 3,000 bookmarks.");
});

it("explains the browser button and copies its code", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await render();
  await menuAction("Bookmark options", "Save from your browser");
  const dialog = document.querySelector("[role=dialog]") as Element;
  expect(dialog.querySelector("a")?.getAttribute("href")).toMatch(/^javascript:/);
  writeText.mockRejectedValueOnce(new Error("denied"));
  await click(button("Copy", dialog));
  expect(dialog.querySelector("[role=status]")?.textContent).toContain("Couldn't copy");
  await click(button("Copy", dialog));
  expect(writeText).toHaveBeenLastCalledWith(dialog.querySelector("a")?.getAttribute("href"));
  expect(dialog.querySelector("[role=status]")?.textContent).toBe("Copied.");
});
it("keeps the help under the link box in place, so the list never jumps from under a click", () => {
  const css = readFileSync("src/apps/bookmarks/components/bookmarks.css", "utf8");
  expect(css).not.toMatch(/\.bkm-quick-help\s*\{[^}]*display:/);
});

it("ties the message about a bad link to the box, and takes the reader back there", async () => {
  await render();
  const box = field("Link to save");
  await type(box, "buy some bread");
  await click(button("Save"));
  const described = () =>
    (box.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
  expect(described()).toEqual([
    expect.stringContaining("doesn't look like a link"),
    expect.stringContaining("Add tags after the link"),
  ]);
  expect(document.activeElement).toBe(box);
  await type(box, "example.com");
  expect(described()).toEqual([expect.stringContaining("Add tags after the link")]);
});

it("saves a copied link with one press, and shows nothing else that was copied", async () => {
  const readText = vi.fn(async () => "Worth a read: https://example.com/slow-bread-at-home.");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  await render();
  const pasteCopied = () => click(button("Paste and save the link you copied"));
  await pasteCopied();
  expect(store.add).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      data: expect.objectContaining({ url: "https://example.com/slow-bread-at-home" }),
    }),
  ]);
  readText.mockResolvedValueOnce("hunter2");
  await pasteCopied();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("isn't a link");
  expect(host.innerHTML).not.toContain("hunter2");
  readText.mockRejectedValueOnce(new Error("denied"));
  await pasteCopied();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Paste the link into the box");
  expect(store.add).toHaveBeenCalledOnce();
  await type(field("Link to save"), "e");
  expect(host.querySelector(".bkm-paste")).toBeNull();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("saves a copied link once when Paste is pressed again while the browser asks", async () => {
  let allow = (_text: string) => {};
  const readText = vi.fn(() => new Promise<string>((resolve) => (allow = resolve)));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  await render();
  await click(button("Paste and save the link you copied"));
  await click(button("Paste and save the link you copied"));
  await act(async () => allow("https://example.com/once"));
  expect(readText).toHaveBeenCalledOnce();
  expect(store.add).toHaveBeenCalledOnce();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("says how long ago a recent bookmark was saved, with the day at hand", async () => {
  const day = 86_400_000;
  snapshot.items = [
    { id: "a", data: { url: "https://a.example/", created: new Date(Date.now() - 2 * day) } },
    { id: "b", data: { url: "https://b.example/", created: new Date(Date.now() - 60 * day) } },
  ];
  await render();
  const times = [...host.querySelectorAll(".bkm-item time")];
  expect(times.map((time) => time.textContent)).toEqual([
    "2 days ago",
    times[1]?.getAttribute("title"),
  ]);
  expect(times[0]?.getAttribute("title")).toMatch(/\d{4}/);
});

const inBin = (name: string, days: number) => ({
  url: `${bin.folder}${name}.ttl`,
  etag: '"1"',
  original: `https://me.example/bookmarks/${name}.ttl`,
  deletedAt: new Date(Date.now() - days * 86_400_000),
  data: { url: `https://${name}.example/`, title: name },
});
const inBinTitles = () => [...host.querySelectorAll(".bkm-deleted h2")].map((n) => n.textContent);
it("lists what was deleted, restores one, deletes one for good and keeps the focus in the list", async () => {
  bin.list.mockResolvedValue({
    items: [inBin("a", 0), inBin("b", 3), inBin("c", 4), inBin("old", 31)],
    unreadable: 1,
  });
  await render();
  await click(link("Recently deleted"));
  expect(location.search).toBe("?view=deleted");
  expect(inBinTitles()).toEqual(["a", "b", "c"]);
  expect(host.textContent).toContain("Deleted 3 days ago, deleted for good in 27 days");
  expect(host.textContent).toContain("1 deleted item couldn't be read");
  expect(bin.remove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ etag: '"1"' }));
  // The library, with its search, counts and selection, is not on screen.
  expect(host.querySelector(".bkm-quick")?.closest("[hidden]")).not.toBeNull();
  await click(button("Restore a"));
  expect(bin.restore).toHaveBeenCalledOnce();
  expect(store.reload).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button("Restore b"));
  expect(host.querySelector(".bkm-deleted-status")?.textContent).toBe("Restored 'a'.");
  await click(button("Delete for good: c"));
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain(
    "Delete 'c' for good?",
  );
  await click(button("Delete for good"));
  expect(inBinTitles()).toEqual(["b"]);
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Restore b")));
  expect(host.querySelector(".bkm-deleted-status")?.textContent).toBe("Deleted 'c' for good.");
  await click(button("All bookmarks"));
  expect(location.search).toBe("");
  expect(host.querySelector(".bkm-quick")?.closest("[hidden]")).toBeNull();
});
it("empties the bin after saying how many go, and says when some could not", async () => {
  address = "view=deleted";
  bin.list.mockResolvedValue({ items: [inBin("a", 1), inBin("b", 2)], unreadable: 0 });
  bin.remove.mockRejectedValueOnce(new Error("offline"));
  await render();
  await click(button("Empty bin"));
  const dialog = () => document.querySelector("[role=alertdialog]") as HTMLElement;
  expect(dialog().textContent).toContain("This deletes 2 bookmarks for good.");
  await click(button("Empty bin", dialog()));
  expect(inBinTitles()).toEqual(["a"]);
  expect(toast.error).toHaveBeenCalledWith("1 bookmark couldn't be deleted for good. Try again.");
  await click(button("Empty bin"));
  await click(button("Empty bin", dialog()));
  expect(host.textContent).toContain("Nothing deleted recently");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Recently deleted"));
});
it.each([1, 2])("doesn't claim a restored bookmark was deleted when removing %i", async (count) => {
  address = "view=deleted";
  bin.list.mockResolvedValue({
    items: [inBin("a", 1), inBin("b", 2)].slice(0, count),
    unreadable: 0,
  });
  bin.remove.mockResolvedValueOnce("gone");
  await render();
  await click(button("Empty bin"));
  await click(button("Empty bin", document.querySelector("[role=alertdialog]") as HTMLElement));
  await vi.waitFor(() =>
    expect(host.querySelector(".bkm-deleted-status")?.textContent).toBe(
      count === 1
        ? "1 bookmark had already left Recently deleted."
        : "1 bookmark deleted for good. 1 bookmark had already left Recently deleted.",
    ),
  );
  expect(store.reload).toHaveBeenCalledOnce();
  expect(inBinTitles()).toEqual([]);
});
it("offers another try when the bin can't be read, and a restore that failed comes back", async () => {
  address = "view=deleted";
  bin.list.mockRejectedValueOnce(new Error("offline"));
  await render();
  bin.list.mockResolvedValue({ items: [inBin("a", 1)], unreadable: 0 });
  await click(button("Retry"));
  bin.restore.mockRejectedValueOnce(new Error("offline"));
  await click(button("Restore a"));
  expect(toast.error).toHaveBeenCalledWith("Couldn't restore 'a'. Try again.");
  expect(inBinTitles()).toEqual(["a"]);
  expect(store.reload).not.toHaveBeenCalled();
});

it("distinguishes access refusals when listing, restoring and deleting for good", async () => {
  address = "view=deleted";
  bin.list.mockRejectedValueOnce({ status: 403 });
  await render();
  expect(host.textContent).toContain("You don't have access");
  expect(host.textContent).not.toContain("Check your connection");
  bin.list.mockResolvedValue({ items: [inBin("a", 1)], unreadable: 0, incomplete: true });
  await click(button("Try again"));
  expect(host.textContent).toContain("Some items may be missing");
  bin.restore.mockRejectedValueOnce({ code: "forbidden" });
  await click(button("Restore a"));
  expect(toast.error).toHaveBeenLastCalledWith("You don't have access.");
  bin.remove.mockRejectedValueOnce({ status: 403 });
  await click(button("Delete for good: a"));
  await click(button("Delete for good"));
  expect(toast.error).toHaveBeenCalledTimes(2);
  expect(toast.error).toHaveBeenLastCalledWith("You don't have access.");
  expect(inBinTitles()).toEqual(["a"]);
});
it("reports a refused 30-day deletion and clears the warning once it succeeds", async () => {
  address = "view=deleted";
  bin.list.mockResolvedValue({ items: [inBin("old", 31)], unreadable: 0 });
  bin.remove.mockRejectedValueOnce({ status: 403 });
  await render();
  expect(host.textContent).toContain("You don't have access.");
  expect(host.textContent).toContain("Some older bookmarks couldn't be deleted for good.");
  expect(host.textContent).not.toContain("Nothing deleted recently");
  await click(button("Try again"));
  expect(bin.remove).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("You don't have access.");
  expect(host.textContent).toContain("Nothing deleted recently");
});

it.each([
  "fails",
  "succeeds",
])("a restore that %s after closing cannot notify the next account", async (outcome) => {
  address = "view=deleted";
  const pending = Promise.withResolvers<string>();
  bin.list.mockResolvedValue({ items: [inBin("Private", 1)], unreadable: 0 });
  bin.restore.mockReturnValueOnce(pending.promise);
  await render();
  await click(button("Restore Private"));
  expect(bin.restore).toHaveBeenCalledOnce();
  expect(inBinTitles()).toEqual([]);
  await act(async () => root.render(null));
  toast.error.mockClear();
  await act(async () => {
    if (outcome === "fails") pending.reject(new Error("Timeout"));
    else pending.resolve("Restored");
  });
  expect(toast.error).not.toHaveBeenCalled();
  expect(store.reload).not.toHaveBeenCalled();
});

it.each([
  "fails",
  "succeeds",
])("a restore that %s during an account switch stays private before the page closes", async (outcome) => {
  address = "view=deleted";
  const pending = Promise.withResolvers<string>();
  bin.list.mockResolvedValue({ items: [inBin("Private", 1)], unreadable: 0 });
  bin.restore.mockReturnValueOnce(pending.promise);
  await render();
  await click(button("Restore Private"));
  expect(bin.restore).toHaveBeenCalledOnce();
  signedIn = false;
  await act(async () => {
    if (outcome === "fails") pending.reject(new Error("Timeout"));
    else pending.resolve("Restored");
  });
  expect(toast.error).not.toHaveBeenCalled();
  expect(store.reload).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Private");
});

it("tracks a touch browser's keyboard while saving a bookmark", async () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
  const listen = vi.spyOn(viewport, "addEventListener");
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, removeListener() {} }));
  await act(async () =>
    root.render(
      <>
        <WebKeyboard />
        <BookmarksApp />
      </>,
    ),
  );
  expect(listen.mock.calls.filter(([type]) => type === "resize")).toHaveLength(1);
  const html = document.documentElement;
  field("Link to save").focus();
  Object.assign(viewport, { height: 380, offsetTop: 110 });
  viewport.dispatchEvent(new Event("resize"));
  expect(html.getAttribute("data-phone-keyboard")).toBe("");
  expect(html.style.getPropertyValue("--keyboard-inset")).toBe("310px");
  expect(html.style.getPropertyValue("--keyboard-offset")).toBe("110px");
  await act(async () => root.render(null));
  expect(html.hasAttribute("data-phone-keyboard")).toBe(false);
});

it("keeps a bookmark available to retry while the original move finishes", async () => {
  address = "view=deleted";
  bin.list.mockResolvedValue({ items: [inBin("Moving", 1)], unreadable: 0 });
  bin.restore.mockRejectedValueOnce(new BinMovePendingError());
  await render();
  await click(button("Restore Moving"));
  expect(toast.error).toHaveBeenCalledWith(
    "This item is still being moved. Try again in a moment.",
  );
  expect(inBinTitles()).toEqual(["Moving"]);
  await click(button("Restore Moving"));
  expect(store.reload).toHaveBeenCalledOnce();
});
