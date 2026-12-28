// AUTHORED-BY Claude Sonnet 5.5
// Security review C3/C4/C5/C14/C15/C18 on the memory pod, through the real pod-access code.
import { createAccessClient, type EffectivePolicy, readWac } from "@jeswr/pod-access";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createEventsRepository,
  EVENT_STATUS,
  entities,
  guestListAvailable,
  type Invitation,
  PublicationError,
  RepliesClosedError,
  UnshareError,
} from "../src/index.js";
import { eventData, harness, OWNER, ROOT } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/storage-client/solid", () => ({ createSolidBackend: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
vi.mock("@jeswr/pod-access/notify", () => ({
  createNotify: () => vi.fn().mockResolvedValue({ delivered: true }),
  roomInvitation: (url: string) => ({ type: "Offer", object: url }),
}));
beforeEach(() => vi.clearAllMocks());

const CLEO = "https://cleo.example/me";
const aclPolicy = async (storage: StorageClient, url: string) => {
  const acl = `${url}.acl`;
  return readWac((await storage.readRdf(acl)).dataset, url, acl, "css", true);
};
const publicGrants = (policy: EffectivePolicy) =>
  policy.grants.filter((g) => g.who.some((c) => c.some((s) => s.kind === "public")));
const publicModes = (policy: EffectivePolicy) => publicGrants(policy).flatMap((g) => [...g.modes]);
const stateOf = async (storage: StorageClient, url: string) =>
  entities.Event.parse(url, (await storage.readRdf(url)).dataset)?.publication;
const pending = { webId: CLEO, event: `${ROOT}pending#it`, invitedAt: new Date() };

it("never grants a link holder Read on raw RSVPs, even when a guest list is requested", async () => {
  const { repository, storage } = harness();
  const event = await repository.create({ ...eventData(), guestListVisible: true }, [], "list");
  // A link invitation has no guest list: it is stored hidden, and the UI says so.
  expect(event.guestListVisible).toBe(false);
  expect(guestListAvailable(event)).toBe(false);
  const replies = new URL("rsvps/", event.url).href;
  expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
  expect(publicModes(await aclPolicy(storage, event.url))).toEqual(["read"]);
});
it("serves a visible guest list only to named invitees", async () => {
  const { repository, storage } = harness();
  const event = await repository.create(
    { ...eventData(), visibility: "invitees", guestListVisible: true },
    [pending],
    "named",
  );
  expect(event.guestListVisible).toBe(true);
  const policy = await aclPolicy(storage, new URL("rsvps/", event.url).href);
  expect(publicGrants(policy)).toEqual([]);
  expect(
    policy.grants.some(
      (g) =>
        g.modes.has("read") &&
        g.who.some((c) => c.some((s) => s.kind === "agent" && s.webId === CLEO)),
    ),
  ).toBe(true);
});
it("repairs a public guest list granted by an earlier version when the organiser edits", async () => {
  const { repository, storage } = harness();
  const event = await repository.create(eventData(), [], "legacy");
  const replies = new URL("rsvps/", event.url).href;
  await createAccessClient({ storage }).share(
    replies,
    { agent: { public: true }, modes: ["read"] },
    { inherit: true },
  );
  expect(publicModes(await aclPolicy(storage, replies))).toContain("read");
  await repository.update(event, { ...event, name: "Edited" });
  expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
});

/** Fail the first ACL write for one document; `sticky` then fails every later ACL write too. */
function breakAccessAt(storage: StorageClient, marker: string, sticky = false) {
  const write = storage.write.bind(storage);
  let broken = false;
  storage.write = async (url, ...rest) => {
    if (url.endsWith(".acl") && (url.includes(marker) || broken)) {
      broken = sticky;
      throw new Error("access write failed");
    }
    return write(url, ...rest);
  };
  return () => {
    storage.write = write;
  };
}

it("commits the published state before any write that exposes the audience", async () => {
  const { repository, storage } = harness();
  const log: string[] = [];
  const create = storage.create.bind(storage);
  const write = storage.write.bind(storage);
  storage.write = async (url, body, opts) => {
    const result = await write(url, body, opts);
    if (url.endsWith("/events/ordered/index.ttl")) log.push(`state:${await stateOf(storage, url)}`);
    else if (url.endsWith(".acl") && String(body).includes("agentClass")) log.push("widen");
    return result;
  };
  storage.create = async (parent, body, opts) => {
    const result = await create(parent, body, opts);
    if (String(body).includes("agentClass")) log.push("widen");
    return result;
  };
  await repository.create(eventData(), [], "ordered");
  expect(log.indexOf("state:published")).toBeGreaterThanOrEqual(0);
  expect(log.indexOf("widen")).toBeGreaterThan(log.indexOf("state:published"));
  expect(log).not.toContain("state:draft");
});
it.each([
  ["link", "/events/fail/index.ttl", []],
  ["invitees", "/events/fail/index.ttl", [pending]],
  ["link", "/events/fail/rsvps/", []],
] as const)("revokes, confirms and fails closed when %s publishing fails after widening (%s)", async (visibility, marker, invitees) => {
  const { repository, storage } = harness();
  const heal = breakAccessAt(storage, marker);
  await expect(
    repository.create({ ...eventData(), visibility }, [...invitees], "fail"),
  ).rejects.toMatchObject({ name: "PublicationError", sharingWithdrawn: true });
  heal();
  const url = `${ROOT}events/fail/index.ttl`;
  // Nothing is left shared, and the app sees a private draft, not a published event.
  expect(await stateOf(storage, url)).toBe("draft");
  for (const target of [url, `${ROOT}events/fail/rsvps/`]) {
    const policy = await aclPolicy(storage, target);
    expect(publicGrants(policy)).toEqual([]);
    expect(
      policy.grants.some((g) =>
        g.who.some((c) => c.some((s) => s.kind === "agent" && s.webId === CLEO)),
      ),
    ).toBe(false);
  }
});
it("reports when it cannot confirm that sharing was withdrawn, and survives a failed draft restore", async () => {
  const { repository, storage } = harness();
  breakAccessAt(storage, "/events/stuck/index.ttl", true);
  const write = storage.write.bind(storage);
  storage.write = async (url, body, opts) => {
    if (url.endsWith("index.ttl") && String(body).includes("draft")) throw new Error("offline");
    return write(url, body, opts);
  };
  const error = await repository.create(eventData(), [], "stuck").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PublicationError);
  expect(error).toMatchObject({ sharingWithdrawn: false, draftRestored: false });
  expect((error as Error).message).toContain("some people may still be able to open it");
  expect((error as Error).message).toContain("stop sharing it");
  expect((error as Error).message).toContain("couldn't be set back to a private draft");
  expect((error as Error).message).not.toContain("it is a private draft");
});
it("asks to check sharing, without claiming a failed restore, when only the withdrawal is unconfirmed", async () => {
  const { repository, storage } = harness();
  breakAccessAt(storage, "/events/unsure/index.ttl", true);
  const error = await repository.create(eventData(), [], "unsure").catch((e: unknown) => e);
  expect(error).toMatchObject({ sharingWithdrawn: false, draftRestored: true });
  expect((error as Error).message).toContain("some people may still be able to open it");
  expect((error as Error).message).toContain("withdraw their access");
  expect((error as Error).message).not.toContain("set back");
});
it("tells the truth when sharing was withdrawn but the private draft could not be restored, and can share again", async () => {
  const { repository, storage } = harness();
  const heal = breakAccessAt(storage, "/events/limbo/index.ttl");
  const write = storage.write.bind(storage);
  let restoring = true;
  storage.write = async (url, body, opts) => {
    if (restoring && url.endsWith("limbo/index.ttl") && String(body).includes("draft"))
      throw new Error("offline");
    return write(url, body, opts);
  };
  const error = await repository.create(eventData(), [], "limbo").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PublicationError);
  expect(error).toMatchObject({ sharingWithdrawn: true, draftRestored: false });
  expect((error as Error).message).toContain("still marked published");
  expect((error as Error).message).not.toContain("it is a private draft");
  const url = `${ROOT}events/limbo/index.ttl`;
  // The stored state really is published, with nothing shared.
  expect(await stateOf(storage, url)).toBe("published");
  expect(publicGrants(await aclPolicy(storage, url))).toEqual([]);
  // Once the fault is gone, the organiser can share it again explicitly.
  heal();
  restoring = false;
  const [stored] = await repository.list();
  const shared = await repository.reshare(stored as Invitation);
  expect(shared.publication).toBe("published");
  expect(publicModes(await aclPolicy(storage, url))).toEqual(["read"]);
  expect(publicGrants(await aclPolicy(storage, `${ROOT}events/limbo/rsvps/`))).toHaveLength(1);
});
it("reshare is explicit, organiser-only and limited to published invitations", async () => {
  const { repository } = harness();
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "rs");
  await expect(repository.reshare(draft)).rejects.toThrow("Only a published invitation");
  const published = await repository.create(eventData(), [], "rs2");
  await expect(repository.reshare({ ...published, organizer: CLEO })).rejects.toBeInstanceOf(
    TypeError,
  );
  await expect(
    repository.reshare({ ...published, url: "https://other.example/e/index.ttl" }),
  ).rejects.toThrow("escapes pod origin");
});
const writesTo = (storage: StorageClient, suffix: string) => {
  const log: string[] = [];
  const write = storage.write.bind(storage);
  storage.write = async (url, ...rest) => {
    if (url.endsWith(suffix)) log.push(url);
    return write(url, ...rest);
  };
  return log;
};
it("reshare decides from the stored invitation: a stale 'published' snapshot of a draft is refused", async () => {
  const { repository, storage } = harness();
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "stale");
  const writes = writesTo(storage, "");
  await expect(repository.reshare({ ...draft, publication: "published" })).rejects.toThrow(
    "Only a published invitation",
  );
  expect(writes).toEqual([]);
  expect(await stateOf(storage, draft.url)).toBe("draft");
  expect(publicGrants(await aclPolicy(storage, draft.url))).toEqual([]);
});
it("reshare refuses a concurrently modified invitation and never overwrites it", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "race");
  const newer = { ...published, name: "Newer name" };
  await storage.write(published.url, await entities.Event.serialize(published.url, newer), {
    contentType: "text/turtle",
    ifMatch: published.etag as string,
  });
  await expect(repository.reshare({ ...published, etag: null })).rejects.toThrow(
    "A version is required",
  );
  const writes = writesTo(storage, "");
  await expect(repository.reshare(published)).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(writes).toEqual([]);
  expect((await repository.list())[0]?.name).toBe("Newer name");
});
// Int3 delta-3 P5/P6: only the first access write fails, so the revocation itself can succeed and
// is asserted on both resources, with the reshare wording rather than the publish one.
it("a failed reshare revokes access but leaves the stored document untouched", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "flaky");
  const [stored] = await repository.list();
  const replies = new URL("rsvps/", published.url).href;
  const writes = writesTo(storage, "/events/flaky/index.ttl");
  const write = storage.write.bind(storage);
  let failed = 0;
  let widened = false;
  storage.write = async (url, ...rest) => {
    if (url.endsWith(".acl")) {
      // Access really is widened (again) before the failure that must undo it.
      widened ||= publicGrants(await aclPolicy(storage, published.url)).length > 0;
      if (url.includes("/events/flaky/") && failed++ === 0) throw new Error("access write failed");
    }
    return write(url, ...rest);
  };
  const error = await repository.reshare(stored as Invitation).catch((e: unknown) => e);
  storage.write = write;
  expect(failed).toBeGreaterThan(0);
  expect(widened).toBe(true);
  expect(error).toBeInstanceOf(PublicationError);
  expect(error).toMatchObject({
    sharingWithdrawn: true,
    draftRestored: false,
    operation: "reshare",
  });
  expect((error as Error).message).toContain("Couldn't share the invitation again");
  expect((error as Error).message).toContain("Sharing was withdrawn");
  expect((error as Error).message).toContain("wasn't changed");
  expect((error as Error).message).not.toMatch(/publish|draft/);
  expect(writes).toEqual([]);
  expect(await stateOf(storage, published.url)).toBe("published");
  for (const target of [published.url, replies])
    expect(publicGrants(await aclPolicy(storage, target))).toEqual([]);
});
it("says so when a failed reshare cannot confirm that sharing was withdrawn", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "unsure-again");
  const [stored] = await repository.list();
  const writes = writesTo(storage, "/events/unsure-again/index.ttl");
  breakAccessAt(storage, "/events/unsure-again/", true);
  const error = await repository.reshare(stored as Invitation).catch((e: unknown) => e);
  expect(error).toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: false,
    draftRestored: false,
    operation: "reshare",
  });
  expect((error as Error).message).toContain("couldn't confirm that sharing was withdrawn");
  expect((error as Error).message).toContain("Try again, or stop sharing it");
  expect((error as Error).message).not.toMatch(/publish|draft/);
  expect(writes).toEqual([]);
  expect(await stateOf(storage, published.url)).toBe("published");
});
it("keeps the publish wording and operation for a failed publication", async () => {
  const { repository, storage } = harness();
  breakAccessAt(storage, "/events/pub/index.ttl");
  const error = await repository.create(eventData(), [], "pub").catch((e: unknown) => e);
  expect(error).toMatchObject({ operation: "publish", sharingWithdrawn: true });
  expect((error as Error).message).toContain("Couldn't publish the invitation");
  expect(new PublicationError(true, null).operation).toBe("publish");
});
// Int3 delta-3 P4: a browser may serve a plain GET from its HTTP cache.
it("reshare reads the stored invitation with cache: no-store, before and after widening", async () => {
  const { storage, fetch } = harness();
  const reads: (RequestCache | undefined)[] = [];
  let recording = false;
  const repository = createEventsRepository({
    fetch: async (input, init) => {
      if (recording && String(input).endsWith("/events/fresh/index.ttl")) reads.push(init?.cache);
      return fetch(input, init);
    },
    storageRoot: ROOT,
    owner: OWNER,
  });
  const published = await repository.create(eventData(), [], "fresh");
  recording = true;
  const shared = await repository.reshare(published);
  recording = false;
  expect(shared.etag).toBe(published.etag);
  expect(reads).toEqual(["no-store", "no-store"]);
  // Sharing an already shared invitation again may repeat its rule; the modes stay Read only.
  expect(new Set(publicModes(await aclPolicy(storage, published.url)))).toEqual(new Set(["read"]));
});
// Int3 delta-3 P7: a reshare that completes between update()'s first close and its write.
it("a cancelling update closes replies again after its write, so an overlapping reshare cannot leave Append open", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "overlap");
  const replies = new URL("rsvps/", published.url).href;
  expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
  const write = storage.write.bind(storage);
  let reshared: Invitation | undefined;
  let overlapping = false;
  storage.write = async (url, ...rest) => {
    if (url === published.url && !overlapping) {
      overlapping = true;
      // The first close has run: replies are closed, and the status is still `scheduled`.
      expect(publicModes(await aclPolicy(storage, replies))).toEqual([]);
      reshared = await repository.reshare(published);
      expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
    }
    return write(url, ...rest);
  };
  const cancelled = await repository.update(published, {
    ...published,
    eventStatus: EVENT_STATUS.cancelled,
  });
  storage.write = write;
  expect(reshared?.etag).toBe(published.etag);
  expect(cancelled.eventStatus).toBe(EVENT_STATUS.cancelled);
  expect(publicModes(await aclPolicy(storage, replies))).toEqual([]);
  // The invitation itself stays readable by link holders.
  expect(new Set(publicModes(await aclPolicy(storage, published.url)))).toEqual(new Set(["read"]));
});
// sst-9j7g: narrowing precedes the conditional write. A lost race leaves replies closed while the
// stored invitation is still scheduled; the error says so, and an explicit reshare reopens them.
it("reports replies closed by a cancelling edit that lost a race, and reshare reopens them", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "lost");
  const replies = new URL("rsvps/", published.url).href;
  const write = storage.write.bind(storage);
  const conflict = new StorageError("precondition-failed", {
    url: published.url,
    method: "PUT",
    status: 412,
  });
  storage.write = async (url, ...rest) => {
    if (url === published.url) throw conflict;
    return write(url, ...rest);
  };
  const failure = await repository
    .update(published, { ...published, eventStatus: EVENT_STATUS.cancelled })
    .catch((error: unknown) => error);
  storage.write = write;
  expect(failure).toBeInstanceOf(RepliesClosedError);
  expect((failure as Error).cause).toBe(conflict);
  expect((failure as Error).message).toContain("share it again");
  expect((failure as Error).message).toContain("changed elsewhere, so it wasn't updated");
  expect(publicModes(await aclPolicy(storage, replies))).toEqual([]);
  const [stored] = await repository.list();
  expect(stored?.eventStatus).toBe(EVENT_STATUS.scheduled);
  await repository.reshare(stored as Invitation);
  expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
});
it("passes through a failed write that narrowed nothing", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "plain");
  const write = storage.write.bind(storage);
  const failure = new Error("offline");
  storage.write = async (url, ...rest) => {
    if (url === published.url) throw failure;
    return write(url, ...rest);
  };
  await expect(repository.update(published, { ...published, name: "Renamed" })).rejects.toBe(
    failure,
  );
  storage.write = write;
});
it("does not touch reply access again when an edit keeps a published invitation scheduled", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "steady");
  const acl = writesTo(storage, ".acl");
  await repository.update(published, { ...published, name: "Renamed" });
  expect(acl).toEqual([]);
  expect(publicModes(await aclPolicy(storage, new URL("rsvps/", published.url).href))).toEqual([
    "append",
  ]);
});
it("reshare refuses an invitation whose stored organiser is someone else", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "foreign");
  await storage.write(
    published.url,
    await entities.Event.serialize(published.url, { ...published, organizer: CLEO }),
    { contentType: "text/turtle", ifMatch: published.etag as string },
  );
  const [stored] = await repository.list();
  await expect(
    repository.reshare({ ...(stored as Invitation), organizer: OWNER }),
  ).rejects.toBeInstanceOf(TypeError);
});
it("reshare fails closed, without overwriting, when the invitation changes while access is widened", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "moving");
  const [stored] = await repository.list();
  const write = storage.write.bind(storage);
  let changed = false;
  storage.write = async (url, ...rest) => {
    if (url.endsWith(".acl") && !changed) {
      changed = true;
      await write(
        published.url,
        await entities.Event.serialize(published.url, { ...published, name: "Edited meanwhile" }),
        { contentType: "text/turtle", ifMatch: (await storage.head(published.url)).etag as string },
      );
    }
    return write(url, ...rest);
  };
  await expect(repository.reshare(stored as Invitation)).rejects.toBeInstanceOf(PublicationError);
  storage.write = write;
  expect((await repository.list())[0]?.name).toBe("Edited meanwhile");
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
});
it("fails closed when publishing a saved draft fails after widening", async () => {
  const { repository, storage } = harness();
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "df");
  const heal = breakAccessAt(storage, "/events/df/index.ttl");
  await expect(
    repository.update(draft, { ...draft, publication: "published" }),
  ).rejects.toMatchObject({ name: "PublicationError", sharingWithdrawn: true });
  heal();
  expect(await stateOf(storage, draft.url)).toBe("draft");
  expect(publicGrants(await aclPolicy(storage, draft.url))).toEqual([]);
  expect(publicGrants(await aclPolicy(storage, new URL("rsvps/", draft.url).href))).toEqual([]);
});
it("keeps a newer edit when the post-publication read fails", async () => {
  const { storage, fetch } = harness();
  const url = `${ROOT}events/race/index.ttl`;
  const repository = createEventsRepository({
    storageRoot: ROOT,
    owner: OWNER,
    fetch: async (input, init) => {
      if (String(input) !== url || (init?.method ?? "GET") !== "GET") return fetch(input, init);
      await storage.write(
        url,
        await entities.Event.serialize(url, { ...eventData(), name: "Newer" }),
        {
          ifMatch: (await storage.head(url)).etag as string,
          contentType: "text/turtle",
        },
      );
      return new Response(null, { status: 500 });
    },
  });
  await expect(repository.create(eventData(), [], "race")).rejects.toMatchObject({
    name: "PublicationError",
    draftRestored: false,
    message: expect.stringContaining("Reload"),
  });
  expect(entities.Event.parse(url, (await storage.readRdf(url)).dataset)?.name).toBe("Newer");
});
it("fails closed when the post-publication read fails", async () => {
  const { storage, fetch } = harness();
  const flaky: typeof globalThis.fetch = async (input, init) =>
    String(input).endsWith("/fresh/index.ttl") && (init?.method ?? "GET") === "GET"
      ? new Response(null, { status: 500 })
      : fetch(input, init);
  const repository = createEventsRepository({
    fetch: flaky,
    storageRoot: ROOT,
    owner: eventData().organizer,
  });
  await expect(repository.create(eventData(), [], "fresh")).rejects.toBeInstanceOf(
    PublicationError,
  );
  expect(publicGrants(await aclPolicy(storage, `${ROOT}events/fresh/rsvps/`))).toEqual([]);
  expect(publicGrants(await aclPolicy(storage, `${ROOT}events/fresh/index.ttl`))).toEqual([]);
});

it("is not fatal when the WebID is outside the storage: the invitation is saved and usable", async () => {
  const actual =
    await vi.importActual<typeof import("@jeswr/pod-type-index")>("@jeswr/pod-type-index");
  const foreign = "https://id.example/me";
  const { repository, register } = harness(foreign);
  vi.mocked(createTypeIndex).mockImplementation(actual.createTypeIndex);
  const event = await repository.create({ ...eventData(), organizer: foreign }, [], "abroad");
  expect(event.registrationWarning).toMatch(/Type Index/);
  expect(register).not.toHaveBeenCalled();
  expect(event.publication).toBe("published");
  expect((await repository.list()).map((e) => e.url)).toEqual([event.url]);
  const edited = await repository.update(event, { ...event, name: "Edited" });
  expect(edited.name).toBe("Edited");
  await expect(repository.registerInTypeIndex(edited)).resolves.toMatch(/Type Index/);
});
it("surfaces a failed Type Index registration as a recoverable state, and retries it", async () => {
  const { repository, register } = harness();
  register.mockRejectedValueOnce(
    new StorageError("invalid-response", { url: ROOT, method: "PUT" }),
  );
  const event = await repository.create(eventData(), [], "unindexed");
  expect(event.registrationWarning).toMatch(/private Type Index/);
  expect(event.publication).toBe("published");
  expect(await repository.registerInTypeIndex(event)).toBeUndefined();
  expect(register).toHaveBeenLastCalledWith(
    entities.Event.typeIri,
    { instance: event.url },
    { index: "private" },
  );
  await expect(
    repository.registerInTypeIndex({ ...event, url: "https://other.example/e/index.ttl" }),
  ).rejects.toThrow("escapes pod origin");
  expect((await repository.create(eventData(), [], "indexed")).registrationWarning).toBeUndefined();
});

it("names each document by the location the server assigned", async () => {
  const { repository, storage } = harness();
  const create = storage.create.bind(storage);
  storage.create = async (parent, body, opts) =>
    create(
      parent,
      body,
      opts?.name?.endsWith(".ttl") ? { ...opts, name: `assigned-${opts.name}` } : opts,
    );
  const event = await repository.create(eventData(), [pending], "renamed");
  expect(event.url).toBe(`${ROOT}events/renamed/assigned-index.ttl`);
  expect(event.name).toBe("Supper");
  const guest = `${ROOT}events/renamed/invitees/assigned-guest-0.ttl`;
  expect(entities.Invitee.parse(guest, (await storage.readRdf(guest)).dataset)?.webId).toBe(CLEO);
  // The stored subject matches the assigned location, and the invitation is shared by that URL.
  expect(entities.Event.parse(event.url, (await storage.readRdf(event.url)).dataset)).toBeTruthy();
  expect((await repository.list()).map((entry) => entry.url)).toEqual([event.url]);
  await storage.create(new URL(".", event.url).href, "extra", {
    name: "other.ttl",
    contentType: "text/turtle",
  });
  expect(await repository.list()).toEqual([]);
});
it("ignores a vanished folder during assigned-name discovery", async () => {
  const { storage, repository } = harness();
  const event = await repository.create(eventData(), [], "vanished");
  const list = storage.listAll.bind(storage);
  storage.listAll = (url, opts) => {
    if (url === new URL(".", event.url).href)
      throw new StorageError("not-found", { url, method: "GET" });
    return list(url, opts);
  };
  await storage.delete(event.url, { ifMatch: event.etag as string });
  expect(await repository.list()).toEqual([]);
});
it("refuses a server-assigned location that is not a plain document in the folder", async () => {
  const { repository, storage } = harness();
  const create = storage.create.bind(storage);
  let n = 0;
  for (const bad of ["x.ttl#frag", "x.ttl?q=1", "sub/", "../escape.ttl"]) {
    storage.create = async (parent, body, opts) => {
      const result = await create(parent, body, opts);
      return opts?.name === "index.ttl" ? { ...result, url: new URL(bad, parent).href } : result;
    };
    await expect(repository.create(eventData(), [], `bad-${n++}`)).rejects.toThrow(
      /invalid document location|escapes pod path/,
    );
  }
});
it("needs a version to finish saving a document the server renamed", async () => {
  const { repository, storage } = harness();
  const create = storage.create.bind(storage);
  const head = storage.head.bind(storage);
  storage.create = async (parent, body, opts) => {
    if (opts?.name !== "index.ttl") return create(parent, body, opts);
    return { ...(await create(parent, body, { ...opts, name: "a-index.ttl" })), etag: null };
  };
  storage.head = async (url, opts) => {
    const result = await head(url, opts);
    return { ...result, etag: url.includes("a-index") ? null : result.etag };
  };
  await expect(repository.create(eventData(), [], "no-etag")).rejects.toThrow("finish saving");
});
it("rejects a pre-existing event folder that is not owner-only before writing anything", async () => {
  const { repository, storage } = harness();
  await repository.create({ ...eventData(), publication: "draft" }, [], "seed");
  await createAccessClient({ storage }).share(
    `${ROOT}events/`,
    { agent: { public: true }, modes: ["read"] },
    { inherit: true },
  );
  await expect(repository.create(eventData(), [], "later")).rejects.toThrow("owner-only");
  await expect(storage.head(`${ROOT}events/later/`)).rejects.toMatchObject({ code: "not-found" });
});
it("publishes when the create response has no ETag but a HEAD supplies one", async () => {
  const { repository, storage } = harness();
  const create = storage.create.bind(storage);
  storage.create = async (parent, body, opts) => {
    const result = await create(parent, body, opts);
    return opts?.name === "index.ttl" ? { ...result, etag: null } : result;
  };
  expect((await repository.create(eventData(), [], "head-etag")).publication).toBe("published");
});
it("keeps a private draft usable when its Type Index registration fails", async () => {
  const { repository, register } = harness();
  register.mockRejectedValueOnce(new Error("no index"));
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "d");
  expect(draft).toMatchObject({ publication: "draft", registrationWarning: expect.any(String) });
  expect((await repository.update(draft, { ...draft, name: "Renamed" })).name).toBe("Renamed");
});
it.each([
  "create",
  "update",
])("restores a failed %s publication using the matching GET version", async (operation) => {
  const { repository, storage } = harness();
  const url = `${ROOT}events/noversion/index.ttl`;
  const draft =
    operation === "update"
      ? await repository.create({ ...eventData(), publication: "draft" }, [], "noversion")
      : undefined;
  breakAccessAt(storage, "/events/noversion/index.ttl");
  const input = eventData();
  const write = storage.write.bind(storage);
  const conditions: string[] = [];
  let publishedTag: string | null = null;
  storage.write = async (target, body, options) => {
    if (target !== url) return write(target, body, options);
    conditions.push(options.ifMatch);
    const result = await write(target, body, options);
    if (conditions.length === 1) {
      publishedTag = result.etag;
      // The organiser continued editing while the publication was in flight.
      input.name = "Unsaved edit";
      input.startDate.setUTCFullYear(2040);
    }
    return { ...result, etagSource: "follow-up", etag: '"stale-head"' };
  };
  const publish = draft
    ? repository.update(draft, input)
    : repository.create(input, [], "noversion");
  await expect(publish).rejects.toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: true,
    draftRestored: true,
  });
  expect(publishedTag).toBeTruthy();
  expect(conditions[1]).toBe(publishedTag);
  expect(entities.Event.parse(url, (await storage.readRdf(url)).dataset)).toMatchObject({
    ...eventData(),
    publication: "draft",
  });
  expect(publicGrants(await aclPolicy(storage, url))).toEqual([]);
});
it.each([
  "edit",
  "extra RDF",
  "race",
  "offline",
  "empty",
  "weak",
  "missing",
])("preserves the publication after a failed restore check (%s)", async (failure) => {
  const { repository, storage } = harness();
  const url = `${ROOT}events/changed/index.ttl`;
  breakAccessAt(storage, "/events/changed/index.ttl");
  const write = storage.write.bind(storage);
  const read = storage.read.bind(storage);
  let writes = 0;
  let checked = false;
  const newer = await entities.Event.serialize(url, { ...eventData(), name: "Newer" });
  storage.write = async (target, body, options) => {
    if (target !== url) return write(target, body, options);
    writes++;
    if (writes === 2 && failure === "race") await write(url, newer, options);
    let result = await write(url, body, options);
    if (writes === 1 && (failure === "edit" || failure === "extra RDF")) {
      let changed = newer;
      if (failure === "extra RDF") {
        const graph = entities.Event.build(url, eventData());
        graph.addQuads([...entities.Event.build(`${url}.other`, eventData())]);
        changed = await entities.Event.storeToTurtle(graph);
      }
      result = await write(url, changed, { ...options, ifMatch: result.etag as string });
    }
    return { ...result, etagSource: "follow-up" };
  };
  storage.read = async (target, options) => {
    const result = await read(target, options);
    if (target !== url || !writes) return result;
    checked = true;
    if (failure === "offline") throw new Error("offline");
    if (failure === "empty") return { ...result, body: null };
    if (failure === "weak") return { ...result, etag: 'W/"weak"' };
    if (failure === "missing") return { ...result, etag: null };
    return result;
  };
  await expect(repository.create(eventData(), [], "changed")).rejects.toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: true,
    draftRestored: false,
  });
  expect(checked).toBe(true);
  expect(writes).toBe(failure === "race" ? 2 : 1);
  storage.read = read;
  const { dataset } = await storage.readRdf(url);
  expect(entities.Event.parse(url, dataset)).toMatchObject({
    name: failure === "edit" || failure === "race" ? "Newer" : "Supper",
    publication: "published",
  });
  if (failure === "extra RDF") expect(entities.Event.parse(`${url}.other`, dataset)).toBeDefined();
});

// sst-4dzw: an organiser can stop sharing a published invitation after creation.
it("stops sharing: withdraws the audience, records a private draft, and can publish again", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "unshare");
  const replies = new URL("rsvps/", published.url).href;
  expect(publicGrants(await aclPolicy(storage, published.url))).not.toEqual([]);
  const draft = await repository.unshare(published);
  expect(draft.publication).toBe("draft");
  expect(await stateOf(storage, published.url)).toBe("draft");
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
  expect(publicModes(await aclPolicy(storage, replies))).toEqual([]);
  const again = await repository.update(draft, { ...draft, publication: "published" });
  expect(again.publication).toBe("published");
  expect(publicModes(await aclPolicy(storage, replies))).toEqual(["append"]);
});
it("stops sharing only from the stored, published, organiser's invitation", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "guard");
  const writes = writesTo(storage, "");
  await expect(repository.unshare({ ...published, organizer: CLEO })).rejects.toThrow(
    "Only the organiser",
  );
  await expect(repository.unshare({ ...published, etag: null })).rejects.toThrow(
    "A version is required",
  );
  await expect(repository.unshare({ ...published, etag: '"stale"' })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(writes).toEqual([]);
  const draft = await repository.create({ ...eventData(), publication: "draft" }, [], "private");
  // A draft that nobody else can open is left as it is.
  expect(await repository.isShared(draft)).toBe(false);
  writes.length = 0;
  expect(await repository.unshare(draft)).toEqual(draft);
  expect(writes).toEqual([]);
});
it("refuses to unshare an invitation whose stored organiser is someone else", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "owned");
  const other = `${ROOT}someone#me`;
  const written = await storage.write(
    published.url,
    await entities.Event.serialize(published.url, { ...published, organizer: other }),
    { contentType: "text/turtle", ifMatch: published.etag as string },
  );
  await expect(repository.unshare({ ...published, etag: written.etag })).rejects.toThrow(
    "Only the organiser",
  );
});
it("reports an unconfirmed withdrawal without writing the invitation", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "stuck");
  const writes = writesTo(storage, "/events/stuck/index.ttl");
  const restore = breakAccessAt(storage, "stuck", true);
  const failure = await repository.unshare(published).catch((error: unknown) => error);
  restore();
  expect(failure).toBeInstanceOf(UnshareError);
  expect((failure as UnshareError).sharingWithdrawn).toBe(false);
  expect(writes).toEqual([]);
  expect(await stateOf(storage, published.url)).toBe("published");
});
it("says sharing was withdrawn when the draft state cannot be written, and Share again repairs it", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "racy");
  const write = storage.write.bind(storage);
  storage.write = async (url, ...rest) => {
    if (url === published.url)
      throw new StorageError("precondition-failed", { url, method: "PUT", status: 412 });
    return write(url, ...rest);
  };
  const failure = await repository.unshare(published).catch((error: unknown) => error);
  storage.write = write;
  expect(failure).toBeInstanceOf(UnshareError);
  expect((failure as UnshareError).sharingWithdrawn).toBe(true);
  expect((failure as UnshareError).drafted).toBe(false);
  expect((failure as Error).message).toContain(
    "Sharing was withdrawn from the invitation's audience",
  );
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
  const [stored] = await repository.list();
  expect(stored?.publication).toBe("published");
  await repository.reshare(stored as Invitation);
  expect(publicGrants(await aclPolicy(storage, published.url))).not.toEqual([]);
});

// AUTHORED-BY Claude Opus 5.5
// PR #895 review L5: replies are reported as closed only when this edit closed them, and only a
// 412 proves that the edit was not saved.
it("hedges a RepliesClosedError unless the failed write was a 412", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "hedged");
  const write = storage.write.bind(storage);
  const lost = new Error("connection reset");
  storage.write = async (url, ...rest) => {
    if (url === published.url) throw lost;
    return write(url, ...rest);
  };
  const failure = await repository
    .update(published, { ...published, eventStatus: EVENT_STATUS.cancelled })
    .catch((error: unknown) => error);
  storage.write = write;
  expect(failure).toBeInstanceOf(RepliesClosedError);
  expect((failure as Error).cause).toBe(lost);
  expect((failure as Error).message).toContain("may not have been updated");
});
it("passes through a failed edit of an invitation that was already cancelled", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "already");
  const cancelled = await repository.update(published, {
    ...published,
    eventStatus: EVENT_STATUS.cancelled,
  });
  const write = storage.write.bind(storage);
  const conflict = new StorageError("precondition-failed", {
    url: published.url,
    method: "PUT",
    status: 412,
  });
  storage.write = async (url, ...rest) => {
    if (url === published.url) throw conflict;
    return write(url, ...rest);
  };
  await expect(repository.update(cancelled, { ...cancelled, name: "Renamed" })).rejects.toBe(
    conflict,
  );
  storage.write = write;
});
// Stopping sharing withdraws whatever it can even when the check before it refuses, and says
// that sharing stopped only when that is then proved.
it("still withdraws access when the check before it refuses, but never calls it closed unproved", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "prechecked");
  const replies = new URL("rsvps/", published.url).href;
  const head = storage.head.bind(storage);
  // What the server says about the reply folder stays contradictory throughout.
  storage.head = async (url, ...rest) => {
    const result = await head(url, ...rest);
    if (url !== replies) return result;
    const links = new Map(result.links);
    links.set("http://www.w3.org/ns/solid/acp#accesscontrol", [
      { target: `${replies}.other`, params: {} },
    ]);
    return { ...result, links };
  };
  const failure = await repository.unshare(published).catch((error: unknown) => error);
  storage.head = head;
  expect(failure).toBeInstanceOf(UnshareError);
  expect(failure).toMatchObject({ sharingWithdrawn: false, drafted: false });
  expect((failure as Error).message).toContain("some people may still be able to open it");
  expect(await stateOf(storage, published.url)).toBe("published");
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
});
it.each([
  true,
  false,
])("after a refused check, stops sharing only if everything is then private (%s)", async (proved) => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "passing");
  const head = storage.head.bind(storage);
  let refused = false;
  storage.head = async (url, ...rest) => {
    const result = await head(url, ...rest);
    if (url === published.url && !refused) {
      refused = true;
      throw new Error("policy unreadable");
    }
    // Without what the server says it enforces, the rules alone prove nothing.
    return proved ? result : { ...result, allow: null };
  };
  const outcome = await repository.unshare(published).catch((error: unknown) => error);
  storage.head = head;
  expect(refused).toBe(true);
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
  expect(await stateOf(storage, published.url)).toBe(proved ? "draft" : "published");
  if (proved) expect(outcome).toMatchObject({ publication: "draft" });
  else expect(outcome).toMatchObject({ name: "UnshareError", sharingWithdrawn: false });
});
it("reports an unreadable policy as an unconfirmed withdrawal, writing nothing", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "unreadable");
  const writes = writesTo(storage, "");
  const head = storage.head.bind(storage);
  storage.head = async (url, ...rest) => {
    if (url.includes("/events/unreadable/")) throw new Error("policy unreadable");
    return head(url, ...rest);
  };
  const failure = await repository.unshare(published).catch((error: unknown) => error);
  storage.head = head;
  expect(failure).toMatchObject({ name: "UnshareError", sharingWithdrawn: false, drafted: false });
  expect((failure as Error).cause).toBeInstanceOf(Error);
  expect(writes).toEqual([]);
  expect(await stateOf(storage, published.url)).toBe("published");
});
// PR #895 review L3: a reshare that re-granted access before the draft write landed is withdrawn
// again once the draft is committed.
it("withdraws access again after the draft write, undoing a concurrent reshare", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "concurrent");
  const write = storage.write.bind(storage);
  let reshared = false;
  storage.write = async (url, ...rest) => {
    if (url === published.url && !reshared) {
      reshared = true;
      // Another tab read the published state before this write, and widens now.
      await repository.reshare(published);
      expect(publicGrants(await aclPolicy(storage, published.url))).not.toEqual([]);
    }
    return write(url, ...rest);
  };
  const draft = await repository.unshare(published);
  storage.write = write;
  expect(reshared).toBe(true);
  expect(draft.publication).toBe("draft");
  expect(publicGrants(await aclPolicy(storage, published.url))).toEqual([]);
});
it("says the invitation is a draft when the second withdrawal cannot be confirmed", async () => {
  const { repository, storage } = harness();
  const published = await repository.create(eventData(), [], "second");
  const write = storage.write.bind(storage);
  const head = storage.head.bind(storage);
  let drafted = false;
  storage.write = async (url, ...rest) => {
    const result = await write(url, ...rest);
    if (url === published.url) drafted = true;
    return result;
  };
  storage.head = async (url, ...rest) => {
    if (drafted && url.includes("/events/second/")) throw new Error("policy unreadable");
    return head(url, ...rest);
  };
  const failure = await repository.unshare(published).catch((error: unknown) => error);
  storage.write = write;
  storage.head = head;
  expect(failure).toBeInstanceOf(UnshareError);
  expect((failure as UnshareError).sharingWithdrawn).toBe(false);
  expect((failure as UnshareError).drafted).toBe(true);
  expect((failure as Error).message).toContain("marked as a private draft");
  expect(await stateOf(storage, published.url)).toBe("draft");
});
