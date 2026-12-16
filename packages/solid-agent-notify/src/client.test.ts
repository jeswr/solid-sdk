// AUTHORED-BY Codex GPT-6.1-Sol
import { parseRdf } from "@jeswr/fetch-rdf";
import { afterEach, expect, test, vi } from "vitest";
import {
  createInboxDiscovery,
  createNotifyClient,
  MAX_PROFILE_REDIRECTS,
  type NotifyActivity,
} from "./client.js";
import { parseInboxNotification } from "./inbox.js";
import { createInboxReader } from "./inbox-client.js";

// Public IP literals keep the real guard enabled without depending on DNS or the network.
const webId = "https://8.8.8.8/profile#me";
const inbox = "https://8.8.4.4/inbox/";
const activity: NotifyActivity = {
  type: "Announce",
  actor: "https://alice.example/#me",
  object: "https://pod.example/task#it",
};
async function sent(body: RequestInit["body"]) {
  return parseInboxNotification(
    `${inbox}n`,
    await parseRdf(String(body), "text/turtle", { baseIRI: `${inbox}n` }),
  );
}
const ttl = 600_000;
function profile(body = `<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`) {
  return new Response(body, { headers: { "content-type": "text/turtle" } });
}
function transport() {
  return vi
    .fn<typeof fetch>()
    .mockImplementation(async (_input, init) =>
      init?.method === "POST" ? new Response(null, { status: 201 }) : profile(),
    );
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each([
  "Announce",
  "Offer",
  "Accept",
  "Reject",
  "Create",
] as const)("sends %s as Turtle through the supplied authenticated transport", async (type) => {
  const fetch = transport();
  // Without an injected clock, as:published is the send time from Date.now.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T12:00:00.000Z"));
  const notify = createNotifyClient({ webId: activity.actor, fetch });
  await expect(
    notify(webId, {
      ...activity,
      type,
      target: "https://pod.example/tracker#this",
      summary: "Alice assigned you 'Pay \"rent\"'\n💡",
    }),
  ).resolves.toEqual({ delivered: true, inbox });
  expect(fetch.mock.calls[0]?.[0]).toBe("https://8.8.8.8/profile");
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("accept")).toBe(
    "text/turtle, application/ld+json;q=0.9",
  );
  const init = fetch.mock.calls[1]?.[1];
  expect(init?.method).toBe("POST");
  expect(init?.redirect).toBe("manual");
  expect(new Headers(init?.headers).get("content-type")).toBe("text/turtle");
  const dataset = await parseRdf(String(init?.body), "text/turtle", { baseIRI: `${inbox}n` });
  expect(dataset.size).toBeGreaterThan(0);
  expect([...dataset].every((q) => q.subject.termType === "NamedNode")).toBe(true);
  expect([...dataset].every((q) => q.subject.value === `${inbox}n#it`)).toBe(true);
  expect(await sent(init?.body)).toEqual({
    url: `${inbox}n`,
    ...activity,
    type,
    target: "https://pod.example/tracker#this",
    summary: "Alice assigned you 'Pay \"rent\"'\n💡",
    published: "2026-11-11T12:00:00.000Z",
  });
});

test("shares concurrent discovery, caches for exactly ten minutes, and retries every POST", async () => {
  let now = 0;
  const fetch = transport();
  const notify = createNotifyClient({ webId: activity.actor, fetch, clock: () => now });
  await Promise.all([notify(webId, activity), notify(webId, activity)]);
  expect(fetch.mock.calls.filter(([, init]) => init?.method !== "POST")).toHaveLength(1);
  now = ttl - 1;
  await notify(webId, activity);
  expect(fetch).toHaveBeenCalledTimes(4);
  now = ttl;
  await notify(webId, activity);
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(await sent(fetch.mock.calls[1]?.[1]?.body)).toEqual({
    url: `${inbox}n`,
    ...activity,
    published: "1970-01-01T00:00:00.000Z",
  });
  // Each POST is stamped at its own send time by the injected clock.
  expect((await sent(fetch.mock.calls[5]?.[1]?.body))?.published).toBe(new Date(ttl).toISOString());
});

test("caches missing inboxes, expires them, and isolates clocks and exact WebID subjects", async () => {
  let now = 0;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => profile(""));
  const notify = createNotifyClient({ webId: activity.actor, fetch, clock: () => now });
  const missing = { delivered: false, inbox: null, reason: "no-inbox" };
  await expect(notify(webId, activity)).resolves.toEqual(missing);
  await expect(notify(webId, activity)).resolves.toEqual(missing);
  expect(fetch).toHaveBeenCalledTimes(1);
  now = ttl;
  await notify(webId, activity);
  await createNotifyClient({ webId: activity.actor, fetch })(webId, activity);
  await notify(webId.replace("#me", "#other"), activity);
  expect(fetch).toHaveBeenCalledTimes(4);
});

test("bounds the cache for sessions that contact many recipients", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => profile(""));
  const notify = createNotifyClient({ webId: activity.actor, fetch, clock: () => 0 });
  for (let i = 0; i <= 256; i++) await notify(`${webId}${i}`, activity);
  await notify(`${webId}0`, activity);
  expect(fetch).toHaveBeenCalledTimes(258);
});

test.each([
  "",
  `<https://other.example/#me> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`,
  `<${webId}> <http://www.w3.org/ns/ldp#inbox> "${inbox}".`,
  `<${webId}> <http://www.w3.org/ns/ldp#inbox> [].`,
  `<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>, <https://8.8.4.4/other/>.`,
  `<${webId}> <http://www.w3.org/ns/ldp#inbox> <${inbox}#fragment>.`,
])("refuses missing, foreign or ambiguous inbox assertions without a POST: %s", async (body) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(profile(body));
  await expect(
    createNotifyClient({ webId: activity.actor, fetch })(webId, activity),
  ).resolves.toEqual({
    delivered: false,
    inbox: null,
    reason: "no-inbox",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("resolves relative inbox IRIs through the RDF base", async () => {
  const fetch = transport().mockResolvedValueOnce(
    profile(`<${webId}> <http://www.w3.org/ns/ldp#inbox> </inbox/>.`),
  );
  await expect(
    createNotifyClient({ webId: activity.actor, fetch })(webId, activity),
  ).resolves.toEqual({
    delivered: true,
    inbox: "https://8.8.8.8/inbox/",
  });
});

test.each([
  401, 403, 404, 429, 500, 503,
])("returns a failure for a profile HTTP %i and retries discovery", async (status) => {
  const fetch = transport().mockResolvedValueOnce(new Response(null, { status }));
  const notify = createNotifyClient({ webId: activity.actor, fetch });
  await expect(notify(webId, activity)).resolves.toEqual({
    delivered: false,
    inbox: null,
    reason: "profile-unreadable",
    status,
  });
  await expect(notify(webId, activity)).resolves.toEqual({ delivered: true, inbox });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test.each([
  401, 403, 404, 429, 500, 503,
])("returns a failure for an inbox HTTP %i and keeps discovery cached", async (status) => {
  const fetch = transport()
    .mockResolvedValueOnce(profile())
    .mockResolvedValueOnce(new Response(null, { status }));
  const notify = createNotifyClient({ webId: activity.actor, fetch });
  await expect(notify(webId, activity)).resolves.toEqual({
    delivered: false,
    inbox,
    reason: status === 401 || status === 403 ? "forbidden" : "network",
    status,
  });
  await expect(notify(webId, activity)).resolves.toEqual({ delivered: true, inbox });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("returns network for thrown discovery/delivery failures and malformed RDF", async () => {
  for (const [reason, response] of [
    ["network", () => Promise.reject(new TypeError("offline"))],
    ["profile-unreadable", async () => profile("not valid Turtle")],
  ] as const) {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(response);
    await expect(
      createNotifyClient({ webId: activity.actor, fetch })(webId, activity),
    ).resolves.toEqual({
      delivered: false,
      inbox: null,
      reason,
    });
  }
  const fetch = transport()
    .mockResolvedValueOnce(profile())
    .mockRejectedValueOnce(new TypeError("offline"));
  await expect(
    createNotifyClient({ webId: activity.actor, fetch })(webId, activity),
  ).resolves.toEqual({
    delivered: false,
    inbox,
    reason: "network",
  });
});

test("short-circuits known LWS recipients and handles LWS profile responses", async () => {
  const fetch = transport();
  await expect(
    createNotifyClient({ webId: activity.actor, fetch, recipientProtocol: () => "lws" })(
      webId,
      activity,
    ),
  ).resolves.toEqual({ delivered: false, inbox: null, reason: "lws-no-ldn" });
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(
    new Response('{"type":"Container"}', {
      headers: { "content-type": "Application/Lws+Json; charset=utf-8" },
    }),
  );
  await expect(
    createNotifyClient({ webId: activity.actor, fetch })(webId, activity),
  ).resolves.toEqual({
    delivered: false,
    inbox: null,
    reason: "lws-no-ldn",
  });
  await expect(
    createNotifyClient({
      webId: activity.actor,
      fetch,
      clock: () => 0,
      recipientProtocol: async () => "solid" as const,
    })(webId, activity),
  ).resolves.toEqual({ delivered: true, inbox });
});

test("does not throw when recipient protocol discovery rejects", async () => {
  const fetch = transport();
  await expect(
    createNotifyClient({
      webId: activity.actor,
      fetch,
      recipientProtocol: async () => {
        throw new Error("discovery failed");
      },
    })(webId, activity),
  ).resolves.toEqual({ delivered: false, inbox: null, reason: "network" });
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  "not a URL",
  "http://8.8.8.8/profile#me",
  "https://user:pass@8.8.8.8/profile#me",
  " https://8.8.8.8/profile#me",
  "https://127.0.0.1/profile#me",
  "https://169.254.169.254/profile",
  "https://metadata.google.internal/profile",
  "https://8.8.8.8:8443/profile",
  "https://unresolved.example/profile",
])("refuses unsafe recipient %s before transport", async (recipient) => {
  const fetch = transport();
  await expect(
    createNotifyClient({ webId: activity.actor, fetch })(recipient, activity),
  ).resolves.toEqual({
    delivered: false,
    inbox: null,
    reason: "invalid-target",
  });
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  "http://8.8.4.4/inbox/",
  "https://user:pass@8.8.4.4/inbox/",
  "https://127.0.0.1/inbox/",
  "https://169.254.169.254/inbox/",
  "https://8.8.4.4:8443/inbox/",
  "https://metadata.google.internal/inbox/",
])("refuses unsafe discovered inbox %s", async (target) => {
  const fetch = transport().mockResolvedValueOnce(
    profile(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${target}>.`),
  );
  const result = await createNotifyClient({ webId: activity.actor, fetch })(webId, activity);
  expect(result.delivered).toBe(false);
  expect(result.reason).toBe("invalid-target");
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
  301, 302, 303, 307, 308,
])("refuses HTTP %i on profiles and inboxes without forwarding credentials or POST body", async (status) => {
  const redirect = () =>
    new Response(null, { status, headers: { location: "https://169.254.169.254/metadata" } });
  const fetch = transport().mockResolvedValueOnce(redirect());
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockClear().mockResolvedValueOnce(profile()).mockResolvedValueOnce(redirect());
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("refuses oversized profile responses", async () => {
  const fetch = transport().mockResolvedValueOnce(
    new Response("x".repeat(256 * 1024 + 1), { headers: { "content-type": "text/turtle" } }),
  );
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
  { ...activity, type: "Unknown" },
])("refuses malformed activity before transport: %j", async (invalid) => {
  const fetch = transport();
  expect(
    await createNotifyClient({ webId: activity.actor, fetch })(webId, invalid as NotifyActivity),
  ).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).not.toHaveBeenCalled();
});

test("does not silently use the unpinned fallback when a pinned auth transport is supplied", async () => {
  const fetch = transport();
  const pinningFetch = transport();
  expect(
    await createNotifyClient({ webId: activity.actor, fetch, pinningFetch })(webId, activity),
  ).toEqual({
    delivered: true,
    inbox,
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(pinningFetch).toHaveBeenCalledTimes(2);
});

test.each([
  "Invite",
  "Update",
] as const)("preserves %s and content for existing collaboration callers", async (type) => {
  const fetch = transport();
  expect(
    await createNotifyClient({ webId: activity.actor, fetch })(webId, {
      type,
      actor: activity.actor,
      content: "https://pod.example/rsvp",
    }),
  ).toEqual({ delivered: true, inbox });
  const body = await sent(fetch.mock.calls[1]?.[1]?.body);
  expect(body).toMatchObject({ type, actor: activity.actor, content: "https://pod.example/rsvp" });
  expect(body).not.toHaveProperty("object");
});

test("binds actor to the authenticated WebID before discovery and snapshots caller data", async () => {
  const fetch = transport();
  const notify = createNotifyClient({ fetch, webId: activity.actor });
  expect(await notify(webId, { ...activity, actor: "https://mallory.example/#me" })).toEqual({
    delivered: false,
    inbox: null,
    reason: "invalid-actor",
  });
  expect(fetch).not.toHaveBeenCalled();
  const mutable = { ...activity, summary: "original", provenance: true };
  const pending = notify(webId, mutable);
  mutable.summary = "changed";
  expect(await pending).toEqual({ delivered: true, inbox });
  const parsed = await sent(fetch.mock.calls[1]?.[1]?.body);
  expect(parsed?.summary).toBe("original");
  const ds = await parseRdf(String(fetch.mock.calls[1]?.[1]?.body), "text/turtle");
  expect(
    [...ds].find((q) => q.predicate.value === "http://www.w3.org/ns/prov#wasAttributedTo")?.object
      .value,
  ).toBe(activity.actor);
  expect(
    [...ds].some((q) => q.predicate.value === "http://www.w3.org/ns/prov#generatedAtTime"),
  ).toBe(true);
});

test("omits non-HTTPS optional object and target links without failing delivery", async () => {
  const fetch = transport();
  await createNotifyClient({ fetch, webId: activity.actor })(webId, {
    ...activity,
    object: "http://pod.example/object",
    target: "javascript:alert(1)",
    content: "body",
  });
  expect(await sent(fetch.mock.calls[1]?.[1]?.body)).toMatchObject({
    actor: activity.actor,
    content: "body",
  });
  expect(await sent(fetch.mock.calls[1]?.[1]?.body)).not.toHaveProperty("object");
  expect(await sent(fetch.mock.calls[1]?.[1]?.body)).not.toHaveProperty("target");
});

test("discovery policy caches cannot promote development or DNS-less results to strict sessions", async () => {
  const localId = "http://localhost:3000/profile#me";
  const localInbox = "http://localhost:3000/inbox/";
  const { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { DataFactory, Store } = await import("n3");
  const { serialize } = await import("@jeswr/rdf-serialize");
  const dataset = new Store();
  const doc = new TermWrapper(localId, dataset, DataFactory);
  SetFrom.subjectPredicate(
    doc,
    "http://www.w3.org/ns/ldp#inbox",
    NamedNodeAs.string,
    NamedNodeFrom.string,
  ).add(localInbox);
  const body = await serialize([...dataset]);
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (_url, init) =>
      init?.method === "POST" ? new Response(null, { status: 201 }) : profile(body),
    );
  const notify = createNotifyClient({ fetch, webId: localId, devLoopback: true, dnsLookup: null });
  expect(await notify(localId, { ...activity, actor: localId })).toEqual({
    delivered: true,
    inbox: localInbox,
  });
  expect(await createNotifyClient({ fetch, webId: activity.actor })(localId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "invalid-target",
  });
  expect(
    await createNotifyClient({ fetch, webId: localId })(localId, { ...activity, actor: localId }),
  ).toEqual({ delivered: false, inbox: null, reason: "network" });
});

test.each([
  201, 415, 403,
])("415 retries once with the named <#it> dataset as JSON-LD (retry status %s)", async (status) => {
  const fetch = transport();
  let posts = 0;
  fetch.mockImplementation(async (_url, init) => {
    if (init?.method !== "POST") return profile();
    return new Response("receiver response", { status: ++posts === 1 ? 415 : status });
  });
  const clock = vi.fn(() => 42);
  const notify = createNotifyClient({ fetch, webId: activity.actor, clock });
  const result = await notify(webId, {
    ...activity,
    summary: 'Quoted "text"',
    content: "💡",
    provenance: true,
  });
  expect(result).toEqual(
    status === 201
      ? { delivered: true, inbox }
      : { delivered: false, inbox, status, reason: status === 403 ? "forbidden" : "network" },
  );
  expect(posts).toBe(2);
  const turtle = fetch.mock.calls[1][1];
  const jsonld = fetch.mock.calls[2][1];
  expect(new Headers(jsonld?.headers).get("content-type")).toBe("application/ld+json");
  expect(JSON.parse(String(jsonld?.body))[0]["@id"]).toBe("#it");
  const first = await parseRdf(String(turtle?.body), "text/turtle", { baseIRI: `${inbox}n` });
  const second = await parseRdf(String(jsonld?.body), "application/ld+json", {
    baseIRI: `${inbox}n`,
  });
  const values = (ds: typeof first) =>
    [...ds]
      .map((q) => [
        q.subject.termType,
        q.subject.value,
        q.predicate.value,
        q.object.termType,
        q.object.value,
        q.object.termType === "Literal" ? [q.object.datatype.value, q.object.language] : [],
        q.graph.value,
      ])
      .sort();
  expect(values(second)).toEqual(values(first));
  for (const ds of [first, second]) {
    expect(ds.size).toBeGreaterThan(0);
    expect([...ds].every((q) => q.subject.termType === "NamedNode")).toBe(true);
    expect([...ds].every((q) => q.subject.value === `${inbox}n#it`)).toBe(true);
  }
});

// int10 615-F5: a WebID document that moves within its own origin is followed, hop by hop,
// through the same guarded transport; every other redirect stays refused.
test.each([
  303, 301, 307,
])("follows a same-origin profile redirect (%i) through the guarded transport", async (status) => {
  const recipient = "https://8.8.8.8/alice#me";
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") return new Response(null, { status: 201 });
    if (url === "https://8.8.8.8/alice")
      return new Response(null, { status, headers: { location: "/alice/profile/card" } });
    return profile(`<${recipient}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`);
  });
  expect(await createNotifyClient({ webId: activity.actor, fetch })(recipient, activity)).toEqual({
    delivered: true,
    inbox,
  });
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
    "https://8.8.8.8/alice",
    "https://8.8.8.8/alice/profile/card",
    inbox,
  ]);
  for (const [, init] of fetch.mock.calls) expect(init?.redirect).toBe("manual");
});

test.each([
  ["another public origin", "https://8.8.4.4/profile"],
  ["another port on the same host", "https://8.8.8.8:8443/profile"],
  ["a scheme downgrade on the same host", "http://8.8.8.8/profile"],
  ["a private address", "https://10.0.0.1/profile"],
  ["the same URL", "https://8.8.8.8/profile"],
  // dec16 review L3: the guard replaces these with a placeholder, which is never followed.
  ["a malformed URL", "http://[bad"],
  ["a non-HTTP(S) scheme", "ftp://8.8.8.8/profile"],
])("does not follow a profile redirect to %s", async (_label, location) => {
  const fetch = transport().mockResolvedValueOnce(
    new Response(null, { status: 303, headers: { location } }),
  );
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("does not follow a browser opaque redirect, which has no readable Location", async () => {
  const opaque = new Response(null, { status: 200 });
  Object.defineProperty(opaque, "type", { value: "opaqueredirect" });
  Object.defineProperty(opaque, "status", { value: 0 });
  const fetch = transport().mockResolvedValueOnce(opaque);
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("bounds same-origin profile redirect chains", async () => {
  let hop = 0;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: `/hop${++hop}` } }),
    );
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox: null,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(MAX_PROFILE_REDIRECTS + 1);
});

test("a redirect on the inbox POST is never followed", async () => {
  const fetch = transport()
    .mockResolvedValueOnce(profile())
    .mockResolvedValueOnce(
      new Response(null, { status: 307, headers: { location: "/inbox/elsewhere/" } }),
    );
  expect(await createNotifyClient({ webId: activity.actor, fetch })(webId, activity)).toEqual({
    delivered: false,
    inbox,
    reason: "network",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("recipient inboxes on a non-443 port stay refused (615-F5 decision)", async () => {
  // The guard's production port gate is not loosened for foreign hosts: a recipient whose
  // inbox listens on :8443 cannot be notified, and nothing is POSTed.
  const fetch = transport().mockResolvedValueOnce(
    profile(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <https://8.8.4.4:8443/inbox/>.`),
  );
  // No ownStorageRoots: the refusal must come from the transport's port gate.
  const result = await createNotifyClient({ webId: activity.actor, fetch })(webId, activity);
  expect(result).toMatchObject({ delivered: false, reason: "invalid-target" });
  expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

// int10 615-F6: a recipient's inbox inside the sender's own storage is refused.
test("refuses another agent's inbox inside the sender's storage, but allows notifying oneself", async () => {
  const own = "https://8.8.4.4/";
  const fetch = transport();
  const notify = createNotifyClient({ webId: activity.actor, fetch, ownStorageRoots: [own] });
  expect(await notify(webId, activity)).toEqual({
    delivered: false,
    inbox,
    reason: "invalid-target",
  });
  expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

  const self = "https://8.8.8.8/profile#me";
  const selfFetch = transport();
  const selfNotify = createNotifyClient({ webId: self, fetch: selfFetch, ownStorageRoots: [own] });
  expect(await selfNotify(self, { ...activity, actor: self })).toEqual({
    delivered: true,
    inbox,
  });
  // An inbox outside the sender's storage is unaffected.
  const other = transport();
  expect(
    await createNotifyClient({
      webId: activity.actor,
      fetch: other,
      ownStorageRoots: ["https://8.8.4.4/alice/"],
    })(webId, activity),
  ).toEqual({ delivered: true, inbox });
});

// dec16 review L1: the own-storage refusal is a deny-list, so every doubt refuses.
test.each([
  ["https://8.8.4.4/alice/", "https://8.8.4.4/alice/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4:443/alice/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/bob/../alice/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/alice"],
  ["https://8.8.4.4/alice", "https://8.8.4.4/alice/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/%61lice/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/%61%6C%69%63%65/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/alice/a%2Fb/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/alice/a%5cb/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/bob/..%2Falice/tracker/"],
  // Any encoded delimiter on the storage's origin refuses, even one that decodes outside it.
  ["https://8.8.4.4/alice/", "https://8.8.4.4/bob/a%2Fb/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4//alice/tracker/"],
  ["https://8.8.4.4/%C3%A9/", "https://8.8.4.4/%c3%a9/tracker/"],
  ["https://8.8.4.4./alice/", "https://8.8.4.4/alice/tracker/"],
  ["https://pod.example./alice/", "https://pod.example/alice/tracker/"],
  ["not a url", "https://8.8.4.4/inbox/"],
])("refuses the inbox when storage %s may hold %s", async (root, target) => {
  const fetch = transport().mockResolvedValueOnce(
    profile(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${target}>.`),
  );
  const result = await createNotifyClient({
    webId: activity.actor,
    fetch,
    ownStorageRoots: [root],
  })(webId, activity);
  expect(result).toMatchObject({ delivered: false, reason: "invalid-target" });
  expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

test.each([
  ["https://8.8.4.4/alice/", "https://8.8.4.4/alicex/tracker/"],
  ["https://8.8.4.4/alice/", "https://8.8.4.4/%62ob/tracker/"],
  ["https://8.8.4.4:8443/", "https://8.8.4.4/inbox/"],
  ["https://8.8.8.8/alice/", "https://8.8.4.4/alice/"],
])("delivers when storage %s certainly does not hold %s", async (root, target) => {
  const fetch = transport().mockResolvedValueOnce(
    profile(`<${webId}> <http://www.w3.org/ns/ldp#inbox> <${target}>.`),
  );
  const result = await createNotifyClient({
    webId: activity.actor,
    fetch,
    ownStorageRoots: [root],
  })(webId, activity);
  expect(result).toEqual({ delivered: true, inbox: target });
});

// int10 615-F4: the discovery cache cannot outlive an account switch.
test("partitions shared discovery by session WebID", async () => {
  const fetch = transport();
  const alice = createNotifyClient({ webId: "https://alice.example/#me", fetch });
  const bob = createNotifyClient({ webId: "https://bob.example/#me", fetch });
  await alice(webId, { ...activity, actor: "https://alice.example/#me" });
  await alice(webId, { ...activity, actor: "https://alice.example/#me" });
  await bob(webId, { ...activity, actor: "https://bob.example/#me" });
  const profileReads = fetch.mock.calls.filter(([, init]) => init?.method !== "POST");
  expect(profileReads).toHaveLength(2);
});

test("a reader over the bare global fetch without a session WebID keeps a private cache", async () => {
  const fetch = transport();
  vi.stubGlobal("fetch", fetch);
  await createInboxReader({ fetch: globalThis.fetch }).inbox(webId);
  await createInboxReader({ fetch: globalThis.fetch }).inbox(webId);
  expect(fetch).toHaveBeenCalledTimes(2);
  // A reader that names its session shares discovery with the next one for that session.
  await createInboxReader({ fetch: globalThis.fetch, webId: activity.actor }).inbox(webId);
  await createInboxReader({ fetch: globalThis.fetch, webId: activity.actor }).inbox(webId);
  expect(fetch).toHaveBeenCalledTimes(3);
  // Any other transport identifies its session and shares as before.
  const wrapped = transport();
  await createInboxReader({ fetch: wrapped }).inbox(webId);
  await createInboxReader({ fetch: wrapped }).inbox(webId);
  expect(wrapped).toHaveBeenCalledTimes(1);
});

// int10 615-F2: discovery keeps its reason so a reader can tell "unreadable" from "no inbox".
test.each([
  [new Response("down", { status: 503 }), { reason: "profile-unreadable", status: 503 }],
  [
    new Response("<a> <b> <c>.", { headers: { "content-type": "text/turtle" } }),
    { reason: "no-inbox" },
  ],
])("createInboxDiscovery reports why no inbox was found (%#)", async (response, expected) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  expect(await createInboxDiscovery({ fetch })(webId)).toEqual({ inbox: null, ...expected });
});

test("createInboxDiscovery reports a thrown transport failure as network", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("offline"));
  expect(await createInboxDiscovery({ fetch })(webId)).toEqual({
    inbox: null,
    reason: "network",
  });
});
