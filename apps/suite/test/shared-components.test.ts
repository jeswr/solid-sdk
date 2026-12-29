// AUTHORED-BY Codex GPT-6.1-Sol

import { type SharedItem, sharedAccountKey } from "@jeswr/suite-sdk/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encodeRef } from "@/lib/refs";
import { act, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({
  items: [] as SharedItem[],
  storageUrl: "https://bob.example/",
  loading: false,
  error: false,
  failure: undefined as string | undefined,
  truncated: undefined as { limit: number } | undefined,
  remove: vi.fn(),
  restore: vi.fn(),
  refresh: vi.fn(),
  session: { webId: "alice" } as { webId: string; mode?: string },
}));
const toast = vi.hoisted(() => vi.fn());
const names = vi.hoisted(() => vi.fn(async () => "Bob Meadow"));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("../src/lib/profile/display-name", () => ({ resolveDisplayName: names }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("app=docs") }));
vi.mock("../src/apps/home/components/home-app", () => ({
  useHomeSession: () => state.session,
}));
vi.mock("../src/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: string }) => h("h1", {}, children),
}));
vi.mock("../src/lib/shared/use-shared-items", () => ({ useSharedItems: () => state }));

import { useHiddenSharedItems } from "../src/lib/shared/hidden";
import { SharedCard } from "../src/lib/shared/shared-card";
import { SharedPage } from "../src/lib/shared/shared-page";

beforeEach(() => {
  localStorage.clear();
  state.loading = false;
  state.error = false;
  state.failure = undefined;
  state.truncated = undefined;
  state.remove.mockReset();
  state.session = { webId: "alice" };
  toast.mockReset();
  names.mockClear();
  state.items = Array.from(
    { length: 6 },
    (_, i): SharedItem => ({
      url: `https://bob.example/docs/${i}.ttl`,
      name: `Plan ${i}`,
      app: i === 5 ? "sheets" : "docs",
      kind: "document",
      sharedBy: "https://bob.example/#me",
      sharedAt: "2026-11-01T12:00:00Z",
      role: "Editor",
      source: "inbox",
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

it("Home shows the latest five with real links and the shared page filters and removes", async () => {
  const card = await mount(h(SharedCard));
  expect(card.host.querySelectorAll("li")).toHaveLength(5);
  expect(card.host.querySelector("li p")?.textContent).toMatch(
    /^bob\.example shared a document · \d+ days? ago$/,
  );
  expect(card.host.textContent?.split("They haven't been checked.")).toHaveLength(2);
  // On a real pod a sender is only a claim: nothing is fetched from its address.
  expect(names).not.toHaveBeenCalled();
  expect(card.host.querySelector('a[href="/shared"]')?.textContent).toBe("View all shared items");
  await card.unmount();
  const view = await mount(h(SharedPage));
  expect(view.host.querySelectorAll("li")).toHaveLength(5);
  const buttons = () => [...view.host.querySelectorAll("button")];
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Clear")
      ?.click(),
  );
  expect(view.host.querySelectorAll("li")).toHaveLength(6);
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Sheets")
      ?.click(),
  );
  expect(view.host.querySelectorAll("li")).toHaveLength(1);
  expect(view.host.querySelector('a[href^="/docs/d/"]')).not.toBeNull();
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Remove")
      ?.click(),
  );
  expect(state.remove).toHaveBeenCalledWith(state.items[5]?.url);
  expect(toast).toHaveBeenCalledWith("Removed Plan 5 from Shared with me", expect.anything());
  await view.unmount();
});

it("opens a shared calendar in Calendar, and says that one event opens as a file", async () => {
  const [first, second, third] = state.items as [SharedItem, SharedItem, SharedItem];
  state.items = [
    { ...first, url: "https://bob.example/calendar/work.ttl", app: "calendar", kind: "calendar" },
    { ...second, url: "https://bob.example/calendar/1.ttl", app: "calendar", kind: "event" },
    third,
  ];
  const card = await mount(h(SharedCard));
  const rows = [...card.host.querySelectorAll("li")];
  const links = (row?: Element) =>
    [...(row?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"));
  expect(links(rows[0])).toContain(
    `/calendar/shared?calendar=${encodeRef("https://bob.example/calendar/work.ttl")}`,
  );
  expect(rows[1]?.textContent).toContain("One event opens as a file in Drive.");
  expect(links(rows[1]).some((href) => href?.startsWith("/drive/p/"))).toBe(true);
  expect(links(rows[1]).some((href) => href?.startsWith("/calendar/"))).toBe(false);
  expect(rows[2]?.textContent).not.toContain("opens as a file");
  await card.unmount();
});

// 504-F9: focus, announcements and Undo after Remove.
it("moves focus after Remove, announces each removal and offers Undo for a local hide", async () => {
  const removeFirst = () => {
    const removed = state.items.shift() as SharedItem;
    return removed;
  };
  state.remove.mockImplementation(() => {
    removeFirst();
    return true;
  });
  const view = await mount(h(SharedPage));
  // The usual corner message announces each removal and holds Undo (cross-app finding 23).
  const message = () => toast.mock.lastCall as [string, { action?: { onClick(): void } }];
  const removeButton = () =>
    [...view.host.querySelectorAll("button")].find((b) => b.textContent === "Remove");
  await act(async () => removeButton()?.click());
  await view.render(h(SharedPage));
  expect(message()[0]).toBe("Removed Plan 0 from Shared with me");
  // The row that took the removed one's place has focus, not the page body.
  expect(document.activeElement?.textContent).toBe("Plan 1");
  await act(async () => removeButton()?.click());
  await view.render(h(SharedPage));
  expect(toast).toHaveBeenCalledTimes(2);
  expect(message()[0]).toBe("Removed Plan 1 from Shared with me");
  await act(async () => message()[1].action?.onClick());
  expect(state.restore).toHaveBeenCalledWith("https://bob.example/docs/1.ttl");
  // A Tasks project removal is not a hide: no Undo. The last row's removal keeps focus in place.
  state.items = [state.items[0] as SharedItem];
  state.remove.mockImplementation(() => {
    removeFirst();
    return false;
  });
  await view.render(h(SharedPage));
  await act(async () => removeButton()?.click());
  await view.render(h(SharedPage));
  expect(message()[1].action).toBeUndefined();
  expect(document.activeElement?.className).toBe("shared-content");
  expect(document.activeElement?.textContent).toContain("No shared items for these apps");
  await view.unmount();
});

it("never renders a row link without an accessible name", async () => {
  state.items = [
    { ...(state.items[0] as SharedItem), name: "  ", url: "https://bob.example/docs/notes.ttl" },
    { ...(state.items[1] as SharedItem), name: "", url: "https://bob.example/docs/%20" },
  ];
  const view = await mount(h(SharedCard));
  expect([...view.host.querySelectorAll("a.shared-name")].map((a) => a.textContent)).toEqual([
    "notes.ttl",
    "bob.example",
  ]);
  await view.unmount();
});

it("renders loading, error/retry, and empty states", async () => {
  state.loading = true;
  let view = await mount(h(SharedPage));
  expect(view.host.querySelector('[aria-label="Loading shared items"]')).not.toBeNull();
  await view.unmount();
  state.loading = false;
  state.items = [];
  // An empty inbox is an empty state; a failed read is an error with Retry, never "Nothing shared".
  view = await mount(h(SharedPage));
  expect(view.host.textContent).toContain("No shared items for these apps");
  expect(view.host.textContent).not.toContain("Retry");
  await view.unmount();
  state.error = true;
  state.failure = "network";
  view = await mount(h(SharedPage));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "Can't reach your storage",
  );
  expect(view.host.textContent).not.toContain("Nothing shared");
  expect(view.host.textContent).not.toContain("No shared items");
  await act(async () =>
    [...view.host.querySelectorAll("button")].find((b) => b.textContent === "Retry")?.click(),
  );
  expect(state.refresh).toHaveBeenCalled();
  await view.unmount();
  const card = await mount(h(SharedCard));
  expect(card.host.textContent).toContain("Can't reach your storage");
  expect(card.host.textContent).not.toContain("Nothing shared with you yet");
  await card.unmount();
  state.failure = "forbidden";
  view = await mount(h(SharedPage));
  expect(view.host.textContent).toContain("Retry");
  expect(view.host.textContent).not.toContain("No shared items");
  await view.unmount();
  state.failure = "lws-no-ldn";
  view = await mount(h(SharedPage));
  expect(view.host.textContent).toContain("can't list announcements");
  expect(view.host.textContent).not.toContain("Retry");
  await view.unmount();
});

it("says when only the most recent inbox notifications were read", async () => {
  state.truncated = { limit: 100 };
  const view = await mount(h(SharedPage));
  expect(view.host.textContent).toContain("Showing the most recent 100 inbox notifications");
  await view.unmount();
  state.truncated = undefined;
  const none = await mount(h(SharedPage));
  expect(none.host.textContent).not.toContain("most recent");
  await none.unmount();
});

it("keeps hidden items per account, handles disabled storage, and fences retained removals", async () => {
  let owner = "shared-test-alice";
  let current!: ReturnType<typeof useHiddenSharedItems>;
  function Probe() {
    current = useHiddenSharedItems(owner);
    return h("p", {}, String(current.hidden.length));
  }
  const view = await mount(h(Probe));
  const retained = current.remove;
  await act(async () => current.remove("https://bob.example/a"));
  expect(current.hidden).toEqual([{ url: "https://bob.example/a", hiddenAt: expect.any(String) }]);
  expect(localStorage.getItem(sharedAccountKey(owner))).toContain("https://bob.example/a");
  owner = "shared-test-bob";
  await view.render(h(Probe));
  expect(current.hidden).toEqual([]);
  await act(async () => retained("https://bob.example/should-not-hide"));
  expect(current.hidden).toEqual([]);
  const storage = Object.getPrototypeOf(localStorage);
  vi.spyOn(storage, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  await act(async () => current.remove("https://bob.example/b"));
  expect(current.hidden).toEqual([{ url: "https://bob.example/b", hiddenAt: expect.any(String) }]);
  await view.unmount();
  const old = current.remove;
  await act(async () => old("https://bob.example/c"));
  expect(localStorage.getItem(sharedAccountKey("shared-test-alice"))).not.toContain(
    "should-not-hide",
  );
});

it("Home flags a claimed sender on a different pod and previews the resource", async () => {
  state.items = [
    {
      ...(state.items[0] as SharedItem),
      sharedBy: "https://evil.example/#me",
      fromAnotherPod: true,
    },
  ];
  const view = await mount(h(SharedCard));
  expect(view.host.querySelector("li p")?.textContent).toMatch(
    /^evil\.example shared a document · kept on bob\.example · /,
  );
  expect(view.host.querySelector('li a[href^="/drive/p/"]')).not.toBeNull();
  await view.unmount();
});

it("shows the suite's own roles as badges and quotes anything else a sender wrote", async () => {
  const base = state.items[0] as SharedItem;
  state.items = ["editor", "manager (direct role on this folder’s co…", "Verified"].map(
    (role, i) => ({
      ...base,
      url: `https://bob.example/role-${i}`,
      role,
    }),
  );
  const view = await mount(h(SharedCard));
  const rows = [...view.host.querySelectorAll("li")].map((row) => row.textContent);
  expect(rows[0]).toMatch(/Editor$/);
  expect(rows[1]).toMatch(/Manager$/);
  expect(rows[2]).toMatch(/Says: “Verified”$/);
});

it("tells the demo's shares as sentences, with the friends' names and no addresses", async () => {
  const hour = 3_600_000;
  state.session = { webId: "https://alice.demo.pod/profile/card#me", mode: "demo" };
  state.items = [
    {
      ...(state.items[0] as SharedItem),
      url: "https://friends.demo.pod/docs/launch.ttl",
      sharedBy: "https://bob.demo.pod/profile/card#me",
      fromAnotherPod: true,
      sharedAt: new Date(Date.now() - hour).toISOString(),
    },
    {
      url: "https://friends.demo.pod/x/",
      name: "Pictures",
      app: "drive",
      kind: "folder",
      source: "inbox",
    },
    {
      url: "https://friends.demo.pod/y.bin",
      name: "Map",
      app: "drive",
      kind: "file",
      source: "opened",
      sharedAt: "not a date",
    },
  ];
  const view = await mount(h(SharedCard));
  await vi.waitFor(() =>
    expect([...view.host.querySelectorAll("li p")].map((row) => row.textContent)).toEqual([
      "Bob Meadow shared a document · 1 hour ago",
      "Someone shared a folder",
      "You opened a file",
    ]),
  );
  await view.unmount();
});
