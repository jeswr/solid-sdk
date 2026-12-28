// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import {
  isAppName,
  isRecordablePath,
  parseRecentItems,
  RECENT_LIMIT,
  type RecentItem,
  recentHref,
  recordRecentItem,
  savedRecentItems,
} from "../src/shell/lib/recent-items";
import { clearRecentItems, recentItemsKey } from "../src/shell/lib/recent-items-storage";

const now = new Date("2026-11-01T12:00:00Z");
const item = (href: string, title = "Search"): RecentItem => ({
  title,
  href,
  viewedAt: now.toISOString(),
});

describe("recent items", () => {
  it("clears one account or every recent index while retaining pending outboxes", () => {
    const entries = new Map([
      [recentItemsKey("one"), "[]"],
      [recentItemsKey("two"), "[]"],
      ["suite.outbox.v1.one", "unsent"],
    ]);
    const storage = {
      get length() {
        return entries.size + 1;
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      removeItem: (key: string) => entries.delete(key),
    };
    clearRecentItems(storage, "one");
    expect([...entries.keys()]).toEqual([recentItemsKey("two"), "suite.outbox.v1.one"]);
    clearRecentItems(storage);
    expect([...entries.keys()]).toEqual(["suite.outbox.v1.one"]);
  });

  it("offers only recent pages saved in the shell or page caches", async () => {
    const items = [item("/docs"), item("/tasks"), item("/missing")];
    const cacheStorage = {
      keys: async () => ["suite-pages-v1", "app-shell-v1", "unrelated"],
      match: vi.fn(async (href: RequestInfo | URL, options?: MultiCacheQueryOptions) =>
        (href === "/docs" && options?.cacheName === "suite-pages-v1") ||
        (href === "/tasks" && options?.cacheName === "app-shell-v1")
          ? new Response("saved")
          : undefined,
      ),
    };
    expect(await savedRecentItems(items, cacheStorage)).toEqual(items.slice(0, 2));
    expect(
      cacheStorage.match.mock.calls.some(([, options]) => options?.cacheName === "unrelated"),
    ).toBe(false);
    cacheStorage.match.mockRejectedValue(new Error("blocked"));
    expect(await savedRecentItems(items, cacheStorage)).toEqual([]);
  });
  it("keeps only what names an item from the query", () => {
    expect(recentHref("/slides", "?panel=notes&deck=a%20b")).toBe("/slides?deck=a+b");
    expect(recentHref("/slides", "?deck=")).toBe("/slides");
    expect(recentHref("/search", "?q=private")).toBe("/search");
    expect(isRecordablePath("/slides?deck=a+b")).toBe(true);
    for (const href of ["/search?q=private", "/slides?panel=notes", "/slides?deck=a b", "/slides?"])
      expect(isRecordablePath(href)).toBe(false);
  });
  it("looks for an item's page by its path", async () => {
    const match = vi.fn(async (href: RequestInfo | URL) =>
      href === "/slides" ? new Response("saved") : undefined,
    );
    const items = [item("/slides?deck=one")];
    expect(await savedRecentItems(items, { keys: async () => ["suite-pages-v1"], match })).toEqual(
      items,
    );
  });
  it("keys the index per account and keeps twenty", () => {
    expect(recentItemsKey("demo")).toBe("suite.recent.v1.demo");
    expect(RECENT_LIMIT).toBe(20);
  });

  it.each([
    ["/search", true],
    ["/drive/f/aHR0cHM6Ly9leGFtcGxlLm9yZy8", true],
    ["/settings/account", true],
    ["/offlineish", true],
    ["search", false],
    ["//evil.example/", false],
    ["/a//b", false],
    ["/search?q=secret", false],
    ["/docs#heading", false],
    ["/a\\b", false],
    ["/a b", false],
    ["/a\u0000", false],
    ["/_next/static/chunk.js", false],
    ["/api/thing", false],
    ["/offline", false],
    ["/signin", false],
    ["/dev/components", false],
    ["/auth/callback.html", false],
  ])("recordable %j → %s", (href, expected) => expect(isRecordablePath(href)).toBe(expected));

  it("moves a revisited page to the front, trims titles and caps the list", () => {
    const first = recordRecentItem([], { title: "  Search  ", href: "/search" }, now);
    expect(first).toEqual([item("/search")]);
    const second = recordRecentItem(first, { title: "Notifications", href: "/notifications" }, now);
    const again = recordRecentItem(second, { title: "Search", href: "/search" }, now);
    expect(again.map((entry) => entry.href)).toEqual(["/search", "/notifications"]);
    expect(recordRecentItem(again, { title: "x".repeat(200), href: "/x" }, now)[0]?.title).toBe(
      "x".repeat(120),
    );
    const capped = recordRecentItem(again, { title: "Settings", href: "/settings" }, now, 2);
    expect(capped.map((entry) => entry.href)).toEqual(["/settings", "/search"]);
  });

  // AUTHORED-BY Claude Opus 5.6
  it.each([
    ["/docs/d/1", "Launch plan · Docs · Solid Suite", "Launch plan"],
    ["/docs/d/1", "Plan · v2 · Docs · Solid Suite", "Plan · v2"],
    ["/docs/d/1", "Plan · Dokumente · Solid Suite", "Plan"],
    ["/docs/d/1", "Launch plan", "Launch plan"],
    ["/notifications", "Notifications · Solid Suite", "Notifications"],
    ["/notifications", "Notifications · Home · Solid Suite", "Notifications"],
    ["/settings/account", "Account · Settings · Solid Suite", "Account · Settings"],
    ["/docs/d/1", "Docs · Solid Suite", "Docs"],
    // A page in Home's frame that named itself after it.
    ["/permissions", "Home · Solid Suite", "Permissions"],
    ["/elsewhere", "Home · Solid Suite", "Home"],
  ])("names %s, titled %j, %j", (href, title, name) => {
    expect(recordRecentItem([], { title, href }, now)).toEqual([item(href, name)]);
    // Entries written before names were shortened read the same.
    expect(parseRecentItems(JSON.stringify([item(href, title)]))).toEqual([item(href, name)]);
  });

  it("lists an app's pages without a name of their own once, and never the suite's name", () => {
    const list = [
      item("/docs/d/1", "Docs · Solid Suite"),
      item("/docs/d/2", "Docs · Solid Suite"),
      item("/docs/d/3", "Notes to self · Docs · Solid Suite"),
      item("/mail", "Mail · Solid Suite"),
      item("/search", "Solid Suite"),
    ];
    const read = parseRecentItems(JSON.stringify(list));
    expect(read.map(({ href }) => href)).toEqual(["/docs/d/1", "/docs/d/3", "/mail"]);
    expect(read.map(isAppName)).toEqual([true, false, true]);
    expect(isAppName(item("/search"))).toBe(false);
    expect(recordRecentItem([], { title: "Solid Suite", href: "/search" }, now)).toEqual([]);
  });

  it("ignores pages without a title or with an unrecordable path", () => {
    const list = [item("/search")];
    expect(recordRecentItem(list, { title: " ", href: "/drive/my" }, now)).toEqual(list);
    expect(recordRecentItem(list, { title: "Offline", href: "/offline" }, now)).toEqual(list);
  });

  it.each([null, "{", "{}", "7"])("reads unreadable state as empty: %j", (raw) =>
    expect(parseRecentItems(raw)).toEqual([]));

  it("drops invalid and duplicate entries and caps a long list", () => {
    expect(
      parseRecentItems(
        JSON.stringify([
          item("/search"),
          item("/search", "Again"),
          item("//evil.example/"),
          { ...item("/notifications"), viewedAt: "today" },
          { ...item("/settings"), title: "" },
          "nope",
          item("/notifications", "Notifications"),
        ]),
      ),
    ).toEqual([item("/search"), item("/notifications", "Notifications")]);
    const many = Array.from({ length: 30 }, (_, i) => item(`/page-${i}`));
    expect(parseRecentItems(JSON.stringify(many))).toHaveLength(RECENT_LIMIT);
  });
});
