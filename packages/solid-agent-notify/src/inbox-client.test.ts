// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { expect, test, vi } from "vitest";
import { createInboxReader, createNotifyClient, inboxNotificationDate } from "./client.js";

const webId = "https://8.8.8.8/profile#me";
const inbox = "https://8.8.4.4/inbox/";
const as = "@prefix as: <https://www.w3.org/ns/activitystreams#>.";
function turtle(body: string) {
  return new Response(body, { headers: { "content-type": "text/turtle" } });
}
function listing(members: string[]) {
  return turtle(
    `<${inbox}> <http://www.w3.org/ns/ldp#contains> ${members.map((url) => `<${url}>`).join(", ")}.`,
  );
}
function note(summary = "hello") {
  return turtle(`${as} <#it> a as:Announce; as:summary "${summary}".`);
}

function deferred<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("lists through the authenticated transport, parses members, and preserves newest-first ordering", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing([`${inbox}z`, `${inbox}b`, `${inbox}a`, `${inbox}old`]);
    if (url === `${inbox}old`)
      return turtle(
        `${as} <#it> a as:Offer; as:published "2025-01-01T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
      );
    if (url === `${inbox}z`)
      return turtle(
        `${as} <#it> a as:Create; as:actor <${webId}>; as:object <https://pod.example/doc>; as:target <https://pod.example/>; as:summary "new"; as:content "body"; as:published "2026-01-01T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
      );
    return note();
  });
  const items = await createInboxReader({ fetch }).list(inbox);
  expect(items.map((n) => n.url)).toEqual([`${inbox}z`, `${inbox}old`, `${inbox}a`, `${inbox}b`]);
  expect(items[0]).toEqual({
    url: `${inbox}z`,
    type: "Create",
    actor: webId,
    object: "https://pod.example/doc",
    target: "https://pod.example/",
    summary: "new",
    content: "body",
    published: "2026-01-01T00:00:00.000Z",
  });
  expect(fetch).toHaveBeenCalledTimes(5);
  for (const [, init] of fetch.mock.calls) {
    expect(init?.redirect).toBe("manual");
    expect(init?.method ?? "GET").toBe("GET");
    expect(new Headers(init?.headers).get("accept")).toContain("text/turtle");
  }
});

test("never dereferences foreign origins, parents, subcontainers, encoded slashes, queries or fragments", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      listing([
        `${inbox}ok`,
        "https://1.1.1.1/inbox/evil",
        "https://8.8.4.4/outside",
        `${inbox}../secret`,
        `${inbox}%2e%2e/secret`,
        `${inbox}sub/evil`,
        `${inbox}a%2Fb`,
        `${inbox}a?x=1`,
        `${inbox}a#it`,
        inbox,
      ]),
    )
    .mockImplementation(async () => note());
  expect(await createInboxReader({ fetch }).list(inbox)).toHaveLength(1);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}ok`]);
});

test.each([undefined, 2, 0])("caps member work at maxItems=%s (default 50)", async (maxItems) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(listing(Array.from({ length: 60 }, (_, i) => `${inbox}${i}`)))
    .mockImplementation(async () => note());
  const items = await createInboxReader({ fetch, maxItems }).list(inbox);
  expect(items).toHaveLength(maxItems ?? 50);
  expect(fetch).toHaveBeenCalledTimes((maxItems ?? 50) + 1);
});

test.each([
  -1,
  1.2,
  Number.NaN,
  Number.POSITIVE_INFINITY,
])("rejects invalid maxItems=%s", (maxItems) => {
  expect(() => createInboxReader({ fetch: vi.fn(), maxItems })).toThrow(TypeError);
});

test("bounds active member GETs at six", async () => {
  let active = 0;
  let peak = 0;
  const batch = deferred<void>();
  const started = deferred<void>();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(listing(Array.from({ length: 20 }, (_, i) => `${inbox}${i}`)))
    .mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      if (active === 6) started.resolve();
      await batch.promise;
      active--;
      return note();
    });
  const pending = createInboxReader({ fetch }).list(inbox);
  await started.promise;
  expect(fetch).toHaveBeenCalledTimes(7);
  batch.resolve();
  expect(await pending).toHaveLength(20);
  expect(peak).toBe(6);
});

test.each([404])("returns an empty listing for container HTTP %s", async (status) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status }));
  expect(await createInboxReader({ fetch }).list(inbox)).toEqual([]);
  expect(fetch).toHaveBeenCalledOnce();
});

test.each([
  "garbage {",
  "",
  '<> <http://purl.org/dc/terms/title> "Inbox".',
])("returns [] for an unreadable or empty container: %s", async (body) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(turtle(body));
  expect(await createInboxReader({ fetch }).list(inbox)).toEqual([]);
});

test("skips unreadable, malformed and non-activity members", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      listing([
        `${inbox}ok`,
        `${inbox}gone`,
        `${inbox}garbage`,
        `${inbox}not-activity`,
        `${inbox}offline`,
      ]),
    )
    .mockResolvedValueOnce(note())
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(turtle("not { Turtle"))
    .mockResolvedValueOnce(turtle('<> <http://purl.org/dc/terms/title> "No activity".'))
    .mockRejectedValueOnce(new Error("offline"));
  expect(await createInboxReader({ fetch }).list(inbox)).toEqual([
    { url: `${inbox}ok`, type: "Announce", summary: "hello" },
  ]);
});

test.each([
  "http://8.8.4.4/inbox/",
  "http://localhost/inbox/",
  `${inbox}#fragment`,
  "https://user:pass@8.8.4.4/inbox/",
  "bad",
])("refuses unsafe inbox URL %s before transport", async (url) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  await expect(createInboxReader({ fetch }).list(url)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

test("rejects pre-aborted reads with AbortError, including a custom abort reason", async () => {
  const controller = new AbortController();
  controller.abort(new Error("stop"));
  const fetch = vi.fn<typeof globalThis.fetch>();
  await expect(
    createInboxReader({ fetch }).list(inbox, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  "container",
  "members",
])("aborts during %s, starts no further requests, and ignores late responses", async (phase) => {
  const controller = new AbortController();
  const started = deferred<void>();
  const response = deferred<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => {
    started.resolve();
    return response.promise;
  });
  if (phase === "members")
    fetch.mockResolvedValueOnce(listing(Array.from({ length: 12 }, (_, i) => `${inbox}${i}`)));
  const pending = createInboxReader({ fetch }).list(inbox, { signal: controller.signal });
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const calls = fetch.mock.calls.length;
  response.resolve(note());
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(calls);
  expect(calls).toBeLessThanOrEqual(phase === "container" ? 1 : 7);
});

test("shares profile discovery with the notifier for ten minutes, including concurrent calls", async () => {
  let now = 0;
  const clock = () => now;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? new Response(null, { status: 201 })
        : turtle(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`),
    );
  // The reader names the same session WebID as the notifier, so they share discovery.
  const reader = createInboxReader({ fetch, clock, webId });
  const notify = createNotifyClient({ fetch, clock, webId });
  await Promise.all([
    reader.inbox(webId),
    notify(webId, { type: "Offer", actor: webId, object: inbox }),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  now = 599_999;
  expect(await reader.inbox(webId)).toBe(inbox);
  expect(fetch).toHaveBeenCalledTimes(2);
  now++;
  expect(await reader.inbox(webId)).toBe(inbox);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("shares default-clock discovery and isolates different transports and pinning assertions", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () =>
      turtle(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`),
    );
  await createInboxReader({ fetch }).inbox(webId);
  await createInboxReader({ fetch }).inbox(webId);
  expect(fetch).toHaveBeenCalledOnce();
  await createInboxReader({ fetch, pinningFetch: fetch }).inbox(webId);
  expect(fetch).toHaveBeenCalledTimes(2);
  const other = vi.fn<typeof globalThis.fetch>().mockImplementation(fetch);
  await createInboxReader({ fetch: other }).inbox(webId);
  expect(other).toHaveBeenCalledOnce();
});

test("returns null for LWS or missing profiles and retries transient discovery failures", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => turtle(""))
    .mockResolvedValueOnce(
      new Response("{}", { headers: { "content-type": "application/lws+json" } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const reader = createInboxReader({ fetch });
  expect(await reader.inbox(webId)).toBeNull();
  expect(await reader.inbox(`${webId}2`)).toBeNull();
  expect(await reader.inbox(`${webId}2`)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
});

test.each([500, 503])("propagates other container HTTP failures (%s)", async (status) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      new Response("failed", { status, headers: { "content-type": "text/turtle" } }),
    );
  await expect(createInboxReader({ fetch }).list(inbox)).rejects.toMatchObject({ status });
});

test.each([
  new TypeError("offline"),
  new DOMException("aborted", "AbortError"),
])("propagates container transport failures: %s", async (error) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(error);
  await expect(createInboxReader({ fetch }).list(inbox)).rejects.toThrow();
});

test.each([
  inbox,
  `${inbox}n`,
])("refuses redirects at %s without following the Location", async (target) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) =>
      url === target
        ? new Response(null, { status: 302, headers: { location: "https://1.1.1.1/secret" } })
        : listing([`${inbox}n`]),
    );
  const pending = createInboxReader({ fetch }).list(inbox);
  if (target === inbox) await expect(pending).rejects.toThrow();
  else expect(await pending).toEqual([]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    target === inbox ? [inbox] : [inbox, `${inbox}n`],
  );
});

test("rejects oversized containers and skips oversized members", async () => {
  const oversized = () => turtle("x".repeat(256 * 1024 + 1));
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => oversized());
  const onTruncated = vi.fn();
  const reader = createInboxReader({ fetch, onTruncated });
  expect((await reader.listPage(inbox)).truncated).toBe(true);
  expect(onTruncated).toHaveBeenCalledExactlyOnceWith(0, 0, "bytes");
  fetch.mockResolvedValueOnce(listing([`${inbox}n`]));
  expect(await reader.list(inbox)).toEqual([]);
});

test("coalesces transient discovery failures and safely retries after all observers settle", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockImplementation(async () =>
      turtle(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`),
    );
  const reader = createInboxReader({ fetch });
  expect(await Promise.all([reader.inbox(webId), reader.inbox(webId)])).toEqual([null, null]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await reader.inbox(webId)).toBe(inbox);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("exposes complete eligible member counts and truncation even when fetched members are unreadable", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) =>
      url === inbox
        ? listing([`${inbox}bad`, `${inbox}later`, "https://1.1.1.1/outside"])
        : new Response(null, { status: 403 }),
    );
  const page = await createInboxReader({ fetch, maxItems: 1 }).listPage(inbox);
  expect(page).toEqual({
    members: [`${inbox}bad`, `${inbox}later`],
    notifications: [],
    truncated: true,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("list remains safe to pass as a detached callback", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(turtle(""));
  const { list } = createInboxReader({ fetch });
  expect(await list(inbox)).toEqual([]);
});

test.each([401, 403])("listing HTTP %s propagates as an error", async (status) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status }));
  await expect(createInboxReader({ fetch }).listPage(inbox)).rejects.toMatchObject({ status });
});

test("retains completed listing statements at the byte cap and caps individual bodies strictly", async () => {
  const { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { DataFactory, Store, Writer } = await import("n3");
  const dataset = new Store();
  const root = new TermWrapper(inbox, dataset, DataFactory);
  const members = SetFrom.subjectPredicate(
    root,
    "http://www.w3.org/ns/ldp#contains",
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  for (let i = 0; i < 1000; i++) members.add(`${inbox}${i}-${"a".repeat(300)}`);
  const writer = new Writer({ format: "text/turtle" });
  writer.addQuads([...dataset]);
  const body = await new Promise<string>((resolve, reject) =>
    writer.end((e, value) => (e ? reject(e) : resolve(value))),
  );
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) =>
    url === inbox
      ? new Response(body, {
          headers: { "content-type": "text/turtle", "content-length": String(body.length) },
        })
      : note(),
  );
  const page = await createInboxReader({ fetch, maxItems: 500 }).listPage(inbox);
  expect(page.truncated).toBe(true);
  expect(page.members.length).toBeGreaterThan(500);
  expect(page.members.length).toBeLessThan(1000);
  expect(page.notifications).toHaveLength(500);
  expect(fetch).toHaveBeenCalledTimes(501);
});

test("reports an oversized non-RDF listing through onTruncated", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(
      async () =>
        new Response("x".repeat(300 * 1024), { headers: { "content-type": "text/html" } }),
    );
  const onTruncated = vi.fn();
  expect(await createInboxReader({ fetch, onTruncated }).listPage(inbox)).toEqual({
    notifications: [],
    members: [],
    truncated: true,
  });
  expect(onTruncated).toHaveBeenCalledExactlyOnceWith(0, 0, "bytes");
});

test("reports a byte-budget truncation through onTruncated even under maxItems", async () => {
  const body = Array.from(
    { length: 100 },
    (_, i) => `<${inbox}> <http://www.w3.org/ns/ldp#contains> <${inbox}${i}-${"a".repeat(4000)}>.`,
  ).join("\n");
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) => (url === inbox ? turtle(body) : note()));
  const onTruncated = vi.fn();
  const page = await createInboxReader({ fetch, maxItems: 100, onTruncated }).listPage(inbox);
  expect(page.truncated).toBe(true);
  expect(page.members.length).toBeGreaterThan(0);
  expect(page.members.length).toBeLessThan(100);
  expect(onTruncated).toHaveBeenCalledExactlyOnceWith(
    page.members.length,
    page.members.length,
    "bytes",
  );
});

test("a truncated JSON-LD listing returns explicit truncation without enabling remote contexts", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
    new Response(" ".repeat(256 * 1024 + 1), {
      headers: { "content-type": "application/ld+json" },
    }),
  );
  expect(await createInboxReader({ fetch }).listPage(inbox)).toEqual({
    notifications: [],
    members: [],
    truncated: true,
  });
});

test("a complete capped N-Triples prefix is retained", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      new Response(
        "<https://8.8.4.4/inbox/> <http://www.w3.org/ns/ldp#contains> <https://8.8.4.4/inbox/n>.\n" +
          " ".repeat(256 * 1024),
        { headers: { "content-type": "application/n-triples" } },
      ),
    )
    .mockImplementation(async () => note());
  const page = await createInboxReader({ fetch }).listPage(inbox);
  expect(page.truncated).toBe(true);
  expect(page.notifications).toEqual([{ url: `${inbox}n`, type: "Announce", summary: "hello" }]);
});

test.each([
  "localhost",
  "127.0.0.1",
  "[::1]",
])("reader permits loopback pods only when opted in (%s)", async (host) => {
  const ownInbox = `http://${host}:3000/inbox/`;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => turtle(""));
  await expect(createInboxReader({ fetch }).listPage(ownInbox)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  expect(
    await createInboxReader({ fetch, devLoopback: true, dnsLookup: null }).listPage(ownInbox),
  ).toEqual({ notifications: [], members: [], truncated: false });
});

test("an optional reader sees only otherwise unknown documents within the same child budget", async () => {
  const url = `${inbox}chat`;
  const target = "https://rooms.example/IndividualChats/pod.example/index.ttl#this";
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
    if (input === inbox)
      return listing([url, `${inbox}known`, `${inbox}folder`, `${inbox}empty`, target]);
    if (input === `${inbox}known`) return note();
    if (input === `${inbox}folder`) return turtle("<> a <http://www.w3.org/ns/ldp#Container>.");
    if (input === `${inbox}empty`) return turtle("");
    return turtle(`<> a <http://www.w3.org/ns/pim/meeting#LongChatInvite>;
      <http://www.w3.org/1999/02/22-rdf-syntax-ns#seeAlso> <${target}>.`);
  });
  const known = { url: `${inbox}known`, type: "Announce", summary: "hello" };
  expect(await createInboxReader({ fetch }).list(inbox)).toEqual([known]);
  fetch.mockClear();
  const readOther = vi.fn((member: string, dataset: { size: number }) =>
    member === url && dataset.size === 2
      ? { type: "Offer", object: target, url: "https://ignored.example/" }
      : undefined,
  );
  const reader = createInboxReader({ fetch, readOther, remember: true });
  const expected = [{ url, type: "Offer", object: target }, known];
  expect(await reader.list(inbox)).toEqual(expected);
  expect(await reader.list(inbox)).toEqual(expected);
  expect(readOther.mock.calls.map(([member]) => member).sort()).toEqual([url, `${inbox}empty`]);
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(fetch.mock.calls.some(([address]) => address === target)).toBe(false);
});

test("unknown-activity opt-in retains even empty readable RDF documents", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(listing([`${inbox}empty`, `${inbox}foreign-subject`]))
    .mockImplementation(async (url) =>
      turtle(
        String(url).endsWith("empty")
          ? ""
          : '<https://other.example/doc> <http://purl.org/dc/terms/title> "Other".',
      ),
    );
  expect(await createInboxReader({ fetch, includeUnknownActivities: true }).list(inbox)).toEqual([
    { url: `${inbox}empty`, type: "Notification" },
    { url: `${inbox}foreign-subject`, type: "Notification" },
  ]);
});

test.each([
  false,
  true,
])("listing skips auxiliary resources and containers even for unknown activities (%s)", async (includeUnknownActivities) => {
  const excluded = [
    ".acl",
    ".acr",
    ".meta",
    ".hidden",
    "n.acl",
    "n.acr",
    "n.meta",
    "%2Ehidden",
    "n%2Eacl",
    "folder/",
  ];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
    const url = String(input);
    if (url === inbox)
      return listing([...excluded, "slashless", "ok%25done"].map((name) => `${inbox}${name}`));
    if (url.endsWith("slashless")) return turtle("<> a <http://www.w3.org/ns/ldp#BasicContainer>.");
    return note();
  });
  expect(await createInboxReader({ fetch, includeUnknownActivities }).list(inbox)).toEqual([
    { url: `${inbox}ok%25done`, type: "Announce", summary: "hello" },
  ]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    inbox,
    `${inbox}slashless`,
    `${inbox}ok%25done`,
  ]);
});

test("containers identified by listing metadata are skipped before member I/O", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      turtle(
        `<${inbox}> <http://www.w3.org/ns/ldp#contains> <${inbox}folder>, <${inbox}note>. <${inbox}folder> a <http://www.w3.org/ns/ldp#Container>.`,
      ),
    )
    .mockImplementation(async () => note());
  const page = await createInboxReader({ fetch, includeUnknownActivities: true }).listPage(inbox);
  expect(page.members).toEqual([`${inbox}note`]);
  expect(page.notifications).toHaveLength(1);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}note`]);
});

test("reports an over-limit listing through onTruncated, and not one that exactly fits", async () => {
  const members = [`${inbox}a`, `${inbox}b`, `${inbox}c`];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    return note();
  });
  const onTruncated = vi.fn();
  const over = await createInboxReader({ fetch, maxItems: 2, onTruncated }).list(inbox);
  expect(over).toHaveLength(2);
  expect(onTruncated).toHaveBeenCalledExactlyOnceWith(3, 2, "items");
  onTruncated.mockClear();
  const exact = await createInboxReader({ fetch, maxItems: 3, onTruncated }).list(inbox);
  expect(exact).toHaveLength(3);
  expect(onTruncated).not.toHaveBeenCalled();
});

test("a throwing onTruncated callback fails the read", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) =>
      url === inbox ? listing([`${inbox}a`, `${inbox}b`]) : note(),
    );
  const onTruncated = vi.fn(() => {
    throw new Error("callback failed");
  });
  await expect(createInboxReader({ fetch, maxItems: 1, onTruncated }).list(inbox)).rejects.toThrow(
    "callback failed",
  );
});

// AUTHORED-BY Claude Opus 5.5
test("remember pages through an inbox larger than maxItems, one page per listing", async () => {
  const members = Array.from({ length: 5 }, (_, i) => `${inbox}${i}`);
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    return note(String(url).slice(inbox.length));
  });
  const onTruncated = vi.fn();
  const reader = createInboxReader({ fetch, maxItems: 2, remember: true, onTruncated });
  const urls = (page: { notifications: { url: string }[] }) =>
    page.notifications.map((item) => item.url).sort();
  const first = await reader.listPage(inbox);
  expect(urls(first)).toEqual(members.slice(0, 2));
  expect(first.truncated).toBe(true);
  expect(onTruncated).toHaveBeenLastCalledWith(5, 2, "items");
  fetch.mockClear();
  const second = await reader.listPage(inbox);
  // Only new children are fetched; remembered ones come back without a request.
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, ...members.slice(2, 4)]);
  expect(urls(second)).toEqual(members.slice(0, 4));
  expect(second.truncated).toBe(true);
  expect(onTruncated).toHaveBeenLastCalledWith(5, 4, "items");
  onTruncated.mockClear();
  const third = await reader.listPage(inbox);
  expect(urls(third)).toEqual(members);
  expect(third.truncated).toBe(false);
  expect(onTruncated).not.toHaveBeenCalled();
  fetch.mockClear();
  // A complete, remembered inbox costs one listing request.
  expect(await reader.list(inbox)).toHaveLength(5);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox]);
});

test("remember retries unreadable children with a reserved share, and counts waiting ones as unread", async () => {
  let members = [`${inbox}bad`, `${inbox}a`];
  let badOk = false;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    if (url === `${inbox}bad` && !badOk) return new Response("no", { status: 500 });
    return note();
  });
  const reader = createInboxReader({ fetch, maxItems: 2, remember: true });
  expect((await reader.list(inbox)).map((item) => item.url)).toEqual([`${inbox}a`]);
  members = [`${inbox}bad`, `${inbox}a`, `${inbox}b`, `${inbox}c`];
  fetch.mockClear();
  const page = await reader.listPage(inbox);
  // A tenth of the budget (rounded up: one read) goes to the failed child; c waits, unread.
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}b`, `${inbox}bad`]);
  expect(page.truncated).toBe(true);
  badOk = true;
  fetch.mockClear();
  const retried = await reader.list(inbox);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}c`, `${inbox}bad`]);
  expect(retried.map((item) => item.url).sort()).toEqual(members.slice().sort());
});

test("remember reports truncated while children that failed to read wait for budget (M2)", async () => {
  const members = Array.from({ length: 6 }, (_, i) => `${inbox}${i}`);
  let failing = true;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    if (failing) return new Response("no", { status: 503 });
    return note(String(url).slice(inbox.length));
  });
  const onTruncated = vi.fn();
  const reader = createInboxReader({ fetch, maxItems: 3, remember: true, onTruncated });
  // The whole first page fails: three failed, three never read.
  const first = await reader.listPage(inbox);
  expect(first.notifications).toEqual([]);
  expect(first.truncated).toBe(true);
  failing = false;
  // Two new children and one retry fit; one new and two failed children still wait.
  const second = await reader.listPage(inbox);
  expect(second.notifications).toHaveLength(3);
  expect(second.truncated).toBe(true);
  expect(onTruncated).toHaveBeenLastCalledWith(6, 3, "items");
  const third = await reader.listPage(inbox);
  expect(third.notifications).toHaveLength(6);
  expect(third.truncated).toBe(false);
  // With no new children, failed ones use the whole budget.
  failing = true;
  const fourth = await reader.listPage(inbox);
  expect(fourth.truncated).toBe(false);
});

// AUTHORED-BY Claude Opus 5.5
test("remember with maxItems 1 reads new children before retrying an unreadable one (D1)", async () => {
  let members = [`${inbox}bad`];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    if (url === `${inbox}bad`) return new Response("no", { status: 500 });
    return note(String(url).slice(inbox.length));
  });
  const reader = createInboxReader({ fetch, maxItems: 1, remember: true });
  expect(await reader.list(inbox)).toEqual([]);
  members = [`${inbox}bad`, `${inbox}a`];
  fetch.mockClear();
  const page = await reader.listPage(inbox);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}a`]);
  expect(page.notifications.map((item) => item.url)).toEqual([`${inbox}a`]);
  expect(page.truncated).toBe(true);
  fetch.mockClear();
  // With nothing new, the unreadable child is retried.
  await reader.listPage(inbox);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}bad`]);
});

test("remember forgets unlisted children, keeps non-activities and isolates inboxes", async () => {
  const other = "https://8.8.4.4/other/";
  let members = [`${inbox}a`, `${inbox}rdf`];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    if (url === other) return turtle(`<${other}> <http://www.w3.org/ns/ldp#contains> <${other}a>.`);
    if (url === `${inbox}rdf`) return turtle("<#x> <https://example.org/p> 1.");
    return note(String(url));
  });
  const reader = createInboxReader({ fetch, remember: true });
  expect(await reader.list(inbox)).toHaveLength(1);
  expect(await reader.list(other)).toHaveLength(1);
  members = [`${inbox}rdf`];
  fetch.mockClear();
  expect(await reader.list(inbox)).toEqual([]);
  members = [`${inbox}a`, `${inbox}rdf`];
  await reader.list(inbox);
  // `a` was forgotten while unlisted, so it is read again; the non-activity is not.
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, inbox, `${inbox}a`]);
});

test("remember returns copies and does not remember a child whose read was aborted", async () => {
  const controller = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing([`${inbox}a`]);
    controller.abort();
    return note();
  });
  const reader = createInboxReader({ fetch, remember: true });
  await expect(reader.list(inbox, { signal: controller.signal })).rejects.toThrow();
  fetch.mockClear();
  const [item] = await reader.list(inbox);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}a`]);
  (item as { summary?: string }).summary = "changed";
  expect((await reader.list(inbox))[0]?.summary).toBe("hello");
});

// AUTHORED-BY Claude Opus 5.6
function dated(entries: Record<string, string>) {
  const contains = Object.keys(entries).map((name) => `<${inbox}${name}>`);
  return turtle(
    [
      `<${inbox}> <http://www.w3.org/ns/ldp#contains> ${contains.join(", ")}.`,
      ...Object.entries(entries).flatMap(([name, date]) =>
        date ? [`<${inbox}${name}> <http://purl.org/dc/terms/modified> ${date}.`] : [],
      ),
    ].join("\n"),
  );
}
const claims = (summary: string, published: string) =>
  turtle(`${as} <#it> a as:Announce; as:summary "${summary}"; as:published "${published}".`);

test("orders by the server's date, so a sender's future or forged date gains nothing (sst-8db7)", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox)
      return dated({
        forged: '"2026-01-01T00:00:00Z"',
        real: '"2026-01-02T00:00:00Z"',
        odd: "<https://example.org/not-a-date>",
        header: "",
      });
    if (url === `${inbox}forged`) return claims("forged", "2099-01-01T00:00:00Z");
    if (url === `${inbox}real`) return claims("real", "2020-01-01T00:00:00Z");
    if (url === `${inbox}header`) {
      const response = claims("header", "2099-01-01T00:00:00Z");
      response.headers.set("last-modified", "Thu, 01 Jan 2026 12:00:00 GMT");
      return response;
    }
    return claims("odd", "2025-01-01T00:00:00Z");
  });
  const items = await createInboxReader({ fetch }).list(inbox);
  expect(items.map(({ summary, received }) => [summary, received])).toEqual([
    ["real", "2026-01-02T00:00:00.000Z"],
    ["header", "2026-01-01T12:00:00.000Z"],
    ["forged", "2026-01-01T00:00:00.000Z"],
    ["odd", undefined],
  ]);
});

test("goes by the claimed dates among children the server recorded at one moment", async () => {
  const same = '"2026-01-01T00:00:00Z"';
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return dated({ a: same, b: same, c: same, d: same });
    if (url === `${inbox}a`) return note();
    return claims("x", url === `${inbox}c` ? "2025-12-31T00:00:00Z" : "2025-12-01T00:00:00Z");
  });
  const items = await createInboxReader({ fetch }).list(inbox);
  expect(items.map((item) => item.url.slice(-1))).toEqual(["c", "b", "d", "a"]);
});

test("without a server date, a date in the future counts as now", async () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  expect(inboxNotificationDate({ published: "2099-01-01T00:00:00Z" }, now)).toBe(
    "2026-06-01T00:00:00.000Z",
  );
  expect(inboxNotificationDate({ received: "2099-01-01T00:00:00Z" }, now)).toBe(
    "2026-06-01T00:00:00.000Z",
  );
  expect(inboxNotificationDate({ published: "2026-01-01T00:00:00Z", received: "nonsense" })).toBe(
    "2026-01-01T00:00:00.000Z",
  );
  expect(inboxNotificationDate({})).toBeUndefined();
  // The reader uses its own clock.
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing([`${inbox}b`, `${inbox}a`]);
    return claims("x", url === `${inbox}b` ? "2099-01-01T00:00:00Z" : "2026-06-01T00:00:00Z");
  });
  const items = await createInboxReader({ fetch, clock: () => now }).list(inbox);
  expect(items.map((item) => item.url)).toEqual([`${inbox}a`, `${inbox}b`]);
});

test.each([
  [true, ["newest", "new", "old", "same", "undated"]],
  [undefined, ["newest", "undated", "old", "same", "new"]],
])("spends maxItems on the newest children first when asked (%s), else in listing order", async (newestFirst, order) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) =>
    url === inbox
      ? dated({
          newest: '"2026-02-01T00:00:00Z"',
          undated: "",
          old: '"2025-01-01T00:00:00Z"',
          same: '"2025-01-01T00:00:00Z"',
          new: '"2026-01-01T00:00:00Z"',
        })
      : note(),
  );
  const reader = createInboxReader({
    fetch,
    maxItems: 1,
    remember: true,
    ...(newestFirst ? { newestFirst } : {}),
  });
  for (const expected of order) {
    fetch.mockClear();
    await reader.list(inbox);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([inbox, `${inbox}${expected}`]);
  }
});

test("takes turns retrying unreadable children and gives up on each after three failures (sst-890d)", async () => {
  const members = ["a", "b", "c"].map((name) => `${inbox}${name}`);
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    if (url === inbox) return listing(members);
    return new Response("no", { status: 500 });
  });
  const reader = createInboxReader({ fetch, maxItems: 1, remember: true });
  const tried: string[] = [];
  const truncated: boolean[] = [];
  for (let i = 0; i < 11; i++) {
    fetch.mockClear();
    truncated.push((await reader.listPage(inbox)).truncated);
    tried.push(
      fetch.mock.calls
        .map(([url]) => String(url).slice(inbox.length))
        .filter(Boolean)
        .join(),
    );
  }
  // It used to retry `a` for ever, and to say for ever that something was unread.
  expect(tried).toEqual(["a", "b", "c", "a", "b", "c", "a", "b", "c", "", ""]);
  expect(truncated.slice(-3)).toEqual([false, false, false]);
  expect(truncated[0]).toBe(true);
});

test("reads only the selected children, and counts only them", async () => {
  const members = ["a", "b", "c"].map((name) => `${inbox}${name}`);
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) => (url === inbox ? listing(members) : note()));
  const select = vi.fn((url: string) => url !== `${inbox}b`);
  const page = await createInboxReader({ fetch, select, maxItems: 2 }).listPage(inbox);
  expect(page.notifications.map((item) => item.url)).toEqual([`${inbox}a`, `${inbox}c`]);
  expect(page.truncated).toBe(false);
  expect(page.members).toEqual(members);
});
