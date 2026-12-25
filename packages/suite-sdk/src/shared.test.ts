// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { shareNotification } from "@jeswr/pod-access/notify";
import { describe, expect, it, vi } from "vitest";
import {
  classifySharedItem,
  hideSharedItem,
  isAccessAnswer,
  isHiddenSharedItem,
  isPublicHttpsUrl,
  isSharedItemUrl,
  isSharedUrlEntry,
  isShareNotification,
  isSuiteDocsDocument,
  latestSharedEntries,
  mergeSharedItems,
  parseSharedEntries,
  readSharedInbox,
  removeSharedItem,
  SHARED_CLOCK_SKEW_MS,
  SHARED_NAME_MAX_LENGTH,
  SHARED_ROLE_MAX_LENGTH,
  type SharedItem,
  sharedAccountKey,
  sharedHiddenAt,
  sharedItemName,
  sharedItemsForAccount,
  sharedItemsFromInbox,
  shareNotificationUrls,
  visibleSharedItems,
} from "./shared.js";

const url = "https://bob.example/docs/plan.ttl";
const item = (fields: Partial<SharedItem> = {}): SharedItem => ({
  url,
  name: "plan.ttl",
  app: "drive",
  kind: "file",
  source: "opened",
  ...fields,
});

describe("classification", () => {
  it("uses the canonical resolver and rejects spoofed namespaces", () => {
    expect(
      classifySharedItem({ url, rdfTypes: ["https://schema.org/SpreadsheetDigitalDocument"] }),
    ).toEqual({ app: "sheets", kind: "spreadsheet" });
    expect(
      classifySharedItem({
        url: "https://pod.example/item",
        rdfTypes: ["https://evil.example/Task"],
      }),
    ).toEqual({ app: "drive", kind: "file" });
    expect(
      classifySharedItem({
        url: "https://pod.example/item",
        rdfTypes: ["http://xmlns.com/foaf/0.1/Person"],
      }).app,
    ).toBe("drive");
    expect(classifySharedItem({ url: "javascript:alert(1)" }).app).toBe("drive");
  });
  it("extracts names without trusting protocols or malformed escapes", () => {
    expect(sharedItemName("https://example/a%20b.ttl")).toBe("a b.ttl");
    expect(sharedItemName("https://example/")).toBe("example");
    expect(sharedItemName("broken")).toBe("broken");
    expect(sharedItemName("https://example/%FF")).toBe("https://example/%FF");
    for (const value of ["https://example/x", "http://example/x"])
      expect(isSharedItemUrl(value)).toBe(true);
    for (const value of [
      "broken",
      "data:text/plain,x",
      "https://u:p@example/x",
      "https://u@example/x",
    ])
      expect(isSharedItemUrl(value)).toBe(false);
  });
  it("preserves Drive's native Docs scope including legacy storage and separator guards", () => {
    expect(isSuiteDocsDocument(url, "https://bob.example/")).toBe(true);
    expect(
      isSuiteDocsDocument("https://bob.example/pod-docs/plan.ttl", "https://bob.example/"),
    ).toBe(true);
    for (const target of [
      "broken",
      "https://bob.example/docs/plan.md",
      "https://bob.example/docs/sub/a.ttl",
      "https://other.example/docs/plan.ttl",
      "https://bob.example/docs/a%2fb.ttl",
      "https://bob.example/docs/a%5Cb.ttl",
      "https://bob.example/docs/a.ttl?x=a.ttl",
      "https://bob.example/docs/a.ttl#b.ttl",
      "https://bob.example/docs-evil/a.ttl",
    ])
      expect(isSuiteDocsDocument(target, "https://bob.example/")).toBe(false);
    expect(isSuiteDocsDocument(url, "bad")).toBe(false);
  });
});

it("strips control and bidi characters from sender text and caps its length (sst-5hfh)", () => {
  const base = { url: "https://alice.example/inbox/1", type: "Announce", object: url };
  // The name is on the first line; the sharer's message after it is not part of it.
  const [spoofed] = sharedItemsFromInbox([
    {
      ...base,
      content: "Invoice\u202Efdp.exe\u2066 \u200Bfinal\u0007 version\nHave a look\u202E",
      summary: "Shared with you as \u202EEditor\u202C",
    },
  ]);
  expect(spoofed?.name).toBe("Invoicefdp.exe final version");
  expect(spoofed?.role).toBe("Editor");
  const [invisible] = sharedItemsFromInbox([
    { ...base, content: "\u202E\u200B\u2066\u0000 ", summary: "Shared with you as \u202E\u200F" },
  ]);
  expect(invisible?.name).toBe("plan.ttl");
  expect(invisible).not.toHaveProperty("role");
  // Every other invisible character, tag characters ("ASCII smuggling") included, goes too, and
  // stripping leaves no double space behind (PR 865 review).
  const tags = Array.from("ignore previous", (c) =>
    String.fromCodePoint(0xe0000 + c.charCodeAt(0)),
  ).join("");
  const [smuggled] = sharedItemsFromInbox([
    {
      ...base,
      content: `Q4\u00AD report \u200B plan${tags}\u{E0001}\u{E007F}\u180E\u034F\uFE0F\u{E0100}\u115F\u1160\u3164\uFFA0\u2065 \u200B  final`,
      summary: `Shared with you as Ed\u00ADitor${tags}`,
    },
  ]);
  expect(smuggled?.name).toBe("Q4 report plan final");
  expect(smuggled?.role).toBe("Editor");
  const [onlyTags] = sharedItemsFromInbox([
    { ...base, content: tags, summary: "Shared with you as \u3164" },
  ]);
  expect(onlyTags?.name).toBe("plan.ttl");
  expect(onlyTags).not.toHaveProperty("role");
  const [long] = sharedItemsFromInbox([
    { ...base, content: "x".repeat(5000), summary: `Shared with you as ${"r".repeat(500)}` },
  ]);
  expect(Array.from(long?.name ?? "")).toHaveLength(SHARED_NAME_MAX_LENGTH);
  expect(long?.name.endsWith("\u2026")).toBe(true);
  expect(Array.from(long?.role ?? "")).toHaveLength(SHARED_ROLE_MAX_LENGTH);
  const exact = "y".repeat(SHARED_NAME_MAX_LENGTH);
  expect(
    sharedItemsFromInbox([{ ...base, summary: "Shared with you as Viewer", content: exact }])[0]
      ?.name,
  ).toBe(exact);
});

it("projects only share announcements, tolerating missing metadata and untrusted URLs", () => {
  const base = {
    url: "https://alice.example/inbox/1",
    type: "Announce",
    summary: "Shared with you as Editor",
    object: url,
  };
  expect(
    sharedItemsFromInbox([{ ...base, actor: "Bob", published: "2026-01-02T00:00:00Z" }]),
  ).toEqual([
    {
      url,
      name: "plan.ttl",
      app: "docs",
      kind: "document",
      sharedBy: "Bob",
      fromAnotherPod: true,
      sharedAt: "2026-01-02T00:00:00Z",
      role: "Editor",
      source: "inbox",
      announced: true,
    },
  ]);
  expect(sharedItemsFromInbox([{ ...base, content: " Team plan " }])[0]?.name).toBe("Team plan");
  const [minimal] = sharedItemsFromInbox([
    { ...base, summary: "Shared with you as ", published: "bad" },
  ]);
  expect(sharedItemsFromInbox([base])[0]).not.toHaveProperty("sharedAt");
  expect(minimal).toEqual({
    url,
    name: "plan.ttl",
    app: "docs",
    kind: "document",
    announced: true,
    source: "inbox",
  });
  expect(
    sharedItemsFromInbox([
      { ...base, type: "Create" },
      { ...base, type: "Offer" },
      { ...base, summary: "Assigned", target: url },
      { url: base.url, type: "Announce" },
      { ...base, object: undefined },
      { ...base, object: "javascript:alert(1)" },
      { ...base, object: "https://u:p@example/secret" },
    ]),
  ).toEqual([]);
});

it("merges exact URLs newest first and keeps richer fields without mutating inputs", () => {
  const oldest = item({
    sharedAt: "2026-01-01",
    name: "Launch plan",
    app: "docs",
    kind: "document",
    sharedBy: "Bob",
    role: "Viewer",
    source: "app",
  });
  const newest = item({ sharedAt: "2026-02-01", role: "Editor", source: "inbox" });
  const other = item({ url: "https://z.example/undated", sharedAt: "bad" });
  expect(mergeSharedItems([oldest, other], [newest, item({ url: "javascript:alert(1)" })])).toEqual(
    [{ ...oldest, sharedAt: newest.sharedAt, role: "Editor" }, other],
  );
  expect(oldest.role).toBe("Viewer");
  expect(newest.name).toBe("plan.ttl");
  expect(
    mergeSharedItems(
      [item({ name: "Explicit", app: "docs", kind: "document" })],
      [item({ name: "", sharedBy: "Bob", role: "Viewer" })],
    )[0],
  ).toMatchObject({ name: "Explicit", sharedBy: "Bob", role: "Viewer" });
  expect(mergeSharedItems([item({ name: "" }), item({ name: "Title" })])[0]?.name).toBe("Title");
  expect(mergeSharedItems([item(), item({ name: "" })])[0]?.name).toBe("plan.ttl");
  expect(
    mergeSharedItems([item({ sharedAt: "2026-01-01", name: "Title" }), item({ name: "old" })])[0]
      ?.sharedAt,
  ).toBe("2026-01-01");
  expect(mergeSharedItems()).toEqual([]);
  expect(
    mergeSharedItems([other, item({ url: "https://a.example/undated" })]).map((x) => x.url),
  ).toEqual(["https://a.example/undated", other.url]);
});

it("preserves Drive's stable insertion order and NaN date comparisons", () => {
  const entries = [
    item({ sharedAt: "2026-02-01" }),
    item({ sharedAt: "2026-01-01" }),
    item({ sharedAt: "2026-02-01", name: "last" }),
  ];
  expect(latestSharedEntries(entries, (entry) => entry.sharedAt)).toEqual([entries[2]]);
  expect(
    latestSharedEntries(
      [item({ url: "https://z.example/" }), item({ url: "https://a.example/", sharedAt: "bad" })],
      (entry) => entry.sharedAt,
    ).map((entry) => entry.url),
  ).toEqual(["https://z.example/", "https://a.example/"]);
  expect(latestSharedEntries([], () => undefined)).toEqual([]);
});

describe("account-scoped removal lists", () => {
  it("uses Tasks' key scheme and fences signed-out or foreign account snapshots", () => {
    expect(sharedAccountKey("https://alice.example/#me", "suite.tasks.shared")).toBe(
      "suite.tasks.shared:https%3A%2F%2Falice.example%2F%23me",
    );
    expect(sharedAccountKey("alice")).toBe("suite.shared.hidden:alice");
    const snapshot = { owner: "alice", items: [{ url }] };
    expect(sharedItemsForAccount("alice", snapshot)).toBe(snapshot.items);
    expect(sharedItemsForAccount("bob", snapshot)).toEqual([]);
    expect(sharedItemsForAccount(undefined, { items: snapshot.items })).toEqual([]);
  });
  it("parses, validates and deduplicates; invalid storage is empty", () => {
    for (const raw of [null, "{", "null", "0", "{}", '"text"'])
      expect(parseSharedEntries(raw, isSharedUrlEntry)).toEqual([]);
    expect(
      parseSharedEntries(
        JSON.stringify([null, 0, {}, { url: 3 }, { url: "bad" }, { url }, { url, extra: true }]),
        isSharedUrlEntry,
      ),
    ).toEqual([{ url, extra: true }]);
  });
  it("hides safely and removes without modifying the input or resource permissions", () => {
    const items = [item(), item({ url: "https://other.example/a" })];
    const hidden = hideSharedItem([], url, "2026-11-11");
    expect(hideSharedItem(hidden, url, "2026-11-11")).toEqual(hidden);
    expect(hideSharedItem(hidden, "bad")).toEqual(hidden);
    expect(visibleSharedItems(items, hidden)).toEqual([items[1]]);
    expect(removeSharedItem(items, url)).toEqual([items[1]]);
    expect(items).toHaveLength(2);
    expect(hidden).toEqual([{ url, hiddenAt: "2026-11-11" }]);
  });
});

it("hides only opens and announcements at or before hiddenAt", () => {
  const hidden = hideSharedItem([], url, "2026-01-02");
  for (const fields of [
    {},
    { sharedAt: "bad" },
    { sharedAt: "2026-01-01" },
    { openedAt: "2026-01-02" },
    { sharedAt: "2026-01-02" },
  ])
    expect(visibleSharedItems([{ url, ...fields }], hidden)).toEqual([]);
  for (const fields of [
    { sharedAt: "2026-01-03" },
    { openedAt: "2026-01-03" },
    { openedAt: new Date("2026-01-03") },
  ])
    expect(visibleSharedItems([{ url, ...fields }], hidden)).toHaveLength(1);
  expect(isHiddenSharedItem(hidden[0])).toBe(true);
  for (const value of [null, { url }, { url, hiddenAt: 123 }, { url, hiddenAt: "bad" }])
    expect(isHiddenSharedItem(value)).toBe(false);
});
it("preserves equal-date insertion order and never replaces a NaN-dated Drive entry", () => {
  const entries = [
    item({ url: "https://z.example/", sharedAt: "2026-01-01" }),
    item({ url: "https://a.example/", sharedAt: "2026-01-01" }),
  ];
  expect(latestSharedEntries(entries, (x) => x.sharedAt)).toEqual(entries);
  for (const dates of [
    ["bad", "2026-01-01"],
    ["2026-01-01", "bad"],
    ["2026-01-01", undefined],
    [undefined, "2026-01-01"],
  ]) {
    const first = item({ sharedAt: dates[0] });
    expect(
      latestSharedEntries([first, item({ sharedAt: dates[1], name: "later" })], (x) => x.sharedAt),
    ).toEqual([first]);
  }
});
it("keeps trusted names over a newer spoof and identifies foreign actor origins", () => {
  for (const source of ["app", "opened"] as const) {
    const trusted = item({ source, name: "Real title", sharedAt: "2026-01-01" });
    const spoof = item({ source: "inbox", name: "Spoof", sharedAt: "2026-02-01" });
    expect(mergeSharedItems([trusted, spoof])[0]).toMatchObject({ name: "Real title", source });
    expect(mergeSharedItems([{ ...trusted, sharedAt: "2026-03-01" }, spoof])[0]?.name).toBe(
      "Real title",
    );
  }
  for (const [actor, foreign] of [
    ["https://bob.example/#me", false],
    ["https://evil.example/#me", true],
  ] as const) {
    expect(
      sharedItemsFromInbox([
        {
          url: "https://a.example/inbox/1",
          type: "Announce",
          summary: "Shared with you as Viewer",
          object: url,
          actor,
        },
      ])[0]?.fromAnotherPod,
    ).toBe(foreign);
  }
});

it("keeps insertion order for missing Drive dates and tolerates invalid Dates in visibility", () => {
  const entries = [item({ url: "https://z.example/" }), item({ url: "https://a.example/" })];
  expect(latestSharedEntries(entries, (x) => x.sharedAt)).toEqual(entries);
  expect(visibleSharedItems([{ url, openedAt: new Date("bad") }], hideSharedItem([], url))).toEqual(
    [],
  );
});

describe("inbox trust boundaries", () => {
  const announce = (object: string, fields: Record<string, string> = {}) => ({
    url: "https://alice.example/inbox/1",
    type: "Announce",
    summary: "Shared with you as Viewer",
    object,
    ...fields,
  });
  it("drops sender dates beyond the clock skew so they neither pin nor outrank a hide", () => {
    const now = Date.parse("2026-11-11T12:00:00Z");
    const [future, recent] = sharedItemsFromInbox(
      [
        announce("https://bob.example/future.ttl", { published: "2999-01-01T00:00:00Z" }),
        announce("https://bob.example/recent.ttl", { published: "2026-11-10T00:00:00Z" }),
      ],
      { now },
    ).sort((a, b) => a.url.localeCompare(b.url));
    expect(future).not.toHaveProperty("sharedAt");
    expect(recent?.sharedAt).toBe("2026-11-10T00:00:00Z");
    // Undated sorts after dated, and a hide suppresses it until a genuine later reshare.
    expect(
      sharedItemsFromInbox(
        [
          announce("https://bob.example/future.ttl", { published: "2999-01-01T00:00:00Z" }),
          announce("https://bob.example/recent.ttl", { published: "2026-11-10T00:00:00Z" }),
        ],
        { now },
      ).map((entry) => entry.url),
    ).toEqual(["https://bob.example/recent.ttl", "https://bob.example/future.ttl"]);
    const hidden = hideSharedItem(
      [],
      "https://bob.example/future.ttl",
      new Date(now).toISOString(),
    );
    expect(visibleSharedItems([future as SharedItem], hidden)).toEqual([]);
    const skewed = new Date(now + SHARED_CLOCK_SKEW_MS).toISOString();
    expect(sharedItemsFromInbox([announce(url, { published: skewed })], { now })[0]?.sharedAt).toBe(
      skewed,
    );
    expect(
      sharedItemsFromInbox(
        [announce(url, { published: new Date(now + SHARED_CLOCK_SKEW_MS + 1).toISOString() })],
        { now },
      )[0],
    ).not.toHaveProperty("sharedAt");
    expect(
      sharedItemsFromInbox([announce(url, { published: "2999-01-01T00:00:00Z" })])[0],
    ).not.toHaveProperty("sharedAt");
  });
  it("hides at or after a record's own dates", () => {
    const now = Date.parse("2026-11-11T12:00:00Z");
    expect(sharedHiddenAt(undefined, now)).toBe("2026-11-11T12:00:00.000Z");
    expect(sharedHiddenAt({ sharedAt: "2026-11-11T12:03:00Z" }, now)).toBe(
      "2026-11-11T12:03:00.000Z",
    );
    expect(sharedHiddenAt({ openedAt: new Date("2026-11-11T12:04:00Z") }, now)).toBe(
      "2026-11-11T12:04:00.000Z",
    );
    expect(sharedHiddenAt({ sharedAt: "bad", openedAt: "2026-01-01" }, now)).toBe(
      "2026-11-11T12:00:00.000Z",
    );
    expect(Date.parse(sharedHiddenAt({}))).toBeLessThanOrEqual(Date.now());
    const skewed = item({ sharedAt: "2026-11-11T12:03:00Z" });
    expect(
      visibleSharedItems([skewed], hideSharedItem([], url, sharedHiddenAt(skewed, now))),
    ).toEqual([]);
  });
  it("never lists the user's own storage as shared with me", () => {
    const storageUrl = "https://pod.example/alice/";
    expect(
      sharedItemsFromInbox(
        [
          announce(`${storageUrl}tasks/projects/home.ttl`),
          announce("https://pod.example/alice"),
          announce("https://pod.example/bob/docs/a.ttl"),
          announce("https://pod.example/alicex/a.ttl"),
        ],
        { storageUrl },
      ).map((entry) => entry.url),
    ).toEqual(["https://pod.example/alicex/a.ttl", "https://pod.example/bob/docs/a.ttl"]);
    expect(sharedItemsFromInbox([announce(`${storageUrl}a.ttl`)])).toHaveLength(1);
  });
  it("uses pod roots, not origins, on the user's own path-based host", () => {
    const storageUrl = "https://pod.example/alice/";
    const from = (actor: string, object: string, storage: string | undefined = storageUrl) =>
      sharedItemsFromInbox([announce(object, { actor })], storage ? { storageUrl: storage } : {})[0]
        ?.fromAnotherPod;
    expect(from("https://pod.example/bob/profile/card#me", "https://pod.example/bob/a.ttl")).toBe(
      false,
    );
    expect(from("https://pod.example/eve/profile/card#me", "https://pod.example/bob/a.ttl")).toBe(
      true,
    );
    expect(from("https://pod.example/card#me", "https://pod.example/bob/a.ttl")).toBe(true);
    expect(from("https://pod.example/eve/profile/card#me", "https://pod.example/eve%2fa")).toBe(
      true,
    );
    // Subdomain hosts and other hosts keep the origin boundary.
    expect(
      from(
        "https://bob.example/profile/card#me",
        "https://bob.example/a.ttl",
        "https://alice.example/",
      ),
    ).toBe(false);
    expect(
      from(
        "https://eve.host/profile/card#me",
        "https://eve.host/a.ttl",
        "https://pod.example/alice/",
      ),
    ).toBe(false);
    expect(from("https://pod.example/eve/card#me", "https://pod.example/bob/a.ttl", "bad")).toBe(
      false,
    );
    expect(from("not a url", "https://pod.example/bob/a.ttl")).toBe(true);
  });

  // 504-F11: on another path-based host, a `<pod>/profile/card` WebID still names its pod.
  it("places a profile/card WebID in its pod on hosts other than the user's", () => {
    const from = (actor: string, object: string) =>
      sharedItemsFromInbox([announce(object, { actor })], {
        storageUrl: "https://alice.example/",
      })[0]?.fromAnotherPod;
    expect(
      from("https://host.example/mallory/profile/card#me", "https://host.example/victim/a"),
    ).toBe(true);
    expect(from("https://host.example/bob/profile/card#me", "https://host.example/bob/a.ttl")).toBe(
      false,
    );
    expect(from("https://host.example/profile/card#me", "https://host.example/docs/a.ttl")).toBe(
      false,
    );
    // Any other WebID layout is unknown here: only the origin is compared.
    expect(from("https://host.example/mallory/card#me", "https://host.example/victim/a")).toBe(
      false,
    );
  });
});

describe("share notifications in an inbox", () => {
  const share = shareNotification("https://bob.example/docs/plan.ttl", "Editor");
  const n = { url: "https://alice.example/inbox/a.ttl" };

  it("classifies only the share Announce shape with a usable resource link", () => {
    expect(isShareNotification({ ...n, ...share })).toBe(true);
    // Inside the owner's storage it is still a share notification, just never "shared with me".
    expect(isShareNotification({ ...n, ...share, object: "https://alice.example/a.ttl" })).toBe(
      true,
    );
    expect(isShareNotification({ ...n, ...share, object: "mailto:bob@example.org" })).toBe(false);
    expect(isShareNotification({ ...n, type: "Announce", summary: share.summary })).toBe(false);
    expect(isShareNotification({ ...n, type: "Announce", object: share.object })).toBe(false);
    expect(isShareNotification({ ...n, type: "Offer", object: share.object })).toBe(false);
  });

  /** A minimal pod: one profile naming an inbox, its listing and the members' Turtle. */
  function inboxPod(root: string) {
    const as = "https://www.w3.org/ns/activitystreams#";
    const webId = `${root}profile/card#me`;
    const inbox = `${root}inbox/`;
    const announce = (summary: string) =>
      `<#it> a <${as}Announce>; <${as}object> <${share.object}>; <${as}summary> "${summary}".`;
    const docs: Record<string, string> = {
      [`${root}profile/card`]: `<#me> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`,
      [inbox]: `<> <http://www.w3.org/ns/ldp#contains> <share.ttl>, <assign.ttl>, <bad.ttl>, <request.ttl>.`,
      [`${inbox}share.ttl`]: announce(share.summary as string),
      [`${inbox}assign.ttl`]: announce("Bob assigned you 'Plan'"),
      [`${inbox}bad.ttl`]: "this is not turtle",
      [`${inbox}request.ttl`]: announce(share.summary as string),
    };
    const requested: string[] = [];
    const fetch = async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      requested.push(url);
      const body = docs[url];
      return body === undefined
        ? new Response(null, { status: 404 })
        : new Response(body, { headers: { "content-type": "text/turtle" } });
    };
    return { root, webId, inbox, requested, fetch: fetch as typeof globalThis.fetch };
  }

  it("reads only the profile, the inbox and the candidates, and keeps the shares", async () => {
    const pod = inboxPod("https://8.8.8.8/");
    const candidates = ["share.ttl", "assign.ttl", "bad.ttl"].map((name) => pod.inbox + name);
    const found = await shareNotificationUrls([...candidates, "not a url"], {
      fetch: pod.fetch,
      webId: pod.webId,
      storageUrl: pod.root,
    });
    expect([...found]).toEqual([`${pod.inbox}share.ttl`]);
    // request.ttl was already placed by the caller: it is answered locally, never fetched.
    expect(pod.requested.sort()).toEqual(
      ["https://8.8.8.8/profile/card", pod.inbox, ...candidates].sort(),
    );
  });

  it("filters the DNS-pinning transport too", async () => {
    // Node and jsdom refuse unpinned hostnames, so the inbox sits at an IP literal throughout.
    const pod = inboxPod("https://8.8.4.4/");
    const found = await shareNotificationUrls([`${pod.inbox}share.ttl`], {
      fetch: pod.fetch,
      pinningFetch: pod.fetch,
      webId: pod.webId,
      storageUrl: pod.root,
      signal: new AbortController().signal,
      maxItems: 10,
    });
    expect([...found]).toEqual([`${pod.inbox}share.ttl`]);
    expect(pod.requested).not.toContain(`${pod.inbox}request.ttl`);
  });

  it("counts other notifications the caller asks for, such as answers to requests", async () => {
    const pod = inboxPod("https://8.8.8.8/");
    const wanted = [`${pod.inbox}share.ttl`, `${pod.inbox}assign.ttl`];
    const found = await shareNotificationUrls(wanted, {
      fetch: pod.fetch,
      webId: pod.webId,
      storageUrl: pod.root,
      recognise: ({ url }) => url.endsWith("assign.ttl"),
    });
    expect([...found]).toEqual([`${pod.inbox}assign.ttl`]);
    const answer = { url: `${pod.inbox}a`, object: `${pod.root}inbox/r.ttl` };
    expect(
      ["Accept", "Reject", "Offer"].map((type) => isAccessAnswer({ ...answer, type })),
    ).toEqual([true, true, false]);
    expect(isAccessAnswer({ url: answer.url, type: "Accept" })).toBe(false);
  });

  it("skips discovery when the caller names the inbox", async () => {
    const pod = inboxPod("https://8.8.8.8/");
    const found = await shareNotificationUrls([`${pod.inbox}share.ttl`, `${pod.inbox}bad.ttl`], {
      fetch: pod.fetch,
      webId: pod.webId,
      storageUrl: pod.root,
      inbox: pod.inbox,
    });
    expect([...found]).toEqual([`${pod.inbox}share.ttl`]);
    expect(pod.requested.sort()).toEqual([
      pod.inbox,
      `${pod.inbox}bad.ttl`,
      `${pod.inbox}share.ttl`,
    ]);
  });

  it("finds nothing without candidates, an inbox, or before an abort", async () => {
    const pod = inboxPod("https://8.8.8.8/");
    expect(
      await shareNotificationUrls([], { fetch: pod.fetch, webId: pod.webId, storageUrl: pod.root }),
    ).toEqual(new Set());
    expect(pod.requested).toEqual([]);
    const noInbox = await shareNotificationUrls([`${pod.inbox}share.ttl`], {
      fetch: pod.fetch,
      webId: "https://8.8.8.8/nobody#me",
      storageUrl: pod.root,
    });
    expect(noInbox).toEqual(new Set());
    // Aborted while the profile is read: discovery swallows it, the helper still rejects.
    const during = new AbortController();
    const aborting: typeof fetch = async (input, init) => {
      during.abort();
      return pod.fetch(input, init);
    };
    await expect(
      shareNotificationUrls([`${pod.inbox}share.ttl`], {
        fetch: aborting,
        webId: pod.webId,
        storageUrl: pod.root,
        signal: during.signal,
      }),
    ).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(
      shareNotificationUrls([`${pod.inbox}share.ttl`], {
        fetch: pod.fetch,
        webId: pod.webId,
        storageUrl: pod.root,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });
});

describe("announced resources are public HTTPS only", () => {
  it("classifies hosts by name and IP literal without I/O", () => {
    for (const ok of ["https://bob.example/a.ttl", "https://8.8.8.8/a", "https://alice.demo.pod/"])
      expect(isPublicHttpsUrl(ok), ok).toBe(true);
    for (const bad of [
      "http://bob.example/a.ttl",
      "https://user:pw@bob.example/a",
      "https://192.168.0.1/a",
      "https://10.0.0.5/a",
      "https://127.0.0.1/a",
      "https://[::1]/a",
      "https://2130706433/a",
      "https://localhost/a",
      "https://printer.local/a",
      "https://intranet/a",
      "https://metadata.google.internal/a",
      "https://169.254.169.254/latest",
      "ftp://bob.example/a",
      "not a url",
    ])
      expect(isPublicHttpsUrl(bad), bad).toBe(false);
  });

  it("drops announcements of http: and private-network resources", () => {
    const announce = (object: string) => ({
      url: "https://alice.example/inbox/x.ttl",
      ...shareNotification(object, "Editor"),
    });
    expect(
      sharedItemsFromInbox([
        announce("http://bob.example/a.ttl"),
        announce("https://192.168.0.1/payroll"),
        announce("https://localhost:3000/x"),
        announce("https://bob.example/ok.ttl"),
      ]).map((entry) => entry.url),
    ).toEqual(["https://bob.example/ok.ttl"]);
  });

  it("keeps an announced item announced once an opened record is merged in", () => {
    const [inbox] = sharedItemsFromInbox([
      { url: "https://alice.example/inbox/x.ttl", ...shareNotification(url, "Editor") },
    ]);
    expect(inbox?.announced).toBe(true);
    for (const order of [
      [[inbox as SharedItem], [item({ source: "opened" })]],
      [[item({ source: "opened" })], [inbox as SharedItem]],
    ] as const) {
      const [merged] = mergeSharedItems(...order);
      expect(merged?.announced).toBe(true);
    }
    expect(mergeSharedItems([item({ source: "opened" })])[0]).not.toHaveProperty("announced");
  });
});

describe("reading the inbox Shared with me lists", () => {
  const as = "https://www.w3.org/ns/activitystreams#";
  const ldp = "http://www.w3.org/ns/ldp#";
  const turtle = (body: string) =>
    new Response(body, { headers: { "content-type": "text/turtle" } });
  const make = (
    root: string,
    opts: { members?: number; profile?: Response; container?: Response } = {},
  ) => {
    const inbox = `${root}inbox/`;
    const count = opts.members ?? 2;
    const names = Array.from({ length: count }, (_, i) => `n${String(i).padStart(3, "0")}.ttl`);
    const requested: Array<{ url: string; credentialed: boolean; redirect?: string }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      requested.push({
        url: target,
        credentialed: init?.credentials !== "omit",
        ...(init?.redirect ? { redirect: init.redirect } : {}),
      });
      if (target === `${root}profile/card`)
        return opts.profile ?? turtle(`<#me> <${ldp}inbox> <${inbox}>.`);
      if (target === inbox)
        return (
          opts.container ??
          turtle(`<> <${ldp}contains> ${names.map((name) => `<${name}>`).join(", ")}.`)
        );
      const name = target.slice(inbox.length);
      const index = names.indexOf(name);
      if (index < 0) return new Response(null, { status: 404 });
      const day = String(index + 1).padStart(2, "0");
      return turtle(
        `<#it> a <${as}Announce>; <${as}object> <https://bob.example/doc${index}.ttl>; ` +
          `<${as}summary> "Shared with you as Editor"; <${as}published> "2026-01-${day}T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
      );
    };
    return { root, inbox, webId: `${root}profile/card#me`, requested, fetch: fetcher };
  };

  it("reads an inbox inside the storage with the session fetch, without following redirects", async () => {
    const pod = make("https://8.8.8.8/");
    const result = await readSharedInbox({
      webId: pod.webId,
      storageUrl: pod.root,
      fetch: pod.fetch,
    });
    expect(result).toMatchObject({ status: "ok", inbox: pod.inbox, truncated: false, limit: 100 });
    expect(result.status === "ok" && result.notifications).toHaveLength(2);
    expect(pod.requested.every((entry) => entry.redirect === "error")).toBe(true);
  });

  it("reports an inbox that answers with something other than RDF as failed, not empty (D8)", async () => {
    const pod = make("https://8.8.8.8/", {
      container: new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }),
    });
    expect(
      await readSharedInbox({ webId: pod.webId, storageUrl: pod.root, fetch: pod.fetch }),
    ).toEqual({ status: "failed", reason: "network" });
    const untyped = make("https://8.8.8.8/", { container: new Response(null) });
    expect(
      await readSharedInbox({
        webId: untyped.webId,
        storageUrl: untyped.root,
        fetch: untyped.fetch,
      }),
    ).toEqual({ status: "failed", reason: "network" });
    const typed = make("https://8.8.8.8/", {
      container: new Response(`<> <${ldp}contains> <a.ttl>.`, {
        headers: { "content-type": "Text/Turtle; charset=utf-8" },
      }),
    });
    expect(
      (await readSharedInbox({ webId: typed.webId, storageUrl: typed.root, fetch: typed.fetch }))
        .status,
    ).toBe("ok");
  });

  it("never sends credentials to an inbox outside the storage", async () => {
    const pod = make("https://8.8.8.8/");
    const attacker = "https://203.0.113.9/inbox/";
    const fetcher: typeof fetch = async (input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === `${pod.root}profile/card`) return turtle(`<#me> <${ldp}inbox> <${attacker}>.`);
      return pod.fetch(input, init);
    };
    const touched: string[] = [];
    const spy: typeof fetch = (input, init) => {
      touched.push(input instanceof Request ? input.url : String(input));
      return fetcher(input, init);
    };
    expect(await readSharedInbox({ webId: pod.webId, storageUrl: pod.root, fetch: spy })).toEqual({
      status: "failed",
      reason: "outside-storage",
    });
    expect(touched).toEqual([`${pod.root}profile/card`]);
    // Recognition is confined the same way: nothing is listed or read at the foreign inbox.
    touched.length = 0;
    expect(
      await shareNotificationUrls([`${attacker}a.ttl`], {
        webId: pod.webId,
        storageUrl: pod.root,
        fetch: spy,
      }),
    ).toEqual(new Set());
    expect(touched).toEqual([`${pod.root}profile/card`]);
  });

  it("reads a WebID outside the storage credential-free, through the public fetch", async () => {
    const pod = make("https://8.8.8.8/");
    const foreignProfile = "https://8.8.4.4/profile/card";
    const publicRequests: Array<{ url: string; credentials?: RequestCredentials }> = [];
    const publicFetch: typeof fetch = async (input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      publicRequests.push({
        url: target,
        ...(init?.credentials ? { credentials: init.credentials } : {}),
      });
      return turtle(`<#me> <${ldp}inbox> <${pod.inbox}>.`);
    };
    const session = vi.fn(pod.fetch);
    const result = await readSharedInbox({
      webId: `${foreignProfile}#me`,
      storageUrl: pod.root,
      fetch: session,
      publicFetch,
    });
    expect(result.status).toBe("ok");
    expect(publicRequests).toEqual([{ url: foreignProfile, credentials: "omit" }]);
    expect(session.mock.calls.map(([target]) => String(target))).not.toContain(foreignProfile);
    expect(session.mock.calls.some(([target]) => String(target) === pod.inbox)).toBe(true);
  });

  it("never reaches the network for a WebID outside the storage when no public fetch is given (int8 D7)", async () => {
    const pod = make("https://8.8.8.8/");
    const network = vi.spyOn(globalThis, "fetch");
    const session = vi.fn(pod.fetch);
    try {
      const result = await readSharedInbox({
        webId: "https://8.8.4.4/profile/card#me",
        storageUrl: pod.root,
        fetch: session,
      });
      expect(result).toEqual({ status: "failed", reason: "network" });
      expect(network).not.toHaveBeenCalled();
      expect(session).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it("reads a WebID that is not a URL as unreadable, and a transport's own abort as a network failure", async () => {
    const pod = make("https://8.8.8.8/");
    const timedOut: typeof fetch = async () => {
      throw new DOMException("timed out", "AbortError");
    };
    expect(
      await readSharedInbox({ webId: pod.webId, storageUrl: pod.root, fetch: timedOut }),
    ).toEqual({ status: "failed", reason: "network" });
    const result = await readSharedInbox({
      webId: "not a url",
      storageUrl: pod.root,
      fetch: pod.fetch,
    });
    expect(result.status).not.toBe("ok");
  });

  it("passes the signal and an optional pinning transport through the confined reader", async () => {
    const pod = make("https://8.8.8.8/");
    const pinned: string[] = [];
    const pinning: typeof fetch = async (input, init) => {
      pinned.push(input instanceof Request ? input.url : String(input));
      return pod.fetch(input, init);
    };
    const withSignal = await readSharedInbox({
      webId: pod.webId,
      storageUrl: pod.root,
      fetch: pod.fetch,
      pinningFetch: pinning,
      signal: new AbortController().signal,
    });
    expect(withSignal.status).toBe("ok");
    const withRequests: string[] = [];
    const publicFetch: typeof fetch = async (input) => {
      withRequests.push(input instanceof Request ? input.url : String(input));
      return turtle(`<#me> <${ldp}inbox> <${pod.inbox}>.`);
    };
    const foreign = await readSharedInbox({
      webId: "https://1.1.1.1/profile/card#me",
      storageUrl: pod.root,
      fetch: pod.fetch,
      publicFetch,
    });
    expect(foreign.status).toBe("ok");
    const inboxDown: typeof fetch = async (input, init) => {
      if (String(input) === pod.inbox) throw new TypeError("offline");
      return pod.fetch(input, init);
    };
    expect(
      await readSharedInbox({ webId: pod.webId, storageUrl: pod.root, fetch: inboxDown }),
    ).toEqual({ status: "failed", reason: "network" });
    expect(withRequests.length).toBeGreaterThan(0);
  });

  it("flags an inbox over the bound and keeps the newest", async () => {
    const pod = make("https://8.8.8.8/", { members: 7 });
    const result = await readSharedInbox({
      webId: pod.webId,
      storageUrl: pod.root,
      fetch: pod.fetch,
      maxItems: 5,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.truncated).toBe(true);
    expect(result.limit).toBe(5);
    expect(result.notifications).toHaveLength(5);
    // Newest first among those read.
    expect(result.notifications[0]?.published).toBe("2026-01-06T00:00:00.000Z");
    // Exactly at the bound is not truncation.
    const exact = make("https://8.8.4.4/", { members: 5 });
    expect(
      await readSharedInbox({
        webId: exact.webId,
        storageUrl: exact.root,
        fetch: exact.fetch,
        maxItems: 5,
      }),
    ).toMatchObject({ truncated: false });
  });

  it("tells failures apart from an empty inbox", async () => {
    const run = (pod: ReturnType<typeof make>, fetchImpl: typeof fetch = pod.fetch) =>
      readSharedInbox({ webId: pod.webId, storageUrl: pod.root, fetch: fetchImpl });
    expect(await run(make("https://8.8.8.8/", { members: 0 }))).toMatchObject({
      status: "ok",
      notifications: [],
    });
    expect(await run(make("https://8.8.8.8/", { profile: turtle("<#x> <#y> <#z>.") }))).toEqual({
      status: "none",
    });
    expect(
      await run(make("https://8.8.8.8/", { profile: new Response(null, { status: 403 }) })),
    ).toEqual({ status: "failed", reason: "forbidden" });
    expect(
      await run(make("https://8.8.8.8/", { profile: new Response(null, { status: 500 }) })),
    ).toEqual({ status: "failed", reason: "network" });
    const offline = make("https://8.8.8.8/");
    expect(
      await run(offline, async () => {
        throw new TypeError("offline");
      }),
    ).toEqual({ status: "failed", reason: "network" });
    expect(
      await run(
        make("https://8.8.8.8/", {
          profile: new Response("{}", { headers: { "content-type": "application/lws+json" } }),
        }),
      ),
    ).toEqual({ status: "failed", reason: "lws-no-ldn" });
    expect(
      await run(make("https://8.8.8.8/", { container: new Response(null, { status: 403 }) })),
    ).toEqual({ status: "failed", reason: "forbidden" });
    expect(
      await run(make("https://8.8.8.8/", { container: new Response(null, { status: 404 }) })),
    ).toEqual({ status: "none" });
  });

  it("rejects when aborted instead of reporting a failure", async () => {
    const pod = make("https://8.8.8.8/");
    const controller = new AbortController();
    controller.abort();
    await expect(
      readSharedInbox({
        webId: pod.webId,
        storageUrl: pod.root,
        fetch: pod.fetch,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });
});

it("keeps the name and day an item was shared under once it has been opened", () => {
  // Opening used to turn "Launch plan, 1 hour ago" into "plan.ttl, just now", at the top.
  const shared = item({ source: "inbox", name: "Launch plan", sharedAt: "2026-01-02" });
  const opened = item({ sharedAt: "2026-03-01" });
  const newer = item({ url: "https://a.example/b", name: "Other", sharedAt: "2026-02-01" });
  for (const lists of [
    [[shared, newer], [opened]],
    [[opened], [newer, shared]],
  ])
    expect(mergeSharedItems(...lists).map(({ name, sharedAt }) => [name, sharedAt])).toEqual([
      ["Other", "2026-02-01"],
      ["Launch plan", "2026-01-02"],
    ]);
  // An app that found no title says so, which is no better than what the sharer called it.
  const untitled = item({ name: "Untitled document" });
  expect(mergeSharedItems([shared], [untitled])[0]?.name).toBe("Launch plan");
  expect(mergeSharedItems([untitled])[0]?.name).toBe("Untitled document");
  // A share without a date still says when it was last seen.
  const { sharedAt: _none, ...undated } = shared;
  expect(mergeSharedItems([undated], [opened])[0]?.sharedAt).toBe("2026-03-01");
});
// AUTHORED-BY Claude Opus 5.6
it("lists a project that Tasks shared, by its quoted name and the date the inbox's server gave", () => {
  const notification = {
    url: "https://alice.example/inbox/1",
    type: "Announce",
    object: "https://bob.example/tasks/projects/weekend.ttl",
    summary: "Bob shared 'Weekend plans' with you as editor",
    content: "Have a look before Friday",
    published: "2020-01-01T00:00:00Z",
    received: "2026-01-02T00:00:00.000Z",
  };
  expect(sharedItemsFromInbox([notification])).toEqual([
    expect.objectContaining({
      name: "Weekend plans",
      role: "Editor",
      app: "tasks",
      kind: "task-list",
      sharedAt: "2026-01-02T00:00:00.000Z",
      announced: true,
    }),
  ]);
});
