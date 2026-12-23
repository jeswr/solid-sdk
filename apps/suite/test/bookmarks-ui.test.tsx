// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BookmarksApp } from "../src/apps/bookmarks/components/bookmarks-app";
import type { LibrarySnapshot } from "../src/apps/bookmarks/state/library-store";

let snapshot: LibrarySnapshot;
const retryImport = vi.hoisted(() => vi.fn());
const store = vi.hoisted(() => ({
  add: vi.fn(async () => true),
  edit: vi.fn(async () => true),
  tag: vi.fn(async () => true),
  retag: vi.fn(async () => true),
  remove: vi.fn(() => () => {}),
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
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: {} }),
}));
vi.mock("../src/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  AppFrame: ({ children, sidebar }: { children: ReactNode; sidebar: ReactNode }) => (
    <div>
      {sidebar}
      {children}
    </div>
  ),
}));
vi.mock("../src/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = (label: string) => {
  const found = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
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
  await paste("https://example.com/another-long-page", field("Search bookmarks"));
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
  expect(toast.dismiss).toHaveBeenCalledOnce();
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
  await click(button("y1", host.querySelector("nav[aria-label='Bookmark tags']") as Element));
  expect(titles()).toEqual(["A"]);
  expect(location.search).toBe("?view=unread&tag=x&tag=y");
  history.replaceState(null, "", "/bookmarks?tag=y");
  await act(async () => {
    dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(titles()).toEqual(["A", "C"]);
});

it("highlights a search and waits for a pause before writing it to the address", async () => {
  vi.useFakeTimers();
  await render();
  await type(field("Search bookmarks"), "fir");
  expect(titles()).toEqual(["First"]);
  expect(host.querySelector(".bkm-item mark")?.textContent).toBe("Fir");
  expect(location.search).toBe("");
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(location.search).toBe("?q=fir");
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
  await click(button("Edit First"));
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
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(100);
  await click(button("Show 30 more"));
  expect(host.querySelectorAll(".bkm-item")).toHaveLength(130);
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
  const unread = Array.from(host.querySelectorAll("nav[aria-label='Bookmark views'] button")).find(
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
