// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type { SearchResult } from "@jeswr/suite-sdk/search";
import { describe, expect, it, vi } from "vitest";
import { encodeRef } from "../src/lib/refs";
import { defaultSearchFilters, filterSearchResults } from "../src/shell/lib/search-filters";
import {
  type PodResult,
  podSearchResponse,
  podSearchResult,
} from "../src/shell/search/pod-results";

const document = "https://pod.example/alice/item.ttl";
const subject = `${document}#it`;
const ref = encodeRef(document);
const row: SearchResult = {
  url: subject,
  title: "An item",
  parent: "https://pod.example/alice/",
  modified: new Date(123),
};

describe("pod search result routes", () => {
  it.each([
    [
      "http://www.w3.org/2005/01/wf/flow#Task",
      "task",
      "tasks",
      `/tasks/inbox?task=${encodeRef(subject)}`,
    ],
    ["https://jeswr.org/ns/pod-docs#Document", "document", "docs", `/docs/d/${ref}`],
    ["http://schema.org/DigitalDocument", "document", "docs", `/docs/d/${ref}`],
    ["https://schema.org/TextDigitalDocument", "document", "notes", `/notes/n/${ref}`],
    ["http://www.w3.org/2006/vcard/ns#Individual", "person", "contacts", "/contacts"],
    ["http://xmlns.com/foaf/0.1/Person", "person", "contacts", "/contacts"],
    ["http://schema.org/Person", "person", "contacts", "/contacts"],
    ["http://www.w3.org/2002/12/cal/ical#Vevent", "data", "calendar", `/calendar/e/${ref}`],
    ["https://schema.org/Event", "data", "calendar", `/calendar/e/${ref}`],
    ["http://www.w3.org/ns/ldp#Container", "file", "drive", `/drive/f/${ref}`],
    ["http://www.w3.org/ns/ldp#BasicContainer", "file", "drive", `/drive/f/${ref}`],
    ["http://www.w3.org/ns/ldp#Resource", "file", "drive", `/drive/p/${ref}`],
    ["http://www.w3.org/ns/ldp#NonRDFSource", "file", "drive", `/drive/p/${ref}`],
    [
      "http://www.w3.org/ns/iana/media-types/image/jpeg#Resource",
      "file",
      "drive",
      `/drive/p/${ref}`,
    ],
    ["https://example.org/Unknown", "data", "drive", `/drive/p/${ref}`],
    [undefined, "file", "drive", `/drive/p/${ref}`],
  ])("maps %s to %s in %s", (type, group, app, href) => {
    expect(podSearchResult({ ...row, ...(type ? { type } : {}) })).toEqual({
      id: subject,
      title: row.title,
      parent: row.parent,
      modified: row.modified,
      type: group,
      app,
      href,
    });
  });

  it("recognises Notes documents even when the SDK returns the shared Document type", () => {
    const url = "https://pod.example/alice/notes/shopping.ttl#it";
    expect(
      podSearchResult({ ...row, url, type: "https://jeswr.org/ns/pod-docs#Document" }),
    ).toMatchObject({
      id: url,
      app: "notes",
      href: `/notes/n/${encodeRef(url.split("#")[0] ?? "")}`,
    });
  });

  it("opens an untyped Solid container in the Drive folder view", () => {
    const url = "https://pod.example/alice/folder/";
    expect(podSearchResult({ ...row, url })).toMatchObject({
      type: "file",
      app: "drive",
      href: `/drive/f/${encodeRef(url)}`,
    });
  });

  it("classifies untyped RDF as data, preserves metadata and omits absent modification time", () => {
    const { modified: _, ...withoutDate } = row;
    expect(podSearchResult({ ...withoutDate, contentType: "text/turtle; charset=utf-8" })).toEqual({
      id: subject,
      title: row.title,
      parent: row.parent,
      type: "data",
      app: "drive",
      href: `/drive/p/${ref}`,
    });
  });

  it.each([
    ["contacts/people/alice.ttl", "contacts/people/", "people/alice.ttl"],
    ["contacts/alice.ttl", "contacts/", "alice.ttl"],
  ])("uses Contacts' relative document reference for %s", (path, parent, relative) => {
    expect(
      podSearchResult({
        ...row,
        url: `https://pod.example/alice/${path}#this`,
        parent: `https://pod.example/alice/${parent}`,
        type: "http://www.w3.org/2006/vcard/ns#Individual",
      }).href,
    ).toBe(`/contacts/c/${btoa(relative).replace(/=+$/u, "")}`);
  });

  it("retains the Contacts app link for a document its router cannot represent", () => {
    expect(
      podSearchResult({
        ...row,
        url: "https://pod.example/alice/contacts/person%2Ettl",
        type: "http://www.w3.org/2006/vcard/ns#Individual",
        parent: "https://pod.example/alice/contacts/",
      }).href,
    ).toBe("/contacts");
  });

  it("filters app scope after mapping, preserving order and facade authority", () => {
    const rows = [
      row,
      { ...row, url: `${document}#task`, type: "http://www.w3.org/2005/01/wf/flow#Task" },
    ];
    expect(podSearchResponse({ source: "server", results: rows }, "tasks")).toEqual({
      source: "server",
      serverSearch: true,
      results: [podSearchResult(rows[1] as SearchResult)],
    });
    expect(podSearchResponse({ source: "local", results: rows }).results).toHaveLength(2);
    expect(podSearchResponse({ source: "local", results: rows }, "docs")).toEqual({
      source: "local",
      serverSearch: false,
      results: [],
    });
  });

  it.each([
    ["Pictures/x.jpg", "image/jpeg", undefined],
    ["report.md", "text/markdown", "http://www.w3.org/ns/ldp#NonRDFSource"],
    ["budget.csv", "text/csv", "http://www.w3.org/ns/iana/media-types/text/csv#Resource"],
    ["docs/old.pdf", "application/pdf", "http://www.w3.org/ns/ldp#Resource"],
    ["photos/a.png", undefined, undefined],
    ["music/a.mp3", "audio/mpeg", undefined],
    ["calendar/a.ics", "text/calendar", undefined],
    ["notes/a.note", undefined, undefined],
  ])("keeps the generic file %s in Drive, including Drive-scoped search", (path, contentType, type) => {
    const url = `https://pod.example/alice/${path}`;
    const result: SearchResult = {
      ...row,
      url,
      ...(contentType ? { contentType } : {}),
      ...(type ? { type } : {}),
    };
    expect(podSearchResult(result)).toMatchObject({
      app: "drive",
      type: "file",
      href: `/drive/p/${encodeRef(url)}`,
    });
    const page = { source: "local" as const, results: [result] };
    expect(podSearchResponse(page, "drive").results).toHaveLength(1);
    for (const scope of ["photos", "docs", "sheets", "music", "calendar", "notes"] as const)
      expect(podSearchResponse(page, scope).results).toEqual([]);
  });

  it.each([
    "photos/",
    "photos/2026/",
    "music/albums/",
    "docs/drafts/",
    "sheets/budget/",
  ])("opens the untyped container %s as a Drive folder", (path) => {
    const url = `https://pod.example/alice/${path}`;
    const result = podSearchResult({ ...row, url, contentType: "text/turtle" });
    expect(result).toMatchObject({
      app: "drive",
      type: "file",
      href: `/drive/f/${encodeRef(url)}`,
    });
    expect(
      podSearchResponse({ source: "local", results: [{ ...row, url }] }, "drive").results,
    ).toHaveLength(1);
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("results in the account's own storage", () => {
  const account = {
    storageUrl: "https://pod.example/alice/",
    webId: "https://pod.example/alice/profile/card#me",
  };
  const at = (path: string, rest: Partial<PodResult> = {}) => {
    const url = account.storageUrl + path;
    const parent = url.slice(0, url.replace(/\/$/u, "").lastIndexOf("/") + 1);
    return podSearchResult({ ...row, url, parent, ...rest }, account);
  };
  const other = "https://example.org/Thing";

  it("belong to the account, so the owner filter finds them", () => {
    const mine = at("tasks/inbox/a.ttl#it", { types: ["http://www.w3.org/2005/01/wf/flow#Task"] });
    expect(mine.owner).toBe(account.webId);
    expect(
      filterSearchResults(
        [mine],
        { ...defaultSearchFilters, owner: "me" },
        {
          accountId: account.webId,
        },
      ),
    ).toEqual([mine]);
    expect(podSearchResult(row, { storageUrl: account.storageUrl })).not.toHaveProperty("owner");
    expect(podSearchResult(row, { ...account, storageUrl: "https://other.example/" })).toEqual(
      podSearchResult(row),
    );
  });

  it("use every type of an item, not only the first", () => {
    expect(
      at("tasks/inbox/a.ttl#it", {
        types: ["http://www.w3.org/2005/01/wf/flow#Open", "http://www.w3.org/2005/01/wf/flow#Task"],
      }),
    ).toMatchObject({ app: "tasks", type: "task" });
  });

  it("name a file's folder, and leave out the storage itself", () => {
    expect(at("drive/Work%20plans/a.csv")).toMatchObject({
      app: "drive",
      parent: "My Drive / Work plans",
    });
    expect(at("drive/%E0%A4%A/a.csv").parent).toBe("My Drive / %E0%A4%A");
    expect(at("a.csv")).not.toHaveProperty("parent");
  });

  it("carry a line of an item's text instead of a folder", () => {
    const item = at("journal/2026/12/a.ttl#it", { types: [other], snippet: "Planted the peas" });
    expect(item).toMatchObject({
      app: "journal",
      href: "/journal?entry=a.ttl",
      detail: "Planted the peas",
    });
    expect(item).not.toHaveProperty("parent");
  });

  it.each([
    [
      "chat/rooms/r1/index.ttl#it",
      "chat",
      `/chat/r/${encodeRef(`${account.storageUrl}chat/rooms/r1/`)}`,
    ],
    ["chat/rooms.ttl#it", "chat", "/chat"],
    [
      "mail/a1/threads/t.ttl#it",
      "mail",
      `/mail/t/${encodeRef(`${account.storageUrl}mail/a1/threads/t.ttl#it`)}`,
    ],
    ["mail/a1/account.ttl#it", "mail", "/mail"],
    [
      "money/accounts/a.ttl#it",
      "money",
      `/money/a/${encodeRef(`${account.storageUrl}money/accounts/a.ttl#it`)}`,
    ],
    ["money/goals/a.ttl#it", "money", "/money"],
    [
      "photos/albums/a.ttl#it",
      "photos",
      `/photos/a/${encodeRef(`${account.storageUrl}photos/albums/a.ttl`)}`,
    ],
    [
      "photos/library/a.ttl#it",
      "photos",
      `/photos/p/${encodeRef(`${account.storageUrl}photos/library/a.ttl#it`)}`,
    ],
    [
      "sheets/costs/index.ttl#it",
      "sheets",
      `/sheets/s/${encodeRef(`${account.storageUrl}sheets/costs/`)}`,
    ],
    [
      "slides/deck.ttl#it",
      "slides",
      `/slides?deck=${encodeURIComponent(`${account.storageUrl}slides/deck.ttl`)}`,
    ],
    [
      "recipes/soup.ttl#it",
      "recipes",
      `/recipes?recipe=${encodeRef(`${account.storageUrl}recipes/soup.ttl`)}`,
    ],
    ["recipes/pictures/a.ttl#it", "recipes", "/recipes"],
    ["places/places/library.ttl#it", "places", "/places?place=library"],
    ["places/visits/a.ttl#it", "places", "/places"],
    ["trips/ghent.ttl#it", "trips", "/trips?trip=ghent.ttl"],
    ["trips/reservations/r1.ttl#it", "trips", "/trips?booking=r1.ttl"],
    [
      "events/e1/index.ttl#it",
      "events",
      `/events?event=${encodeURIComponent(encodeRef(`${account.storageUrl}events/e1/index.ttl`))}`,
    ],
    ["events/e1/rsvps/bob.ttl#it", "events", "/events"],
    [
      "media/film.ttl#it",
      "media",
      `/media/item?ref=${encodeURIComponent(`${account.storageUrl}media/film.ttl`)}`,
    ],
    ["media/settings/goal.ttl#it", "media", "/media"],
    [
      "whiteboards/plan.ttl#it",
      "whiteboard",
      `/whiteboard?board=${encodeURIComponent(`${account.storageUrl}whiteboards/plan.ttl`)}`,
    ],
    ["drive/data.ttl#it", "drive", `/drive/p/${encodeRef(`${account.storageUrl}drive/data.ttl`)}`],
    [
      "elsewhere/data.ttl#it",
      "drive",
      `/drive/p/${encodeRef(`${account.storageUrl}elsewhere/data.ttl`)}`,
    ],
  ])("open %s in %s", (path, app, href) => {
    expect(at(path, { types: [other], contentType: "text/turtle" })).toMatchObject({ app, href });
  });

  it("identify a workbook by its folder, as links to it do", () => {
    expect(at("sheets/costs/index.ttl#it", { types: [other] }).id).toBe(
      `${account.storageUrl}sheets/costs/`,
    );
  });

  it("look up a person kept outside the address book", () => {
    const types = ["http://www.w3.org/2006/vcard/ns#Individual"];
    expect(at("drive/data.ttl#it", { types, title: "Bram Kerst" }).href).toBe(
      "/contacts?q=Bram+Kerst",
    );
    expect(at("contacts/people/bram.ttl#this", { types }).href).toMatch(/^\/contacts\/c\//u);
  });
});

it("drops what a pod's own search finds in the folder of an app that the build leaves out", () => {
  const storageUrl = "https://pod.example/alice/";
  const found = (path: string) => ({
    url: `${storageUrl}${path}`,
    parent: storageUrl,
    title: path,
    snippet: "Lunch on Sunday?",
  });
  const page = {
    source: "server" as const,
    results: [found("chat/rooms/a/2026/12/24.ttl#m1"), found("notes/a.ttl#it")] as SearchResult[],
  };
  const titles = () =>
    podSearchResponse(page, undefined, { storageUrl }).results.map(({ title }) => title);
  expect(titles()).toHaveLength(2);
  vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
  try {
    expect(titles()).toEqual(["notes/a.ttl#it"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("shows no words from a card in Wallet, whose number, notes and code are private", () => {
  const storageUrl = "https://pod.example/alice/";
  const found = (path: string) =>
    podSearchResult(
      {
        ...row,
        url: `${storageUrl}${path}#it`,
        types: ["https://example.org/Thing"],
        snippet: "4929 1234 5678 9012 · PIN 4821",
      } as PodResult,
      { storageUrl },
    );
  expect(found("journal/one.ttl").detail).toContain("4929");
  expect(found("wallet/bank.ttl")).toMatchObject({
    app: "wallet",
    href: "/wallet?card=bank.ttl",
  });
  expect(found("wallet/bank.ttl").detail).toBeUndefined();
});
