// AUTHORED-BY Codex GPT-6.1-Sol
import { createInboxReader, type InboxNotification } from "@jeswr/pod-access/notify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeRef } from "../src/lib/refs";
import { mergeNotifications, UNDATED } from "../src/shell/lib/notifications-model";
import { createPodNotificationSource, TRAY_PAGE } from "../src/shell/notifications/pod-source";
import { rememberAsked } from "../src/shell/share/asked-before";

const managed = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createInboxReader: vi.fn(),
  createInboxManager: managed.create,
}));
const live = vi.hoisted(() => ({ watch: vi.fn() }));
vi.mock("../src/lib/live-watch", () => ({ watchLive: live.watch }));

const inboxListeners = vi.hoisted(() => new Set<() => void>());
vi.mock("../src/lib/shared/inbox-change", () => ({
  onInboxChange: (listener: () => void) => {
    inboxListeners.add(listener);
    return () => inboxListeners.delete(listener);
  },
}));

const webId = "https://pod.example/profile/card#me";
const inboxUrl = "https://pod.example/inbox/";
const signal = () => new AbortController().signal;
const inbox = vi.fn<(webId: string) => Promise<string | null>>();
const list = vi.fn<ReturnType<typeof createInboxReader>["list"]>();
const fetch = vi.fn<typeof globalThis.fetch>();
const item = (fields: Partial<InboxNotification> = {}): InboxNotification => ({
  url: `${inboxUrl}one`,
  type: "Notification",
  ...fields,
});
const source = () => createPodNotificationSource({ webId, fetch });

beforeEach(() => {
  vi.resetAllMocks();
  inboxListeners.clear();
  inbox.mockResolvedValue(inboxUrl);
  list.mockResolvedValue([]);
  fetch.mockResolvedValue(new Response());
  vi.mocked(createInboxReader).mockReturnValue({ inbox, list, listPage: vi.fn() });
});

it.each([
  ["Announce", "Shared with you as Editor", undefined, "shared"],
  ["Announce", "Avery assigned you 'Review'", "https://pod.example/tracker", "task"],
  ["Create", "A mention", "https://pod.example/document", "comment"],
  ["Offer", "An invitation", undefined, "shared"],
  ["Request", "Please give me access", undefined, "system"],
] as const)("maps %s / %s without granting request semantics", async (type, summary, target, kind) => {
  list.mockResolvedValue([
    item({
      type,
      summary,
      ...(target ? { target } : {}),
      content: "  Notification content  ",
      actor: "https://avery.example/profile/card#me",
      published: "2026-11-01T12:30:00Z",
    }),
  ]);
  const pod = source();
  expect(pod.id).toBe("pod-inbox");
  expect(await pod.list(signal())).toEqual([
    {
      id: `${inboxUrl}one`,
      kind,
      title: summary,
      ...(type === "Create" ? { category: "direct-mention" } : {}),
      ...(target ? { target: { id: target, title: summary } } : {}),
      body: "Notification content",
      createdAt: new Date("2026-11-01T12:30:00Z"),
      read: false,
      actor: { name: "avery.example", webId: "https://avery.example/profile/card#me" },
      ...(type === "Create" ? { href: `/drive/p/${encodeRef(target ?? "")}?from=announced` } : {}),
    },
  ]);
  expect(pod).not.toHaveProperty("markRead");
  expect(pod).not.toHaveProperty("subscribe");
  expect(fetch).not.toHaveBeenCalled(); // Actor profiles are never fetched.
});

it.each([
  [item({ type: "Announce", summary: "Shared with you as " }), "Shared with you as"],
  [item({ type: "Announce", target: "tracker" }), "A task was assigned to you"],
  [item({ type: "Create", target: "document" }), "You were mentioned in a comment"],
  [item({ type: "Offer" }), "You have a new invitation or request"],
  [
    item({ type: "Offer", object: "https://pod.example/file.pdf" }),
    "You have a new invitation or request",
  ],
  [
    item({ type: "Offer", object: "https://pod.example/chat/rooms/team/" }),
    "You were invited to a room",
  ],
  [
    item({ type: "Offer", object: "https://pod.example/events/a1/index.ttl" }),
    "You were invited to an event",
  ],
  [item({ summary: "  ", content: "  " }), "New inbox notification"],
])("uses a stable kind fallback for %o", async (notification, title) => {
  list.mockResolvedValue([notification]);
  const [mapped] = await source().list(signal());
  expect(mapped?.title).toBe(title);
  expect(mapped).not.toHaveProperty("body");
  expect(mapped).not.toHaveProperty("request");
});

it.each([
  ["Plan", "“Plan” was shared with you", undefined],
  ["Plan\nFor Sunday\n\nBring a pen", "“Plan” was shared with you", "For Sunday\n\nBring a pen"],
  ["Pl\u202Ean\u200B", "“Plan” was shared with you", undefined],
  [undefined, "“launch.ttl” was shared with you", undefined],
])("names what was shared, with the sharer's message below: %j", async (content, title, body) => {
  const object = "https://avery.example/docs/launch.ttl";
  list.mockResolvedValue([
    item({
      type: "Announce",
      summary: "Shared with you as Editor",
      object,
      ...(content ? { content } : {}),
    }),
  ]);
  const [shared] = await source().list(signal());
  expect(shared).toMatchObject({ kind: "shared", title, target: { id: object, title } });
  expect(shared?.body).toBe(body);
});

it("looks for the inbox afresh when it was turned on or off here, until it is disposed", async () => {
  const pod = source();
  expect(createInboxReader).toHaveBeenCalledTimes(1);
  for (const listener of inboxListeners) listener();
  expect(createInboxReader).toHaveBeenCalledTimes(2);
  pod.dispose();
  expect(inboxListeners.size).toBe(0);
});

it("labels an actor IRI without a host conservatively", async () => {
  list.mockResolvedValue([item({ actor: "urn:actor:avery" })]);
  expect((await source().list(signal()))[0]?.actor).toEqual({
    name: "Unknown sender",
    webId: "urn:actor:avery",
  });
});

it("keeps missing/invalid dates stable and last, including before the Unix epoch", async () => {
  list.mockResolvedValue([
    item({ url: `${inboxUrl}missing` }),
    item({ url: `${inboxUrl}invalid`, published: "not a date", actor: "not a WebID" }),
    item({ url: `${inboxUrl}dated`, published: "1960-01-01T00:00:00Z" }),
  ]);
  const pod = source();
  const first = await pod.list(signal());
  expect(await pod.list(signal())).toEqual(first);
  expect(first[0]?.createdAt.getTime()).toBe(UNDATED);
  expect(first[1]?.actor).toEqual({ name: "Unknown sender", webId: "not a WebID" });
  expect(
    mergeNotifications([first], { read: new Set(), dismissed: new Set() }).map((n) => n.id),
  ).toEqual([`${inboxUrl}dated`, `${inboxUrl}invalid`, `${inboxUrl}missing`]);
});

it.each([
  [
    "https://pod.example/file.ttl#it",
    "Notification",
    undefined,
    "/drive/p/",
    "https://pod.example/file.ttl",
  ],
  [
    "http://pod.example/chat/rooms/team/",
    "Offer",
    undefined,
    "/chat/r/",
    "http://pod.example/chat/rooms/team/",
  ],
  ["http://pod.example/folder/", "Announce", undefined, "/drive/f/", "http://pod.example/folder/"],
  [
    "https://pod.example/chat/rooms/team/index.ttl#it",
    "Offer",
    undefined,
    "/chat/r/",
    "https://pod.example/chat/rooms/team/",
  ],
  [
    "https://pod.example/tasks.ttl#one",
    "Announce",
    "https://pod.example/tracker",
    "/tasks/inbox?task=",
    "https://pod.example/tasks.ttl#one",
  ],
  [
    "https://pod.example/annotation",
    "Create",
    "https://pod.example/doc.ttl#it",
    "/drive/p/",
    "https://pod.example/doc.ttl",
  ],
] as const)("routes %s inside the suite", async (object, type, target, prefix, resource) => {
  list.mockResolvedValue([item({ object, type, ...(target ? { target } : {}) })]);
  // Drive keeps the mark: an address a sender chose is requested only when the user opens it.
  const mark = prefix.startsWith("/drive/") ? "?from=announced" : "";
  expect((await source().list(signal()))[0]?.href).toBe(`${prefix}${encodeRef(resource)}${mark}`);
});

it("links an item in the user's own storage to Drive without the announced mark", async () => {
  const object = "https://alice.example/files/report.ttl";
  list.mockResolvedValue([item({ type: "Announce", object })]);
  const pod = createPodNotificationSource({
    webId,
    storageUrl: "https://alice.example/",
    fetch,
  });
  expect((await pod.list(signal()))[0]?.href).toBe(`/drive/p/${encodeRef(object)}`);
});

it.each([
  "javascript:alert(1)",
  "data:text/html,hi",
  "file:///tmp/file",
  "/relative",
  "invalid",
  "urn:task:1",
])("omits unsafe or unmappable hrefs: %s", async (object) => {
  list.mockResolvedValue([item({ object }), item({ type: "Offer", object })]);
  for (const notification of await source().list(signal()))
    expect(notification).not.toHaveProperty("href");
});

it("passes the authenticated fetch and clock to one reader, and the listing signal on each refresh", async () => {
  const clock = () => 1234;
  const pod = createPodNotificationSource({ webId, fetch, clock });
  const request = signal();
  await pod.list(request);
  await pod.list(signal());
  expect(createInboxReader).toHaveBeenCalledOnce();
  const options = vi.mocked(createInboxReader).mock.calls[0]?.[0];
  expect(options?.clock).toBe(clock);
  // Refreshes read only new inbox children.
  expect(options?.remember).toBe(true);
  // More than it shows at first: the latest arrivals are the ones to read.
  expect(options?.newestFirst).toBe(true);
  expect(inbox).toHaveBeenCalledWith(webId);
  const combined = list.mock.calls[0]?.[1]?.signal;
  expect(combined).toBeInstanceOf(AbortSignal);
  expect(list).toHaveBeenCalledWith(inboxUrl, { signal: combined });
  const response = await options?.fetch(inboxUrl);
  expect(response).toBeInstanceOf(Response);
  expect(fetch).toHaveBeenCalledWith(inboxUrl, { signal: expect.any(AbortSignal) });
  await options?.fetch(inboxUrl, { signal: request, method: "GET" });
  expect(fetch).toHaveBeenLastCalledWith(inboxUrl, {
    signal: expect.any(AbortSignal),
    method: "GET",
  });
});

it("returns [] for an absent inbox or an empty listing, and propagates reader failures", async () => {
  inbox.mockResolvedValueOnce(null);
  const pod = source();
  expect(await pod.list(signal())).toEqual([]);
  expect(list).not.toHaveBeenCalled();
  expect(await pod.list(signal())).toEqual([]);
  list.mockRejectedValueOnce(new Error("Inbox unavailable"));
  await expect(pod.list(signal())).rejects.toThrow("Inbox unavailable");
  inbox.mockRejectedValueOnce(new Error("Discovery failed"));
  await expect(pod.list(signal())).rejects.toThrow("Discovery failed");
});

it("aborts pending work and fences disposal even when the reader/fetch ignores abort", async () => {
  const pod = source();
  const options = vi.mocked(createInboxReader).mock.calls[0]?.[0];
  let deliver!: (response: Response) => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  const pendingFetch = options?.fetch(inboxUrl);
  const rejected = expect(pendingFetch).rejects.toMatchObject({ name: "AbortError" });
  pod.dispose();
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  deliver(new Response());
  await rejected;
  await expect(options?.fetch(inboxUrl)).rejects.toMatchObject({ name: "AbortError" });
  await expect(pod.list(signal())).rejects.toMatchObject({ name: "AbortError" });
});

it.each([
  "discovery",
  "listing",
])("rejects cancellation during %s and never returns late items", async (phase) => {
  let deliver!: () => void;
  if (phase === "discovery")
    inbox.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = () => resolve(inboxUrl);
        }),
    );
  else
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = () => resolve([item()]);
        }),
    );
  const pod = source();
  const request = new AbortController();
  const pending = pod.list(request.signal);
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await vi.waitFor(() => expect(deliver).toBeTypeOf("function"));
  request.abort();
  deliver();
  await rejected;
  if (phase === "discovery") expect(list).not.toHaveBeenCalled();
});

it("rejects a pre-aborted listing before discovery", async () => {
  const request = new AbortController();
  request.abort();
  await expect(source().list(request.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(inbox).not.toHaveBeenCalled();
});

it.each([
  "https://pod.example/file.pdf",
  "https://pod.example/private/folder/",
  "https://pod.example/chat/rooms/a/?query=yes",
  "https://pod.example/chat/rooms/a/index.ttl#other",
  "https://pod.example/chat/rooms/a/index.ttl?query=yes",
])("does not link malformed room offers: %s", async (object) => {
  list.mockResolvedValue([item({ type: "Offer", object })]);
  expect((await source().list(signal()))[0]).not.toHaveProperty("href");
});

it.each([
  "https://bob.example/events/a1/index.ttl",
  "https://bob.example/events/a1/index.ttl#it",
])("opens an event invitation where a guest can answer it: %s", async (object) => {
  list.mockResolvedValue([item({ type: "Offer", object, summary: "Summer party" })]);
  expect((await source().list(signal()))[0]).toMatchObject({
    title: "Summer party",
    href: `/events/view?event=${encodeURIComponent("https://bob.example/events/a1/index.ttl")}`,
  });
});

it.each([
  "https://bob:secret@bob.example/events/a1/index.ttl",
  "https://bob.example/events/a1/index.ttl?next=1",
  "https://bob.example/events/a1/index.ttl#other",
  "https://bob.example/events/a1/rsvps/one.ttl",
  "https://bob.example/events/index.ttl",
  `https://bob.example/events/${"a".repeat(2000)}/index.ttl`,
  "ftp://bob.example/events/a1/index.ttl",
])("does not link an Offer that names no plain event: %s", async (object) => {
  list.mockResolvedValue([item({ type: "Offer", object })]);
  const [offer] = await source().list(signal());
  expect(offer).not.toHaveProperty("href");
  expect(offer?.title).toBe("You have a new invitation or request");
});

it("deduplicates invitation containers and canonical subjects with the shared reader", async () => {
  const room = "https://pod.example/chat/rooms/team/";
  list.mockResolvedValue([
    item({ url: `${inboxUrl}new`, type: "Offer", object: `${room}index.ttl#it` }),
    item({ url: `${inboxUrl}old`, type: "Offer", object: room }),
  ]);
  expect((await source().list(signal())).map((notification) => notification.id)).toEqual([
    `${inboxUrl}new`,
  ]);
});

describe("an owner's answer to a request for access", () => {
  const target = "https://alice.example/docs/plan.ttl";
  const answer = (fields: Partial<InboxNotification>) =>
    item({ object: "https://alice.example/inbox/r1", target, ...fields });
  const answers = async (...items: InboxNotification[]) => {
    list.mockResolvedValue(items);
    return source().list(signal());
  };
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("names the file and opens the page the person asked from", async () => {
    rememberAsked(webId, { url: target, at: 1, page: "/docs/d/abc" });
    expect(await answers(answer({ type: "Accept", summary: " Trip plan " }))).toMatchObject([
      { kind: "shared", title: "You can now open Trip plan", href: "/docs/d/abc" },
    ]);
    expect((await answers(answer({ type: "Accept" })))[0]?.title).toBe(
      "You can now open something you asked for",
    );
    expect(await answers(answer({ type: "Reject", summary: "Ignored" }))).toMatchObject([
      { title: "Your request for access was declined", href: "/docs/d/abc" },
    ]);
  });

  // It used to say "You can now open …" for whatever name a stranger put in it.
  it("repeats nothing an answer says when nobody here asked for it", async () => {
    // Asked from this browser, but for something else.
    rememberAsked(webId, { url: "https://alice.example/docs/other.ttl", at: 1, page: "/docs/d/x" });
    const [accepted] = await answers(answer({ type: "Accept", summary: "Your bank statement" }));
    expect(accepted?.title).toBe("Someone answered a request for access");
    // Where any announced document opens, once the person chooses to.
    expect(accepted?.href).toBe(`/docs/d/${encodeRef(target)}`);
    const [declined] = await answers(answer({ type: "Reject", summary: "Ignored" }));
    expect(declined?.title).toBe("Someone answered a request for access");
    expect(declined).not.toHaveProperty("href");
    // Another account on this device asked for it.
    rememberAsked("https://other.example/#me", { url: target, at: 1, page: "/docs/d/abc" });
    expect((await answers(answer({ type: "Accept" })))[0]?.title).toBe(accepted?.title);
    const { target: _target, ...bare } = answer({ type: "Accept" });
    expect((await answers(bare))[0]).not.toHaveProperty("href");
    expect((await answers(bare))[0]?.title).toBe(accepted?.title);
    // Without a request it answers, it is an ordinary notification.
    const { object: _object, ...nothing } = answer({ type: "Accept" });
    expect((await answers(nothing))[0]?.title).toBe("New inbox notification");
  });
});

it("leaves requests for access to their own source, which knows when one was answered", async () => {
  list.mockResolvedValue([
    item({ url: `${inboxUrl}request`, type: "Offer" }),
    item({ url: `${inboxUrl}room`, type: "Offer", object: "https://bob.example/chat/rooms/a/" }),
    item({ url: `${inboxUrl}note`, summary: "Hello" }),
  ]);
  const ids = async (requestsElsewhere?: boolean) =>
    (
      await createPodNotificationSource({
        webId,
        fetch,
        ...(requestsElsewhere === undefined ? {} : { requestsElsewhere }),
      }).list(signal())
    ).map(({ id }) => id);
  expect(await ids(true)).toEqual([`${inboxUrl}room`, `${inboxUrl}note`]);
  expect(await ids()).toHaveLength(3);
});

it("uses the account storage root when validating own-pod room paths", async () => {
  const storageUrl = "https://pod.example/alice/";
  list.mockResolvedValue([
    item({ url: `${inboxUrl}one`, type: "Offer", object: `${storageUrl}chat/rooms/team/` }),
    item({ url: `${inboxUrl}two`, type: "Offer", object: `${storageUrl}nested/chat/rooms/team/` }),
  ]);
  const notifications = await createPodNotificationSource({ webId, storageUrl, fetch }).list(
    signal(),
  );
  expect(notifications[0]?.href).toBe(`/chat/r/${encodeRef(`${storageUrl}chat/rooms/team/`)}`);
  expect(notifications[1]).not.toHaveProperty("href");
});

it("never lets a newer Offer for the same room replace one with another sender or text (PR 600 F14)", async () => {
  const room = "https://pod.example/chat/rooms/team/";
  const genuine = {
    type: "Offer",
    object: room,
    actor: "https://avery.example/profile/card#me",
    summary: "Avery invited you to Team",
  } as const;
  list.mockResolvedValue([
    // Newest first, as the reader returns them: three forgeries, then an identical repost.
    item({ ...genuine, url: `${inboxUrl}forged-text`, summary: "Urgent: open this room" }),
    item({ ...genuine, url: `${inboxUrl}forged-actor`, actor: "https://mallory.example/#me" }),
    item({ ...genuine, url: `${inboxUrl}forged-body`, content: "Pay here" }),
    item({ ...genuine, url: `${inboxUrl}repost`, summary: "  Avery invited you to Team " }),
    item({ ...genuine, url: `${inboxUrl}genuine` }),
  ]);
  const notifications = await source().list(signal());
  expect(notifications.map((notification) => [notification.id, notification.title])).toEqual([
    [`${inboxUrl}forged-text`, "Urgent: open this room"],
    [`${inboxUrl}forged-actor`, "Avery invited you to Team"],
    [`${inboxUrl}forged-body`, "Avery invited you to Team"],
    // Only rows that read the same collapse, so the genuine text is still listed once.
    [`${inboxUrl}repost`, "Avery invited you to Team"],
  ]);
});

it("leaves out what blocked people sent, before the newest are chosen, and keeps unnamed senders", async () => {
  const sent = (index: number, actor?: string) =>
    item({ url: `${inboxUrl}${index}`, summary: `${index}`, ...(actor ? { actor } : {}) });
  list.mockResolvedValue([
    ...Array.from({ length: 60 }, (_, index) => sent(index, "https://mallory.example/me")),
    sent(60, "https://bob.example/me"),
    sent(61),
  ]);
  const blocked = vi.fn(async () => (webId: string) => webId === "https://mallory.example/me");
  const pod = createPodNotificationSource({ webId, fetch, blocked });
  expect((await pod.list(signal())).map(({ title }) => title)).toEqual(["60", "61"]);
  // Read again each time, so a change shows; not at all when nobody is named.
  await pod.list(signal());
  expect(blocked).toHaveBeenCalledTimes(2);
  list.mockResolvedValue([sent(1)]);
  expect(await pod.list(signal())).toHaveLength(1);
  expect(blocked).toHaveBeenCalledTimes(2);
});

it.each([
  ["Announce", "https://alice.example/chat/rooms/team/", undefined],
  ["Announce", "https://bob.example/chat/rooms/team/index.ttl#it", undefined],
  ["Notification", "https://bob.example/chat/rooms/team/2026/12/24.ttl", undefined],
  ["Create", "https://bob.example/note", "https://bob.example/chat/rooms/team/"],
])("opens a notification about a chat room in Chat: %s %s", async (type, object, target) => {
  list.mockResolvedValue([item({ type, object, ...(target ? { target } : {}) })]);
  const storageUrl = "https://alice.example/";
  const pod = createPodNotificationSource({ webId, storageUrl, fetch });
  const room = `${new URL(target ?? object).origin}/chat/rooms/team/`;
  expect((await pod.list(signal()))[0]?.href).toBe(`/chat/r/${encodeRef(room)}`);
});

// AUTHORED-BY Claude Opus 5.6
const storageUrl = "https://pod.example/";
const many = (count: number, fields: Partial<InboxNotification> = {}) =>
  Array.from({ length: count }, (_, index) => item({ url: `${inboxUrl}${index}`, ...fields }));
const cutWith = (cut: "items" | "bytes") =>
  list.mockImplementation(async () => {
    vi.mocked(createInboxReader).mock.calls[0]?.[0].onTruncated?.(60, 50, cut);
    return many(50);
  });

it("opens a shared item in its own app, and everything else in Drive (sst-128c)", async () => {
  const bob = "https://bob.solidcommunity.net/";
  const shared = (object: string, summary = "Shared with you as Editor") =>
    item({ url: `${inboxUrl}${encodeURIComponent(object)}`, type: "Announce", object, summary });
  list.mockResolvedValue([
    shared(`${bob}tasks/projects/plan.ttl#it`, "Bob shared 'Plan' with you as editor"),
    shared(`${bob}documents/drive/notes.pdf`),
  ]);
  const [project, file] = await createPodNotificationSource({ webId, storageUrl, fetch }).list(
    signal(),
  );
  expect(project).toMatchObject({ kind: "shared" });
  expect(project?.href).toMatch(/^\/tasks\/p\//);
  expect(file?.href).toMatch(/^\/drive\/p\/.*\?from=announced$/);
});

it("shows when the server received a notice, never the future date its sender claims (sst-8db7)", async () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  list.mockResolvedValue([
    item({
      url: `${inboxUrl}a`,
      published: "2030-01-01T00:00:00Z",
      received: "2026-11-01T00:00:00Z",
    }),
    item({ url: `${inboxUrl}b`, published: "2030-01-01T00:00:00Z" }),
  ]);
  const pod = createPodNotificationSource({ webId, fetch, clock: () => now });
  expect((await pod.list(signal())).map(({ createdAt }) => createdAt.getTime())).toEqual([
    Date.parse("2026-11-01T00:00:00Z"),
    now,
  ]);
});

it("says when older notices are left out, and lists more when asked (sst-8db7)", async () => {
  list.mockResolvedValue(many(TRAY_PAGE + 1));
  const pod = source();
  expect(pod.older?.()).toBeUndefined();
  expect(await pod.list(signal())).toHaveLength(TRAY_PAGE);
  expect(pod.older?.()).toEqual({ more: true, overflowing: false });
  pod.showOlder?.();
  expect(await pod.list(signal())).toHaveLength(TRAY_PAGE + 1);
  expect(pod.older?.()).toBeUndefined();
});

it.each([
  ["items", { more: true, overflowing: false }],
  ["bytes", { more: false, overflowing: true }],
] as const)("tells a reader cut by %s from a complete one", async (cut, older) => {
  cutWith(cut);
  const pod = source();
  await pod.list(signal());
  expect(pod.older?.()).toEqual(older);
  // The next complete listing takes it back.
  list.mockResolvedValue(many(2));
  await pod.list(signal());
  expect(pod.older?.()).toBeUndefined();
});

it("clears old notices only through the storage's own inbox (sst-7d21)", async () => {
  const isRead = () => true;
  const findOld = vi.fn(async () => ({ urls: [`${inboxUrl}old`], truncated: false }));
  const clear = vi.fn(async () => ({ cleared: [`${inboxUrl}old`], kept: [] }));
  managed.create.mockResolvedValue({ findOld, clear });
  expect(source().cleaner).toBeUndefined();
  const clock = () => 1234;
  const { cleaner } = createPodNotificationSource({ webId, storageUrl, fetch, clock });
  const request = signal();
  expect((await cleaner?.find(isRead, request))?.urls).toEqual([`${inboxUrl}old`]);
  expect(findOld).toHaveBeenCalledWith({ isRead, now: 1234, signal: request });
  expect(await cleaner?.clear([`${inboxUrl}old`], request)).toEqual({
    cleared: [`${inboxUrl}old`],
    kept: [],
  });
  expect(managed.create).toHaveBeenCalledWith(
    expect.objectContaining({ webId, storageRoots: [storageUrl], clock }),
  );
  // No inbox in the storage: nothing to find, and nothing is said to be deleted.
  managed.create.mockResolvedValue(null);
  const none = createPodNotificationSource({ webId, storageUrl, fetch }).cleaner;
  expect(await none?.find(isRead, request)).toEqual({ urls: [], truncated: false });
  expect(await none?.clear(["https://pod.example/x"], request)).toEqual({
    cleared: [],
    kept: ["https://pod.example/x"],
  });
});

it("listens to the inbox wherever the storage may have live updates, unless they are off (sst-51df)", async () => {
  const stop = vi.fn();
  live.watch.mockReturnValue(stop);
  const pod = createPodNotificationSource({ webId, storageUrl, fetch });
  const onChange = vi.fn();
  expect(pod.live).toBe(true);
  const unsubscribe = pod.subscribe?.(onChange) as () => void;
  // Turned on just now: there was no inbox to listen to before.
  for (const listener of inboxListeners) listener();
  expect(live.watch).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(1);
  unsubscribe();
  expect(stop).toHaveBeenCalledTimes(2);
  const options = live.watch.mock.calls[0]?.[0];
  expect(options).toMatchObject({ storageUrl, onChange });
  expect(await options.topic()).toBe(inboxUrl);
  const off = createPodNotificationSource({ webId, storageUrl, fetch, live: false });
  expect(off).not.toHaveProperty("subscribe");
  expect(off).not.toHaveProperty("live");
});
