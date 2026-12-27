// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  ACP,
  type AcpDialect,
  checkOwnerOnly,
  ownerPolicy,
  writeAcp,
  writeWac,
} from "@jeswr/pod-access";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { entities, missingLists, type PlaceData, type PlacesSnapshot } from "../src/model.js";
import {
  createPlacesRepository,
  type DeletedRecord,
  importId,
  openPlacesRepository,
  PlacesChangedError,
  PlacesPrivacyError,
  type RestoredRecord,
  sameImportedRecord,
} from "../src/repository.js";
import { parseGoogleTimeline, parsePlacesFile } from "../src/timeline.js";

const actual = await vi.importActual<typeof import("@jeswr/pod-access")>("@jeswr/pod-access");
// A pass-through spy, so a test can observe the reads the shared helper receives.
vi.mock("@jeswr/pod-access", async (original) => {
  const module = await original<typeof import("@jeswr/pod-access")>();
  return { ...module, checkOwnerOnly: vi.fn(module.checkOwnerOnly) };
});

const root = "https://pod.example/",
  owner = `${root}profile/card#me`;
const input = parseGoogleTimeline(
  JSON.stringify({
    semanticSegments: [
      {
        startTime: "2026-11-11T09:00:00Z",
        endTime: "2026-11-11T10:00:00Z",
        visit: {
          topCandidate: {
            placeId: "one",
            placeName: "Park",
            placeLocation: { latLng: "50.1,-1.2" },
          },
        },
      },
      {
        startTime: "2026-11-11T10:00:00Z",
        endTime: "2026-11-11T10:20:00Z",
        activity: {
          start: { latLng: "50.1,-1.2" },
          end: { latLng: "50.11,-1.21" },
          topCandidate: { type: "WALKING" },
          distanceMeters: 1200,
        },
      },
    ],
  }),
);
const waypoint = parsePlacesFile(
  `<gpx><wpt lat="52.26" lon="1.59"><name>Heath bothy</name></wpt></gpx>`,
);
async function fixture(acpDialect?: AcpDialect, rel = "acl") {
  const suffix = acpDialect ? ".acr" : ".acl";
  const model = acpDialect ? "acp" : "wac";
  const memory = createMemoryStorage({ root });
  const policy = (url: string) =>
    acpDialect
      ? writeAcp(ownerPolicy(owner, url.endsWith("/")), url, url + suffix, acpDialect)
      : writeWac(ownerPolicy(owner, true), url, url + suffix);
  const provision = async (url: string) =>
    memory.create(new URL(".", url).href, await policy(url), {
      name: `${url.slice(url.lastIndexOf("/") + 1)}${suffix}`,
      contentType: "text/turtle",
    });
  await provision(root);
  await memory.create(root, null, { name: "profile", kind: "container" });
  await memory.create(
    `${root}profile/`,
    `<${owner}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`,
    { name: "card", contentType: "text/turtle" },
  );
  await memory.create(root, null, { name: "settings", kind: "container" });
  await memory.create(
    `${root}settings/`,
    `<${root}settings/privateTypeIndex.ttl> a <http://www.w3.org/ns/solid/terms#TypeIndex>.`,
    { name: "privateTypeIndex.ttl", contentType: "text/turtle" },
  );
  if (acpDialect) {
    await provision(`${root}settings/`);
    await provision(`${root}settings/privateTypeIndex.ttl`);
  }
  const storage: StorageClient = {
    ...memory,
    features: {
      ...memory.features,
      accessControl: { state: "available", detail: { model }, evidence: "fixture" },
    },
    head: vi.fn(async (...args: Parameters<StorageClient["head"]>) => {
      const info = await memory.head(...args);
      return {
        ...info,
        allow: acpDialect ? null : info.allow,
        links: new Map([
          ...info.links,
          [rel.toLowerCase(), [{ target: args[0] + suffix, params: {} }]],
        ]),
      };
    }),
    readRdf: vi.fn(memory.readRdf),
    create: vi.fn(memory.create),
    read: vi.fn(memory.read),
    write: vi.fn(memory.write),
    writeRdf: vi.fn(memory.writeRdf),
    delete: vi.fn(memory.delete),
  };
  const transport: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? "GET";
    try {
      if (method === "PUT") {
        const headers = new Headers(init?.headers);
        let current: Awaited<ReturnType<StorageClient["head"]>> | undefined;
        try {
          current = await memory.head(url);
        } catch (error) {
          if (!(error instanceof StorageError && error.code === "not-found")) throw error;
        }
        if (current && headers.get("if-none-match") === "*")
          return new Response(null, { status: 412 });
        const saved = current
          ? await memory.write(url, String(init?.body ?? ""), {
              contentType: "text/turtle",
              ifMatch: current.etag!,
            })
          : await memory.create(new URL(".", url).href, String(init?.body ?? ""), {
              name: new URL(url).pathname.split("/").pop()!,
              contentType: "text/turtle",
            });
        return new Response(null, { status: 201, headers: { etag: saved.etag! } });
      }
      const value = method === "HEAD" ? await storage.head(url) : await storage.read(url);
      return new Response(method === "HEAD" ? null : await value.text(), {
        status: 200,
        headers: {
          "content-type": value.contentType ?? "text/turtle",
          etag: value.etag!,
          link: `<${url}${suffix}>; rel="${rel}"`,
          "wac-allow": 'user="read write control",public=""',
        },
      });
    } catch (error) {
      if (error instanceof StorageError && error.status)
        return new Response(null, { status: error.status });
      if (error instanceof StorageError && error.code === "not-found")
        return new Response(null, { status: 404 });
      throw error;
    }
  };
  const fetch = vi.fn(transport);
  return {
    memory,
    storage,
    transport: fetch,
    repo: createPlacesRepository(storage, fetch, owner, { acpDialect }),
  };
}
describe("privacy proofs", () => {
  it("hashes stable keys without disclosing source identifiers", async () => {
    expect(await importId("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    await expect(importId("x".repeat(4097))).rejects.toThrow(RangeError);
  });
});
it("creates private folders and a private Type Index, imports shards, edits, and re-imports without losing edits", async () => {
  const { repo, memory } = await fixture();
  await expect(repo.load()).rejects.toThrow("Open private");
  await repo.initialize();
  const progress: number[] = [];
  await repo.importTimeline(input, (done) => progress.push(done));
  expect(progress).toEqual([0, 1, 2, 3]);
  let snapshot = await repo.load();
  expect(snapshot.places).toHaveLength(1);
  expect(snapshot.visits).toHaveLength(1);
  expect(snapshot.journeys).toHaveLength(1);
  expect(snapshot.visits[0]?.url).toContain("/visits/2026/11/");
  expect(snapshot.visits[0]?.data.place).toBe(entities.Place.subject(snapshot.places[0]!.url));
  const before = snapshot.places[0]!;
  await repo.savePlace(before, {
    name: "My park",
    notes: "Quiet",
    saved: true,
    category: "outdoors",
  });
  await expect(repo.savePlace(before, { name: "Stale" })).rejects.toThrow(PlacesChangedError);
  await repo.importTimeline(input);
  snapshot = await repo.load();
  expect(snapshot.places).toHaveLength(1);
  expect(snapshot.visits).toHaveLength(1);
  expect(snapshot.places[0]?.data.name).toBe("My park");
  expect(await (await memory.read(`${root}settings/privateTypeIndex.ttl`)).text()).toContain(
    "https://schema.org/Place",
  );
  await repo.initialize();
});
it("cancel is resumable and missing place references fail clearly", async () => {
  const { repo } = await fixture();
  await repo.initialize();
  const controller = new AbortController();
  controller.abort();
  await expect(repo.importTimeline(input, () => {}, controller.signal)).rejects.toThrow();
  await expect(repo.importTimeline({ ...input, places: [] })).rejects.toThrow("missing place");
  await repo.importTimeline(input);
  expect((await repo.load()).visits).toHaveLength(1);
});
it("refuses shared existing Places storage and leaked descendant ACLs", async () => {
  const { repo, memory, transport } = await fixture();
  await repo.initialize();
  await repo.importTimeline(input);
  const snapshot = await repo.load();
  const policy = ownerPolicy("https://stranger.example/me", true);
  const target = snapshot.places[0]!.url;
  await transport(`${target}.acl`, {
    method: "PUT",
    headers: { "if-none-match": "*" },
    body: await writeWac(policy, target, `${target}.acl`),
  });
  expect(await repo.load()).toMatchObject({ places: [], skipped: 1 });
  const acl = `${root}places/.acl`;
  const version = await memory.head(acl);
  await memory.write(acl, await writeWac(policy, `${root}places/`, acl), {
    contentType: "text/turtle",
    ifMatch: version.etag!,
  });
  await expect(repo.initialize()).rejects.toThrow("owner-only");
});
it("refuses unsupported storage without creating history", async () => {
  const memory = createMemoryStorage({ root, protocol: "lws" });
  const repo = createPlacesRepository(
    memory,
    async () => {
      throw new Error("Must not fetch");
    },
    owner,
  );
  await expect(repo.initialize()).rejects.toThrow("supported owner-only");
});
it("never registers in a shared private Type Index", async () => {
  const { repo, memory, transport } = await fixture();
  const index = `${root}settings/privateTypeIndex.ttl`;
  await transport(`${index}.acl`, {
    method: "PUT",
    body: await writeWac(ownerPolicy("https://stranger.example/me"), index, `${index}.acl`),
  });
  const before = await (await memory.read(index)).text();
  // Registration is best-effort: the refusal is a visible warning, never a failed open.
  await expect(repo.initialize()).resolves.toEqual({
    registrationWarning: expect.stringContaining("Type Index"),
  });
  expect(await (await memory.read(index)).text()).toBe(before);
  expect((await repo.load()).places).toEqual([]);
});
it("refuses off-collection edits, invalid versions and uninitialised mutations", async () => {
  const { repo } = await fixture();
  await expect(repo.importTimeline(input)).rejects.toThrow("Open private");
  await repo.initialize();
  await repo.importTimeline(input);
  const before = (await repo.load()).places[0]!;
  await expect(
    repo.savePlace({ ...before, url: "https://evil.example/p.ttl" }, {}),
  ).rejects.toThrow("outside");
  // A missing version fails before a conditional write, even if both observations are null.
  await expect(repo.savePlace({ ...before, etag: null }, {})).rejects.toThrow();
});
it("re-checks an existing private index even when registration is already up to date", async () => {
  const { repo, transport, memory } = await fixture();
  await repo.initialize();
  const index = `${root}settings/privateTypeIndex.ttl`;
  await transport(`${index}.acl`, {
    method: "PUT",
    body: await writeWac(ownerPolicy("https://stranger.example/me"), index, `${index}.acl`),
  });
  const before = await (await memory.read(index)).text();
  await expect(repo.initialize()).resolves.toMatchObject({
    registrationWarning: expect.any(String),
  });
  expect(await (await memory.read(index)).text()).toBe(before);
});
it("rejects parent traversal and query/fragment aliases for place edits", async () => {
  const { repo } = await fixture();
  await repo.initialize();
  await repo.importTimeline(input);
  const before = (await repo.load()).places[0]!;
  for (const url of [
    before.url + "?x",
    before.url + "#it",
    `${root}places/places/../visits/other.ttl`,
  ])
    await expect(repo.savePlace({ ...before, url }, {})).rejects.toThrow("outside");
});
it("requires a single version and re-reads follow-up validators with their matching body", async () => {
  const { storage, transport, repo } = await fixture();
  await repo.initialize();
  await repo.importTimeline(input);
  const before = (await repo.load()).places[0]!;
  const followup = new Proxy(storage, {
    get(target, key) {
      if (key === "write")
        return async (...args: Parameters<StorageClient["write"]>) => ({
          ...(await target.write(...args)),
          etagSource: "follow-up" as const,
        });
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const other = createPlacesRepository(followup, transport, owner);
  await other.initialize();
  expect((await other.savePlace(before, { notes: "Reconciled" })).data.notes).toBe("Reconciled");
  for (const etag of [null, "*", "unquoted", '"a","b"']) {
    const invalid = new Proxy(storage, {
      get(target, key) {
        // Only record bodies carry the broken validator. Access documents keep the
        // validator their HEAD advertised, as on a real server; a GET/HEAD mismatch there
        // would (correctly) make the privacy check refuse before any save is attempted.
        if (key === "read")
          return async (...args: Parameters<StorageClient["read"]>) => {
            const value = await target.read(...args);
            return args[0].endsWith(".ttl") ? { ...value, etag } : value;
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const guarded = createPlacesRepository(invalid, transport, owner);
    await guarded.initialize();
    const current = (await guarded.load()).places[0]!;
    await expect(guarded.savePlace(current, { notes: "Must not write" })).rejects.toThrow(
      "version",
    );
  }
});

it.each([
  "acp",
  "unknown",
])("refuses %s feature discovery before creating folders", async (model) => {
  const f = await fixture();
  const storage = {
    ...f.storage,
    features: {
      ...f.storage.features,
      accessControl:
        model === "acp"
          ? { state: "available" as const, detail: { model: "acp" as const }, evidence: "fixture" }
          : { state: "unknown" as const, evidence: "fixture", detail: { model: "none" as const } },
    },
  };
  await expect(createPlacesRepository(storage, f.transport, owner).initialize()).rejects.toThrow(
    "supported owner-only",
  );
  expect(f.storage.create).not.toHaveBeenCalled();
});
it.each([
  "outside",
  "acp-link",
  "missing-links",
  "multiple-links",
  "foreign-acl",
  "acl-head-denied",
  "acl-read-denied",
  "acl-body-missing",
])("fails closed on %s discovery", async (variant) => {
  const f = await fixture();
  const original = vi.mocked(f.storage.head).getMockImplementation()!;
  vi.mocked(f.storage.head).mockImplementation(async (...args) => {
    if (variant === "acl-head-denied" && args[0].endsWith(".acl"))
      throw new StorageError("forbidden", {
        message: "Denied",
        status: 403,
        url: root,
        method: "HEAD",
      });
    const info = await f.memory.head(...args);
    if (args[0] !== `${root}places/`) return original(...args);
    const acl = { target: `${args[0]}.acl`, params: {} };
    return {
      ...info,
      links: new Map(
        variant === "acp-link"
          ? [["http://www.w3.org/ns/solid/acp#accessControl", [acl]]]
          : variant === "missing-links"
            ? []
            : [
                [
                  "acl",
                  variant === "multiple-links"
                    ? [acl, { ...acl, target: `${root}other.acl` }]
                    : [
                        {
                          ...acl,
                          target:
                            variant === "foreign-acl" ? "https://evil.example/policy" : acl.target,
                        },
                      ],
                ],
              ],
      ),
    };
  });
  if (variant === "outside") f.storage.isWithinStorage = () => false;
  // checkOwnerOnly reads access documents with storage.read.
  if (variant === "acl-read-denied" || variant === "acl-body-missing")
    vi.mocked(f.storage.read).mockImplementation(async (...args) => {
      if (!args[0].endsWith(".acl")) return f.memory.read(...args);
      if (variant === "acl-body-missing") return { ...(await f.memory.read(...args)), body: null };
      throw new StorageError("forbidden", {
        message: "Denied",
        status: 403,
        url: args[0],
        method: "GET",
      });
    });
  if (variant === "acl-body-missing")
    await expect(f.repo.initialize()).rejects.toThrow("owner-only");
  else if (variant === "acl-read-denied")
    // The policy cannot be read, so it can be neither sealed nor verified.
    await expect(f.repo.initialize()).rejects.toThrow("Cannot protect");
  else await expect(f.repo.initialize()).rejects.toThrow();
  expect(
    vi.mocked(f.storage.create).mock.calls.every(([, , options]) => options?.kind === "container"),
  ).toBe(true);
  await expect(f.repo.importTimeline(input)).rejects.toThrow("Open private");
});
it("refuses non-empty unsealed folders without changing their ACL", async () => {
  const f = await fixture();
  await f.memory.create(root, null, { name: "places", kind: "container" });
  await f.memory.create(`${root}places/`, "private bytes", {
    name: "existing.txt",
    contentType: "text/plain",
  });
  const fetch = vi.fn(f.transport);
  await expect(createPlacesRepository(f.storage, fetch, owner).initialize()).rejects.toThrow(
    "Make this Places folder private",
  );
  expect(fetch).not.toHaveBeenCalled();
});
it("does not ignore ACL PUT failures", async () => {
  const f = await fixture();
  // Discovery succeeds, the policy write is denied.
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
    init?.method === "PUT" ? new Response("Denied", { status: 403 }) : f.transport(input, init),
  );
  await expect(createPlacesRepository(f.storage, fetch, owner).initialize()).rejects.toThrow(
    "Cannot protect",
  );
  expect(fetch).toHaveBeenCalledWith(
    `${root}places/.acl`,
    expect.objectContaining({ method: "PUT" }),
  );
  // A transport that refuses everything cannot seal either.
  await expect(
    createPlacesRepository(
      f.storage,
      vi.fn(async () => new Response("Denied", { status: 403 })),
      owner,
    ).initialize(),
  ).rejects.toThrow("Cannot protect");
});
it.each([
  false,
  true,
])("reverifies the winner after an ACL create race (shared=%s)", async (shared) => {
  const f = await fixture();
  let raced = false;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (!raced && init?.method === "PUT") {
      raced = true;
      await f.transport(url, {
        ...init,
        body: await writeWac(
          ownerPolicy(shared ? "https://other.example/me" : owner, true),
          `${root}places/`,
          String(url),
        ),
      });
      return new Response(null, { status: 412 });
    }
    return f.transport(url, init);
  };
  const repo = createPlacesRepository(f.storage, fetch, owner);
  if (shared) await expect(repo.initialize()).rejects.toThrow("owner-only");
  else await repo.initialize();
});
it.each([
  "network",
  "conflict",
  "vanished",
])("handles folder create %s without assuming privacy", async (variant) => {
  const f = await fixture();
  vi.mocked(f.storage.create).mockImplementation(async (...args) => {
    if (variant === "network") throw new Error("Offline");
    if (variant === "conflict") {
      await f.memory.create(...args);
      throw new StorageError("conflict", {
        message: "Race",
        url: root,
        method: "PUT",
        status: 409,
      });
    }
    return { url: `${root}places/`, etag: null, etagSource: "response" as const, created: true };
  });
  if (variant === "conflict") await f.repo.initialize();
  else
    await expect(f.repo.initialize()).rejects.toThrow(
      variant === "network" ? "Offline" : "Cannot create",
    );
});
it("propagates non-404 folder HEAD failures", async () => {
  const f = await fixture();
  vi.mocked(f.storage.head).mockRejectedValue(new Error("Offline"));
  await expect(f.repo.initialize()).rejects.toThrow("Offline");
});
it("rejects odd partial and untyped non-owner ACL grants through the shared helper", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const { url } = (await f.repo.load()).places[0]!;
  await f.transport(`${url}.acl`, {
    method: "PUT",
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. [] a acl:Authorization; acl:accessTo <${url}>; acl:agent <${owner}>; acl:mode acl:Read, acl:Write, acl:Control. [] acl:accessTo <${url}>; acl:agent <https://other.example/me>; acl:mode acl:Append.`,
  });
  expect(await f.repo.load()).toMatchObject({ places: [], skipped: 1 });
});
it("skips and counts malformed, oversized, invalid and non-private files while keeping valid history", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const collection = `${root}places/places/`;
  for (const [name, body] of [
    ["malformed.ttl", "{"],
    ["oversized.ttl", " ".repeat(128 * 1024 + 1)],
    ["invalid.ttl", "<> a <https://schema.org/Place>."],
    ["other.txt", "ignored"],
  ] as const)
    await f.memory.create(collection, body, { name, contentType: "text/turtle" });
  await f.memory.create(collection, null, { name: "ignored", kind: "container" });
  const shared = await f.memory.create(
    collection,
    await entities.Place.serialize(`${collection}shared.ttl`, input.places[0]!.data),
    { name: "shared.ttl", contentType: "text/turtle" },
  );
  await f.transport(`${shared.url}.acl`, {
    method: "PUT",
    body: await writeWac(ownerPolicy("https://other.example/me"), shared.url, `${shared.url}.acl`),
  });
  expect(await f.repo.load()).toMatchObject({
    places: [expect.anything()],
    visits: [expect.anything()],
    journeys: [expect.anything()],
    skipped: 4,
  });
});
it("verifies containers once per operation, reuses sealed month folders and still checks file overrides", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const many = {
    ...input,
    visits: Array.from({ length: 25 }, (_, i) => ({ ...input.visits[0]!, id: `visit-${i}` })),
  };
  await f.repo.importTimeline(many);
  const heads = vi.mocked(f.storage.head);
  const reads = vi.mocked(f.storage.read);
  const month = `${root}places/visits/2026/11/`;
  // Initial HEAD, post-create HEAD, the sealing helper's discovery HEAD (served by the same
  // transport), then the shared proof: independent of record count.
  expect(heads.mock.calls.filter(([url]) => url === month)).toHaveLength(4);
  for (const loads of [1, 2]) {
    const headCount = heads.mock.calls.length;
    const readCount = reads.mock.calls.length;
    await f.repo.load();
    const newHeads = heads.mock.calls.slice(headCount).map(([url]) => url);
    const newReads = reads.mock.calls.slice(readCount).map(([url]) => url);
    // Each load proves each container once, however many files it holds, and replays the
    // month ACL body for every file's inheritance check.
    expect(
      newHeads.filter((url) => url === month),
      `load ${loads}`,
    ).toHaveLength(1);
    expect(newReads.filter((url) => url === `${month}.acl`)).toHaveLength(1);
    expect(newReads.filter((url) => url.endsWith(".ttl.acl"))).toHaveLength(27);
    expect(newHeads.filter((url) => url.endsWith(".acl"))).toHaveLength(0);
  }
  const rootReads = () => reads.mock.calls.filter(([url]) => url === `${root}places/.acl`).length;
  const beforeInitialize = rootReads();
  await f.repo.initialize();
  // Opening again discards every proof and re-reads the collection root's policy exactly once.
  expect(rootReads() - beforeInitialize).toBe(1);
});
it("re-checks containers shared between loads and imports instead of reusing old proofs", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  expect((await f.repo.load()).places).toHaveLength(1);
  // e.g. the collection is shared from Drive while Places stays open.
  const collection = `${root}places/places/`;
  const acl = `${collection}.acl`;
  const shared = await writeWac(ownerPolicy("https://stranger.example/me", true), collection, acl);
  const original = await f.memory.head(acl);
  await f.memory.write(acl, shared, { contentType: "text/turtle", ifMatch: original.etag! });
  await expect(f.repo.load()).rejects.toThrow("owner-only");
  await expect(f.repo.importTimeline(input)).rejects.toThrow("owner-only");
  // Within one import, proofs are still reused; a month shared between imports is refused.
  const g = await fixture();
  await g.repo.initialize();
  await g.repo.importTimeline(input);
  const month = `${root}places/visits/2026/11/`;
  const monthAcl = await g.memory.head(`${month}.acl`);
  await g.memory.write(
    `${month}.acl`,
    await writeWac(ownerPolicy("https://stranger.example/me", true), month, `${month}.acl`),
    { contentType: "text/turtle", ifMatch: monthAcl.etag! },
  );
  const creates = vi.mocked(g.storage.create).mock.calls.length;
  await expect(
    g.repo.importTimeline({ ...input, visits: [{ ...input.visits[0]!, id: "new-visit" }] }),
  ).rejects.toThrow("owner-only");
  expect(vi.mocked(g.storage.create).mock.calls.slice(creates)).toHaveLength(0);
});
it.each([
  "load",
  "import",
])("refuses a save after the collection is shared following %s", async (operation) => {
  const { repo, memory, storage } = await fixture();
  await repo.initialize();
  await repo.importTimeline(input);
  const [record] = (await repo.load()).places;
  if (operation === "import") await repo.importTimeline(input);

  const collection = `${root}places/places/`;
  const acl = `${collection}.acl`;
  const policy = ownerPolicy(owner, true);
  const [reader] = ownerPolicy("https://stranger.example/me", true).grants;
  const { etag } = await memory.head(acl);
  if (!record || !reader || !etag) throw new Error("Incomplete Places fixture");
  policy.grants.push({
    ...reader,
    modes: new Set(["read"]),
    appliesTo: "members",
  });
  await memory.write(acl, await writeWac(policy, collection, acl), {
    contentType: "text/turtle",
    ifMatch: etag,
  });

  await expect(repo.savePlace(record, { notes: "Private note" })).rejects.toThrow(
    PlacesPrivacyError,
  );
  expect(storage.write).not.toHaveBeenCalled();
});
it("never records proofs from a check that straddles initialize", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const month = `${root}places/visits/2026/11/`;
  const acl = `${month}.acl`;
  let arrive!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  let paused = false;
  vi.mocked(f.storage.read).mockImplementation(async (...args) => {
    const value = await f.memory.read(...args);
    if (args[0] === acl && !paused) {
      // The import's month check has observed the private ACL; hold it in flight.
      paused = true;
      arrive();
      await resume;
    }
    return value;
  });
  const importing = f.repo.importTimeline(input);
  await reached;
  await f.repo.initialize();
  // The month is shared after the in-flight observation and the new session started.
  const current = await f.memory.head(acl);
  await f.memory.write(
    acl,
    await writeWac(ownerPolicy("https://stranger.example/me", true), month, acl),
    { contentType: "text/turtle", ifMatch: current.etag! },
  );
  release();
  // The stale check completes privately but is not cached, so the record write re-checks.
  await expect(importing).rejects.toThrow("owner-only");
  expect(
    vi
      .mocked(f.storage.create)
      .mock.calls.some(([parent, , options]) => parent === month && options?.kind !== "container"),
  ).toBe(false);
});
it("skips and counts a shared visit shard without handing out what it holds, keeping other history", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const month = `${root}places/visits/2026/11/`;
  const acl = `${month}.acl`;
  const current = await f.memory.head(acl);
  await f.memory.write(
    acl,
    await writeWac(ownerPolicy("https://stranger.example/me", true), month, acl),
    { contentType: "text/turtle", ifMatch: current.etag! },
  );
  // The shard is read alongside its check. Nothing in it counts, not even a file it would skip.
  await f.memory.create(month, "{", { name: "malformed.ttl", contentType: "text/turtle" });
  expect(await f.repo.load()).toMatchObject({
    places: [expect.anything()],
    visits: [],
    journeys: [expect.anything()],
    skipped: 1,
  });
});
it("bounds the resource count and unexpected shard depth", async () => {
  const f = await fixture();
  await f.repo.initialize();
  f.storage.listAll = async function* () {
    for (let i = 0; i <= 100_000; i++)
      yield {
        url: `${root}places/places/${i}.txt`,
        kind: "resource",
        contentType: null,
        size: null,
        modified: null,
        etag: null,
        displayName: null,
        types: [],
      };
  };
  await expect(f.repo.load()).rejects.toThrow("too large");
  const g = await fixture();
  await g.repo.initialize();
  await g.memory.create(`${root}places/visits/`, null, { name: "2026", kind: "container" });
  await g.memory.create(`${root}places/visits/2026/`, null, { name: "11", kind: "container" });
  await g.memory.create(`${root}places/visits/2026/11/`, null, { name: "deep", kind: "container" });
  await expect(g.repo.load()).rejects.toThrow("shard depth");
});
it.each(["invalid", "reversed"])("counts %s visits and journeys as skipped", async (variant) => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const snapshot = await f.repo.load();
  for (const [kind, value] of [
    ["Visit", snapshot.visits[0]!],
    ["Journey", snapshot.journeys[0]!],
  ] as const) {
    const body =
      variant === "invalid"
        ? ""
        : await entities[kind].serialize(value.url, {
            ...value.data,
            endTime: new Date(0),
          } as never);
    await f.memory.write(value.url, body, { ifMatch: value.etag!, contentType: "text/turtle" });
  }
  expect(await f.repo.load()).toMatchObject({ visits: [], journeys: [], skipped: 2 });
});
it("refuses existing wrong-type deterministic import IDs", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.memory.create(`${root}places/places/`, "", {
    name: `${await importId(input.places[0]!.id)}.ttl`,
    contentType: "text/turtle",
  });
  await expect(f.repo.importTimeline(input)).rejects.toThrow("identifier conflicts");
});
it.each([
  "valid",
  "invalid",
  "network",
])("handles a %s create-time import conflict", async (variant) => {
  const f = await fixture();
  await f.repo.initialize();
  vi.mocked(f.storage.create).mockImplementationOnce(async (parent, body, options) => {
    if (variant === "network") throw new Error("Offline");
    await f.memory.create(parent, variant === "invalid" ? "" : body, options);
    throw new StorageError("conflict", { message: "Race", url: root, method: "PUT", status: 409 });
  });
  if (variant === "valid") {
    await f.repo.importTimeline(input);
    expect((await f.repo.load()).places).toHaveLength(1);
  } else
    await expect(f.repo.importTimeline(input)).rejects.toThrow(
      variant === "invalid" ? "identifier conflicts" : "Offline",
    );
});
it("preserves other apps' triples and unedited RDF while accepting a weak If-Match", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const before = (await f.repo.load()).places[0]!;
  await f.memory.write(
    before.url,
    `${await (await f.memory.read(before.url)).text()}\n<${entities.Place.subject(before.url)}> <https://other.example/annotation> "kept". <https://other.example/subject> <https://other.example/p> "also kept".`,
    { ifMatch: before.etag!, contentType: "text/turtle" },
  );
  // Record reads carry weak validators. Access documents keep the validator their HEAD
  // advertised, as every load now re-checks containers against a fresh HEAD.
  vi.mocked(f.storage.read).mockImplementation(async (...args) => {
    const value = await f.memory.read(...args);
    return args[0].endsWith(".ttl") ? { ...value, etag: `W/${value.etag}` } : value;
  });
  vi.mocked(f.storage.write).mockImplementation(async (url, body, options) =>
    f.memory.write(url, body, { ...options, ifMatch: options.ifMatch.replace(/^W\//, "") }),
  );
  const current = (await f.repo.load()).places[0]!;
  await f.repo.savePlace(current, { name: "My park", saved: true });
  expect(f.storage.write).toHaveBeenCalledWith(
    current.url,
    expect.any(String),
    expect.objectContaining({ ifMatch: current.etag }),
  );
  const rdf = await f.memory.readRdf(current.url);
  expect(
    [...rdf.dataset].filter((quad) => quad.predicate.value.startsWith("https://other.example/")),
  ).toHaveLength(2);
  expect(entities.Place.parse(current.url, rdf.dataset)?.name).toBe("My park");
});
it.each([
  false,
  true,
])("guards Type Index create destinations after a read race (shared=%s)", async (shared) => {
  const f = await fixture();
  const index = `${root}settings/privateTypeIndex.ttl`;
  const originalRead = f.storage.readRdf;
  let raced = false;
  vi.mocked(f.storage.readRdf).mockImplementation(async (...args) => {
    if (args[0] === index && !raced) {
      raced = true;
      if (shared)
        await f.transport(`${root}settings/.acl`, {
          method: "PUT",
          body: await writeWac(
            ownerPolicy("https://other.example/me", true),
            `${root}settings/`,
            `${root}settings/.acl`,
          ),
        });
      throw new StorageError("not-found", { url: index, method: "GET", status: 404 });
    }
    return f.memory.readRdf(...args);
  });
  const originalHead = vi.mocked(f.storage.head).getMockImplementation()!;
  vi.mocked(f.storage.head).mockImplementation(async (...args) => ({
    ...(await originalHead(...args)),
    ...(args[0] === root
      ? { allow: { read: true, write: true, append: true, control: true } }
      : {}),
  }));
  if (shared) {
    await expect(f.repo.initialize()).resolves.toMatchObject({
      registrationWarning: expect.any(String),
    });
    expect(
      vi.mocked(f.storage.create).mock.calls.some(([parent]) => parent === `${root}settings/`),
    ).toBe(false);
  } else {
    await f.repo.initialize();
    expect(f.storage.create).toHaveBeenCalledWith(
      `${root}settings/`,
      expect.any(String),
      expect.objectContaining({ name: "privateTypeIndex.ttl" }),
    );
  }
  expect(originalRead).toBeDefined();
});
it("refuses an oversized import before creating a record", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const place = input.places[0]!;
  await expect(
    f.repo.importTimeline({
      ...input,
      places: [{ ...place, data: { ...place.data, notes: "x".repeat(128 * 1024) } }],
    }),
  ).rejects.toThrow(RangeError);
  expect((await f.repo.load()).places).toHaveLength(0);
});
it("refuses an edit that adds a quad beyond the read limit", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const before = (await f.repo.load()).places[0]!;
  const { dataset } = await f.memory.readRdf(before.url);
  const types = Array.from({ length: 2000 - dataset.size }, (_, i) => `urn:example:${i}`);
  const json = { "@id": "urn:example:other", "@type": types };
  const extra = await parseRdf(JSON.stringify(json), "application/ld+json");
  for (const quad of extra) dataset.add(quad);
  expect(dataset.size).toBe(2000);
  await f.memory.writeRdf(before.url, dataset, { ifMatch: before.etag! });
  const loaded = (await f.repo.load()).places[0]!;
  expect(loaded.url).toBe(before.url);
  await expect(f.repo.savePlace(loaded, { notes: "extra" })).rejects.toThrow(RangeError);
});
it("returns unedited lexical values from the merged place", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const url = `${root}places/places/external.ttl`;
  const body = await entities.Place.serialize(url, { ...input.places[0]!.data, notes: "Original" });
  await f.memory.create(`${root}places/places/`, body.replace("Original", "A\\u0000B"), {
    name: "external.ttl",
    contentType: "text/turtle",
  });
  const before = (await f.repo.load()).places[0]!;
  expect(before.data.notes).toBe("A\u0000B");
  const saved = await f.repo.savePlace(before, { saved: true });
  expect(saved.data.notes).toBe(before.data.notes);
  expect(saved).toEqual((await f.repo.load()).places[0]);
});
it("prevents oversized place edits and returns the stored text", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const before = (await f.repo.load()).places[0]!;
  await expect(f.repo.savePlace(before, { notes: "é".repeat(70000) })).rejects.toThrow(RangeError);
  expect((await f.repo.load()).places[0]).toEqual(before);
  const saved = await f.repo.savePlace(before, { notes: "A\u0000B" });
  expect(saved.data.notes).toBe("AB");
  expect((await f.repo.load()).places[0]).toEqual(saved);
});
it("rejects invalid or concurrently malformed edits and unreadable follow-up bodies", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input);
  const before = (await f.repo.load()).places[0]!;
  await expect(f.repo.savePlace(before, { name: "" })).rejects.toThrow("Invalid place");
  vi.mocked(f.storage.read).mockImplementation(async (...args) => {
    const value = await f.memory.read(...args);
    return args[0] === before.url ? { ...value, body: null, contentType: null } : value;
  });
  await expect(f.repo.savePlace(before, {})).rejects.toThrow("Cannot read the place to edit");
  vi.mocked(f.storage.read).mockImplementation(f.memory.read);
  const actualWrite = f.memory.write;
  vi.mocked(f.storage.write).mockImplementationOnce(async (...args) => {
    const saved = await actualWrite(...args);
    await actualWrite(saved.url, "", { ifMatch: saved.etag!, contentType: "text/turtle" });
    return { ...saved, etagSource: "follow-up" };
  });
  await expect(f.repo.savePlace(before, { name: "Pending" })).rejects.toThrow(
    "Cannot read the saved place",
  );
});
it("accepts an empty newly sealed folder listing containing only its ACL endpoint", async () => {
  const f = await fixture();
  const original = f.storage.listAll;
  f.storage.listAll = (url, opts) =>
    url === `${root}places/`
      ? (async function* () {
          yield {
            url: `${url}.acl`,
            kind: "resource" as const,
            contentType: null,
            size: null,
            modified: null,
            etag: null,
            displayName: null,
            types: [],
          };
        })()
      : original(url, opts);
  await f.repo.initialize();
});
it("stops cancellation between serialisation and the create request", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const active = new AbortController();
  const original = entities.Place.serialize;
  const spy = vi.spyOn(entities.Place, "serialize").mockImplementationOnce(async (...args) => {
    active.abort();
    return original(...args);
  });
  try {
    await expect(f.repo.importTimeline(input, undefined, active.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(
      vi.mocked(f.storage.create).mock.calls.some(([, , options]) => options?.kind !== "container"),
    ).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

it("imports with an active cancellation signal", async () => {
  const f = await fixture();
  await f.repo.initialize();
  await f.repo.importTimeline(input, undefined, new AbortController().signal);
  expect((await f.repo.load()).places).toHaveLength(1);
});
it("re-exposes live and replayed access reads with buffered accessors over the recorded bytes", async () => {
  const f = await fixture();
  const month = `${root}places/visits/2026/11/.acl`;
  const untyped = `${root}places/.acl`;
  const seen: string[] = [];
  // Accessor reads must work on a live (recorded) read and on its replay alike.
  vi.mocked(checkOwnerOnly).mockImplementation(async (options) => {
    const storage = new Proxy(options.storage, {
      get(target, key) {
        if (key === "read")
          return async (...args: Parameters<StorageClient["read"]>) => {
            const value = await target.read(...args);
            const bytes = await value.bytes();
            bytes.fill(0); // Each call returns a copy of the single buffer.
            const text = await value.text();
            expect(text).toBe(await (await f.memory.read(args[0])).text());
            expect(new TextDecoder().decode(await value.bytes())).toBe(text);
            const blob = await value.blob();
            expect(blob.type).toBe(value.contentType ?? "");
            expect(await blob.text()).toBe(text);
            seen.push(args[0]);
            return {
              ...value,
              contentType: value.contentType ?? "text/turtle",
              body: new Blob([text]).stream(),
            };
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return actual.checkOwnerOnly({ ...options, storage });
  });
  vi.mocked(f.storage.read).mockImplementation(async (...args) => {
    const value = await f.memory.read(...args);
    return args[0] === untyped ? { ...value, contentType: null } : value;
  });
  try {
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const reads = vi.mocked(f.storage.read).mock.calls.length;
    seen.length = 0;
    await f.repo.importTimeline(input);
    // One live month ACL read in the import; the existing visit's inherited check replays it.
    expect(
      vi
        .mocked(f.storage.read)
        .mock.calls.slice(reads)
        .filter(([url]) => url === month),
    ).toHaveLength(1);
    expect(seen.filter((url) => url === month)).toHaveLength(2);
    // Asked for ahead with the folders above, and its missing type decides nothing.
    expect(seen).toContain(untyped);
  } finally {
    vi.mocked(checkOwnerOnly).mockImplementation(actual.checkOwnerOnly);
  }
});
it("removes a legacy alias value when its field is edited", async () => {
  const f = await fixture();
  await f.repo.initialize();
  const url = `${root}places/places/legacy.ttl`;
  const data = { ...input.places[0]!.data, category: "food" as const };
  // Legacy bytes as an older HTTP schema.org writer would have stored them.
  const legacy = (await entities.Place.serialize(url, data)).replaceAll(
    "https://schema.org/",
    "http://schema.org/",
  );
  await f.memory.create(`${root}places/places/`, legacy, {
    name: "legacy.ttl",
    contentType: "text/turtle",
  });
  const record = (await f.repo.load()).places.find((place) => place.url === url)!;
  expect(record.data).toMatchObject({ name: "Park", category: "food" });
  const spy = vi.spyOn(entities.Place, "storeToTurtle");
  const saved = await f.repo.savePlace(record, { name: "My park", category: "outdoors" });
  expect(saved.data).toMatchObject({ name: "My park", category: "outdoors" });
  const { dataset } = await f.memory.readRdf(url);
  const values = (predicate: string) =>
    [...dataset.match(null, null, null)]
      .filter((quad) => quad.predicate.value === predicate)
      .map((quad) => quad.object.value);
  expect(values("http://schema.org/name")).toEqual([]);
  expect(values("http://schema.org/category")).toEqual([]);
  expect(values("https://schema.org/name")).toEqual(["My park"]);
  expect(values("https://schema.org/category")).toEqual(["outdoors"]);
  // The generated serialiser canonicalises unedited legacy fields, keeping their values.
  expect(values("http://schema.org/latitude")).toEqual([]);
  expect(values("https://schema.org/latitude")).toEqual(["50.1"]);
  // The graph handed to the serialiser already has no conflicting legacy/canonical pair.
  const graph = [...vi.mocked(entities.Place.storeToTurtle).mock.calls.at(-1)![0]];
  expect(
    graph.filter((quad) =>
      ["http://schema.org/name", "http://schema.org/category"].includes(quad.predicate.value),
    ),
  ).toEqual([]);
  spy.mockRestore();
  expect(entities.Place.parse(url, dataset)).toMatchObject({
    name: "My park",
    category: "outdoors",
  });
});

describe("registration is best-effort discovery metadata (C14, C15)", () => {
  it("opens when the WebID is outside the storage, with a recoverable warning", async () => {
    const f = await fixture();
    const foreign = "https://id.example/me";
    const repo = createPlacesRepository(f.storage, f.transport, foreign);
    // createTypeIndex throws a scope error for a profile outside the storage; that is not fatal.
    await expect(repo.initialize()).resolves.toEqual({
      registrationWarning: expect.stringContaining("Type Index"),
    });
    await repo.importTimeline(input);
    const snapshot = await repo.load();
    expect(snapshot.places).toHaveLength(1);
    expect(snapshot.visits).toHaveLength(1);
    expect((await repo.savePlace(snapshot.places[0]!, { name: "Edited" })).data.name).toBe(
      "Edited",
    );
  });
  it("opens on a pod with a public root and no settings folder", async () => {
    const f = await fixture();
    const rootAcl = `${root}.acl`;
    const own = ownerPolicy(owner, true);
    const policy = {
      ...own,
      grants: [
        ...own.grants,
        {
          modes: new Set(["read" as const]),
          who: [[{ kind: "public" as const }]],
          except: [],
          appliesTo: "both" as const,
          source: { url: rootAcl, node: `${rootAcl}#public` },
        },
      ],
    };
    const current = await f.memory.read(rootAcl);
    await f.memory.write(rootAcl, await writeWac(policy, root, rootAcl), {
      ifMatch: current.etag ?? "missing",
      contentType: "text/turtle",
    });
    // No private Type Index pointer: registration would have to bootstrap under the public root.
    const card = await f.memory.read(`${root}profile/card`);
    await f.memory.write(`${root}profile/card`, "", {
      ifMatch: card.etag ?? "missing",
      contentType: "text/turtle",
    });
    // A new account has no index to be missing from, so there is nothing to warn about.
    await expect(f.repo.initialize()).resolves.toEqual({});
    expect(
      vi.mocked(f.storage.create).mock.calls.some(([parent]) => parent === `${root}settings/`),
    ).toBe(false);
    await f.repo.importTimeline(input);
    expect((await f.repo.load()).places).toHaveLength(1);
    // The data folders stay owner-only even though the root is public.
    expect(
      await checkOwnerOnly({ storage: f.storage, url: `${root}places/`, ownerWebId: owner }),
    ).toEqual({ private: true });
  });
  const Prefs = `${root}settings/prefs.ttl`;
  it.each([
    [
      "name an index",
      `<${owner}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`,
      true,
    ],
    ["name none", `<${owner}> <http://xmlns.com/foaf/0.1/name> "Alice".`, false],
    ["are gone", undefined, false],
  ])("warns about an unusable index only if there is one: preferences that %s", async (_name, body, warns) => {
    const f = await fixture();
    const card = await f.memory.read(`${root}profile/card`);
    await f.memory.write(
      `${root}profile/card`,
      `<${owner}> <http://www.w3.org/ns/pim/space#preferencesFile> <${Prefs}>.`,
      { ifMatch: card.etag ?? "missing", contentType: "text/turtle" },
    );
    if (body)
      await f.memory.create(`${root}settings/`, body, {
        name: "prefs.ttl",
        contentType: "text/turtle",
      });
    vi.mocked(f.storage.writeRdf).mockRejectedValue(new Error("Refused"));
    vi.mocked(f.storage.create).mockImplementation(async (parent, ...rest) => {
      if (parent === `${root}settings/`) throw new Error("Refused");
      return f.memory.create(parent, ...rest);
    });
    expect(await f.repo.initialize()).toEqual(
      warns ? { registrationWarning: expect.stringContaining("Type Index") } : {},
    );
  });
  it("reports no warning when registration succeeds", async () => {
    const f = await fixture();
    await expect(f.repo.initialize()).resolves.toEqual({});
  });
});

describe("documents name the server-assigned location (C18)", () => {
  async function renamed(update?: (f: Awaited<ReturnType<typeof fixture>>) => void) {
    const f = await fixture();
    vi.mocked(f.storage.create).mockImplementation(async (parent, body, options) =>
      f.memory.create(
        parent,
        body,
        options?.name?.endsWith(".ttl")
          ? { ...options, name: `assigned-${options.name}` }
          : options,
      ),
    );
    update?.(f);
    await f.repo.initialize();
    return f;
  }
  it("keeps manual places independent of imports and other saves even when the server assigns names", async () => {
    const f = await renamed();
    const [{ data }] = waypoint.places as [(typeof waypoint.places)[0]];
    await f.repo.importTimeline(waypoint);
    const first = await f.repo.addPlace({ ...data, notes: "The sheep field" });
    const another = await f.repo.addPlace({ ...data, notes: "The sheep field" });
    expect(first.url).not.toBe(another.url);
    expect(first.data.notes).toBe("The sheep field");
    expect(first.data.importKey).toBeUndefined();
    await f.repo.importTimeline(waypoint);
    expect((await f.repo.load()).places).toHaveLength(3);
  });
  it("retries the same manual creation across a lost acknowledgement with either naming policy", async () => {
    const named = await fixture();
    await named.repo.initialize();
    for (const f of [named, await renamed()]) {
      const [{ data }] = waypoint.places as [(typeof waypoint.places)[0]];
      const creation = { key: crypto.randomUUID(), created: new Date("2026-12-10T11:10:10.113Z") };
      const input = { ...data, notes: "Bridge path", lists: ["Walks", "Weekend"] };
      const place = await f.repo.addPlace(input, creation);
      expect(place.data.created).toEqual(creation.created);
      expect(place.data.importKey).toBeUndefined();
      const retry = await f.repo.addPlace({ ...input, lists: ["Weekend", "Walks"] }, creation);
      expect(retry.url).toBe(place.url);
      expect((await f.repo.load()).places).toHaveLength(1);
    }
  });
  it("keeps a queued place when the reserved name already holds different notes", async () => {
    const f = await fixture();
    await f.repo.initialize();
    const [{ data }] = waypoint.places as [(typeof waypoint.places)[0]];
    const creation = { key: crypto.randomUUID(), created: new Date() };
    await f.repo.addPlace({ ...data, notes: "Newer notes" }, creation);
    await expect(
      f.repo.addPlace({ ...data, notes: "Offline text" }, creation),
    ).rejects.toBeInstanceOf(PlacesChangedError);
    expect((await f.repo.load()).places.map(({ data }) => data.notes)).toEqual(["Newer notes"]);
  });
  it("rewrites each imported record against the URL the server chose", async () => {
    const f = await renamed();
    await f.repo.importTimeline(input, undefined, new AbortController().signal);
    const snapshot = await f.repo.load();
    expect(snapshot.skipped).toBe(0);
    expect(snapshot.places).toHaveLength(1);
    expect(snapshot.visits).toHaveLength(1);
    expect(snapshot.journeys).toHaveLength(1);
    // Parsing succeeds only when the subject IRI names the document's own location.
    expect(snapshot.places[0]?.url).toContain("/assigned-");
    expect(snapshot.visits[0]?.data.place).toBe(entities.Place.subject(snapshot.places[0]!.url));
  });
  it("brings visits along when a restored place gets another address", async () => {
    const f = await renamed();
    await f.repo.importTimeline(input);
    const before = await f.repo.load();
    const deleted: DeletedRecord[] = [];
    await f.repo.removePlace(before.places[0]!, before.visits, (record) => deleted.push(record));
    await f.repo.restore(deleted);
    const after = await f.repo.load();
    expect(after.skipped).toBe(0);
    expect(after.places[0]!.url).not.toBe(before.places[0]!.url);
    expect(after.places[0]!.data).toEqual(before.places[0]!.data);
    expect(after.visits.map(({ data }) => data.place)).toEqual([
      entities.Place.subject(after.places[0]!.url),
    ]);
  });
  it("finds the version with a HEAD when the create response has none", async () => {
    const f = await renamed();
    const create = vi.mocked(f.storage.create).getMockImplementation()!;
    vi.mocked(f.storage.create).mockImplementation(async (...args) => ({
      ...(await create(...args)),
      etag: null,
    }));
    await f.repo.importTimeline(input);
    expect((await f.repo.load()).places).toHaveLength(1);
  });
  it.each([
    ["no version at all", "head-without-etag"],
    ["a vanished document", "head-missing"],
  ])("fails without a version to write against (%s)", async (_name, mode) => {
    const f = await renamed();
    const create = vi.mocked(f.storage.create).getMockImplementation()!;
    vi.mocked(f.storage.create).mockImplementation(async (...args) => ({
      ...(await create(...args)),
      etag: null,
    }));
    const original = vi.mocked(f.storage.head).getMockImplementation()!;
    vi.mocked(f.storage.head).mockImplementation(async (url, ...rest) => {
      if (!String(url).includes("/assigned-")) return original(url, ...rest);
      if (mode === "head-missing")
        throw new StorageError("not-found", { url: String(url), method: "HEAD", status: 404 });
      return { ...(await original(url, ...rest)), etag: null };
    });
    await expect(f.repo.importTimeline(input)).rejects.toThrow("version");
  });
  // sst-5o1d: the derived name is not found on a renaming server, so re-import matches the
  // server-named records by their import fields instead of duplicating them.
  it("does not duplicate records when the same timeline is imported again", async () => {
    const f = await renamed();
    await f.repo.importTimeline(input);
    const first = await f.repo.load();
    await f.repo.importTimeline(input);
    const again = await f.repo.load();
    expect(again.places.map((p) => p.url)).toEqual(first.places.map((p) => p.url));
    expect(again.visits.map((p) => p.url)).toEqual(first.visits.map((p) => p.url));
    expect(again.journeys.map((p) => p.url)).toEqual(first.journeys.map((p) => p.url));
    expect(again.skipped).toBe(0);
  });
  // sst-e4d4: the name and position were all that identified an imported place, so changing either
  // made the next import of the same file add it a second time, with its visits.
  it("finds an imported place again after it was renamed and moved", async () => {
    const f = await renamed();
    await f.repo.importTimeline(waypoint);
    const [before] = (await f.repo.load()).places;
    await f.repo.savePlace(before!, { name: "Our hut", latitude: 51, longitude: 2 });
    await f.repo.importTimeline(waypoint);
    const { places } = await f.repo.load();
    expect(places.map(({ url }) => url)).toEqual([before!.url]);
    expect(places[0]!.data).toMatchObject({ name: "Our hut", latitude: 51, longitude: 2 });
  });
  // A place in two of Google's lists only ever joined the list that was imported first.
  it("puts a place that is there already in the lists of the next file, and changes nothing else", async () => {
    const listed = (...lists: string[]) => ({
      ...waypoint,
      places: waypoint.places.map(({ id, data }) => ({ id, data: { ...data, lists } })),
    });
    const named = await fixture();
    await named.repo.initialize();
    for (const f of [await renamed(), named]) {
      await f.repo.importTimeline(waypoint);
      await f.repo.importTimeline(listed("Favourites"));
      const [before] = (await f.repo.load()).places;
      const ours = await f.repo.savePlace(before!, {
        name: "Our hut",
        notes: "Key under the mat",
        category: "home",
        saved: false,
        latitude: 51,
      });
      await f.repo.importTimeline(listed("Want to go", "favourites"));
      const [after, ...others] = (await f.repo.load()).places;
      expect(others).toEqual([]);
      const { lists, modified, ...rest } = after!.data;
      const { lists: _lists, modified: _modified, ...wanted } = ours.data;
      expect(rest).toEqual(wanted);
      expect([...lists!].sort()).toEqual(["Favourites", "Want to go"]);
      // With nothing to add, it asks no more of the server than a file without lists.
      const requests = async (file: typeof waypoint) => {
        vi.mocked(f.storage.read).mockClear();
        await f.repo.importTimeline(file);
        return vi.mocked(f.storage.read).mock.calls.length;
      };
      expect(await requests(listed("want to go"))).toBe(await requests(waypoint));
      expect((await f.repo.load()).places[0]!.etag).toBe(after!.etag);
    }
  });
  it("knows a list by its name, however its letters are written, and stops at twenty", () => {
    expect(missingLists(["A", "a", "Cafe\u0301"], ["Caf\u00e9", "b", "B", "A"])).toEqual(["B"]);
    const many = Array.from({ length: 19 }, (_, index) => `${index}`);
    expect(missingLists(many, ["x", "y"])).toEqual(["x"]);
    expect(missingLists([...many, "x", "z"], ["y"])).toEqual([]);
  });
  it("adds a list on top of a change made elsewhere in the same moment, and gives up after two", async () => {
    const f = await fixture();
    await f.repo.initialize();
    await f.repo.importTimeline(waypoint);
    const file = {
      ...waypoint,
      places: waypoint.places.map(({ id, data }) => ({ id, data: { ...data, lists: ["Tea"] } })),
    };
    const overtaken = async () => {
      throw new StorageError("precondition-failed", { url: "", method: "PUT", status: 412 });
    };
    vi.mocked(f.storage.write).mockImplementationOnce(overtaken);
    await f.repo.importTimeline(file);
    expect((await f.repo.load()).places[0]!.data.lists).toEqual(["Tea"]);
    file.places[0]!.data.lists = ["Coffee"];
    vi.mocked(f.storage.write).mockImplementationOnce(overtaken).mockImplementationOnce(overtaken);
    await expect(f.repo.importTimeline(file)).rejects.toThrow("precondition-failed");
  });
  it("still finds a place that was imported before keys were kept", async () => {
    const f = await renamed();
    const [{ data }] = waypoint.places as [(typeof waypoint.places)[0]];
    const old = await f.repo.addPlace(data);
    expect(old.data.importKey).toBeUndefined();
    await f.repo.importTimeline(waypoint);
    expect((await f.repo.load()).places.map(({ url }) => url)).toEqual([old.url]);
  });
  it("ignores unreadable and foreign files while looking for server-named records", async () => {
    const f = await renamed();
    const parent = `${root}places/places/`;
    await f.memory.create(parent, "not turtle", { name: "stray.ttl", contentType: "text/turtle" });
    await f.memory.create(parent, "<#a> <#b> <#c> .", {
      name: "other.ttl",
      contentType: "text/turtle",
    });
    await f.memory.create(parent, "x", { name: "note.txt", contentType: "text/plain" });
    await f.repo.importTimeline(input);
    await f.repo.importTimeline(input);
    expect((await f.repo.load()).places).toHaveLength(1);
  });
  // sst-5o1d: a failed rewrite leaves no misnamed document behind.
  it("removes the server-named document when rewriting it against its location fails", async () => {
    const f = await renamed();
    vi.mocked(f.storage.write).mockImplementationOnce(async () => {
      throw new StorageError("network", { url: "", method: "PUT", status: null });
    });
    await expect(f.repo.importTimeline(input)).rejects.toThrow();
    const listing = await f.memory.list(`${root}places/places/`);
    expect(listing.items.filter((item) => item.url.includes("/assigned-"))).toEqual([]);
    expect((await f.repo.load()).skipped).toBe(0);
  });
  it("reports the rewrite failure when removing the server-named document also fails", async () => {
    const f = await renamed();
    const failure = new StorageError("network", { url: "", method: "PUT", status: null });
    vi.mocked(f.storage.write).mockImplementationOnce(async () => {
      throw failure;
    });
    const remove = vi.spyOn(f.storage, "delete").mockImplementationOnce(async () => {
      throw new StorageError("network", { url: "", method: "DELETE", status: null });
    });
    await expect(f.repo.importTimeline(input)).rejects.toBe(failure);
    expect(remove).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["the container itself", (parent: string) => parent],
    ["another folder", () => `${root}places/visits/stray.ttl`],
    ["a query", (parent: string) => `${parent}x.ttl?q=1`],
    ["a fragment", (parent: string) => `${parent}x.ttl#frag`],
  ])("refuses a location in %s", async (_name, assign) => {
    const f = await fixture();
    await f.repo.initialize();
    const create = vi.mocked(f.storage.create).getMockImplementation()!;
    vi.mocked(f.storage.create).mockImplementation(async (parent, ...rest) => ({
      ...(await create(parent, ...rest)),
      url: assign(parent),
    }));
    await expect(f.repo.importTimeline(input)).rejects.toThrow("unexpected location");
  });
  it("never writes an access document itself", () => {
    const source = readFileSync(new URL("../src/repository.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/writeWac|writeAcp|ownerPolicy|\$\{[^}]*\}\.(acl|acr)/);
  });
});

describe("trusted access configuration", () => {
  function required<T>(value: T | null | undefined): T {
    if (value === undefined || value === null) throw new Error("Missing test fixture value");
    return value;
  }
  const collection = `${root}places/places/`;
  const index = `${root}settings/privateTypeIndex.ttl`;
  const policyPuts = (f: Awaited<ReturnType<typeof fixture>>) =>
    f.transport.mock.calls.filter(([, init]) => init?.method === "PUT");
  const noWrites = (f: Awaited<ReturnType<typeof fixture>>) => {
    expect(policyPuts(f)).toEqual([]);
    for (const method of ["create", "write", "writeRdf", "delete"] as const)
      expect(f.storage[method]).not.toHaveBeenCalled();
  };
  it.each([
    ["css", "acl"],
    ["css", `${ACP}accessControl`],
    ["ess", "acl"],
  ] as const)("verifies %s folders and records through %s, resumes and preserves edits", async (acpDialect, rel) => {
    const f = await fixture(acpDialect, rel);
    const repo = await openPlacesRepository({
      storage: f.storage,
      storageUrl: root,
      owner,
      fetch: f.transport,
      acpDialect,
    });
    expect(await repo.initialize()).toEqual({});
    expect((await f.memory.readRdf(index)).dataset.size).toBeGreaterThan(1);
    const stop = new AbortController();
    await expect(
      repo.importTimeline(
        input,
        (done) => {
          if (done === 1) stop.abort();
        },
        stop.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    const first = await repo.load();
    expect(first.places).toHaveLength(1);
    expect(first.visits).toEqual([]);
    const record = required(first.places[0]);
    const edited = await repo.savePlace(record, { name: "My park" });
    await expect(repo.savePlace(record, { name: "Stale" })).rejects.toThrow("changed elsewhere");
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const snapshot = await f.repo.load();
    expect(snapshot.places).toEqual([edited]);
    expect(snapshot.visits).toHaveLength(1);
    expect(snapshot.visits[0]?.data.place).toBe(entities.Place.subject(record.url));
    expect(snapshot.journeys).toHaveLength(1);
    expect(snapshot.skipped).toBe(0);
    const creates = vi
      .mocked(f.storage.create)
      .mock.calls.filter(([, , opts]) => opts?.name?.endsWith(".ttl"));
    expect(creates.map(([, body]) => body)).toEqual(["", "", ""]);
    expect(policyPuts(f)).toHaveLength(11);
    for (const [url, init] of policyPuts(f)) {
      expect(new Headers(init?.headers).get("if-none-match")).toBe("*");
      expect(String(url)).toMatch(/\.acr$/);
      expect(
        await actual.checkOwnerOnly({
          storage: {
            ...f.storage,
            head: async (...args) => {
              const result = await f.storage.head(...args);
              return {
                ...result,
                links: new Map([
                  ...result.links,
                  [rel, required(result.links.get(rel.toLowerCase()))],
                ]),
              };
            },
          },
          url: String(url).slice(0, -4),
          ownerWebId: owner,
          acpDialect,
        }),
      ).toEqual({ private: true });
    }
  });
  it("keeps WAC semantics when the host also supplies an ACP dialect", async () => {
    const f = await fixture();
    const repo = createPlacesRepository(f.storage, f.transport, owner, { acpDialect: "ess" });
    expect(await repo.initialize()).toEqual({});
    await repo.importTimeline(input);
    expect((await repo.load()).places).toHaveLength(1);
    expect(policyPuts(f).map(([url]) => String(url))).toEqual(
      Array(8).fill(expect.stringMatching(/\.acl$/)),
    );
  });
  it.each([
    "unknown",
    "absent",
    "invalid",
    "wrong",
    "lws",
    "mixed",
    "shared-members",
    "ambiguous",
  ])("refuses %s evidence before writing", async (scenario) => {
    const f = await fixture("css");
    if (scenario === "unknown") f.storage.features.accessControl.state = "unknown";
    if (scenario === "lws") Object.defineProperty(f.storage, "protocol", { value: "lws" });
    if (scenario === "mixed" || scenario === "shared-members") {
      const url = `${root}.acr`;
      const current = await f.memory.read(url);
      const extra =
        scenario === "mixed"
          ? await writeWac(ownerPolicy(owner, true), root, url)
          : await writeAcp(
              ownerPolicy("https://stranger.example/me", true),
              root,
              url,
              "css",
              `${url}-other`,
            );
      await f.memory.write(url, (await current.text()) + extra, {
        ifMatch: required(current.etag),
        contentType: "text/turtle",
      });
    }
    if (scenario === "ambiguous") {
      const head = f.storage.head;
      f.storage.head = async (...args) => {
        const info = await head(...args);
        return {
          ...info,
          links: new Map([
            ...info.links,
            [`${ACP}accessControl`.toLowerCase(), [{ target: `${root}other`, params: {} }]],
          ]),
        };
      };
    }
    const acpDialect =
      scenario === "absent"
        ? undefined
        : scenario === "invalid"
          ? ("other" as AcpDialect)
          : scenario === "wrong"
            ? "ess"
            : "css";
    const repo = createPlacesRepository(f.storage, f.transport, owner, { acpDialect });
    await expect(repo.initialize()).rejects.toThrow();
    await expect(repo.importTimeline(input)).rejects.toThrow("Open private");
    noWrites(f);
  });
  it("skips an overridden file, refuses to edit or resume it, and warns on a shared private index", async () => {
    const f = await fixture("css");
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const place = required((await f.repo.load()).places[0]);
    for (const url of [place.url, index]) {
      const acr = `${url}.acr`;
      await f.memory.write(acr, await writeAcp(ownerPolicy("https://other.example/me"), url, acr), {
        ifMatch: required((await f.memory.head(acr)).etag),
        contentType: "text/turtle",
      });
    }
    vi.clearAllMocks();
    await expect(f.repo.savePlace(place, { notes: "Secret" })).rejects.toThrow(PlacesPrivacyError);
    await expect(f.repo.importTimeline(input)).rejects.toThrow(PlacesPrivacyError);
    expect(vi.mocked(f.storage.read).mock.calls.some(([url]) => url === place.url)).toBe(false);
    expect(await f.repo.load()).toMatchObject({ places: [], skipped: 1 });
    expect(await f.repo.initialize()).toMatchObject({
      registrationWarning: expect.stringContaining("Type Index"),
    });
    noWrites(f);
  });
  it("only writes a record after independently confirming its own ACR and removes a failed empty create conditionally", async () => {
    const f = await fixture("css");
    await f.repo.initialize();
    const url = `${collection}${await importId(required(input.places[0]).id)}.ttl`;
    const acr = `${url}.acr`;
    const transport = required(f.transport.getMockImplementation());
    f.transport.mockImplementation(async (target, init) => {
      if (String(target) === acr && init?.method === "PUT") {
        expect(await (await f.memory.read(url)).text()).toBe("");
        return transport(target, {
          ...init,
          body: await writeAcp(ownerPolicy("https://other.example/me"), url, acr),
        });
      }
      return transport(target, init);
    });
    await expect(f.repo.importTimeline(input)).rejects.toThrow(PlacesPrivacyError);
    expect(f.storage.write).not.toHaveBeenCalled();
    expect(f.storage.delete).toHaveBeenCalledWith(url, {
      ifMatch: expect.stringMatching(/^".+"$/),
    });
    await expect(f.memory.head(url)).rejects.toMatchObject({ code: "not-found" });
    f.transport.mockImplementation(transport);
    // The memory pod keeps the orphaned ACR. Its owner must fix it before retrying.
    await expect(f.repo.importTimeline(input)).rejects.toThrow(PlacesPrivacyError);
    await f.memory.delete(acr, { ifMatch: required((await f.memory.head(acr)).etag) });
    await f.repo.importTimeline(input);
    expect((await f.repo.load()).places).toHaveLength(1);
  });
  it.each([
    "resource",
    "members",
  ] as const)("checks public root Read in %s scope", async (scope) => {
    const f = await fixture("css");
    const rootPolicy = ownerPolicy(owner, true);
    rootPolicy.grants.push({
      ...required(rootPolicy.grants[0]),
      who: [[{ kind: "public" }]],
      modes: new Set(["read"]),
      appliesTo: scope,
    });
    const url = `${root}.acr`;
    await f.memory.write(url, await writeAcp(rootPolicy, root, url), {
      ifMatch: required((await f.memory.head(url)).etag),
      contentType: "text/turtle",
    });
    if (scope === "members") {
      await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
      noWrites(f);
    } else {
      expect(await f.repo.initialize()).toEqual({});
      await f.repo.importTimeline(input);
      expect((await f.repo.load()).places).toHaveLength(1);
    }
  });
  it("never replaces an ACR created between initial discovery and role planning", async () => {
    const f = await fixture("css");
    const transport = required(f.transport.getMockImplementation());
    const url = `${root}places/`;
    const acr = `${url}.acr`;
    const winner = await writeAcp(ownerPolicy("https://other.example/me", true), url, acr);
    f.transport.mockImplementationOnce(async (...args) => {
      await f.memory.create(url, winner, { name: ".acr", contentType: "text/turtle" });
      return transport(...args);
    });
    await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
    expect(policyPuts(f)).toEqual([]);
    expect(await (await f.memory.read(acr)).text()).toBe(winner);
  });
  it.each([
    true,
    false,
  ])("checks an assigned file's body with a follow-up validator (changed=%s)", async (changed) => {
    const f = await fixture("ess");
    await f.repo.initialize();
    const url = `${collection}assigned.ttl`;
    vi.mocked(f.storage.create).mockImplementationOnce(async (parent, body, options) => {
      const result = await f.memory.create(parent, body, { ...options, name: "assigned.ttl" });
      if (changed)
        await f.memory.write(url, "x", {
          ifMatch: required(result.etag),
          contentType: "text/turtle",
        });
      return { ...result, etagSource: "follow-up", etag: '"later"' };
    });
    if (changed) {
      await expect(f.repo.importTimeline(input)).rejects.toThrow("no longer empty");
      expect(f.storage.write).not.toHaveBeenCalled();
      expect(f.storage.delete).not.toHaveBeenCalled();
      expect(await (await f.memory.read(url)).text()).toBe("x");
    } else {
      await f.repo.importTimeline(input);
      const snapshot = await f.repo.load();
      expect(snapshot.places[0]?.url).toBe(url);
      expect(snapshot.visits[0]?.data.place).toBe(entities.Place.subject(url));
    }
  });
  it("does not seal another folder when a fixed-name container is renamed", async () => {
    const f = await fixture("css");
    vi.mocked(f.storage.create).mockImplementationOnce((parent, body, options) =>
      f.memory.create(parent, body, { ...options, name: "assigned" }),
    );
    await expect(f.repo.initialize()).rejects.toThrow("requested location");
    expect(policyPuts(f)).toEqual([]);
  });
  it("does not reuse an earlier ACP decision after a model change", async () => {
    const f = await fixture("css");
    await f.repo.initialize();
    vi.clearAllMocks();
    f.storage.features.accessControl.detail.model = "wac";
    await expect(f.repo.importTimeline(input)).rejects.toThrow("supported owner-only");
    noWrites(f);
  });
  it("rechecks inheritance without the container cache before the private index write", async () => {
    const f = await fixture("css");
    const acr = `${root}.acr`;
    let changed = false;
    vi.mocked(f.storage.readRdf).mockImplementation(async (...args) => {
      const result = await f.memory.readRdf(...args);
      if (args[0] === index) {
        changed = true;
        await f.memory.write(
          acr,
          await writeAcp(ownerPolicy("https://other.example/me", true), root, acr),
          {
            ifMatch: required((await f.memory.head(acr)).etag),
            contentType: "text/turtle",
          },
        );
      }
      return result;
    });
    expect(await f.repo.initialize()).toMatchObject({
      registrationWarning: expect.stringContaining("Type Index"),
    });
    expect(changed).toBe(true);
    expect(f.storage.writeRdf).not.toHaveBeenCalled();
  });
  it.each([
    "mismatched",
    "mixed",
  ])("does not provision WAC when the root is %s", async (scenario) => {
    const f = await fixture();
    const url = `${root}.acl`;
    const current = await f.memory.read(url);
    const body =
      (scenario === "mixed" ? await current.text() : "") +
      (await writeAcp(ownerPolicy(owner, true), root, url));
    await f.memory.write(url, body, {
      ifMatch: required(current.etag),
      contentType: "text/turtle",
    });
    await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
    noWrites(f);
  });
  it("refuses ambiguous WAC root links even when the empty Places folder exists", async () => {
    const f = await fixture();
    await f.memory.create(root, null, { name: "places", kind: "container" });
    const head = f.storage.head;
    f.storage.head = async (...args) => {
      const result = await head(...args);
      if (args[0] !== root) return result;
      return {
        ...result,
        links: new Map([
          ...result.links,
          [`${ACP}accessControl`, [{ target: `${root}.acr`, params: {} }]],
        ]),
      };
    };
    await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
    expect(policyPuts(f)).toEqual([]);
    expect(f.storage.create).not.toHaveBeenCalled();
  });
  it.each([
    "kind",
    "url",
  ])("refuses an unexpected %s before provisioning an ACR", async (problem) => {
    const f = await fixture("css");
    const original = required(vi.mocked(f.storage.head).getMockImplementation());
    vi.mocked(f.storage.head).mockImplementation(async (...args) => {
      const info = await original(...args);
      if (args[0] !== `${root}places/`) return info;
      return problem === "kind" ? { ...info, kind: "resource" } : { ...info, url: root };
    });
    await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
    expect(policyPuts(f)).toEqual([]);
  });
});

describe("opening Places to show it", () => {
  const collection = `${root}places/places/`;
  /** An existing history, and a second repository that opens it. */
  async function reopening() {
    const f = await fixture();
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const onRegistrationWarning = vi.fn();
    const repo = createPlacesRepository(f.storage, f.transport, owner, {
      opening: { onRegistrationWarning },
    });
    vi.mocked(f.storage.create).mockClear();
    return { ...f, repo, onRegistrationWarning, listed: vi.spyOn(f.storage, "listAll") };
  }
  const share = async (f: Awaited<ReturnType<typeof fixture>>, url: string) => {
    const acl = `${url}.acl`;
    const current = await f.memory.head(acl);
    await f.memory.write(
      acl,
      await writeWac(ownerPolicy("https://stranger.example/me", true), url, acl),
      { contentType: "text/turtle", ifMatch: current.etag ?? "missing" },
    );
  };
  const listings = (f: { listed: { mock: { calls: unknown[][] } } }) =>
    f.listed.mock.calls.filter(([url]) => url === collection).length;

  it("reads the history once, with each policy read once, and checks afresh next time", async () => {
    const f = await reopening();
    vi.mocked(f.storage.read).mockClear();
    expect(await f.repo.initialize()).toEqual({});
    const snapshot = await f.repo.load();
    expect(snapshot).toMatchObject({ skipped: 0 });
    expect([snapshot.places, snapshot.visits, snapshot.journeys].map((all) => all.length)).toEqual([
      1, 1, 1,
    ]);
    expect(listings(f)).toBe(1);
    const policies = vi
      .mocked(f.storage.read)
      .mock.calls.map(([url]) => url)
      .filter((url) => url.startsWith(`${root}places/`) && url.endsWith(".acl"));
    expect(new Set(policies).size).toBe(policies.length);
    await share(f, collection);
    await expect(f.repo.load()).rejects.toThrow(PlacesPrivacyError);
  });
  // Every lost connection used to be reported as storage that others might see.
  it("tells a lost connection from access that has changed", async () => {
    const f = await reopening();
    await f.repo.initialize();
    await f.repo.load();
    const lost = (url: string) => new StorageError("network", { method: "GET", url });
    const [head, read] = [vi.mocked(f.storage.head), vi.mocked(f.storage.read)];
    const [answerHead, answerRead] = [head.getMockImplementation(), read.getMockImplementation()];
    if (!answerHead || !answerRead) throw new Error("Missing storage");
    const offline = (answers: (url: string) => boolean) => {
      head.mockImplementation(async (url, ...rest) => {
        if (answers(url)) return answerHead(url, ...rest);
        throw lost(url);
      });
      read.mockImplementation(async (url, ...rest) => {
        if (answers(url)) return answerRead(url, ...rest);
        throw lost(url);
      });
    };
    offline(() => false);
    // The listing still answers, so nothing explains the checks: that is no proof of privacy.
    await expect(f.repo.load()).rejects.toThrow(PlacesPrivacyError);
    // A generator that fails before its first entry.
    f.listed.mockImplementation((url) => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(lost(url)) }),
    }));
    await expect(f.repo.load()).rejects.toMatchObject({ code: "network" });
    // One folder that is known to be shared outweighs whatever else could not be asked.
    await share(f, `${root}places/journeys/`);
    offline((url) => !url.startsWith(collection));
    await expect(f.repo.load()).rejects.toThrow(PlacesPrivacyError);
  });
  it("doesn't wait for registration, and hands its warning over", async () => {
    const f = await reopening();
    await f.transport(`${root}settings/privateTypeIndex.ttl.acl`, {
      method: "PUT",
      body: await writeWac(
        ownerPolicy("https://stranger.example/me"),
        `${root}settings/privateTypeIndex.ttl`,
        `${root}settings/privateTypeIndex.ttl.acl`,
      ),
    });
    expect(await f.repo.initialize()).toEqual({});
    expect(f.onRegistrationWarning).not.toHaveBeenCalled();
    expect((await f.repo.load()).places).toHaveLength(1);
    await vi.waitFor(() =>
      expect(f.onRegistrationWarning).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("Type Index"),
      ),
    );
  });
  it("never hands out what it read when a folder turns out to be shared", async () => {
    const f = await reopening();
    await share(f, `${root}places/journeys/`);
    await expect(f.repo.initialize()).rejects.toThrow(PlacesPrivacyError);
    expect(listings(f)).toBe(1);
    await expect(f.repo.load()).rejects.toThrow("Open private");
    expect(f.storage.create).not.toHaveBeenCalled();
  });
  it("provisions an empty pod, then loads it", async () => {
    const f = await fixture();
    const repo = createPlacesRepository(f.storage, f.transport, owner, {
      opening: { onRegistrationWarning: vi.fn() },
    });
    expect(await repo.initialize()).toEqual({});
    expect(await repo.load()).toEqual({ places: [], visits: [], journeys: [], skipped: 0 });
    expect(
      await checkOwnerOnly({ storage: f.storage, url: collection, ownerWebId: owner }),
    ).toEqual({ private: true });
  });
  it("still refuses an existing folder that only inherits its privacy and holds files", async () => {
    const f = await reopening();
    const acl = await f.memory.head(`${collection}.acl`);
    await f.memory.delete(`${collection}.acl`, { ifMatch: acl.etag ?? "missing" });
    await expect(f.repo.initialize()).rejects.toThrow("Make this Places folder private");
  });
  it("drops what it read once this repository imports or saves", async () => {
    const f = await reopening();
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const [place] = (await f.repo.load()).places;
    if (!place) throw new Error("Missing place");
    await f.repo.initialize();
    await f.repo.savePlace(place, { name: "Renamed" });
    expect((await f.repo.load()).places[0]?.data.name).toBe("Renamed");
  });
  it("reads at most twelve files at once and keeps the listing's order", async () => {
    const f = await fixture();
    await f.repo.initialize();
    for (let i = 0; i < 40; i++) {
      const name = `${i}.ttl`;
      await f.memory.create(
        collection,
        await entities.Place.serialize(collection + name, {
          ...(input.places[0] as (typeof input.places)[number]).data,
          name: `Place ${i}`,
        }),
        { name, contentType: "text/turtle" },
      );
    }
    const listed: string[] = [];
    for await (const { url } of f.memory.listAll(collection))
      if (url.endsWith(".ttl")) listed.push(url);
    let active = 0;
    let peak = 0;
    vi.mocked(f.storage.read).mockImplementation(async (...args) => {
      if (!args[0].endsWith(".ttl")) return f.memory.read(...args);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 12 - (peak % 12)));
      active--;
      return f.memory.read(...args);
    });
    expect((await f.repo.load()).places.map(({ url }) => url)).toEqual(listed);
    expect(peak).toBe(12);
  });
  it("counts a listed file outside the pod as skipped without asking for it", async () => {
    const f = await fixture();
    await f.repo.initialize();
    const foreign = "https://elsewhere.example/one.ttl";
    const listAll = f.storage.listAll.bind(f.storage);
    f.storage.listAll = async function* (url, options) {
      yield* listAll(url, options);
      if (url === collection)
        yield {
          url: foreign,
          kind: "resource",
          contentType: null,
          size: null,
          modified: null,
          etag: null,
          displayName: null,
          types: [],
        };
    };
    expect(await f.repo.load()).toMatchObject({ places: [], skipped: 1 });
    expect(vi.mocked(f.storage.read).mock.calls.some(([url]) => url === foreign)).toBe(false);
  });
});

describe("sameImportedRecord (sst-5o1d)", () => {
  const at = new Date("2026-11-11T09:00:00Z");
  const later = new Date("2026-11-11T10:00:00Z");
  const place = {
    name: "Park",
    latitude: 50.1,
    longitude: -1.2,
    category: "other",
    saved: false,
  } as PlaceData;
  it("matches places by external id, else by rounded coordinates and name", () => {
    expect(
      sameImportedRecord("Place", { ...place, externalId: "a" }, { ...place, externalId: "a" }),
    ).toBe(true);
    expect(sameImportedRecord("Place", { ...place, externalId: "a" }, place)).toBe(false);
    expect(
      sameImportedRecord("Place", place, { ...place, name: "PARK", latitude: 50.100001 }),
    ).toBe(true);
    expect(sameImportedRecord("Place", place, { ...place, longitude: -1.3 })).toBe(false);
    expect(sameImportedRecord("Place", place, { ...place, latitude: 51 })).toBe(false);
    expect(sameImportedRecord("Place", place, { ...place, name: "Pond" })).toBe(false);
  });
  it("matches places by the key their import kept, when both have one", () => {
    const kept = { ...place, importKey: "k", externalId: "a" };
    expect(sameImportedRecord("Place", { ...kept, name: "Pond" }, kept)).toBe(true);
    expect(sameImportedRecord("Place", { ...kept, importKey: "other" }, kept)).toBe(false);
    expect(sameImportedRecord("Place", { ...place, externalId: "a" }, kept)).toBe(true);
  });
  it("matches visits and journeys by their import fields", () => {
    const visit = { place: "https://p/x#it", startTime: at, endTime: later, source: "manual" };
    expect(sameImportedRecord("Visit", visit as never, { ...visit } as never)).toBe(true);
    expect(
      sameImportedRecord("Visit", visit as never, { ...visit, place: "https://p/y#it" } as never),
    ).toBe(false);
    expect(
      sameImportedRecord("Visit", visit as never, { ...visit, startTime: later } as never),
    ).toBe(false);
    expect(sameImportedRecord("Visit", visit as never, { ...visit, endTime: at } as never)).toBe(
      false,
    );
    const journey = {
      startTime: at,
      endTime: later,
      startLatitude: 1,
      startLongitude: 2,
      endLatitude: 3,
      endLongitude: 4,
      activityType: "walking",
      distance: 1,
      source: "manual",
    };
    expect(sameImportedRecord("Journey", journey as never, { ...journey } as never)).toBe(true);
    for (const change of [
      { startTime: later },
      { endTime: at },
      { activityType: "cycling" },
      { startLatitude: 9 },
      { startLongitude: 9 },
      { endLatitude: 9 },
      { endLongitude: 9 },
    ])
      expect(
        sameImportedRecord("Journey", journey as never, { ...journey, ...change } as never),
      ).toBe(false);
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("adding, correcting and deleting by hand", () => {
  const cafe: Omit<PlaceData, "created" | "modified"> = {
    name: "Café",
    latitude: 51.05,
    longitude: 3.72,
    category: "food",
    saved: true,
  };
  const visit = {
    source: "manual" as const,
    startTime: new Date("2026-12-01T10:00:00Z"),
    endTime: new Date("2026-12-01T11:00:00Z"),
    confidence: 0.4,
  };
  async function shareFile(f: Awaited<ReturnType<typeof fixture>>, url: string) {
    await f.transport(`${url}.acl`, {
      method: "PUT",
      headers: { "if-none-match": "*" },
      body: await writeWac(ownerPolicy("https://stranger.example/me", true), url, `${url}.acl`),
    });
  }
  it("adds a place and a visit, corrects them, and deletes them together", async () => {
    const f = await fixture();
    await expect(f.repo.addPlace(cafe)).rejects.toThrow("Open private");
    await f.repo.initialize();
    const place = await f.repo.addPlace(cafe);
    expect(place).toEqual((await f.repo.load()).places[0]);
    expect(place.data).toMatchObject({ ...cafe, created: expect.any(Date) });
    // The same place added again is a second place: only imports are merged.
    const twin = await f.repo.addPlace(cafe);
    expect(twin.url).not.toBe(place.url);

    const logged = await f.repo.addVisit(place.url, visit);
    expect(logged.url).toContain("/visits/2026/12/");
    expect(logged.data).toEqual({ ...visit, place: entities.Place.subject(place.url) });
    const corrected = await f.repo.saveVisit(logged, {
      endTime: new Date("2026-12-01T12:00:00Z"),
      notes: "Lunch",
      confidence: undefined,
    });
    expect(corrected.data).toEqual({
      place: logged.data.place,
      source: "manual",
      startTime: visit.startTime,
      endTime: new Date("2026-12-01T12:00:00Z"),
      notes: "Lunch",
    });
    await expect(
      f.repo.saveVisit(corrected, { endTime: new Date("2026-12-01T09:00:00Z") }),
    ).rejects.toThrow("End must follow start");

    const moved = await f.repo.savePlace(place, {
      address: "Ghent",
      latitude: 51.06,
      notes: undefined,
    });
    expect(moved.data).toMatchObject({ address: "Ghent", latitude: 51.06, longitude: 3.72 });
    expect((await f.repo.savePlace(moved, { address: undefined })).data).not.toHaveProperty(
      "address",
    );

    const now = await f.repo.load();
    const target = now.places.find((item) => item.url === place.url)!;
    await expect(
      f.repo.removePlace(now.places.find((item) => item.url === twin.url)!, now.visits),
    ).rejects.toThrow("another place");
    const removed: string[] = [];
    await f.repo.removePlace(target, now.visits, ({ url }) => removed.push(url));
    expect(removed).toEqual([logged.url, place.url]);
    expect(await f.repo.load()).toMatchObject({ places: [{ url: twin.url }], visits: [] });
    await f.repo.removePlace(twin, []);
    expect((await f.repo.load()).places).toEqual([]);
  });
  // An undo that wrote the known fields again would lose what other apps had added.
  it("keeps the names of a place's lists, replaces them, and clears them", async () => {
    const f = await fixture();
    await f.repo.initialize();
    const added = await f.repo.addPlace({ ...cafe, lists: ["Want to go", "Ghent"] });
    expect(new Set(added.data.lists)).toEqual(new Set(["Want to go", "Ghent"]));
    const fewer = await f.repo.savePlace(added, { lists: ["Ghent"] });
    expect(fewer.data.lists).toEqual(["Ghent"]);
    expect((await f.repo.load()).places[0]!.data.lists).toEqual(["Ghent"]);
    const none = await f.repo.savePlace(fewer, { lists: undefined });
    expect(none.data.lists ?? []).toEqual([]);
    expect(none.data.name).toBe(cafe.name);
  });
  it("puts deleted records back as they were, at the same addresses", async () => {
    const f = await fixture();
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const start = await f.repo.load();
    const [place] = start.places;
    const visits = start.visits.filter(
      ({ data }) => data.place === entities.Place.subject(place!.url),
    );
    const note = `<${place!.url}#note> <https://other.example/says> "Keep me" .`;
    const file = await f.memory.read(place!.url);
    await f.memory.write(place!.url, `${await file.text()}\n${note}`, {
      ifMatch: file.etag!,
      contentType: "text/turtle",
    });
    const before = await f.repo.load();
    const deleted: DeletedRecord[] = [];
    await f.repo.removePlace(
      before.places.find(({ url }) => url === place!.url)!,
      before.visits.filter(({ url }) => visits.some((visit) => visit.url === url)),
      (record) => deleted.push(record),
    );
    deleted.push(await f.repo.removeJourney(before.journeys[0]!));
    expect(await f.repo.load()).toMatchObject({ visits: [], journeys: [] });
    const restored: RestoredRecord[] = [];
    await f.repo.restore(deleted, (record) => restored.push(record));
    expect(restored.map(({ kind }) => kind)).toEqual(["Place", "Visit", "Journey"]);
    const plain = ({ places, visits: all, journeys }: PlacesSnapshot) =>
      [...places, ...all, ...journeys].map(({ url, data }) => ({ url, data }));
    const after = await f.repo.load();
    expect(plain(after)).toEqual(plain(before));
    expect(after.places).toContainEqual(restored[0]!.record);
    expect(await (await f.memory.read(place!.url)).text()).toContain("Keep me");
    // Doing it twice adds nothing twice.
    await f.repo.restore(deleted);
    expect(plain(await f.repo.load())).toEqual(plain(before));
    await expect(f.repo.restore([{ ...deleted[0]!, url: `${root}profile/card` }])).rejects.toThrow(
      "outside this collection",
    );
  });
  it("deletes a journey and a visit only as the version that was seen", async () => {
    const f = await fixture();
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const { journeys, visits } = await f.repo.load();
    await expect(f.repo.removeJourney({ ...journeys[0]!, etag: '"old"' })).rejects.toThrow(
      "changed elsewhere",
    );
    await f.repo.removeJourney(journeys[0]!);
    expect(f.storage.delete).toHaveBeenLastCalledWith(journeys[0]!.url, {
      ifMatch: journeys[0]!.etag,
    });
    await f.repo.removeVisit(visits[0]!);
    expect(await f.repo.load()).toMatchObject({ journeys: [], visits: [] });
  });
  it("refuses records outside their own folder", async () => {
    const f = await fixture();
    await f.repo.initialize();
    await f.repo.importTimeline(input);
    const { places, visits, journeys } = await f.repo.load();
    const outside = "outside this collection";
    await expect(f.repo.removeVisit({ ...visits[0]!, url: places[0]!.url })).rejects.toThrow(
      outside,
    );
    await expect(f.repo.removeJourney({ ...journeys[0]!, url: visits[0]!.url })).rejects.toThrow(
      outside,
    );
    await expect(
      f.repo.removeVisit({ ...visits[0]!, url: `${root}places/visits/a/b/c/d.ttl` }),
    ).rejects.toThrow(outside);
    await expect(f.repo.addVisit(`${root}profile/card`, visit)).rejects.toThrow(outside);
    await expect(f.repo.addVisit(places[0]!.url, visit)).resolves.toBeDefined();
  });
  it("refuses to change or use a record that has been shared", async () => {
    const f = await fixture();
    await f.repo.initialize();
    const place = await f.repo.addPlace(cafe);
    const logged = await f.repo.addVisit(place.url, visit);
    await shareFile(f, logged.url);
    await expect(f.repo.removePlace(place, [logged])).rejects.toThrow(PlacesPrivacyError);
    await expect(f.repo.saveVisit(logged, { notes: "Hello" })).rejects.toThrow(PlacesPrivacyError);
    // The place stays while one of its visits could not be deleted.
    expect((await f.repo.load()).places).toHaveLength(1);
    await shareFile(f, place.url);
    await expect(f.repo.addVisit(place.url, visit)).rejects.toThrow(PlacesPrivacyError);
  });
  it("reports a place or new record it cannot read back", async () => {
    const f = await fixture();
    await f.repo.initialize();
    await f.memory.create(`${root}places/places/`, "", {
      name: "empty.ttl",
      contentType: "text/turtle",
    });
    await expect(f.repo.addVisit(`${root}places/places/empty.ttl`, visit)).rejects.toThrow(
      "missing place",
    );
    vi.mocked(f.storage.create).mockImplementationOnce((parent, _body, options) =>
      f.memory.create(parent, "", options),
    );
    await expect(f.repo.addPlace(cafe)).rejects.toThrow("Cannot read the saved place");
  });
});
