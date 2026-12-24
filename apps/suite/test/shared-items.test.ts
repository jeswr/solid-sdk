// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { mergeSharedItems, type SharedItem } from "@jeswr/suite-sdk/shared";
import { describe, expect, it } from "vitest";
import { encodeRef } from "../src/lib/refs";
import { ANNOUNCED_QUERY } from "../src/lib/shared/announced";
import {
  openedSharedItems,
  sharedItemHref,
  sharedSender,
  sharedThing,
} from "../src/lib/shared/items";

const storage = "https://bob.example/";
const url = `${storage}docs/plan.ttl`;
const item: SharedItem = { url, name: "Plan", app: "docs", kind: "document", source: "opened" };

describe("shared item presentation", () => {
  it.each([
    ["docs/plan.ttl", "docs/d"],
    ["sheets/budget/", "sheets/s"],
    ["tasks/projects/team.ttl", "tasks/p"],
    ["tasks/team.ttl", "drive/p"],
    ["docs/file.md", "drive/p"],
    ["docs/file.docx", "drive/p"],
    ["docs/file.txt", "drive/p"],
    ["docs/file.html", "drive/p"],
    ["sheets/data.csv", "drive/p"],
    ["sheets/data.xlsx", "drive/p"],
    ["notes/n.ttl", "drive/p"],
    ["photos/p.jpg", "drive/p"],
    ["photos/albums/p.ttl", "drive/p"],
    ["calendar/a.ics", "drive/p"],
    ["calendar/personal/a.ttl", "drive/p"],
    ["music/a.mp3", "drive/p"],
    ["music/playlists/a.ttl", "drive/p"],
    ["music/albums/a.ttl", "drive/p"],
    ["file.bin", "drive/p"],
    ["folder/", "drive/f"],
  ])("opens %s in a capable destination", (path, route) => {
    const resource = `${storage}${path}`;
    expect(sharedItemHref({ ...item, url: `${resource}#it` }, storage)).toBe(
      `/${route}/${encodeRef(resource)}`,
    );
  });
  it("opens a list that someone else shared from Music in Music, and the person's own as a folder", () => {
    const list = "https://friend.example/music/shared/0123456789abcdef/";
    const announced: SharedItem = { ...item, url: list, source: "inbox", announced: true };
    expect(sharedItemHref(announced, storage)).toBe(`/music/shared/${encodeRef(list)}`);
    expect(sharedItemHref(announced)).toBe(`/music/shared/${encodeRef(list)}`);
    expect(sharedItemHref(announced, "https://friend.example/")).toMatch(/^\/drive\//);
    expect(sharedItemHref({ ...announced, url: `${list}song.mp3` }, storage)).toMatch(/^\/drive\//);
  });
  it("uses canonical Tasks metadata for arbitrary tracker URLs", () => {
    expect(
      sharedItemHref(
        {
          ...item,
          url: `${storage}home.ttl`,
          app: "tasks",
          rdfTypes: ["http://www.w3.org/2005/01/wf/flow#Tracker"],
        },
        storage,
      ),
    ).toBe(`/tasks/p/${encodeRef(`${storage}home.ttl`)}`);
  });
  it("previews foreign-origin and mismatched-actor announcements; titles cannot choose a route", () => {
    expect(sharedItemHref({ ...item, source: "inbox" }, "https://alice.example/")).toBe(
      `/drive/p/${encodeRef(url)}`,
    );
    expect(sharedItemHref({ ...item, source: "inbox", fromAnotherPod: true }, storage)).toBe(
      `/drive/p/${encodeRef(url)}`,
    );
    expect(sharedItemHref({ ...item, source: "inbox" })).toBe(`/drive/p/${encodeRef(url)}`);
    expect(sharedItemHref({ ...item, source: "inbox", fromAnotherPod: false }, storage)).toBe(
      `/docs/d/${encodeRef(url)}`,
    );
    expect(
      sharedItemHref({ ...item, url: `${storage}file.bin`, name: "docs/secret.ttl" }, storage),
    ).toBe(`/drive/p/${encodeRef(`${storage}file.bin`)}`);
  });
  it("keeps an announced item preview-only after an open record is merged in", () => {
    const [merged] = mergeSharedItems(
      [{ ...item, source: "inbox", announced: true, fromAnotherPod: false }],
      [{ ...item, source: "opened", sharedAt: "2999-01-01T00:00:00Z" }],
    );
    expect(merged).toMatchObject({ source: "opened", announced: true });
    // Same URL, same storage: only the announcement flag separates preview from native routing.
    expect(sharedItemHref(merged as SharedItem, storage)).toBe(
      `/drive/p/${encodeRef(url)}?${ANNOUNCED_QUERY}`,
    );
    const { announced: _announced, ...opened } = merged as SharedItem;
    expect(sharedItemHref(opened, storage)).toBe(`/docs/d/${encodeRef(url)}`);
  });
  it("keeps an announced item preview-only from the persisted record alone", () => {
    // The inbox no longer lists the notification: only the opened record is left.
    const [persisted] = openedSharedItems([
      { url, openedAt: "2026-01-01T00:00:00Z", name: "Plan", announced: true },
    ]);
    expect(persisted).toMatchObject({ source: "opened", announced: true });
    expect(sharedItemHref(persisted as SharedItem, storage)).toBe(
      `/drive/p/${encodeRef(url)}?${ANNOUNCED_QUERY}`,
    );
    // A record that never came from an announcement routes natively, as before.
    const [native] = openedSharedItems([{ url, openedAt: "2026-01-01T00:00:00Z" }]);
    expect(sharedItemHref(native as SharedItem, storage)).toBe(`/docs/d/${encodeRef(url)}`);
  });
  it("uses the pod boundary, not the origin, on path-based multi-pod hosts", () => {
    const alice = "https://pod.example/alice/";
    const eve = "https://pod.example/eve/";
    for (const path of ["tasks/projects/x.ttl", "docs/x.ttl", "sheets/x/"]) {
      // Eve's same-origin announcement claims her own pod: it still only previews.
      const announced = { ...item, url: `${eve}${path}`, source: "inbox" as const };
      expect(sharedItemHref({ ...announced, fromAnotherPod: false }, alice)).toMatch(
        /^\/drive\/[pf]\//,
      );
      expect(sharedItemHref({ ...announced, url: `${alice}${path}` }, alice)).not.toMatch(
        /^\/drive\//,
      );
    }
    // Opened resources in another pod on the same origin never open in Docs or Sheets.
    expect(sharedItemHref({ ...item, url: `${eve}docs/x.ttl` }, alice)).toBe(
      `/drive/p/${encodeRef(`${eve}docs/x.ttl`)}`,
    );
    expect(sharedItemHref({ ...item, url: `${eve}sheets/x/` }, alice)).toBe(
      `/drive/f/${encodeRef(`${eve}sheets/x/`)}`,
    );
  });
  it("projects Drive's legacy entries and explicit metadata", () => {
    expect(openedSharedItems([{ url, openedAt: "2026-01-01" }])[0]).toMatchObject({
      name: "plan.ttl",
      app: "docs",
      sharedAt: "2026-01-01",
      source: "opened",
    });
    expect(
      openedSharedItems([
        { url, name: "Budget", contentType: "text/csv", openedAt: "2026-01-01" },
      ])[0],
    ).toMatchObject({ name: "Budget", app: "sheets", contentType: "text/csv" });
  });
  it("uses sender assertions without fetching profiles", () => {
    expect(sharedSender(undefined)).toBe("Unknown sender");
    expect(sharedSender("https://bob.example/profile#me")).toBe("bob.example");
    expect(sharedSender("Bob")).toBe("Bob");
    expect(sharedSender("urn:bob")).toBe("Unknown sender");
  });
});

describe("the demo's shared items", () => {
  const demo = "https://alice.demo.pod/";
  const share = (path: string, kind = "document"): SharedItem => ({
    url: `https://friends.demo.pod/${path}`,
    name: "Shared",
    app: "drive",
    kind,
    source: "inbox",
    fromAnotherPod: true,
    announced: true,
  });
  it("open in the app that can show them, and in a preview otherwise", () => {
    const tasks = share("tasks/projects/weekend-plans.ttl");
    expect(sharedItemHref(tasks, demo)).toBe(`/tasks/p/${encodeRef(tasks.url)}`);
    const doc = share("docs/launch.ttl");
    expect(sharedItemHref(doc, demo)).toBe(`/drive/p/${encodeRef(doc.url)}?${ANNOUNCED_QUERY}`);
    const sheet = share("sheets/trip-budget/");
    expect(sharedItemHref(sheet, demo)).toBe(`/drive/f/${encodeRef(sheet.url)}?${ANNOUNCED_QUERY}`);
  });
  it("stay previews when either side is a real pod", () => {
    const tasks = share("tasks/projects/weekend-plans.ttl");
    for (const [item, root] of [
      [tasks, storage],
      [tasks, undefined],
      [{ ...tasks, url: `${storage}tasks/projects/a.ttl` }, demo],
    ] as const)
      expect(sharedItemHref(item, root)).toMatch(/^\/drive\/p\//);
  });
  it("names what was shared", () => {
    expect(sharedThing(share("a", "task-list"))).toBe("a task list");
    expect(sharedThing(share("a/", "unknown"))).toBe("a folder");
    expect(sharedThing(share("a", "unknown"))).toBe("a file");
  });
});
