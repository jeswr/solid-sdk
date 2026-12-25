// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { expect, test, vi } from "vitest";
import {
  assignmentAnnounce,
  createInboxReader,
  createNotify,
  type InboxNotification,
  issueAnnounce,
  mentionNotification,
  type NotificationDraft,
  notificationKind,
  projectInbox,
  roomInvitation,
  shareNotification,
  withAbortSignal,
} from "./notify.js";

test("builds the four notification templates without inventing an actor or changing access", () => {
  expect(shareNotification("https://pod.example/doc", "editor")).toEqual({
    type: "Announce",
    object: "https://pod.example/doc",
    summary: "Shared with you as editor",
  });
  expect(
    assignmentAnnounce(
      "https://pod.example/task#it",
      "https://pod.example/tracker#this",
      "Alice",
      "Pay rent",
    ),
  ).toEqual({
    type: "Announce",
    object: "https://pod.example/task#it",
    target: "https://pod.example/tracker#this",
    summary: "Alice assigned you 'Pay rent'",
  });
  expect(mentionNotification("https://pod.example/comment#it", "https://pod.example/doc")).toEqual({
    type: "Create",
    object: "https://pod.example/comment#it",
    target: "https://pod.example/doc",
  });
  expect(roomInvitation("https://pod.example/room/")).toEqual({
    type: "Offer",
    object: "https://pod.example/room/",
  });
});

test("wraps the real sender and delivers the byte-stable assignment with the caller fetch", async () => {
  const webId = "https://8.8.8.8/profile#me";
  const inbox = "https://8.8.4.4/inbox/";
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      new Response(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`, {
        headers: { "content-type": "text/turtle" },
      }),
    )
    .mockResolvedValue(new Response(null, { status: 201 }));
  const notify = createNotify({
    fetch,
    webId: "https://alice.example/profile#me",
    ownStorageRoots: ["https://alice.example/"],
    clock: () => Date.parse("2026-11-11T12:00:00.000Z"),
  });
  await expect(
    notify(webId, {
      ...assignmentAnnounce(
        "https://pod.example/task#it",
        "https://pod.example/tracker#this",
        "Alice",
        "Pay rent",
      ),
      actor: "https://alice.example/profile#me",
    }),
  ).resolves.toEqual({ delivered: true, inbox });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]?.[0]).toBe(inbox);
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const ds = await parseRdf(String(fetch.mock.calls[1]?.[1]?.body), "text/turtle", {
    baseIRI: `${inbox}n`,
  });
  expect([...ds].map((q) => [q.subject.termType, q.subject.value])).toEqual(
    [...ds].map(() => ["NamedNode", `${inbox}n#it`]),
  );
});

test("wraps inbox discovery and reading, and classifies each real builder round-trip", async () => {
  const webId = "https://8.8.8.8/profile#me";
  const inbox = "https://8.8.4.4/inbox/";
  const drafts = [
    shareNotification("https://pod.example/doc", "editor"),
    assignmentAnnounce(
      "https://pod.example/task",
      "https://pod.example/tracker",
      "Alice",
      "Pay rent",
    ),
    mentionNotification("https://pod.example/comment", "https://pod.example/doc"),
    roomInvitation("https://pod.example/room/"),
    issueAnnounce("https://pod.example/issue", webId, "Mentioned"),
    {
      type: "Invite" as const,
      object: "https://pod.example/poll",
      summary: "Invitation",
      content: "details",
    },
    {
      type: "Offer" as const,
      object: "https://pod.example/poll",
      summary: "RSVP yes",
      content: "https://pod.example/rsvp",
    },
  ];
  const bodies: string[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      bodies.push(init.body as string);
      return new Response(null, { status: 201 });
    }
    if (url === "https://8.8.8.8/profile") {
      return new Response(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`, {
        headers: { "content-type": "text/turtle" },
      });
    }
    if (url === inbox) {
      return new Response(
        `<${inbox}> <http://www.w3.org/ns/ldp#contains> ${drafts.map((_, i) => `<${inbox}${i}`).join(">, ")}>.`,
        { headers: { "content-type": "text/turtle" } },
      );
    }
    return new Response(bodies[Number(String(url).slice(inbox.length))], {
      headers: { "content-type": "text/turtle" },
    });
  });
  let tick = 0;
  // A strictly increasing clock makes the reader's newest-first order deterministic. The
  // reader shares it and the session WebID, so inbox discovery is shared with the notifier.
  const clock = () => Date.UTC(2026, 10, 11) + 1_000 * tick++;
  const notify = createNotify({ fetch, clock, webId, ownStorageRoots: [] });
  for (const draft of drafts) await notify(webId, { ...draft, actor: webId });
  const reader = createInboxReader({ fetch, clock, webId });
  expect(await reader.inbox(webId)).toBe(inbox);
  const notifications = await reader.list(inbox);
  expect(notifications.map(notificationKind)).toEqual([
    "invitation",
    "other",
    "assignment",
    "invitation",
    "mention",
    "assignment",
    "share",
  ]);
  for (const [i, draft] of drafts.entries()) {
    const item = notifications.find((item) => item.url === `${inbox}${i}`);
    expect(item).toMatchObject({ type: draft.type, actor: webId, object: draft.object });
    expect(item?.summary).toBe(draft.summary);
    if ("target" in draft) expect(item?.target).toBe(draft.target);
    if ("content" in draft) expect(item?.content).toBe(draft.content);
    expect(item?.published).toMatch(/^2026-/);
  }
  expect(fetch.mock.calls.filter(([url]) => url === "https://8.8.8.8/profile")).toHaveLength(1);
});

test("classifies unfamiliar activities conservatively and prioritizes share summaries", () => {
  for (const notification of [
    { type: "Announce" },
    { type: "Announce", summary: "Something else" },
    { type: "Create" },
    { type: "Accept", target: "https://pod.example/" },
  ])
    expect(notificationKind({ url: "https://pod.example/inbox/n", ...notification })).toBe("other");
  expect(
    notificationKind({
      url: "https://pod.example/inbox/n",
      ...shareNotification("https://pod.example/doc", "reader"),
      target: "https://pod.example/",
    }),
  ).toBe("share");
});

test("issue announcements preserve Issues' recipient target and summary as plain data", async () => {
  const { issueAnnounce } = await import("./notify.js");
  expect(
    issueAnnounce("https://pod.example/issue", "https://bob.example/#me", "Mentioned"),
  ).toEqual({
    type: "Announce",
    object: "https://pod.example/issue",
    target: "https://bob.example/#me",
    summary: "Mentioned",
    provenance: true,
  });
});

const owner = "https://8.8.8.8/profile#me";
const ownInbox = "https://8.8.8.8/inbox/";
const item = `${ownInbox}n`;
async function markerBody(
  notification: string,
  actor: string | null = owner,
  read = true,
): Promise<string> {
  const { OptionalAs, LiteralFrom, NamedNodeFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { Store, DataFactory } = await import("n3");
  const { serialize } = await import("@jeswr/rdf-serialize");
  const doc = new TermWrapper(`${notification}.read.ttl#it`, new Store(), DataFactory);
  OptionalAs.object(
    doc,
    "https://www.w3.org/ns/activitystreams#actor",
    actor ?? undefined,
    NamedNodeFrom.string,
  );
  OptionalAs.object(doc, "https://www.w3.org/ns/activitystreams#read", read, LiteralFrom.boolean);
  OptionalAs.object(
    doc,
    "https://www.w3.org/ns/activitystreams#object",
    notification,
    NamedNodeFrom.string,
  );
  return serialize([...doc.dataset]);
}
function rdf(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/turtle" } });
}
async function manager(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  inbox = ownInbox,
) {
  const { createInboxManager } = await import("./notify.js");
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (input, init) =>
      String(input) === "https://8.8.8.8/profile"
        ? rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`)
        : handler(String(input), init),
    );
  const box = await createInboxManager({ fetch, webId: owner, storageRoots: ["https://8.8.8.8/"] });
  return { box, fetch };
}

test("discovers only an owner's scoped inbox; missing, foreign and query inboxes have no manager", async () => {
  const { createInboxManager } = await import("./notify.js");
  expect(
    await createInboxManager({
      webId: owner,
      storageRoots: ["https://8.8.8.8/"],
      fetch: async () => rdf(""),
    }),
  ).toBeNull();
  for (const inbox of [
    "https://1.1.1.1/inbox/",
    `${ownInbox}?query`,
    "https://8.8.8.8/a%2fb/",
    "https://8.8.8.8/",
  ]) {
    const { box, fetch } = await manager(() => {
      throw new Error("Must not fetch inbox");
    }, inbox);
    expect(box).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});

test("reads marker filenames from the listing, filters sidecars, and retains unread notifications", async () => {
  const { box, fetch } = await manager(async (url) => {
    if (url === `${item}.read.ttl`) return rdf(await markerBody(item));
    if (url === ownInbox)
      return rdf(
        `<${ownInbox}> <http://www.w3.org/ns/ldp#contains> <${item}>, <${item}.read.ttl>, <${ownInbox}unread>.`,
      );
    return rdf("<#it> a <https://www.w3.org/ns/activitystreams#Announce>.");
  });
  expect.assert(box);
  expect(await box.list()).toEqual([
    { url: item, type: "Announce", read: true },
    { url: `${ownInbox}unread`, type: "Announce", read: false },
  ]);
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(`${item}.read.ttl`);
});

test.each([
  "https://1.1.1.1/inbox/n",
  "https://8.8.8.8/outside",
  ownInbox,
  `${ownInbox}nested/n`,
  `${item}?query`,
  `${item}#fragment`,
  `${ownInbox}a%2fb`,
  `${ownInbox}a%5cb`,
  "https://user:pass@8.8.8.8/inbox/n",
  `${item}.read.ttl`,
  `${item}.read%2Ettl`,
  ...[".acl", ".acr", ".meta", ".hidden", "n.acl", "n.acr", "n.meta", "%2Eacl", "n%2Eacr"].map(
    (name) => `${ownInbox}${name}`,
  ),
])("refuses mark-read and dismiss outside the notification scope: %s", async (url) => {
  const { box, fetch } = await manager(() => {
    throw new Error("No I/O permitted");
  });
  await expect(box.markRead(url)).rejects.toThrow();
  await expect(box.dismiss(url)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("repeated mark-read overwrites the own sidecar without HEAD or validators", async () => {
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const { box, fetch } = await manager(
    () => new Response(null, { status: 201, headers: { etag: 'W/"weak"' } }),
  );
  expect.assert(box);
  await box.markRead(item);
  await box.markRead(item);
  const writes = fetch.mock.calls.slice(1);
  expect(writes).toHaveLength(2);
  for (const [url, init] of writes) {
    expect(url).toBe(`${item}.read.ttl`);
    expect(init?.method).toBe("PUT");
    expect(new Headers(init?.headers).has("if-match")).toBe(false);
    expect(new Headers(init?.headers).has("if-none-match")).toBe(false);
    const dataset = await parseRdf(String(init?.body), "text/turtle");
    expect([...dataset].map((q) => [q.predicate.value, q.object.value])).toEqual([
      ["https://www.w3.org/ns/activitystreams#actor", owner],
      ["https://www.w3.org/ns/activitystreams#read", "true"],
      ["https://www.w3.org/ns/activitystreams#object", item],
    ]);
  }
});

test.each([
  "PUT",
  "DELETE",
])("surfaces %s conflicts without retrying or deleting sidecars", async (method) => {
  const { box, fetch } = await manager(
    (_url, init) =>
      new Response(null, init?.method === method ? { status: 412 } : { headers: { etag: '"v1"' } }),
  );
  expect.assert(box);
  await expect(method === "PUT" ? box.markRead(item) : box.dismiss(item)).rejects.toThrow("412");
  expect(fetch.mock.calls.filter(([, init]) => init?.method === method)).toHaveLength(1);
});

test("dismiss unconditionally deletes the notification and marker, tolerates absent resources and failed cleanup", async () => {
  let absent = false;
  let failedCleanup = false;
  const { box, fetch } = await manager((url, init) => {
    if (absent) return new Response(null, { status: 404 });
    if (failedCleanup && url.endsWith(".read.ttl")) throw new Error("Cleanup failed");
    return new Response(
      null,
      init?.method === "HEAD" ? { headers: { etag: '"v1"' } } : { status: 204 },
    );
  });
  expect.assert(box);
  await box.dismiss(item);
  let deletes = fetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes.map(([url]) => url)).toEqual([item, `${item}.read.ttl`]);
  expect(deletes.every(([, init]) => !new Headers(init?.headers).has("if-match"))).toBe(true);
  absent = true;
  await expect(box.dismiss(item)).resolves.toBeUndefined();
  absent = false;
  failedCleanup = true;
  await expect(box.dismiss(item)).resolves.toBeUndefined();
  deletes = fetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes).toHaveLength(6);
});

test("surfaces forbidden marker writes and notification deletes", async () => {
  const { box, fetch } = await manager(() => new Response(null, { status: 403 }));
  expect.assert(box);
  await expect(box.markRead(item)).rejects.toThrow("403");
  await expect(box.dismiss(item)).rejects.toThrow("403");
  expect(fetch.mock.calls.slice(1).map(([, init]) => init?.method)).toEqual(["PUT", "DELETE"]);
});

test("the manager's discovery cache is partitioned by the session WebID", async () => {
  const { createInboxManager } = await import("./notify.js");
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () =>
      rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <${ownInbox}>.`),
    );
  vi.stubGlobal("fetch", fetch);
  try {
    // The bare global fetch names no session, so only the forwarded WebID lets two managers
    // for the same account share discovery; without it each would read the profile again.
    const options = { fetch: globalThis.fetch, webId: owner, storageRoots: ["https://8.8.8.8/"] };
    expect(await createInboxManager(options)).not.toBeNull();
    expect(await createInboxManager(options)).not.toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("pins the owner's storage roots and transport before async discovery", async () => {
  const { createInboxManager } = await import("./notify.js");
  let release: (response: Response) => void = () => {};
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
    async () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  const roots = ["https://8.8.8.8/"];
  const options = { webId: owner, fetch, storageRoots: roots };
  const pending = createInboxManager(options);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  roots.push("https://1.1.1.1/");
  options.fetch = vi.fn<typeof globalThis.fetch>();
  release(rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <https://1.1.1.1/inbox/>.`));
  expect(await pending).toBeNull();
  expect(options.fetch).not.toHaveBeenCalled();
});

test("manager reads beyond 50 notifications, ignores sidecars in its budget and sorts before display limits", async () => {
  const { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { DataFactory, Store } = await import("n3");
  const { serialize } = await import("@jeswr/rdf-serialize");
  const { createInboxManager } = await import("./notify.js");
  const dataset = new Store();
  const doc = new TermWrapper(ownInbox, dataset, DataFactory);
  const members = SetFrom.subjectPredicate(
    doc,
    "http://www.w3.org/ns/ldp#contains",
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  for (let i = 0; i < 60; i++) {
    members.add(`${ownInbox}${i}.read.ttl`);
    members.add(`${ownInbox}${i}`);
  }
  const listing = await serialize([...dataset]);
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (String(url).endsWith("/profile"))
      return rdf(
        "<https://8.8.8.8/profile#me> <http://www.w3.org/ns/ldp#inbox> <https://8.8.8.8/inbox/>.",
      );
    if (url === ownInbox) return rdf(listing);
    if (String(url).endsWith(".read.ttl")) return rdf(await markerBody(String(url).slice(0, -9)));
    const child = new TermWrapper(`${url}#it`, new Store(), DataFactory);
    const { OptionalAs, LiteralFrom } = await import("@rdfjs/wrapper");
    OptionalAs.object(
      child,
      "https://www.w3.org/ns/activitystreams#summary",
      String(url),
      LiteralFrom.string,
    );
    OptionalAs.object(
      child,
      "https://www.w3.org/ns/activitystreams#published",
      new Date(Date.UTC(2026, 0, 1) + Number(String(url).slice(ownInbox.length)) * 1000),
      LiteralFrom.dateTime,
    );
    return rdf(await serialize([...child.dataset]));
  });
  const full = await createInboxManager({
    fetch,
    webId: owner,
    storageRoots: ["https://8.8.8.8/"],
  });
  expect.assert(full);
  const page = await full.listPage();
  expect(page.notifications).toHaveLength(60);
  expect(page.notifications[0].url).toBe(`${ownInbox}59`);
  expect(page.notifications.every((item) => item.read)).toBe(true);
  expect(page.truncated).toBe(false);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith(".read.ttl"))).toHaveLength(0);
  const limited = await createInboxManager({
    fetch,
    webId: owner,
    storageRoots: ["https://8.8.8.8/"],
    maxItems: 2,
  });
  expect.assert(limited);
  expect((await limited.listPage()).notifications.map((item) => item.url)).toEqual([
    `${ownInbox}59`,
    `${ownInbox}58`,
  ]);
  expect((await limited.listPage()).truncated).toBe(true);
});

test.each([
  -1,
  501,
  1.5,
  Number.NaN,
])("manager rejects invalid display maxItems=%s before I/O", async (maxItems) => {
  const { createInboxManager } = await import("./notify.js");
  const fetch = vi.fn<typeof globalThis.fetch>();
  await expect(
    createInboxManager({ fetch, webId: owner, storageRoots: ["https://8.8.8.8/"], maxItems }),
  ).rejects.toThrow(TypeError);
  expect(fetch).not.toHaveBeenCalled();
});

test("advisory read state accepts a sender's forged owner-actor marker and ignores marker content", async () => {
  const { serialize } = await import("@jeswr/rdf-serialize");
  const { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { DataFactory, Store } = await import("n3");
  const listing = new TermWrapper(ownInbox, new Store(), DataFactory);
  const members = SetFrom.subjectPredicate(
    listing,
    "http://www.w3.org/ns/ldp#contains",
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  members.add(item);
  members.add(`${item}.read.ttl`);
  const listingBody = await serialize([...listing.dataset]);
  let marker = await markerBody(item, owner);
  const { box, fetch } = await manager((url) => {
    if (url === ownInbox) return rdf(listingBody);
    if (url === `${item}.read.ttl`) return rdf(marker);
    return rdf("<#it> a <https://www.w3.org/ns/activitystreams#Announce>.");
  });
  expect.assert(box);
  for (const body of [
    marker,
    await markerBody(item, "https://sender.example/#me"),
    await markerBody(item, null),
    "",
    "broken { RDF",
    await markerBody(item, owner, false),
    await markerBody(`${ownInbox}other`),
  ]) {
    marker = body;
    expect((await box.list())[0].read).toBe(true);
  }
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(`${item}.read.ttl`);
});

test("listed markers establish advisory read state even when unreadable; encoded aliases do not match", async () => {
  for (const markerUrl of [`${item}.read.ttl`, `${item}.read%2Ettl`]) {
    const { box } = await manager((url) => {
      if (url === ownInbox)
        return rdf(`<${ownInbox}> <http://www.w3.org/ns/ldp#contains> <${item}>, <${markerUrl}>.`);
      if (url === markerUrl) return new Response(null, { status: 403 });
      return rdf("<#it> a <https://www.w3.org/ns/activitystreams#Announce>.");
    });
    expect((await box.list())[0].read).toBe(markerUrl === `${item}.read.ttl`);
  }
});

test("manager permits idempotent mutations on its own non-443 HTTPS inbox only", async () => {
  const { createInboxManager } = await import("./notify.js");
  const root = "https://8.8.8.8:8443/alice/";
  const inbox = `${root}inbox/`;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, init) => {
    if (String(url) === "https://8.8.8.8/profile")
      return rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`);
    if (url === inbox) return rdf("");
    return new Response(null, { status: init?.method === "PUT" ? 201 : 204 });
  });
  const box = await createInboxManager({ fetch, webId: owner, storageRoots: [root] });
  expect.assert(box);
  expect(await box.list()).toEqual([]);
  await box.markRead(`${inbox}n%25done`);
  await box.dismiss(`${inbox}n%25done`);
  expect(fetch.mock.calls.slice(2).map(([url, init]) => [url, init?.method])).toEqual([
    [`${inbox}n%25done.read.ttl`, "PUT"],
    [`${inbox}n%25done`, "DELETE"],
    [`${inbox}n%25done.read.ttl`, "DELETE"],
  ]);
  for (const url of [
    root,
    `${root}other/n`,
    `${inbox}nested/n`,
    `${inbox}.acl`,
    "https://8.8.8.8:9443/alice/inbox/n",
  ]) {
    await expect(box.markRead(url)).rejects.toThrow();
    await expect(box.dismiss(url)).rejects.toThrow();
  }
  expect(fetch).toHaveBeenCalledTimes(5);
});

test("an inbox equal to a storage root is refused even when another trusted root contains it", async () => {
  const { createInboxManager } = await import("./notify.js");
  for (const storageRoot of [ownInbox, ownInbox.slice(0, -1)]) {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <${ownInbox}>.`));
    expect(
      await createInboxManager({
        fetch,
        webId: owner,
        storageRoots: ["https://8.8.8.8/", storageRoot],
      }),
    ).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  }
});

test("projects the newest distinct resources of one kind, excludes accepted/malformed items and caps", async () => {
  const reader = {
    inbox: vi.fn().mockResolvedValue("https://pod.example/inbox/"),
    list: vi.fn().mockResolvedValue([
      { url: "other", type: "Create" },
      { url: "missing", type: "Offer" },
      { url: "bad", type: "Offer", object: "throw" },
      { url: "empty", type: "Offer", object: "" },
      { url: "accepted", type: "Offer", object: "joined" },
      { url: "new", type: "Offer", object: "one" },
      { url: "old", type: "Offer", object: "one" },
      { url: "two", type: "Offer", object: "two" },
      { url: "three", type: "Offer", object: "three" },
    ]),
  };
  const normalise = (item: InboxNotification) => {
    if (item.url === "missing") return null;
    if (item.object === "throw") throw new Error("Malformed");
    return { key: item.object as string, value: item.url };
  };
  expect(
    await projectInbox({
      reader,
      webId: "me",
      kind: "invitation",
      // A normaliser drops already-accepted resources itself.
      normalise: (item: InboxNotification) => (item.object === "joined" ? null : normalise(item)),
      limit: 2,
    }),
  ).toEqual(["new", "two"]);
  expect(
    await projectInbox({
      reader,
      webId: "me",
      normalise: (item) => ({ key: item.url, value: item.url }),
    }),
  ).toHaveLength(9);
  reader.list.mockResolvedValue([]);
  expect(await projectInbox({ reader, webId: "me", normalise })).toEqual([]);
  reader.inbox.mockResolvedValue(null);
  expect(await projectInbox({ reader, webId: "me", normalise })).toEqual([]);
});

test("validates limits before I/O and preserves discovery/listing errors", async () => {
  const reader = { inbox: vi.fn(), list: vi.fn() };
  const normalise = () => null;
  for (const limit of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    await expect(projectInbox({ reader, webId: "me", normalise, limit })).rejects.toThrow(
      "Invalid inbox projection limit",
    );
  expect(await projectInbox({ reader, webId: "me", normalise, limit: 0 })).toEqual([]);
  expect(reader.inbox).not.toHaveBeenCalled();
  reader.inbox.mockRejectedValueOnce(new Error("Discovery failed"));
  await expect(projectInbox({ reader, webId: "me", normalise })).rejects.toThrow(
    "Discovery failed",
  );
  reader.inbox.mockResolvedValue("https://pod.example/inbox/");
  reader.list.mockRejectedValueOnce(new Error("Listing failed"));
  await expect(projectInbox({ reader, webId: "me", normalise })).rejects.toThrow("Listing failed");
});

test("with the real reader, discovery failures read as no inbox and listing 5xx propagates", async () => {
  const webId = "https://8.8.8.8/profile#me";
  const inbox = "https://8.8.4.4/inbox/";
  const normalise = (item: InboxNotification) => ({ key: item.url, value: item.url });
  const profile = new Response(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`, {
    headers: { "content-type": "text/turtle" },
  });
  // Each reader gets its own transport, so the discovery cache never crosses cases.
  for (const failure of [
    () => new Response(null, { status: 503 }),
    () => new Response(null, { status: 403 }),
    () => {
      throw new TypeError("Network down");
    },
  ]) {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => failure());
    const reader = createInboxReader({ fetch });
    expect(await projectInbox({ reader, webId, normalise })).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
    url === inbox ? new Response(null, { status: 503 }) : profile.clone(),
  );
  await expect(
    projectInbox({ reader: createInboxReader({ fetch }), webId, normalise }),
  ).rejects.toMatchObject({ status: 503 });
});

test.each([
  "before",
  "discovery",
  "listing",
  "normalise",
  "malformed",
  "iteration",
])("rejects abort at %s even when reader ignores cancellation", async (phase) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const item = { url: "one", type: "Offer" };
  const reader = {
    inbox: vi.fn(async () => {
      if (phase === "discovery") abort();
      return "https://pod.example/inbox/";
    }),
    list: vi.fn(async () => {
      if (phase === "listing") abort();
      return [item, { url: "two", type: "Offer" }];
    }),
  };
  if (phase === "before") abort();
  if (phase === "iteration")
    Object.defineProperty(item, "type", {
      get() {
        abort();
        return "Create";
      },
    });
  const normalise = () => {
    if (phase === "normalise" || phase === "malformed") abort();
    if (phase === "malformed") throw new Error("Invalid item");
    return { key: "one", value: "one" };
  };
  await expect(
    projectInbox({
      reader,
      webId: "me",
      kind: "invitation",
      normalise,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  if (phase === "before") expect(reader.inbox).not.toHaveBeenCalled();
  if (phase === "discovery") expect(reader.list).not.toHaveBeenCalled();
});

test("combines request deadlines with fixed/dynamic lifetimes and fences late fetches", async () => {
  const lifetime = new AbortController();
  const deadline = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response());
  await withAbortSignal(fetch, lifetime.signal)("https://pod.example/");
  expect(fetch.mock.calls[0]?.[1]?.signal).toBe(lifetime.signal);
  const scoped = withAbortSignal(fetch, () => lifetime.signal);
  await scoped("https://pod.example/", { method: "GET", signal: deadline.signal });
  const combined = fetch.mock.calls[1]?.[1]?.signal;
  deadline.abort();
  expect(combined?.aborted).toBe(true);
  await expect(scoped("https://pod.example/", { signal: deadline.signal })).rejects.toMatchObject({
    name: "AbortError",
  });
  fetch.mockImplementationOnce(async () => {
    lifetime.abort();
    return new Response();
  });
  await expect(scoped("https://pod.example/")).rejects.toMatchObject({ name: "AbortError" });
  await expect(scoped("https://pod.example/")).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(3);
});

// AUTHORED-BY Claude Opus 5.5
test("withAbortSignal keeps a Request's own signal and cancels a response that arrives after an abort", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("unread"));
  const lifetime = new AbortController();
  const deadline = new AbortController();
  const wrapped = withAbortSignal(fetch, lifetime.signal);
  await wrapped(new Request("https://pod.example/", { signal: deadline.signal }));
  const combined = fetch.mock.calls[0]?.[1]?.signal;
  expect(combined).not.toBe(lifetime.signal);
  deadline.abort();
  expect(combined?.aborted).toBe(true);
  // An explicit init signal still wins over the Request's, as it does in fetch itself.
  const late = new AbortController();
  await wrapped(new Request("https://pod.example/", { signal: deadline.signal }), {
    signal: late.signal,
  });
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
  const body = new Response("unread");
  // A failing cancel is ignored: the abort is what the caller sees.
  const cancel = vi
    .spyOn(body.body as ReadableStream, "cancel")
    .mockRejectedValue(new Error("cancel failed"));
  fetch.mockImplementationOnce(async () => {
    lifetime.abort();
    return body;
  });
  await expect(wrapped("https://pod.example/")).rejects.toMatchObject({ name: "AbortError" });
  expect(cancel).toHaveBeenCalledOnce();
  // A bodiless response has nothing to cancel.
  const other = new AbortController();
  fetch.mockImplementationOnce(async () => {
    other.abort();
    return new Response(null, { status: 204 });
  });
  await expect(withAbortSignal(fetch, other.signal)("https://pod.example/")).rejects.toMatchObject({
    name: "AbortError",
  });
});

// AUTHORED-BY Claude Opus 5.6
const activity = (fields: Partial<InboxNotification>): InboxNotification => ({
  url: item,
  type: "Announce",
  object: "https://pod.example/tasks/projects/plans.ttl",
  ...fields,
});
test("reads the role and name of a share from either of the suite's notices", async () => {
  const { shareDetails } = await import("./notify.js");
  expect(shareDetails(activity({ summary: "Shared with you as Editor" }))).toEqual({
    role: "Editor",
  });
  const project = activity({ summary: "Alex shared 'Bob's plans' with you as editor" });
  expect(shareDetails(project)).toEqual({ role: "editor", name: "Bob's plans" });
  expect(notificationKind(project)).toBe("share");
});
test.each([
  { type: "Create", summary: "Shared with you as Editor" },
  {},
  { summary: "Alex shared 'Plans' with everyone" },
  { summary: "Plans' with you as editor" },
  { summary: "Alex shared 'Plans' with you as editor of everything" },
  { summary: "' with you as x shared 'y" },
])("does not take %j for a share", async (fields) => {
  const { shareDetails } = await import("./notify.js");
  expect(shareDetails(activity(fields))).toBeUndefined();
});
test("a task whose title reads like a share is still an assignment", () => {
  const assigned = activity({
    summary: "Alex assigned you 'Bo shared 'x' with you as editor",
    target: "https://pod.example/tasks/projects/plans.ttl",
  });
  expect(notificationKind(assigned)).toBe("assignment");
});

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const PREFIXES = `@prefix as: <https://www.w3.org/ns/activitystreams#>. @prefix odrl: <http://www.w3.org/ns/odrl/2/>.`;
const NEWS = `${PREFIXES} <#it> a as:Create; as:object <https://p.example/a>; as:target <https://p.example/d>.`;
const TASK = `${PREFIXES} <#it> a as:Announce; as:object <https://p.example/t>; as:target <https://p.example/p>; as:summary "Alex assigned you 'Book the hall'".`;
/** An inbox of the given documents, each recorded by the server that many days before NOW. */
async function inboxOf(
  documents: Record<string, { body: string; days?: number }>,
  answer: (url: string, init?: RequestInit) => Response | undefined = () => undefined,
) {
  const names = Object.keys(documents);
  const { box, fetch } = await manager(async (url, init) => {
    const special = answer(url, init);
    if (special) return special;
    if (url === ownInbox)
      return rdf(
        names
          .map((name) => {
            const { days } = documents[name] as { days?: number };
            const date = new Date(NOW - (days ?? 0) * DAY).toISOString();
            return `<${ownInbox}> <http://www.w3.org/ns/ldp#contains> <${ownInbox}${name}>.${
              days === undefined
                ? ""
                : `<${ownInbox}${name}> <http://purl.org/dc/terms/modified> "${date}".`
            }`;
          })
          .join("\n"),
      );
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const response = rdf((documents[url.slice(ownInbox.length)] as { body: string }).body);
    response.headers.set("etag", '"v1"');
    return response;
  });
  expect.assert(box);
  return { box, fetch };
}
const deleted = (fetch: { mock: { calls: Parameters<typeof globalThis.fetch>[] } }) =>
  fetch.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => String(url));

/** The document that a real notifier posts for an activity. */
async function notifyBody(activity: NotificationDraft): Promise<string> {
  let body = "";
  const notify = createNotify({
    webId: "https://al.example/#me",
    ownStorageRoots: [],
    fetch: async (_url, init) => {
      if (init?.method !== "POST")
        return rdf(`<${owner}> <http://www.w3.org/ns/ldp#inbox> <https://8.8.4.4/inbox/>.`);
      body = String(init.body);
      return new Response(null, { status: 201 });
    },
  });
  await notify(owner, { ...activity, actor: "https://al.example/#me" });
  return body;
}

// Clearing used to delete every Announce it did not know, such as an invitation to a group.
test.each<[string, Partial<NotificationDraft>, boolean]>([
  ["a task", assignmentAnnounce("https://p.example/t", "https://p.example/p", "Al", "It's"), true],
  ["an issue", issueAnnounce("https://p.example/i", owner, 'You were assigned to "Fix it"'), true],
  [
    "an untitled issue",
    issueAnnounce("https://p.example/i", owner, "You were assigned to an issue"),
    true,
  ],
  [
    "an issue mention",
    issueAnnounce("https://p.example/i", owner, "You were mentioned in a comment"),
    true,
  ],
  ["a mention", mentionNotification("https://p.example/c", "https://p.example/d"), true],
  [
    "a mention with a title",
    {
      ...mentionNotification("https://p.example/d", "https://p.example/d"),
      summary: "Mentioned you: Plan",
    },
    true,
  ],
  [
    "a group invitation",
    { object: "https://p.example/family", summary: "Invitation to your Family group" },
    false,
  ],
  [
    "another app's share",
    { object: "https://p.example/h", summary: "Alice shared Holiday plans with you" },
    false,
  ],
  [
    "another app's share, addressed to the owner",
    {
      object: "https://p.example/h",
      target: owner,
      summary: "Alice shared Holiday plans with you",
    },
    false,
  ],
  ["someone's file", { object: "https://p.example/h" }, false],
  [
    "someone's file, addressed to the owner",
    { object: "https://p.example/h", target: owner },
    false,
  ],
  ["a message", { summary: "Lunch?", content: "My new number is 07700 900000" }, false],
  [
    "an assignment with a message",
    {
      ...assignmentAnnounce("https://p.example/t", "https://p.example/p", "Al", "T"),
      content: "Key: 12",
    },
    false,
  ],
  [
    "a removed role",
    {
      object: "https://p.example/h",
      summary: "Your direct Editor role on this folder was removed.",
    },
    false,
  ],
  [
    "a note",
    { type: "Create", object: "https://p.example/n", target: owner, summary: "Happy birthday" },
    false,
  ],
  [
    "something made for the owner",
    { type: "Create", object: "https://p.example/n", target: owner },
    false,
  ],
  ["a new post", { type: "Create", object: "https://p.example/n" }, false],
  [
    "an update",
    { type: "Update", object: "https://p.example/n", target: owner, summary: "Moved" },
    false,
  ],
])("clearing %s: %j is news: %s", async (_name, fields, news) => {
  const body = await notifyBody({ type: "Announce", ...fields });
  const { box, fetch } = await inboxOf({ it: { body, days: 400 } });
  const url = `${ownInbox}it`;
  expect((await box.findOld({ isRead: () => true, now: NOW })).urls).toEqual(news ? [url] : []);
  expect(await box.clear([url])).toEqual(
    news ? { cleared: [url], kept: [] } : { cleared: [], kept: [url] },
  );
  expect(deleted(fetch)).toEqual(news ? [url] : []);
});

test("finds only read news older than 90 days, and leaves everything that waits or matters", async () => {
  const { box, fetch } = await inboxOf({
    update: { body: NEWS, days: 91 },
    task: { body: TASK, days: 400 },
    mention: {
      body: `${PREFIXES} <#it> a as:Create; as:object <https://p.example/a>; as:target <https://p.example/d>.`,
      days: 100,
    },
    recent: { body: NEWS, days: 89 },
    undated: { body: NEWS },
    claimed: { body: `${NEWS} <#it> as:published "2020-01-01T00:00:00Z".`, days: 1 },
    unread: { body: NEWS, days: 400 },
    request: { body: `${PREFIXES} <#it> a as:Offer.`, days: 400 },
    share: {
      body: `${PREFIXES} <#it> a as:Announce; as:summary "Shared with you as Editor".`,
      days: 400,
    },
    answer: { body: `${PREFIXES} <#it> a as:Accept.`, days: 400 },
  });
  const old = await box.findOld({ isRead: (url) => !url.endsWith("/unread"), now: NOW });
  expect(old).toEqual({
    urls: ["update", "mention", "task"].map((name) => `${ownInbox}${name}`),
    truncated: false,
  });
  // What the person has not read is not even requested.
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(`${ownInbox}unread`);
  expect(deleted(fetch)).toEqual([]);
  expect(await box.findOld({ isRead: () => false, signal: new AbortController().signal })).toEqual({
    urls: [],
    truncated: false,
  });
});

test("clears what was found with the version it read, and keeps what now asks for something", async () => {
  const gone = `${ownInbox}gone`;
  const { box, fetch } = await inboxOf(
    {
      news: { body: NEWS },
      policy: { body: `${NEWS} <#p> a odrl:Offer.` },
      legacy: { body: `${NEWS} <#p> <https://w3id.org/jeswr/accm#status> <#x>.` },
      both: { body: `${NEWS} <#other> a as:Offer.` },
      second: { body: `${NEWS} <#z> a as:Announce; as:object <https://p.example/shared>.` },
      invite: { body: `${PREFIXES} <#it> a as:Offer.` },
      other: { body: "<#x> <https://example.org/p> 1." },
      refused: { body: NEWS },
      raced: { body: NEWS },
      noversion: { body: NEWS },
    },
    (url, init) => {
      if (url === gone) return new Response(null, { status: 404 });
      if (url === `${ownInbox}broken`) return new Response(null, { status: 500 });
      if (url === `${ownInbox}offline`) throw new TypeError("offline");
      if (url === `${ownInbox}noversion` && init?.method !== "DELETE") return rdf(NEWS);
      if (init?.method !== "DELETE") return undefined;
      if (url === `${ownInbox}refused`) return new Response(null, { status: 412 });
      if (url === `${ownInbox}raced`) return new Response(null, { status: 404 });
      return undefined;
    },
  );
  const urls = (names: string[]) => names.map((name) => `${ownInbox}${name}`);
  const result = await box.clear(
    urls([
      "news",
      "news",
      "policy",
      "legacy",
      "both",
      "second",
      "invite",
      "other",
      "refused",
      "raced",
    ]).concat(urls(["noversion", "gone", "broken", "offline"])),
    { signal: new AbortController().signal },
  );
  expect(result.cleared.sort()).toEqual(urls(["gone", "news", "noversion", "raced"]));
  expect(result.kept.sort()).toEqual(
    urls(["both", "broken", "invite", "legacy", "offline", "other", "policy", "refused", "second"]),
  );
  expect(deleted(fetch).sort()).toEqual(urls(["news", "noversion", "raced", "refused"]));
  const headers = (name: string) =>
    new Headers(
      fetch.mock.calls.find(
        ([url, init]) => url === `${ownInbox}${name}` && init?.method === "DELETE",
      )?.[1]?.headers,
    ).get("if-match");
  expect(headers("news")).toBe('"v1"');
  expect(headers("noversion")).toBeNull();
});

test("clearing refuses anything outside the inbox before it deletes anything", async () => {
  const { box, fetch } = await inboxOf({ news: { body: NEWS } });
  await expect(box.clear([`${ownInbox}news`, "https://8.8.8.8/private"])).rejects.toThrow();
  expect(deleted(fetch)).toEqual([]);
});

test("a stopped clearing deletes nothing more", async () => {
  const controller = new AbortController();
  const { box, fetch } = await inboxOf({ news: { body: NEWS } }, (url) => {
    if (url === `${ownInbox}news`) controller.abort();
    return undefined;
  });
  await expect(box.clear([`${ownInbox}news`], { signal: controller.signal })).rejects.toMatchObject(
    { name: "AbortError" },
  );
  await expect(box.clear([`${ownInbox}news`], { signal: controller.signal })).rejects.toMatchObject(
    { name: "AbortError" },
  );
  expect(deleted(fetch)).toEqual([]);
});
