// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  ACP,
  type AcpDialect,
  checkOwnerOnly,
  createAccessClient,
  detectAccessControl,
  ownerPolicy,
  writeAcp,
  writeWac,
} from "@jeswr/pod-access";
import { readAccessModes } from "@jeswr/pod-access/roles";
import { createPodClient } from "@jeswr/storage-client";
import { beforeEach, expect, it, vi } from "vitest";
import { createEventsRepository, EVENT_STATUS, type EventData, entities } from "../src/index.js";
import { eventData, harness, OWNER, ROOT } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

function required<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("Missing test fixture value");
  return value;
}

const CLEO = "https://cleo.example/me";
const TAVI = "https://tavi.example/me";
const base = `${ROOT}events/`;
const location = `${base}supper/`;
const replies = `${location}rsvps/`;
const document = `${location}index.ttl`;
const guests = [CLEO, TAVI, OWNER].map((webId) => ({
  webId,
  event: `${ROOT}pending#it`,
  invitedAt: new Date(),
}));
const named = () => ({ ...eventData(), visibility: "invitees" as const, guestListVisible: true });
async function acpPod(rel = "acl", dialect: AcpDialect = "css") {
  const { storage, fetch, register } = harness(OWNER, "acp", rel);
  const policy = ownerPolicy(OWNER, true);
  policy.grants.push({
    ...required(policy.grants[0]),
    modes: new Set(["read"]),
    appliesTo: "resource",
    who: [[{ kind: "public" }]],
  });
  await storage.create(ROOT, await writeAcp(policy, ROOT, `${ROOT}.acr`, dialect), {
    name: ".acr",
    contentType: "text/turtle",
  });
  const access = createAccessClient({ storage, acpDialect: dialect });
  const modes = (url: string) =>
    readAccessModes(url, { fetch, root: ROOT, model: "acp", implementation: dialect });
  const open = (acpDialect?: AcpDialect) =>
    createEventsRepository({ storageRoot: ROOT, fetch, owner: OWNER, acpDialect });
  const repo = open(dialect);
  const writes = [
    vi.spyOn(storage, "create"),
    vi.spyOn(storage, "write"),
    vi.spyOn(storage, "writeRdf"),
    vi.spyOn(storage, "delete"),
    register,
  ];
  const noWrites = () => {
    for (const spy of writes) expect(spy).not.toHaveBeenCalled();
  };
  return { storage, access, repo, open, modes, noWrites, fetch, register };
}
const ownerModes = {
  agent: { type: "webid", id: OWNER },
  modes: ["append", "control", "read", "write"],
};
const namedModes = (...modes: string[]) =>
  [CLEO, TAVI].map((id) => ({ agent: { type: "webid", id }, modes }));
const onlyOwner = async (pod: Awaited<ReturnType<typeof acpPod>>, url: string) =>
  expect(
    await checkOwnerOnly({ storage: pod.storage, url, ownerWebId: OWNER, acpDialect: "css" }),
  ).toEqual({ private: true });

it("uses the host's ACP client without rediscovery and refuses a later model change", async () => {
  const pod = await acpPod();
  const repo = createEventsRepository({
    storageRoot: ROOT,
    storage: pod.storage,
    fetch: pod.fetch,
    owner: OWNER,
    acpDialect: "css",
  });
  const event = await repo.create(named(), guests, "supper");
  expect((await pod.modes(document)).resource).toEqual([ownerModes, ...namedModes("read")]);
  expect((await repo.invitees(event)).map((guest) => guest.webId)).toEqual([CLEO, TAVI, OWNER]);
  expect(createPodClient).not.toHaveBeenCalled();

  vi.clearAllMocks();
  pod.storage.features.accessControl.detail.model = "wac";
  await expect(repo.invitees(event)).rejects.toThrow("access model changed");
  pod.noWrites();
});

it("refuses an injected client for a different storage root", async () => {
  const { storage, fetch } = harness();
  expect(() =>
    createEventsRepository({ storageRoot: `${ROOT}other/`, storage, fetch, owner: OWNER }),
  ).toThrow("storage root");
  expect(createPodClient).not.toHaveBeenCalled();
});

it("does not infer ACP from a dialect when the supplied client reports an unknown model", async () => {
  const { storage, fetch, noWrites } = await acpPod();
  storage.features.accessControl = {
    state: "unknown",
    detail: { model: "none" },
    evidence: "fixture",
  };
  const repo = createEventsRepository({
    storageRoot: ROOT,
    storage,
    fetch,
    owner: OWNER,
    acpDialect: "css",
  });
  await expect(repo.create(named(), guests, "supper")).rejects.toThrow("requires WAC or ACP");
  expect(createPodClient).not.toHaveBeenCalled();
  noWrites();
});

it("keeps the demo header check even when a client is supplied", async () => {
  const { storage, fetch } = harness();
  const repo = createEventsRepository({
    storageRoot: ROOT,
    storage,
    fetch,
    owner: OWNER,
    demo: true,
  });
  await expect(repo.create(eventData())).rejects.toThrow("demo adapter");
  expect(createPodClient).not.toHaveBeenCalled();
});

it("scopes the invitees folder before asking an ACP client about its policy", async () => {
  const pod = await acpPod();
  const head = vi.spyOn(pod.storage, "head");
  await expect(
    pod.repo.invitees({ ...named(), url: `${ROOT}private/index.ttl`, etag: null }),
  ).rejects.toMatchObject({ name: "PodScopeError" });
  expect(head).not.toHaveBeenCalled();
  pod.noWrites();
});

it("rechecks each ACP invitee before reading it even when the folder stays private", async () => {
  const pod = await acpPod();
  const event = await pod.repo.create(named(), guests, "supper");
  const folder = `${location}invitees/`;
  const file = `${folder}guest-1.ttl`;
  const reader = pod.open("css");
  expect((await reader.invitees(event))[1]?.webId).toBe(TAVI);
  await pod.access.share(file, { agent: CLEO, modes: ["read"] }, {});
  await onlyOwner(pod, folder);
  vi.clearAllMocks();
  const read = vi.spyOn(pod.storage, "read");
  await expect(reader.invitees(event)).rejects.toThrow("owner-only");
  const urls = read.mock.calls.map(([url]) => url);
  expect(urls).toContain(`${folder}guest-0.ttl`);
  expect(urls).not.toContain(file);
  pod.noWrites();
});

it.each([
  "acl",
  `${ACP}accessControl`,
])("publishes and reshares an invitation with exact CSS ACP scopes through %s", async (rel) => {
  const pod = await acpPod(rel);
  const created = await pod.repo.create(named(), guests, "supper");
  expect(created.url).toBe(document);
  for (const phase of ["created", "reshared"]) {
    const invitation = phase === "created" ? created : await pod.repo.reshare(created);
    expect(invitation.etag).toBe(created.etag);
    expect(await pod.modes(document)).toMatchObject({
      resource: [ownerModes, ...namedModes("read")],
      members: [],
    });
    expect(await pod.modes(replies)).toMatchObject({
      resource: [ownerModes, ...namedModes("append", "read")],
      members: [ownerModes, ...namedModes("read")],
    });
    expect(await pod.modes(`${location}invitees/`)).toMatchObject({
      resource: [ownerModes],
      members: [ownerModes],
    });
    expect(await pod.modes(`${location}invitees/guest-0.ttl`)).toMatchObject({
      resource: [ownerModes],
    });
  }
});
it.each([
  "cancelled",
  "postponed",
] as const)("revokes only Append when %s and keeps replies closed on reshare", async (status) => {
  const pod = await acpPod();
  const draft = await pod.repo.create({ ...named(), publication: "draft" }, guests, "supper");
  for (const url of [document, replies, `${location}invitees/guest-1.ttl`])
    await onlyOwner(pod, url);
  const published = await pod.repo.update(draft, { ...draft, publication: "published" });
  expect((await pod.modes(replies)).resource).toEqual([
    ownerModes,
    ...namedModes("append", "read"),
  ]);
  const closed = await pod.repo.update(published, {
    ...published,
    eventStatus: EVENT_STATUS[status],
  });
  for (const url of [document, replies]) {
    const grants = await pod.access.grants(url);
    expect(grants.find((grant) => grant.agent === OWNER)?.modes).toContain("control");
    expect(
      grants.filter((grant) => grant.agent !== OWNER).map(({ agent, modes }) => ({ agent, modes })),
    ).toEqual([CLEO, TAVI].map((agent) => ({ agent, modes: ["read"] })));
  }
  expect((await pod.repo.reshare(closed)).eventStatus).toBe(closed.eventStatus);
  expect(
    (await pod.access.grants(replies))
      .filter((g) => g.agent !== OWNER)
      .every((g) => g.modes.join() === "read"),
  ).toBe(true);
});
it.each([
  "link",
  "invitees",
] as const)("keeps raw replies private for a hidden %s list", async (visibility) => {
  const pod = await acpPod();
  const event = await pod.repo.create(
    { ...eventData(), visibility, guestListVisible: visibility === "link" },
    guests,
    "supper",
  );
  expect(event.guestListVisible).toBe(false);
  const audience = (mode: string) =>
    visibility === "link" ? [{ agent: { type: "public" }, modes: [mode] }] : namedModes(mode);
  expect((await pod.modes(document)).resource).toEqual([ownerModes, ...audience("read")]);
  expect(await pod.modes(replies)).toMatchObject({
    resource: [ownerModes, ...audience("append")],
    members: [ownerModes],
  });
  if (visibility === "link") {
    expect((await pod.repo.reshare(event)).etag).toBe(event.etag);
    await pod.access.share(
      replies,
      { agent: { public: true }, modes: ["read"] },
      { inherit: true },
    );
    await pod.repo.update(event, { ...event, name: "Edited" });
    expect((await pod.access.grants(replies)).filter((g) => g.agent !== OWNER)).toEqual(
      Array(2).fill(expect.objectContaining({ agent: { public: true }, modes: ["append"] })),
    );
  }
});
it("takes an ACP pod for a Community Solid Server when the host names no dialect", async () => {
  const pod = await acpPod();
  const created = await pod.open(undefined).create(named(), guests, "supper");
  expect(created.url).toContain(location);
  expect((await pod.modes(document)).resource).toEqual(expect.arrayContaining(namedModes("read")));
});
it.each([
  "invalid",
  "unknown",
  "ess",
  "lws",
  "mixed",
  "wrong dialect",
  "inherited",
])("refuses %s before creation and before edits or grants", async (variant) => {
  const pod = await acpPod();
  const existing = await pod.repo.create(named(), guests, "supper");
  vi.clearAllMocks();
  const { storage } = pod;
  if (variant === "unknown") storage.features.accessControl.state = "unknown";
  if (variant === "lws") Object.defineProperty(storage, "protocol", { value: "lws" });
  if (variant === "mixed" || variant === "wrong dialect" || variant === "inherited") {
    const url = `${ROOT}.acr`;
    const policy = ownerPolicy(variant === "inherited" ? CLEO : OWNER, true);
    const body =
      variant === "mixed"
        ? (await writeWac(policy, ROOT, url)) + (await writeAcp(policy, ROOT, url))
        : await writeAcp(policy, ROOT, url, variant === "wrong dialect" ? "ess" : "css");
    await storage.write(url, body, {
      contentType: "text/turtle",
      ifMatch: required((await storage.head(url)).etag),
    });
    vi.clearAllMocks();
  }
  const repo = pod.open(
    variant === "invalid" ? ("other" as AcpDialect) : variant === "ess" ? "ess" : "css",
  );
  await expect(repo.create(named(), guests, "another")).rejects.toThrow();
  await expect(repo.update(existing, existing)).rejects.toThrow();
  await expect(repo.reshare(existing)).rejects.toThrow();
  await expect(repo.registerInTypeIndex(existing)).rejects.toThrow();
  pod.noWrites();
});
it.each([
  "mixed event",
  "mixed replies",
  "shared ancestor",
  "missing control",
  "inherited append",
])("refuses to reshare with %s without compensating writes", async (problem) => {
  const pod = await acpPod();
  const created = await pod.repo.create(named(), guests, "supper");
  const { storage, access } = pod;
  if (problem === "shared ancestor")
    await access.share(location, { agent: { public: true }, modes: ["read"] }, { inherit: true });
  else if (problem === "inherited append")
    await access.share(replies, { agent: CLEO, modes: ["append"] }, { inherit: true });
  else {
    const target = problem === "mixed replies" ? replies : document;
    const url = `${target}.acr`;
    const policy = ownerPolicy(OWNER);
    if (problem === "missing control") required(policy.grants[0]).modes.delete("control");
    const body =
      (await writeAcp(policy, target, url)) +
      (problem === "missing control" ? "" : await writeWac(policy, target, url));
    await storage.write(url, body, {
      contentType: "text/turtle",
      ifMatch: required((await storage.head(url)).etag),
    });
  }
  vi.clearAllMocks();
  await expect(pod.repo.reshare(created)).rejects.toThrow();
  pod.noWrites();
});
it.each([
  "create",
  "reshare",
  "unconfirmed",
])("compensates a partial CSS ACP %s failure and reports the actual outcome", async (operation) => {
  const pod = await acpPod();
  const { storage, repo, access } = pod;
  const existing =
    operation === "reshare" ? await repo.create(named(), guests, "supper") : undefined;
  const write = storage.write.bind(storage);
  let failed = false;
  let opened = false;
  storage.write = async (url, ...args) => {
    if (url === `${document}.acr` && !failed) {
      opened = (await access.grants(replies)).some(
        (g) => g.agent === CLEO && g.modes.includes("append"),
      );
      failed = true;
      throw new Error("Cannot write invitation policy");
    }
    if (failed && operation === "unconfirmed" && url === `${replies}.acr`)
      throw new Error("Cannot revoke");
    return write(url, ...args);
  };
  await expect(
    existing ? repo.reshare(existing) : repo.create(named(), guests, "supper"),
  ).rejects.toMatchObject({
    name: "PublicationError",
    operation: existing ? "reshare" : "publish",
    sharingWithdrawn: operation !== "unconfirmed",
    draftRestored: !existing,
  });
  expect(opened).toBe(true);
  const [stored] = await repo.list();
  expect(stored?.publication).toBe(existing ? "published" : "draft");
  if (existing) expect(stored?.etag).toBe(existing.etag);
  const remaining = await access.grants(replies);
  expect(remaining.find((g) => g.agent === OWNER)?.modes).toContain("control");
  expect(remaining.some((g) => g.agent !== OWNER)).toBe(operation === "unconfirmed");
  expect((await access.grants(document)).map((g) => g.agent)).toEqual([OWNER]);
  storage.write = write;
  if (operation === "create") {
    const draft = required(stored);
    await repo.update(draft, { ...draft, publication: "published" });
    expect((await access.grants(document)).some((g) => g.agent === CLEO)).toBe(true);
  }
});
it.each([
  document,
  replies,
])("withdraws sharing if the server silently drops grants on %s", async (target) => {
  const { repo, storage, access } = await acpPod();
  const write = storage.writeRdf;
  storage.writeRdf = async (url, ...args) => {
    if (url === `${target}.acr`)
      return { created: false, url, etag: '"fake"', etagSource: "response" };
    return write(url, ...args);
  };
  await expect(repo.create(named(), guests, "supper")).rejects.toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: true,
    draftRestored: true,
  });
  for (const url of [document, replies])
    expect((await access.grants(url)).map((g) => g.agent)).toEqual([OWNER]);
});
it("uses a server-assigned identifier for the private draft, invites and grants", async () => {
  const pod = await acpPod();
  const create = pod.storage.create.bind(pod.storage);
  pod.storage.create = async (parent, body, options) => {
    if (!options?.name?.endsWith(".ttl")) return create(parent, body, options);
    expect(body).toBe("");
    return create(parent, body, { ...options, name: `assigned-${options.name}` });
  };
  const event = await pod.repo.create(named(), guests, "supper");
  expect(event.url).toBe(`${location}assigned-index.ttl`);
  expect((await pod.repo.invitees(event))[0]?.event).toBe(entities.Event.subject(event.url));
  expect((await pod.modes(event.url)).resource).toEqual([ownerModes, ...namedModes("read")]);
});

it("does not trust a concurrently changed caller audience", async () => {
  const pod = await acpPod();
  const data: EventData = named();
  const invited = guests.map((g) => ({ ...g }));
  const saved = pod.repo.create(data, invited, "supper");
  data.visibility = "link";
  required(invited[0]).webId = "https://other.example/";
  expect((await saved).visibility).toBe("invitees");
  expect((await pod.modes(document)).resource).toEqual([ownerModes, ...namedModes("read")]);
});

it.each(["owner", "public"])("honours %s member scope at the storage root", async (who) => {
  const pod = await acpPod();
  const policy = ownerPolicy(OWNER, true);
  if (who === "public")
    policy.grants.push({
      ...required(policy.grants[0]),
      who: [[{ kind: "public" }]],
      modes: new Set(["read"]),
      appliesTo: "members",
    });
  const acr = `${ROOT}.acr`;
  await pod.storage.write(acr, await writeAcp(policy, ROOT, acr), {
    ifMatch: required((await pod.storage.head(acr)).etag),
    contentType: "text/turtle",
  });
  vi.clearAllMocks();
  if (who === "public") {
    await expect(pod.repo.create(named(), guests, "supper")).rejects.toThrow("ACP rules");
    pod.noWrites();
  } else expect((await pod.repo.create(named(), guests, "supper")).url).toBe(document);
});

it.each([
  "mixed",
  "acp",
])("refuses %s policy evidence with WAC discovery before folder creation", async (variant) => {
  const { storage, repository } = harness();
  const endpoint = `${ROOT}.acl`;
  const policy = ownerPolicy(OWNER, true);
  await storage.create(
    ROOT,
    (await writeAcp(policy, ROOT, endpoint)) +
      (variant === "mixed" ? await writeWac(policy, ROOT, endpoint) : ""),
    { name: ".acl", contentType: "text/turtle" },
  );
  const create = vi.spyOn(storage, "create");
  await expect(repository.create(named(), guests, "supper")).rejects.toThrow("contradicts WAC");
  expect(create).not.toHaveBeenCalled();
});
it("refuses conflicting root access links before creating a WAC folder", async () => {
  const { storage, repository } = harness();
  const head = storage.head;
  storage.head = async (...args) => {
    const result = await head(...args);
    const links = new Map(result.links);
    links.set(`${ACP}accessControl`.toLowerCase(), [{ target: `${ROOT}.acr`, params: {} }]);
    return { ...result, links };
  };
  const create = vi.spyOn(storage, "create");
  await expect(repository.create(eventData(), [], "supper")).rejects.toThrow("contradicts WAC");
  expect(create).not.toHaveBeenCalled();
});
it.each([
  ROOT,
  document,
  replies,
])("requires positive WAC evidence for %s with a configured ACP dialect", async (target) => {
  const { storage, fetch, register } = harness();
  await storage.create(ROOT, await writeWac(ownerPolicy(OWNER, true), ROOT, `${ROOT}.acl`), {
    name: ".acl",
    contentType: "text/turtle",
  });
  const repo = createEventsRepository({
    storageRoot: ROOT,
    fetch,
    owner: OWNER,
    acpDialect: "css",
  });
  const created = await repo.create(eventData(), [], "supper");
  const head = storage.head;
  storage.head = async (...args) => {
    const result = await head(...args);
    return args[0] === target ? { ...result, allow: null } : result;
  };
  expect(await detectAccessControl({ storage, url: target })).toEqual({
    model: "undecided",
    reason: "no-wac-evidence",
  });
  vi.clearAllMocks();
  const create = vi.spyOn(storage, "create");
  const write = vi.spyOn(storage, "write");
  const writeRdf = vi.spyOn(storage, "writeRdf");
  if (target === ROOT) {
    await expect(repo.create(named(), guests, "another")).rejects.toThrow("WAC");
    await expect(repo.registerInTypeIndex(created)).rejects.toThrow("WAC");
  } else {
    await expect(repo.reshare(created)).rejects.toThrow("matching access models");
    await expect(repo.update(created, { ...created, name: "Edit" })).rejects.toThrow(
      "matching access models",
    );
  }
  expect(create).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(writeRdf).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});
it("supports anonymous HEAD on a WAC link without a dialect, and refuses mixed or ACP policies", async () => {
  const { storage, repository: repo } = harness();
  const created = await repo.create(eventData(), [], "supper");
  const head = storage.head;
  storage.head = async (...args) => ({ ...(await head(...args)), allow: null });
  expect((await repo.reshare(created)).etag).toBe(created.etag);
  const endpoint = `${replies}.acl`;
  const wac = await (await storage.read(endpoint)).text();
  for (const extra of [wac, ""]) {
    await storage.write(
      endpoint,
      extra + (await writeAcp(ownerPolicy(OWNER, true), replies, endpoint)),
      { ifMatch: required((await head(endpoint)).etag), contentType: "text/turtle" },
    );
    const write = vi.spyOn(storage, "writeRdf");
    await expect(repo.reshare(created)).rejects.toThrow("matching access models");
    expect(write).not.toHaveBeenCalled();
  }
});
it.each([
  "guest list",
  "parent",
  "write",
  "control",
  "guest on closed replies",
])("blocks unsafe sharing changes for %s", async (problem) => {
  const pod = await acpPod();
  const event = await pod.repo.create(named(), guests, "supper");
  const { access, storage, repo } = pod;
  if (problem === "parent") {
    const acr = `${location}.acr`;
    const rootAcr = `${ROOT}.acr`;
    for (const endpoint of [acr, rootAcr, `${base}.acr`]) {
      await storage.write(
        endpoint,
        await writeAcp(ownerPolicy(OWNER), endpoint.slice(0, -4), endpoint),
        { ifMatch: required((await storage.head(endpoint)).etag), contentType: "text/turtle" },
      );
    }
  } else if (problem === "guest list") {
    await access.share(`${location}invitees/guest-0.ttl`, { agent: TAVI, modes: ["write"] }, {});
  } else if (problem === "write" || problem === "control") {
    await access.share(replies, { agent: CLEO, modes: [problem] }, {});
  } else if (problem === "guest on closed replies") {
    const closed = await repo.update(event, { ...event, eventStatus: EVENT_STATUS.cancelled });
    await access.share(replies, { agent: CLEO, modes: ["append"] }, {});
    Object.assign(event, closed);
  }
  vi.clearAllMocks();
  if (problem === "write" || problem === "control")
    await expect(
      repo.update(event, { ...event, eventStatus: EVENT_STATUS.cancelled }),
    ).rejects.toThrow("safely edit");
  else
    await expect(repo.reshare(event)).rejects.toThrow(
      /owner-only|audience|inherited organiser control/,
    );
  pod.noWrites();
});
// These used to be refused, which left the extra access in place with nothing in the app to remove it.
it.each([
  ["draft", document, { public: true }],
  ["published", document, "https://other.example/"],
  ["published", replies, { public: true }],
] as const)("withdraws access that a %s invitation should not have given on %s", async (publication, target, agent) => {
  const { repo, access } = await acpPod();
  const event = await repo.create({ ...named(), publication }, guests, "supper");
  await access.share(target, { agent, modes: ["read"] }, {});
  const sharing =
    publication === "draft"
      ? repo.update(event, { ...event, publication: "published" })
      : repo.reshare(event);
  // The scope reader refuses reply policies after a revocation, so sharing again stops there.
  if (target === replies) await expect(sharing).rejects.toThrow("Detached ACP semantic node");
  else expect((await sharing).publication).toBe("published");
  for (const url of [document, replies])
    expect(new Set((await access.grants(url)).map((g) => g.agent))).toEqual(
      new Set([OWNER, CLEO, TAVI]),
    );
});
it.each([
  [document, "https://other.example/"],
  [replies, { public: true }],
] as const)("invites nobody while somebody off the guest list has access to %s", async (target, agent) => {
  const pod = await acpPod();
  const event = await pod.repo.create(named(), guests, "supper");
  await pod.access.share(target, { agent, modes: ["read"] }, {});
  vi.clearAllMocks();
  await expect(
    pod.repo.addInvitees(event, [{ ...required(guests[0]), webId: "https://new.example/me" }]),
  ).rejects.toThrow("audience");
  pod.noWrites();
});
it("reports a failed close when a server acknowledges a revocation it did not apply", async () => {
  const pod = await acpPod();
  const event = await pod.repo.create(eventData(), [], "supper");
  vi.mocked(pod.storage.writeRdf).mockResolvedValueOnce({
    created: false,
    url: `${replies}.acr`,
    etag: '"fake"',
    etagSource: "response",
  });
  await expect(
    pod.repo.update(event, { ...event, eventStatus: EVENT_STATUS.cancelled }),
  ).rejects.toThrow("confirm replies");
  expect((await pod.repo.list())[0]?.eventStatus).toBe(EVENT_STATUS.scheduled);
});
it("continues reply cleanup after losing access to the invitation policy", async () => {
  const { repo, access, storage } = await acpPod();
  const read = storage.readRdf;
  let opened = false;
  storage.readRdf = async (url, options) => {
    if (url === `${document}.acr` && (await access.grants(replies)).some((g) => g.agent === CLEO)) {
      opened = true;
    }
    if (opened && url === `${document}.acr`) throw new Error("Access lost");
    return read(url, options);
  };
  await expect(repo.create(named(), guests, "supper")).rejects.toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: false,
  });
  expect(opened).toBe(true);
  expect((await access.grants(replies)).map((g) => g.agent)).toEqual([OWNER]);
});
it("does not claim withdrawal when an ancestor became shared during publication", async () => {
  const { repo, access, storage } = await acpPod();
  const write = storage.writeRdf;
  let changed = false;
  storage.writeRdf = async (...args) => {
    const result = await write(...args);
    if (!changed) {
      changed = true;
      await access.share(location, { agent: TAVI, modes: ["read"] }, { inherit: true });
    }
    return result;
  };
  await expect(repo.create(eventData(), [], "supper")).rejects.toMatchObject({
    name: "PublicationError",
    sharingWithdrawn: false,
  });
  expect(changed).toBe(true);
  for (const url of [document, replies])
    expect((await access.grants(url)).map((g) => g.agent)).toEqual([OWNER]);
});
it.each([
  "etag",
  "changed",
  "failed fill",
  "failed cleanup",
])("protects a new empty ACP document after %s", async (issue) => {
  const { repo, storage } = await acpPod();
  const create = storage.create;
  storage.create = async (...args) => {
    const result = await create(...args);
    if (result.url !== document) return result;
    if (issue === "changed")
      await storage.write(document, "x", {
        ifMatch: required(result.etag),
        contentType: "text/turtle",
      });
    return { ...result, etagSource: "follow-up", etag: '"unsafe"' };
  };
  if (issue === "failed cleanup")
    vi.mocked(storage.delete).mockRejectedValueOnce(new Error("Denied"));
  if (issue.startsWith("failed")) {
    const write = storage.write;
    storage.write = async (url, ...args) => {
      if (url === document) throw new Error("Cannot fill");
      return write(url, ...args);
    };
    await expect(repo.create(eventData(), [], "supper")).rejects.toThrow("Cannot fill");
    expect(storage.delete).toHaveBeenCalledWith(document, {
      ifMatch: expect.not.stringMatching(/unsafe/),
    });
    if (issue === "failed fill")
      await expect(storage.head(document)).rejects.toMatchObject({ code: "not-found" });
  } else if (issue === "changed") {
    await expect(repo.create(eventData(), [], "supper")).rejects.toThrow("empty invitation");
    expect(await (await storage.read(document)).text()).toBe("x");
    expect(storage.delete).not.toHaveBeenCalled();
  } else expect((await repo.create(eventData(), [], "supper")).url).toBe(document);
});
it.each([
  "assigned/",
  "rsvps/",
  "nested/child/",
  "file",
  "aux.acr/",
])("checks the returned folder identifier %s before sealing", async (name) => {
  const { repo, storage } = await acpPod();
  const create = storage.create;
  storage.create = async (parent, body, opts) => {
    if (
      (name === "rsvps/" && opts?.name === "rsvps") ||
      (name !== "rsvps/" && parent === base && opts?.kind === "container")
    ) {
      const result = await create(parent, body, { ...opts, name: "assigned" });
      return name === "rsvps/" ? result : { ...result, url: new URL(name, parent).href };
    }
    return create(parent, body, opts);
  };
  if (name === "assigned/") {
    const event = await repo.create(eventData(), [], "supper");
    expect(event.url).toBe(`${base}assigned/index.ttl`);
    expect((await repo.list())[0]?.url).toBe(event.url);
  } else
    await expect(repo.create(eventData(), [], "supper")).rejects.toThrow(
      "required invitation folder",
    );
});
