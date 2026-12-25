// AUTHORED-BY Claude Opus 5.5
import type { Entry, Page, PageCursor } from "@jeswr/storage-client";
import { defaultRailPins } from "@jeswr/suite-ui";
import { describe, expect, it, vi } from "vitest";
import { assetMarker } from "../src/lib/demo-pod/assets";
import { createLinks, withCreateActions, withoutCreateParam } from "../src/shell/lib/registry";
import {
  clearRecentSearches,
  recentSearchesKeyFor,
  technicalAddress,
} from "../src/shell/lib/search-results";
import {
  defaultPreferences,
  LEGACY_RAIL_KEY,
  mergePreferences,
  parsePreferences,
  readPreferences,
} from "../src/shell/lib/settings-preferences";
import {
  demoUsage,
  folderTrail,
  measureUsage,
  type UsageMeasurement,
  type UsageStorage,
  usageReport,
} from "../src/shell/lib/settings-usage";
import { paletteCreateActions, paletteRecentItems } from "../src/shell/search/palette-sources";
import { landingFor, startPageFor } from "../src/shell/settings/start-page";

describe("rail pins in account preferences", () => {
  it("defaults to the suite pins and validates stored pins", () => {
    expect(defaultPreferences.rail).toEqual({ pinned: [...defaultRailPins] });
    expect(parsePreferences('{"rail":{"pinned":["docs","nope","docs"]}}').rail).toEqual({
      pinned: ["docs"],
    });
    expect(parsePreferences('{"rail":"bad"}').rail).toEqual({ pinned: [...defaultRailPins] });
    expect(mergePreferences(defaultPreferences, { rail: { pinned: ["tasks"] } }).rail).toEqual({
      pinned: ["tasks"],
    });
  });
  it("uses the legacy device key", () => expect(LEGACY_RAIL_KEY).toBe("suite.rail.v1"));
  it("adopts legacy pins once, only for an account without its own", () => {
    const legacy = JSON.stringify({ pinned: ["photos", "docs"] });
    expect(readPreferences(null, legacy)).toEqual({
      preferences: { ...defaultPreferences, rail: { pinned: ["photos", "docs"] } },
      migrated: true,
    });
    expect(readPreferences('{"theme":"dark"}', legacy).preferences).toMatchObject({
      theme: "dark",
      rail: { pinned: ["photos", "docs"] },
    });
    // The account already has pins: keep them and leave the legacy key for no one.
    expect(readPreferences('{"rail":{"pinned":["home"]}}', legacy)).toEqual({
      preferences: { ...defaultPreferences, rail: { pinned: ["home"] } },
      migrated: false,
    });
    expect(readPreferences('{"theme":"dark"}', null).migrated).toBe(false);
  });
  it("retires a corrupt legacy value without changing the account's pins", () => {
    expect(readPreferences("{", "{")).toEqual({
      preferences: defaultPreferences,
      migrated: true,
    });
  });
});

describe("start page", () => {
  const storage = (value: string | null) => ({ getItem: vi.fn(() => value) });
  it("reads the account's chosen start page and falls back to Home", () => {
    expect(startPageFor("a", storage('{"startPage":"/drive"}'))).toBe("/drive");
    expect(startPageFor("a", storage(null))).toBe("/home");
    expect(startPageFor(undefined, storage('{"startPage":"/drive"}'))).toBe("/home");
    expect(
      startPageFor("a", {
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe("/home");
  });
  it("lets a safe explicit destination win", () => {
    const chosen = storage('{"startPage":"/tasks"}');
    expect(landingFor("a", null, chosen)).toBe("/tasks");
    expect(landingFor("a", "/docs/abc", chosen)).toBe("/docs/abc");
    // A rejected destination falls back to the account's start page, not to Home.
    expect(landingFor("a", "//evil.example", chosen)).toBe("/tasks");
    expect(landingFor("a", "https://evil.example", chosen)).toBe("/tasks");
    // Asking for Home explicitly still lands on Home.
    expect(landingFor("a", "/home", chosen)).toBe("/home");
  });
});

function entry(url: string, size: number | null = null): Entry {
  return {
    url,
    kind: url.endsWith("/") ? "container" : "resource",
    contentType: null,
    size,
    modified: null,
    types: [],
  };
}
function fakeStorage(
  tree: Record<string, readonly Entry[] | Error | readonly (readonly Entry[])[]>,
): UsageStorage & { list: ReturnType<typeof vi.fn> } {
  const root = "https://pod.example/";
  const list = vi.fn(
    async (container: string, opts?: { cursor?: PageCursor }): Promise<Page<Entry>> => {
      const value = tree[container];
      if (value instanceof Error) throw value;
      if (!value) throw new Error("missing");
      const pages = Array.isArray(value[0]) ? (value as Entry[][]) : [value as Entry[]];
      const index = opts?.cursor ? Number(new URL(opts.cursor.url).searchParams.get("p")) : 0;
      const next = index + 1 < pages.length ? { url: `${container}?p=${index + 1}` } : null;
      return { items: pages[index] ?? [], next, total: null, etag: null };
    },
  );
  return {
    root,
    list,
    isWithinStorage: (url: string) => url.startsWith(root),
  } as UsageStorage & { list: ReturnType<typeof vi.fn> };
}
const signal = () => new AbortController().signal;

describe("storage usage from listing sizes", () => {
  it("counts every demo file at its listed size, samples included", () => {
    const include = vi.fn();
    const sample = assetMarker({ path: "/samples/photos/a.jpg", size: 90_000 });
    const resources = [
      ["https://demo.example/photos/sample.jpg", { body: sample }],
      ["https://demo.example/photos/own.jpg", { body: new Uint8Array(12) }],
      ["https://demo.example/docs/a.ttl", { body: new Uint8Array(3) }],
    ] as const;
    expect(demoUsage(resources, include)).toEqual({ status: "known", used: 90_015 });
    expect(include.mock.calls).toEqual([
      ["https://demo.example/photos/sample.jpg", 90_000],
      ["https://demo.example/photos/own.jpg", 12],
      ["https://demo.example/docs/a.ttl", 3],
    ]);
  });
  it("adds every reported size across folders and pages", async () => {
    const storage = fakeStorage({
      "https://pod.example/": [
        entry("https://pod.example/a.txt", 10),
        entry("https://pod.example/docs/"),
        entry("https://other.example/x", 999),
      ],
      "https://pod.example/docs/": [
        [entry("https://pod.example/docs/1", 5)],
        [entry("https://pod.example/docs/2", 7), entry("https://pod.example/a.txt", 10)],
      ],
    });
    const measured = await measureUsage(storage, signal());
    expect(measured).toEqual({ used: 22, sized: 3, unsized: 0, unreadable: 0, truncated: false });
    expect(usageReport(measured)).toEqual({ status: "known", used: 22 });
  });
  it("counts unsized files and unreadable folders instead of guessing", async () => {
    const storage = fakeStorage({
      "https://pod.example/": [
        entry("https://pod.example/a", 4),
        entry("https://pod.example/b"),
        entry("https://pod.example/private/"),
      ],
      "https://pod.example/private/": new Error("403"),
    });
    expect(await measureUsage(storage, signal())).toEqual({
      used: 4,
      sized: 1,
      unsized: 1,
      unreadable: 1,
      truncated: false,
    });
  });
  it("stops at the request and entry budgets", async () => {
    const storage = fakeStorage({
      "https://pod.example/": [entry("https://pod.example/a", 1), entry("https://pod.example/x/")],
      "https://pod.example/x/": [entry("https://pod.example/x/b", 1)],
    });
    const budget = { maxBytes: 1, maxEntries: 100, maxRequests: 1 };
    expect(await measureUsage(storage, signal(), budget)).toMatchObject({
      used: 1,
      truncated: true,
    });
    expect(
      await measureUsage(storage, signal(), { ...budget, maxRequests: 10, maxEntries: 1 }),
    ).toMatchObject({ used: 1, truncated: true });
    expect(storage.list).toHaveBeenCalledWith("https://pod.example/", {
      signal: expect.any(AbortSignal),
      maxBytes: 1,
    });
  });
  it("treats a repeated cursor as an unreadable folder", async () => {
    const storage = fakeStorage({});
    storage.list.mockResolvedValue({
      items: [],
      next: { url: "https://pod.example/?p=1" },
      total: null,
      etag: null,
    });
    expect(await measureUsage(storage, signal())).toMatchObject({ unreadable: 1 });
  });
  it("rejects when aborted", async () => {
    const controller = new AbortController();
    const storage = fakeStorage({ "https://pod.example/": [] });
    storage.list.mockImplementation(async () => {
      controller.abort();
      throw new Error("aborted");
    });
    await expect(measureUsage(storage, controller.signal)).rejects.toBeDefined();
  });
  it.each<[Partial<UsageMeasurement>, ReturnType<typeof usageReport>]>([
    [{ unsized: 3 }, { status: "unknown" }],
    [{ unreadable: 1 }, { status: "unknown" }],
    [{ truncated: true }, { status: "unknown" }],
    [
      { sized: 1, used: 9, truncated: true },
      { status: "partial", used: 9, reason: "budget" },
    ],
    [
      { sized: 1, used: 9, unreadable: 1 },
      { status: "partial", used: 9, reason: "unreadable" },
    ],
    [
      { sized: 1, used: 9, unsized: 1 },
      { status: "partial", used: 9, reason: "unsized" },
    ],
    [{}, { status: "known", used: 0 }],
  ])("reports %j honestly", (partial, expected) => {
    expect(
      usageReport({ used: 0, sized: 0, unsized: 0, unreadable: 0, truncated: false, ...partial }),
    ).toEqual(expected);
  });
});

describe("command palette sources", () => {
  it("offers the account's recent app pages, newest first", () => {
    const raw = JSON.stringify([
      { title: "Plan", href: "/docs/d/abc", viewedAt: "2026-12-01T10:00:00.000Z" },
      { title: "Settings", href: "/settings/storage", viewedAt: "2026-12-01T09:00:00.000Z" },
      { title: "My Drive", href: "/drive/my", viewedAt: "2026-12-01T08:00:00.000Z" },
      { title: "Tasks · Solid Suite", href: "/tasks", viewedAt: "2026-12-01T07:00:00.000Z" },
    ]);
    // Not Tasks: a page with only its app's name is in the palette already, under "Go to".
    expect(paletteRecentItems(raw)).toEqual([
      { id: "/docs/d/abc", title: "Plan", href: "/docs/d/abc", app: "docs" },
      { id: "/drive/my", title: "My Drive", href: "/drive/my", app: "drive" },
    ]);
    expect(paletteRecentItems(raw, undefined, 1)).toHaveLength(1);
    // Nor the page that is open.
    const decks = ["one", "two"].map((deck) => ({
      title: "Launch",
      href: `/slides?deck=${deck}`,
      viewedAt: "2026-12-01T10:00:00.000Z",
    }));
    expect(paletteRecentItems(JSON.stringify(decks), "/slides?deck=one")).toEqual([
      { id: "/slides?deck=two", title: "Launch", href: "/slides?deck=two", app: "slides" },
    ]);
    expect(paletteRecentItems(raw, "/docs/d/abc").map(({ id }) => id)).toEqual(["/drive/my"]);
    expect(paletteRecentItems(null)).toEqual([]);
  });
  it("builds create actions that navigate to real routes", () => {
    const navigate = vi.fn();
    const actions = paletteCreateActions(navigate);
    expect(actions.map((action) => action.label)).toEqual([
      "New document",
      "New spreadsheet",
      "New presentation",
      "New form",
      "New email",
      "New event",
      "New contact",
      "New conversation",
      "New note",
      "New task",
      "Upload file",
      "New folder",
      "New journal entry",
      "New transaction",
      "New card",
    ]);
    const run = (label: string) => actions.find((action) => action.label === label)?.run();
    run("New document");
    expect(navigate).toHaveBeenCalledWith("/docs/new");
    run("New note");
    expect(navigate).toHaveBeenCalledWith("/notes?create=note");
    run("New folder");
    expect(navigate).toHaveBeenCalledWith("/drive/my?create=folder");
    run("New journal entry");
    expect(navigate).toHaveBeenCalledWith("/journal?create=entry");
    run("New transaction");
    expect(navigate).toHaveBeenCalledWith("/money/transactions?create=transaction");
    for (const [label, href] of [
      ["New spreadsheet", "/sheets/new"],
      ["New presentation", "/slides?create=presentation"],
      ["New form", "/forms?create=form"],
      ["New email", "/mail/compose"],
      ["New event", "/calendar/e/new"],
      ["New contact", "/contacts/new"],
      ["New conversation", "/chat/new"],
      ["New card", "/wallet?view=new"],
    ] as const) {
      run(label);
      expect(navigate).toHaveBeenLastCalledWith(href);
    }
  });
  it("attaches create links to the matching launcher app only", () => {
    const navigate = vi.fn();
    const [docs, drive, insights] = withCreateActions(
      [{ slug: "docs" }, { slug: "drive" }, { slug: "insights" }] as const,
      navigate,
    );
    expect(docs?.create?.map((action) => action.label)).toEqual(["New document"]);
    expect(drive?.create?.map((action) => action.label)).toEqual(["Upload file", "New folder"]);
    expect(insights).not.toHaveProperty("create");
    docs?.create?.[0]?.onSelect();
    expect(navigate).toHaveBeenCalledWith(createLinks[0]?.href);
  });
  it("strips only the create request from an address (sst-239c)", () => {
    expect(withoutCreateParam("/drive/my", "create=folder")).toBe("/drive/my");
    expect(withoutCreateParam("/tasks/inbox", "task=abc&create=task")).toBe(
      "/tasks/inbox?task=abc",
    );
  });
});

describe("technical details in search rows", () => {
  it("reveals only http(s) storage addresses", () => {
    expect(technicalAddress({ id: "https://pod.example/docs/a.ttl" })).toBe(
      "https://pod.example/docs/a.ttl",
    );
    expect(technicalAddress({ id: "demo-1" })).toBeUndefined();
    expect(technicalAddress({ id: "javascript:alert(1)" })).toBeUndefined();
  });
});

describe("recent searches per account", () => {
  it("keys recent searches by account, keeping the bare key only without one", () => {
    expect(recentSearchesKeyFor("acct-1")).toBe("suite.recentSearches.v1.acct-1");
    expect(recentSearchesKeyFor(undefined)).toBe("suite.recentSearches.v1");
  });
});

describe("recent searches sign-out cleanup", () => {
  const storageWith = (keys: string[]) => {
    const entries = new Set(keys);
    return {
      entries,
      get length() {
        return entries.size;
      },
      key: (index: number) => [...entries][index] ?? null,
      removeItem: (key: string) => {
        entries.delete(key);
      },
    };
  };
  it("removes one account's list on sign-out and every list on sign-out of all", () => {
    const keys = [
      "suite.recentSearches.v1",
      "suite.recentSearches.v1.a",
      "suite.recentSearches.v1.b",
      "suite.recentSearches.v10",
      "suite.recent.v1.a",
    ];
    const one = storageWith(keys);
    clearRecentSearches(one, "a");
    expect([...one.entries]).toEqual(keys.filter((key) => key !== "suite.recentSearches.v1.a"));
    const all = storageWith(keys);
    clearRecentSearches(all);
    expect([...all.entries]).toEqual(["suite.recentSearches.v10", "suite.recent.v1.a"]);
  });
});

it("says which folders a file is in", () => {
  const root = "https://pod.example/alice/";
  expect(folderTrail(`${root}notes.md`, root)).toBe("");
  expect(folderTrail(`${root}money/transactions/2026-08.ttl`, root)).toBe("money › transactions");
  expect(folderTrail(`${root}My%20files/100%/a.txt`, root)).toBe("My files › 100%");
});
