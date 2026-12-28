// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { SsrfError } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import { writeWac } from "@jeswr/pod-access";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { beforeEach, expect, it, vi } from "vitest";
import { publishAccess, sealNewResource } from "../src/access.js";
import {
  appendRsvp,
  createEventsRepository,
  dayDate,
  EVENT_STATUS,
  entities,
  publicEventFetch,
  RSVP_RESPONSE,
  readInvitation,
  readReplies,
  repliesOn,
  summariseRsvps,
  validateEvent,
} from "../src/index.js";
import { eventData, harness, OWNER, ownerGrant, ROOT, session } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/storage-client/solid", () => ({ createSolidBackend: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
const { createNotify } = vi.hoisted(() => ({ createNotify: vi.fn() }));
vi.mock("@jeswr/pod-access/notify", () => ({
  createNotify: createNotify.mockImplementation(() =>
    vi.fn().mockResolvedValue({ delivered: true }),
  ),
  roomInvitation: (url: string) => ({ type: "Offer", object: url }),
}));
beforeEach(() => vi.clearAllMocks());
it("keeps an old overlapping schedule only if the invitation on the pod has it", async () => {
  const { repository, storage } = harness();
  const event = await repository.create(eventData(), [], "clock");
  const old = {
    ...event,
    repeats: "FREQ=DAILY;COUNT=2",
    timeZone: "America/New_York",
    startDate: new Date("2027-03-13T15:00Z"),
    endDate: new Date("2027-03-14T14:30Z"),
  };
  await expect(repository.update(old, old)).rejects.toThrow("Each date has to end");
  await storage.write(event.url, await entities.Event.serialize(event.url, old), {
    ifMatch: event.etag as string,
    contentType: "text/turtle",
  });
  const read = await repository.read(event.url);
  expect(read).toMatchObject({ startDate: old.startDate, endDate: old.endDate });
  await expect(
    repository.update(read, { ...read, eventStatus: EVENT_STATUS.cancelled }),
  ).resolves.toMatchObject({
    eventStatus: EVENT_STATUS.cancelled,
  });
});
it("keeps an unfamiliar rule from the stored invitation through an edit, but never creates one", async () => {
  const { repository, storage, fetch } = harness();
  const event = await repository.create(eventData(), [], "birthday");
  const foreign = {
    ...event,
    repeats: "FREQ=YEARLY",
    timeZone: "America/Toronto",
    skippedDates: [dayDate("2028-02-01"), dayDate("2030-02-01")],
  };
  await storage.write(event.url, await entities.Event.serialize(event.url, foreign), {
    ifMatch: event.etag as string,
    contentType: "text/turtle",
  });
  const stored = await readInvitation(fetch, event.url);
  expect((await repository.list())[0]).toEqual(stored);
  const renamed = {
    ...stored,
    name: "Birthday lunch",
    skippedDates: [...foreign.skippedDates].reverse(),
  };
  expect(() => validateEvent(renamed, stored)).not.toThrow();
  expect(() => validateEvent(renamed)).toThrow("Choose how");
  await expect(repository.create(renamed, [], "copy")).rejects.toThrow("Choose how");
  const saved = await repository.update(stored, renamed);
  expect(saved).toMatchObject({
    name: renamed.name,
    repeats: foreign.repeats,
    timeZone: foreign.timeZone,
  });
  expect(saved.skippedDates?.map(Number).sort()).toEqual(foreign.skippedDates.map(Number));
  for (const patch of [
    { repeats: "FREQ=HOURLY" },
    { timeZone: "UTC" },
    { skippedDates: [] },
    { skippedDates: [dayDate("2029-02-01"), dayDate("2030-02-01")] },
  ]) {
    // Even a caller supplying the right ETag and two matching snapshots cannot invent a rule.
    const forged = { ...saved, ...patch };
    await expect(repository.update(forged, forged)).rejects.toThrow("Choose how");
  }
  await expect(repository.update(saved, { ...saved, name: "  " })).rejects.toThrow("name");
  await expect(repository.update(stored, renamed)).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(await repository.read(saved.url)).toEqual(saved);
  await expect(
    repository.update(saved, { ...saved, repeats: "FREQ=MONTHLY" }),
  ).resolves.toMatchObject({
    repeats: "FREQ=MONTHLY",
  });
});
it("keeps an existing unknown zone or a missing zone without allowing new unsupported rules", () => {
  for (const fields of [{ timeZone: "Mars/Phobos" }, {}]) {
    const stored = { ...eventData(), repeats: "FREQ=WEEKLY", ...fields };
    expect(() => validateEvent({ ...stored, location: "Hall" }, stored)).not.toThrow();
    expect(() => validateEvent(stored)).toThrow("Choose how");
  }
  const regular = { ...eventData(), repeats: "FREQ=DAILY", timeZone: "UTC" };
  expect(() =>
    validateEvent({ ...regular, endDate: new Date(+regular.startDate + 90_000_000) }, regular),
  ).toThrow("Each date");
});
it("rejects oversized replies before posting unreadable data", async () => {
  const { repository, fetch } = harness();
  const event = await repository.create(eventData(), [], "short");
  const post = vi.fn(fetch);
  await expect(
    appendRsvp(post, event, {
      agent: OWNER,
      displayName: "é".repeat(32 * 1024),
      event: entities.Event.subject(event.url),
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(),
    }),
  ).rejects.toThrow(RangeError);
  expect(post).not.toHaveBeenCalled();
});
it("keeps oversized invitation edits out of the public view", async () => {
  const { repository } = harness();
  const event = await repository.create(eventData(), [], "keep");
  const large = { ...event, name: "é".repeat(1024 * 1024) };
  await expect(repository.update(event, large)).rejects.toThrow(RangeError);
  expect((await repository.list()).map((item) => item.name)).toEqual([event.name]);
  await expect(
    repository.create({ ...eventData(), name: large.name }, [], "large"),
  ).rejects.toThrow(RangeError);
}, 30000);
it("persists and discovers invitations, independent invitees, replies, notification delivery and edits", async () => {
  const { repository, storage, fetch, register } = harness();
  expect(await repository.list()).toEqual([]);
  const invited = {
    webId: "https://cleo.example/me",
    event: "https://pending.example/e#it",
    invitedAt: new Date(),
  };
  const event = await repository.create(eventData(), [invited], "supper");
  expect(register).toHaveBeenCalledWith(
    entities.Event.typeIri,
    { instance: event.url },
    { index: "private" },
  );
  expect(await repository.list()).toHaveLength(1);
  expect(await repository.invitees(event)).toMatchObject([
    { webId: invited.webId, event: entities.Event.subject(event.url) },
  ]);
  expect(await repository.notify(event, [invited.webId])).toEqual([{ delivered: true }]);
  // An invitee's profile cannot name an inbox inside the organiser's own storage.
  expect(createNotify).toHaveBeenCalledWith(
    expect.objectContaining({ ownStorageRoots: [expect.stringMatching(/^https:\/\/.*\/$/)] }),
  );
  const first = await appendRsvp(fetch, event, {
    agent: invited.webId,
    event: entities.Event.subject(event.url),
    response: RSVP_RESPONSE.yes,
    additionalGuests: 1,
    repliedAt: new Date(),
  });
  expect(await readReplies(fetch, event.url)).toMatchObject({ replies: [first], invalid: 0 });
  const changed = await repository.update(event, { ...event, name: "Updated" });
  expect(changed.name).toBe("Updated");
  await expect(repository.update(event, { ...event, name: "Stale" })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  await expect(repository.update({ ...changed, etag: null }, changed)).rejects.toThrow("version");
  await expect(repository.update(changed, { ...changed, visibility: "invitees" })).rejects.toThrow(
    "Sharing",
  );
  await expect(
    repository.update(changed, { ...changed, organizer: invited.webId }),
  ).rejects.toThrow("organiser");
  await storage.create(repository.base, null, { name: "empty", kind: "container" });
  expect(await repository.list()).toHaveLength(1);
});
it("allows private drafts and shares only with invited WebIDs", async () => {
  const { repository, storage, fetch } = harness();
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "draft");
  expect(draft.publication).toBe("draft");
  await publishAccess(
    storage,
    draft.url,
    { ...draft, visibility: "invitees", guestListVisible: true },
    [
      {
        webId: "https://cleo.example/me",
        event: entities.Event.subject(draft.url),
        invitedAt: new Date(),
      },
      { displayName: "Tavi", event: entities.Event.subject(draft.url), invitedAt: new Date() },
    ],
  );
  await sealNewResource(storage, session(fetch), `${ROOT}events/draft/invitees/`, {
    created: false,
  });
});
it("refuses bad organisers, unsafe IDs and unsupported storage without writing content", async () => {
  const { repository, storage } = harness();
  await expect(
    repository.create({ ...eventData(), organizer: "https://other.example/me" }),
  ).rejects.toThrow("organiser");
  await expect(repository.create(eventData(), [], "../escape")).rejects.toThrow(
    "Use a simple container identifier",
  );
  Object.defineProperty(storage, "protocol", { value: "lws" });
  await expect(repository.create(eventData())).rejects.toThrow("Solid pod");
});
it("bounds lists, filters unrelated reply entities, and keeps read errors distinct from absence", async () => {
  const { repository, fetch } = harness();
  vi.mocked(readContainerMembers).mockResolvedValue(null);
  expect(
    await repository.invitees({ ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null }),
  ).toEqual([]);
  expect(await readReplies(fetch, `${ROOT}events/e/index.ttl`)).toMatchObject({
    replies: [],
    invalid: 0,
  });
  vi.mocked(readContainerMembers).mockResolvedValue(
    Array.from({ length: 501 }, (_, i) => ({ url: `${ROOT}events/${i}/`, container: true })),
  );
  expect(await repository.list()).toEqual([]);
  expect(
    await repository.invitees({ ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null }),
  ).toEqual([]);
  expect(await readReplies(fetch, `${ROOT}events/e/index.ttl`)).toMatchObject({
    replies: [],
    invalid: 0,
  });
  vi.mocked(readContainerMembers).mockResolvedValue([
    { url: `${ROOT}events/note.txt`, container: false },
  ]);
  expect(await repository.list()).toEqual([]);
  expect(await readReplies(fetch, `${ROOT}events/e/index.ttl`)).toMatchObject({
    replies: [],
    invalid: 1,
  });
  await expect(
    readInvitation(
      async () => new Response("", { status: 200, headers: { "content-type": "text/turtle" } }),
      `${ROOT}bad`,
    ),
  ).rejects.toThrow("supported invitation");
  await expect(
    readInvitation(async () => new Response(null, { status: 403 }), `${ROOT}private`),
  ).rejects.toMatchObject({ status: 403 });
});
it("refuses replies for the wrong event, private anonymous guests, cancelled events and failed writes", async () => {
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  const reply = {
    event: entities.Event.subject(event.url),
    displayName: "Cleo",
    guestKey: "key",
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
  await expect(appendRsvp(fetch, event, { ...reply, event: `${ROOT}other#it` })).rejects.toThrow(
    "another",
  );
  await expect(
    appendRsvp(fetch, { ...event, eventStatus: EVENT_STATUS.cancelled }, reply),
  ).rejects.toThrow("accepting");
  await expect(appendRsvp(fetch, { ...event, visibility: "invitees" }, reply)).rejects.toThrow(
    "Sign in",
  );
  await expect(appendRsvp(fetch, event, reply)).rejects.toThrow("send");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("uses the shared guard to refuse private network invitation fetches", async () => {
  const fetch = vi.fn();
  await expect(publicEventFetch(fetch)("http://127.0.0.1/event")).rejects.toThrow(
    "URL must be https",
  );
  expect(fetch).not.toHaveBeenCalled();
});
it("requires advertised WAC and refuses existing public or unreadable access, sealing only through pod-access", async () => {
  const { storage, fetch } = harness();
  const target = (await storage.create(ROOT, null, { name: "test", kind: "container" })).url;
  storage.features.accessControl.state = "unknown";
  await expect(sealNewResource(storage, session(fetch), target, { created: true })).rejects.toThrow(
    "WAC",
  );
  await expect(publishAccess(storage, `${ROOT}event`, eventData(), [])).rejects.toThrow("WAC");
  storage.features.accessControl.state = "available";
  // A pre-existing container with a public rule is refused, never rewritten.
  await storage.create(
    target,
    await writeWac(
      { denials: [], grants: [ownerGrant(`${target}.acl`, target, [[{ kind: "public" }]])] },
      target,
      `${target}.acl`,
    ),
    { name: ".acl", contentType: "text/turtle" },
  );
  const before = await (await storage.read(`${target}.acl`)).text();
  await expect(
    sealNewResource(storage, session(fetch), target, { created: false }),
  ).rejects.toThrow("owner-only");
  expect(await (await storage.read(`${target}.acl`)).text()).toBe(before);
  // Even a created container is refused when its policy cannot be written.
  const denied = (await storage.create(ROOT, null, { name: "denied", kind: "container" })).url;
  await expect(
    sealNewResource(
      storage,
      session(async () => new Response(null, { status: 403 })),
      denied,
      {
        created: true,
      },
    ),
  ).rejects.toThrow("owner-only");
});

it("uses CSS container Append for POST, never inherited child Write for a creating PUT", async () => {
  const { repository, storage, fetch } = harness();
  const event = await repository.create(eventData(), [], "wac");
  const container = new URL("rsvps/", event.url).href;
  const { readWac } = await import("@jeswr/pod-access");
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const guest: typeof globalThis.fetch = async (input, init) => {
    const target = String(input);
    const policy = readWac(
      await parseRdf(await (await storage.read(`${container}.acl`)).text(), "text/turtle"),
      container,
      `${container}.acl`,
    );
    const mode = "append"; // CSS: POST needs container Append; PUT-create needs inherited resource Append/Write.
    const scope = target === container ? "resource" : "members";
    const allowed = policy.grants.some(
      (g) =>
        (g.appliesTo === scope || g.appliesTo === "both") &&
        g.modes.has(mode) &&
        g.who.some((c) => c.some((s) => s.kind === "public")),
    );
    if (!allowed) return new Response(null, { status: 403 });
    return fetch(input, init);
  };
  expect((await guest(`${container}direct.ttl`, { method: "PUT" })).status).toBe(403);
  const sent = await appendRsvp(
    guest,
    event,
    {
      event: entities.Event.subject(event.url),
      displayName: "Tavi",
      guestKey: "private-receipt",
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(),
    },
    "receipt",
  );
  const body = await (await storage.read(sent.url)).text();
  expect(body).not.toContain("private-receipt");
  expect(sent.guestKey).toMatch(/^sha256:[a-f0-9]{64}$/);
});
it("publishes saved drafts with their persisted invitees and closes Append access on cancellation", async () => {
  const { repository, storage } = harness();
  const webId = "https://cleo.example/me";
  const event = await repository.create(
    { ...eventData(), publication: "draft", visibility: "invitees" },
    [{ webId, event: "https://pending.example/e#it", invitedAt: new Date() }],
    "publish",
  );
  const published = await repository.update(event, { ...event, publication: "published" });
  expect(published.publication).toBe("published");
  const { readWac } = await import("@jeswr/pod-access");
  const container = new URL("rsvps/", event.url).href;
  const policy = () =>
    storage
      .readRdf(`${container}.acl`)
      .then((r) => readWac(r.dataset, container, `${container}.acl`));
  expect((await policy()).grants.some((g) => g.modes.has("append") && !g.modes.has("write"))).toBe(
    true,
  );
  await repository.update(published, { ...published, eventStatus: EVENT_STATUS.cancelled });
  expect((await policy()).grants.some((g) => g.modes.has("append") && !g.modes.has("write"))).toBe(
    false,
  );
});
it("keeps good replies when individual files are malformed, inaccessible, oversized or unrelated", async () => {
  harness();
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  const container = new URL("rsvps/", event.url).href;
  const urls = ["good", "malformed", "denied", "oversized", "unrelated"].map(
    (n) => `${container}${n}.ttl`,
  );
  vi.mocked(readContainerMembers).mockResolvedValue(urls.map((url) => ({ url, container: false })));
  const data = {
    event: entities.Event.subject(event.url),
    agent: OWNER,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === urls[2]) return new Response(null, { status: 403 });
    const body =
      url === urls[1]
        ? "broken {{{"
        : url === urls[3]
          ? " ".repeat(65537)
          : await entities.Rsvp.serialize(url, {
              ...data,
              event: url === urls[4] ? `${ROOT}other#it` : data.event,
            });
    return new Response(body, {
      headers: { "content-type": "text/turtle", "last-modified": "Wed, 11 Nov 2026 12:00:00 GMT" },
    });
  };
  const result = await readReplies(fetch, event.url);
  expect(result).toMatchObject({
    invalid: 4,
    replies: [{ url: urls[0], receivedAt: new Date("2026-11-11T12:00:00Z") }],
  });
});
it("tells replies that couldn't be fetched from files that aren't replies", async () => {
  const urls = ["busy", "slow", "gone", "closed", "cut", "text"].map(
    (id) => `${ROOT}e/rsvps/${id}`,
  );
  vi.mocked(readContainerMembers).mockResolvedValue(urls.map((url) => ({ url, container: false })));
  const status: Record<string, number> = {
    busy: 503,
    slow: 429,
    gone: 404,
    closed: 403,
    text: 200,
  };
  const fetch: typeof globalThis.fetch = async (input) => {
    const code = status[String(input).split("/").at(-1) as string];
    if (!code) throw new TypeError("Failed to fetch");
    return new Response("not a reply", { status: code, headers: { "content-type": "text/plain" } });
  };
  expect(await readReplies(fetch, `${ROOT}e/index.ttl`)).toMatchObject({ missed: 3, invalid: 3 });
});
it("reads at most 200 replies per page with six concurrent requests and can load beyond 500", async () => {
  const { repository } = harness();
  const event = await repository.create(eventData(), [], "good");
  vi.mocked(readContainerMembers).mockResolvedValueOnce([
    { url: `${repository.base}bad/`, container: true },
    { url: new URL(".", event.url).href, container: true },
  ]);
  expect(await repository.list()).toHaveLength(1);
  const urls = Array.from({ length: 501 }, (_, i) => `${ROOT}events/good/rsvps/${i}.ttl`);
  vi.mocked(readContainerMembers).mockResolvedValue(urls.map((url) => ({ url, container: false })));
  let active = 0;
  let peak = 0;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 0));
    active--;
    return new Response(
      await entities.Rsvp.serialize(String(input), {
        event: entities.Event.subject(event.url),
        agent: OWNER,
        response: RSVP_RESPONSE.yes,
        additionalGuests: 0,
        repliedAt: new Date(),
      }),
      { headers: { "content-type": "text/turtle" } },
    );
  });
  const first = await readReplies(fetch, event.url);
  expect(first).toMatchObject({ total: 501, nextOffset: 200, listingLimited: false });
  expect(first.replies).toHaveLength(200);
  expect(fetch).toHaveBeenCalledTimes(200);
  expect(peak).toBe(6);
  const second = await readReplies(fetch, event.url, { offset: 200 });
  const third = await readReplies(fetch, event.url, { offset: 400 });
  expect(second.nextOffset).toBe(400);
  expect(third.nextOffset).toBeNull();
  expect(
    new Set([...first.replies, ...second.replies, ...third.replies].map((r) => r.url)).size,
  ).toBe(501);
  expect(vi.mocked(readContainerMembers).mock.calls.at(-1)?.[2]).toMatchObject({
    maxBytes: 2 * 1024 * 1024,
  });
}, 30000);
it("degrades an oversized listing to a notice while retaining access-denial errors", async () => {
  harness();
  vi.mocked(readContainerMembers).mockRejectedValueOnce(
    new RdfFetchError("budget", { code: "PARSE_LIMIT" }),
  );
  await expect(readReplies(vi.fn(), `${ROOT}events/e/index.ttl`)).resolves.toMatchObject({
    replies: [],
    invalid: 0,
    total: null,
    nextOffset: null,
    listingLimited: true,
  });
});
it("also degrades the outer transport's size cap and the real streaming listing cap", async () => {
  harness();
  vi.mocked(readContainerMembers).mockRejectedValueOnce(new SsrfError("Response exceeds cap"));
  expect(await readReplies(vi.fn(), `${ROOT}events/e/index.ttl`)).toMatchObject({
    listingLimited: true,
  });
  const actual =
    await vi.importActual<typeof import("@jeswr/ldp-container")>("@jeswr/ldp-container");
  vi.mocked(readContainerMembers).mockImplementationOnce(actual.readContainerMembers);
  const listing = `#${"x".repeat(2 * 1024 * 1024)}`;
  expect(
    await readReplies(
      async () => new Response(listing, { headers: { "content-type": "text/turtle" } }),
      `${ROOT}events/e/index.ttl`,
    ),
  ).toMatchObject({ listingLimited: true, total: null });
});
it("rejects unknown acl predicates in existing owner ACLs", async () => {
  const { repository, storage, fetch } = harness();
  await repository.create({ ...eventData(), publication: "draft" }, [], "unknown");
  const target = `${repository.base}unknown/`;
  const acl = `${target}.acl`;
  const read = await storage.read(acl);
  await storage.write(
    acl,
    `${await read.text()}\n<#hostile> <http://www.w3.org/ns/auth/acl#futurePredicate> <https://stranger.example/me> .`,
    { ifMatch: read.etag ?? "missing", contentType: "text/turtle" },
  );
  await expect(
    sealNewResource(storage, session(fetch), target, { created: false }),
  ).rejects.toThrow("owner-only");
});

it("uses a server-assigned POST location even when the Slug is renamed", async () => {
  harness();
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  const container = new URL("rsvps/", event.url).href;
  const assigned = `${container}server-assigned`;
  let body = "";
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    if (init?.method === "POST") {
      expect(String(_input)).toBe(container);
      expect(new Headers(init.headers).get("slug")).toBe("hint.ttl");
      body = String(init.body);
      return new Response(null, { status: 201, headers: { location: "server-assigned" } });
    }
    return new Response(body, {
      headers: {
        "content-type": "text/turtle",
        "authenticated-creator": OWNER,
        "last-modified": "invalid",
      },
    });
  };
  const sent = await appendRsvp(
    fetch,
    event,
    {
      event: entities.Event.subject(event.url),
      agent: OWNER,
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(),
      verifiedAgent: OWNER,
    } as import("../src/index.js").Reply,
    "hint",
  );
  expect(sent.url).toBe(assigned);
  expect(sent.verifiedAgent).toBeUndefined();
  vi.mocked(readContainerMembers).mockResolvedValue([{ url: assigned, container: false }]);
  const read = await readReplies(fetch, event.url);
  expect(read).toMatchObject({ replies: [sent], invalid: 0 });
  expect(read.replies[0]?.verifiedAgent).toBeUndefined();
  const proven = await readReplies(fetch, event.url, {
    authenticatedCreator: (_url, response) =>
      response.headers.get("authenticated-creator") ?? undefined,
  });
  expect(proven.replies[0]?.verifiedAgent).toBe(OWNER);
  const other = await readReplies(fetch, event.url, {
    authenticatedCreator: () => "https://stranger.example/me",
  });
  expect(other.replies[0]?.verifiedAgent).toBeUndefined();
});
it.each([
  null,
  "https://stranger.example/reply",
  "../outside.ttl",
  "#fragment",
  "reply?query=1",
  "nested/",
])("rejects an unsafe or absent POST Location %s", async (location) => {
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(null, { status: 201, headers: location === null ? {} : { location } }),
    );
  await expect(
    appendRsvp(fetch, event, {
      event: entities.Event.subject(event.url),
      agent: OWNER,
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(),
    }),
  ).rejects.toThrow(/reply location|escapes pod|pod base itself/);
});
it("keeps container denial distinct from an empty list", async () => {
  harness();
  vi.mocked(readContainerMembers).mockRejectedValueOnce(new Error("403 Forbidden"));
  await expect(readReplies(vi.fn(), `${ROOT}events/e/index.ttl`)).rejects.toThrow("403");
});
it("lists healthy invitations after a corrupt folder and reports the failure", async () => {
  const { repository, storage, fetch } = harness();
  const event = await repository.create(eventData(), [], "healthy");
  await storage.create(repository.base, null, { name: "broken", kind: "container" });
  await storage.create(`${repository.base}broken/`, "broken {{{", {
    name: "index.ttl",
    contentType: "text/turtle",
  });
  const notice = vi.fn();
  const reader = createEventsRepository({
    fetch,
    storageRoot: ROOT,
    owner: OWNER,
    onInvalidInvitation: notice,
  });
  expect(await reader.list()).toEqual([event]);
  expect(notice).toHaveBeenCalledOnce();
});
it("reads eight invitations at once and keeps the listing's order", async () => {
  const { repository, fetch } = harness();
  for (let index = 0; index < 10; index++)
    await repository.create({ ...eventData(), publication: "draft" }, [], `event-${index}`);
  const listed = (await repository.list()).map(({ url }) => url);
  let active = 0;
  let most = 0;
  const reader = createEventsRepository({
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      most = Math.max(most, ++active);
      // The first invitation answers last.
      await new Promise((resolve) => setTimeout(resolve, url === listed[0] ? 20 : 1));
      active--;
      return fetch(input, init);
    },
    storageRoot: ROOT,
    owner: OWNER,
  });
  expect((await reader.list()).map(({ url }) => url)).toEqual(listed);
  expect(listed).toHaveLength(10);
  expect(most).toBe(8);
});
it("cancels public guest appending and retains visible guest Read access", async () => {
  const { repository, storage } = harness();
  const cleo = "https://cleo.example/me";
  const event = await repository.create(
    { ...eventData(), visibility: "invitees", guestListVisible: true },
    [{ webId: cleo, event: `${ROOT}pending#it`, invitedAt: new Date() }],
    "cancel-visible",
  );
  const container = new URL("rsvps/", event.url).href;
  await repository.update(event, { ...event, eventStatus: EVENT_STATUS.cancelled });
  const { readWac } = await import("@jeswr/pod-access");
  const policy = readWac(
    (await storage.readRdf(`${container}.acl`)).dataset,
    container,
    `${container}.acl`,
  );
  const guest = policy.grants.filter((g) =>
    g.who.some((c) => c.some((s) => s.kind === "agent" && s.webId === cleo)),
  );
  expect(guest).toHaveLength(1);
  expect([...(guest[0]?.modes ?? [])]).toEqual(["read"]);
  expect(guest[0]?.appliesTo).toBe("both");
  const response = await storage.readRdf(`${container}.acl`);
  expect(response.dataset.size).toBeGreaterThan(0);
});
it("validates page offsets before listing or fetching", async () => {
  const fetch = vi.fn();
  for (const offset of [-1, 1.5, Infinity])
    await expect(readReplies(fetch, `${ROOT}events/e/index.ttl`, { offset })).rejects.toThrow(
      "offset",
    );
  expect(fetch).not.toHaveBeenCalled();
});
it("handles existing empty invitation and invitee listings without fetching any files", async () => {
  const { repository } = harness();
  vi.mocked(readContainerMembers).mockResolvedValue([]);
  expect(await repository.list()).toEqual([]);
  expect(
    await repository.invitees({ ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null }),
  ).toEqual([]);
});
it("requires exactly one typed reply, ignoring unrelated subjects that end in #it", async () => {
  harness();
  const url = `${ROOT}events/e/rsvps/r.ttl`;
  const event = `${ROOT}events/e/index.ttl`;
  vi.mocked(readContainerMembers).mockResolvedValue([{ url, container: false }]);
  const data = {
    agent: OWNER,
    event: entities.Event.subject(event),
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  const body = await entities.Rsvp.serialize(url, data);
  const read = (text: string) =>
    readReplies(
      async () => new Response(text, { headers: { "content-type": "text/turtle" } }),
      event,
    );
  expect(await read("")).toMatchObject({ invalid: 1, replies: [] });
  expect(await read(body + (await entities.Rsvp.serialize(`${url}2`, data)))).toMatchObject({
    invalid: 1,
    replies: [],
  });
  const parse = vi.spyOn(entities.Rsvp, "parse");
  try {
    const unrelated = await entities.Event.serialize("urn:unrelated", eventData());
    expect((await read(body + unrelated)).replies).toHaveLength(1);
    expect(parse).toHaveBeenCalledWith(url, expect.anything());
    expect(parse).not.toHaveBeenCalledWith("urn:unrelated", expect.anything());
  } finally {
    parse.mockRestore();
  }
});
it("keeps the newer date-specific answer when CSS timestamps two POSTs in the same second", async () => {
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  const clock = new Date("2026-11-11T12:00:00.051Z");
  const day = "2027-02-01";
  const answer = {
    agent: OWNER,
    event: entities.Event.subject(event.url),
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: clock,
  };
  const post: typeof fetch = async (_, init) =>
    new Response(null, {
      status: 201,
      headers: {
        location: new Headers(init?.headers).get("slug") as string,
        "last-modified": clock.toUTCString(),
      },
    });
  const random = vi
    .spyOn(crypto, "randomUUID")
    .mockReturnValueOnce("ffffffff-ffff-4fff-8fff-ffffffffffff")
    .mockReturnValueOnce("00000000-0000-4000-8000-000000000000");
  const time = vi.spyOn(Date, "now").mockReturnValue(+clock);
  try {
    const all = await appendRsvp(post, event, answer);
    time.mockReturnValue(+clock + 14);
    const one = await appendRsvp(post, event, {
      ...answer,
      response: RSVP_RESPONSE.no,
      onDate: dayDate(day),
      repliedAt: new Date(Date.now()),
    });
    expect(one.receivedAt).toEqual(all.receivedAt);
    for (const replies of [
      [one, all],
      [all, one],
    ])
      expect(summariseRsvps(repliesOn(replies, day), event, clock).unverified).toEqual([one]);
  } finally {
    time.mockRestore();
    random.mockRestore();
  }
});
it("retains valid POST server times and ignores malformed ones", async () => {
  const event = { ...eventData(), url: `${ROOT}events/e/index.ttl`, etag: null };
  for (const modified of ["Wed, 11 Nov 2026 12:00:00 GMT", "invalid"]) {
    const reply = await appendRsvp(
      async () =>
        new Response(null, {
          status: 201,
          headers: {
            location: "r.ttl",
            "last-modified": modified,
          },
        }),
      event,
      {
        agent: OWNER,
        event: entities.Event.subject(event.url),
        response: RSVP_RESPONSE.yes,
        additionalGuests: 0,
        repliedAt: new Date(),
      },
    );
    expect(reply.receivedAt).toEqual(modified === "invalid" ? undefined : new Date(modified));
  }
});
it("requires the explicit demo header, retries adapter discovery and builds only demo storage", async () => {
  const { storage, fetch } = harness();
  vi.mocked(createSolidBackend).mockReturnValue(storage);
  let permitted = false;
  const transport: typeof globalThis.fetch = async (input, init) => {
    if (init?.method !== "HEAD") return fetch(input, init);
    const probe = await fetch(input, init);
    const headers = new Headers(probe.headers);
    if (permitted) headers.set("x-solid-demo-access-control", "none");
    return new Response(null, { status: probe.status, headers });
  };
  const repository = createEventsRepository({
    fetch: transport,
    storageRoot: ROOT,
    owner: OWNER,
    demo: true,
  });
  await expect(repository.create(eventData(), [], "demo")).rejects.toThrow("demo adapter");
  permitted = true;
  const event = await repository.create(eventData(), [], "demo");
  expect(event.name).toBe("Supper");
  expect(createSolidBackend).toHaveBeenCalledTimes(2);
  expect(vi.mocked(createSolidBackend).mock.calls[1]?.[0]?.features?.accessControl).toMatchObject({
    evidence: "explicit-demo-fixture",
  });
});
// A pod kept under a path is described at the server's origin. Saving failed there unless another
// part of the app had already read that description, because the pod-scoped fetch refused it.
it("discovers a pod whose storage is described outside its own folder", async () => {
  harness();
  const description = `${ROOT}.well-known/solid`;
  const transport = vi.fn<typeof globalThis.fetch>(async () => new Response("{}"));
  let discovery: typeof globalThis.fetch | undefined;
  vi.mocked(createPodClient).mockImplementation(async ({ fetch }) => {
    discovery = fetch;
    await fetch(description);
    throw new Error("described");
  });
  const repository = createEventsRepository({
    fetch: transport,
    storageRoot: `${ROOT}alice/`,
    owner: OWNER,
  });
  await expect(repository.create(eventData())).rejects.toThrow("described");
  expect(transport.mock.calls.map(([url]) => url)).toEqual([description]);
  await expect(discovery?.(description)).rejects.toThrow(/escapes/);
});
it("preserves container HEAD failures and requires a publishing version", async () => {
  const { repository, storage } = harness();
  const head = storage.head.bind(storage);
  storage.head = async (url, opts) => {
    if (url === repository.base)
      throw new StorageError("forbidden", { url, method: "HEAD", status: 403 });
    return head(url, opts);
  };
  await expect(repository.create(eventData())).rejects.toMatchObject({ code: "forbidden" });
  storage.head = async () => {
    throw new Error("offline");
  };
  await expect(repository.create(eventData())).rejects.toThrow("offline");
  storage.head = async (url, opts) => ({
    ...(await head(url, opts)),
    etag: url.endsWith("index.ttl") ? null : (await head(url, opts)).etag,
  });
  const create = storage.create.bind(storage);
  storage.create = async (parent, body, opts) => {
    const created = await create(parent, body, opts);
    return opts?.name === "index.ttl" ? { ...created, etag: null } : created;
  };
  await expect(repository.create(eventData(), [], "missing-version")).rejects.toThrow(
    "version is required to publish",
  );
});
it("rechecks and reuses pre-existing protected containers", async () => {
  const { repository } = harness();
  await repository.create({ ...eventData(), publication: "draft" }, [], "one");
  const second = await repository.create({ ...eventData(), publication: "draft" }, [], "two");
  expect(second.publication).toBe("draft");
  expect(await repository.list()).toHaveLength(2);
});
it("refuses edits to another organiser or sharing changes and ignores unrelated invitees", async () => {
  const { repository, storage } = harness();
  const event = await repository.create(eventData(), [], "edit");
  await expect(
    repository.update({ ...event, organizer: "https://other.example/me" }, event),
  ).rejects.toThrow("organiser");
  await expect(repository.update(event, { ...event, guestListVisible: true })).rejects.toThrow(
    "Sharing",
  );
  await expect(repository.update(event, { ...event, publication: "draft" })).rejects.toThrow(
    "Sharing",
  );
  const container = new URL("invitees/", event.url).href;
  await storage.create(container, "notes", { name: "readme.txt", contentType: "text/plain" });
  await storage.create(container, "", { name: "invalid.ttl", contentType: "text/turtle" });
  await storage.create(
    container,
    await entities.Invitee.serialize(`${container}other.ttl`, {
      webId: OWNER,
      event: `${ROOT}other#it`,
      invitedAt: new Date(),
    }),
    { name: "other.ttl", contentType: "text/turtle" },
  );
  expect(await repository.invitees(event)).toEqual([]);
});
it("ignores typed reply subjects other than their document's generated #it subject", async () => {
  harness();
  const url = `${ROOT}events/e/rsvps/r.ttl`;
  const event = `${ROOT}events/e/index.ttl`;
  vi.mocked(readContainerMembers).mockResolvedValue([{ url, container: false }]);
  const body = await entities.Rsvp.serialize(url, {
    agent: OWNER,
    event: entities.Event.subject(event),
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  });
  const me = body.replace(`<${url}#it>`, `<${url}#me>`);
  expect(me).not.toBe(body);
  const read = (text: string) =>
    readReplies(
      async () => new Response(text, { headers: { "content-type": "text/turtle" } }),
      event,
    );
  const parse = vi.spyOn(entities.Rsvp, "parse");
  try {
    expect(await read(me)).toMatchObject({ invalid: 1, replies: [] });
    expect(parse).not.toHaveBeenCalled();
    expect(await read(body + me)).toMatchObject({ invalid: 0, replies: [{ url, agent: OWNER }] });
    // Only the generated #it subject is parsed (validateRsvp re-parses on its own fixture IRI).
    expect(
      parse.mock.calls.map(([subject]) => subject).filter((s) => !s.includes("validation.invalid")),
    ).toEqual([url]);
  } finally {
    parse.mockRestore();
  }
});
it("pages through the first listing's snapshot instead of re-listing a changing container", async () => {
  harness();
  const event = `${ROOT}events/e/index.ttl`;
  const container = `${ROOT}events/e/rsvps/`;
  const urls = Array.from({ length: 201 }, (_, i) => `${container}${i}.ttl`);
  vi.mocked(readContainerMembers).mockResolvedValue([
    { url: `${container}nested/`, container: true },
    { url: `${container}.acl`, container: false },
    ...urls.map((url) => ({ url, container: false })),
  ]);
  const fetch = vi.fn<typeof globalThis.fetch>(
    async (input) =>
      new Response(
        await entities.Rsvp.serialize(String(input), {
          event: entities.Event.subject(event),
          agent: OWNER,
          response: RSVP_RESPONSE.yes,
          additionalGuests: 0,
          repliedAt: new Date(),
        }),
        { headers: { "content-type": "text/turtle" } },
      ),
  );
  const first = await readReplies(fetch, event);
  expect(first).toMatchObject({ total: 201, nextOffset: 200, members: urls });
  // The live listing changes order and grows; the next page must not skip or repeat files.
  vi.mocked(readContainerMembers).mockClear();
  vi.mocked(readContainerMembers).mockResolvedValue(
    [`${container}new.ttl`, ...[...urls].reverse()].map((url) => ({ url, container: false })),
  );
  const second = await readReplies(fetch, event, {
    offset: first.nextOffset as number,
    members: first.members,
  });
  expect(readContainerMembers).not.toHaveBeenCalled();
  expect(second).toMatchObject({ total: 201, nextOffset: null, invalid: 0, members: urls });
  expect(second.replies.map((r) => r.url)).toEqual([urls[200]]);
  expect(fetch).toHaveBeenCalledTimes(201);
  // A snapshot is still filtered and scope-checked before any file is read.
  fetch.mockClear();
  const supplied = await readReplies(fetch, event, {
    members: [
      `${container}x/`,
      `${container}x.acr`,
      `${ROOT}events/other/1.ttl`,
      urls[0] as string,
    ],
  });
  expect(supplied).toMatchObject({ total: 2, invalid: 1, replies: [{ url: urls[0] }] });
  expect(fetch).toHaveBeenCalledTimes(1);
}, 30000);
