// AUTHORED-BY Codex GPT-6.1-Sol
import { createInboxReader, type InboxNotification } from "@jeswr/pod-access/notify";
import { beforeEach, expect, it, vi } from "vitest";
import { encodeRef } from "../src/lib/refs";
import { mergeNotifications, UNDATED } from "../src/shell/lib/notifications-model";
import { createPodNotificationSource } from "../src/shell/notifications/pod-source";

vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createInboxReader: vi.fn(),
}));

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
