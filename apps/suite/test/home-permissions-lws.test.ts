// AUTHORED-BY Claude Opus 5.5
// Home Permissions on an LWS storage (sst-65b3): grants read from the storage's ODRL grants
// service through pod-access, and a grant's expiry changed by re-sharing, over the in-memory
// LWS storage from @jeswr/storage-client.
import { createAccessClient } from "@jeswr/pod-access";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  changeLwsExpiry,
  isLwsGrantStorage,
  LwsGrantChangedError,
  loadLwsPermissions,
  lwsSubject,
} from "../src/apps/home/lib/permissions/lws";
import { UnsupportedAccessError } from "../src/apps/home/lib/permissions/vocab";

const ROOT = "https://storage.example/root/";
const ID = "https://storage.example/";
const OWNER = "https://id.example/owner";
const BOB = "https://id.example/bob";
const LWS = "https://www.w3.org/ns/lws#";
const PURPOSE = "https://w3id.org/dpv#ServiceProvision";
const BOOKMARK = "http://www.w3.org/2002/01/bookmark#Bookmark";
const LATER = new Date("2031-01-01T00:00:00.000Z");

async function setup() {
  const memory = createMemoryStorage({ protocol: "lws", root: ROOT, pageSize: 2 });
  const grants = (await memory.create(ROOT, null, { kind: "container" })).url;
  const requests = (await memory.create(ROOT, null, { kind: "container" })).url;
  const folder = (await memory.create(ROOT, null, { kind: "container", name: "notes" })).url;
  const note = (await memory.create(folder, "hi", { contentType: "text/plain" })).url;
  const other = (await memory.create(ROOT, "x", { contentType: "text/plain" })).url;
  memory.features.accessControl = {
    state: "available",
    evidence: "fixture",
    detail: { model: "odrl-grants" },
  };
  for (const [key, endpoint] of [
    ["accessGrants", grants],
    ["accessRequests", requests],
  ] as const)
    memory.features[key] = {
      state: "available",
      evidence: "fixture",
      detail: { endpoint, profiles: [`${LWS}AccessProfile`] },
    };
  const storage: StorageClient = {
    ...memory,
    // The listing names the note's data type, as an LWS `type` would.
    listAll: (container, opts) =>
      (async function* () {
        for await (const entry of memory.listAll(container, opts))
          yield entry.url === note ? { ...entry, types: ["urn:other", BOOKMARK] } : entry;
      })(),
    delete: vi.fn(memory.delete),
  };
  const access = createAccessClient({ storage, storageId: ID });
  return { memory, storage, access, grants, folder, note, other };
}

describe("reading LWS grants", () => {
  it("lists each resource's grants with the expiry and purpose the storage enforces", async () => {
    const { storage, access, grants, folder, note, other } = await setup();
    await access.share(
      note,
      { agent: BOB, modes: ["read", "delete"], expires: LATER, purpose: PURPOSE },
      {},
    );
    await access.share(other, { agent: { public: true }, modes: ["read"] }, {});
    await access.share(folder, { agent: OWNER, modes: ["read", "write"] }, {});
    const snapshot = await loadLwsPermissions({ storage, storageId: ID, webId: OWNER });
    expect(snapshot.failures).toEqual([]);
    expect(snapshot.truncated).toBe(false);
    expect(snapshot.summary.publicItems).toBe(1);
    const bob = snapshot.rows.find((row) => row.id === BOB);
    expect(bob?.lines).toHaveLength(1);
    const [line] = bob?.lines ?? [];
    expect(line).toMatchObject({
      expiresAt: LATER.toISOString(),
      purpose: { iri: PURPOSE, label: expect.any(String) },
      modes: ["read"],
      dataType: { id: expect.any(String) },
    });
    expect(line?.resources).toEqual([
      expect.objectContaining({
        url: note,
        system: "lws",
        source: expect.stringContaining(grants),
      }),
    ]);
    // The owner's own grant and the service containers are never listed.
    expect(snapshot.rows.map((row) => row.id).sort()).toEqual([BOB, "public"].sort());
    // The folder takes its single child's data type.
    expect(
      (await loadLwsPermissions({ storage, storageId: ID, webId: BOB })).rows.find(
        (row) => row.id === OWNER,
      )?.lines[0]?.dataType,
    ).toEqual(line?.dataType);
  });

  it("uses Type Index classes, and labels an unknown purpose with its IRI", async () => {
    const { storage, access, other, folder } = await setup();
    await access.share(other, { agent: BOB, modes: ["read"], purpose: "https://p.example/x" }, {});
    // Without an access requests service, only the grants service is left out of the listing.
    storage.features.accessRequests = {
      state: "unavailable",
      evidence: "fixture",
      detail: { profiles: [] },
    };
    const snapshot = await loadLwsPermissions({
      storage,
      storageId: ID,
      webId: OWNER,
      signal: new AbortController().signal,
      typeIndex: [
        { forClass: "urn:example:unknown", container: ROOT },
        { forClass: BOOKMARK, instance: other },
        { forClass: BOOKMARK, container: folder },
        { forClass: BOOKMARK },
      ],
    });
    const [line] = snapshot.rows[0]?.lines ?? [];
    expect(line?.purpose).toEqual({ iri: "https://p.example/x", label: "https://p.example/x" });
    expect(line?.dataType).toBeDefined();
  });

  it("reports what it couldn't read and stops at its limits", async () => {
    const { storage, folder } = await setup();
    const failing: StorageClient = {
      ...storage,
      listAll: (container, opts) =>
        container === folder
          ? (async function* () {
              yield* [];
              throw new StorageError("forbidden", { url: folder, method: "GET", status: 403 });
            })()
          : storage.listAll(container, opts),
    };
    const snapshot = await loadLwsPermissions({ storage: failing, storageId: ID, webId: OWNER });
    expect(snapshot.failures).toEqual([{ url: folder, reason: "forbidden" }]);
    expect(
      (await loadLwsPermissions({ storage, storageId: ID, webId: OWNER, maxResources: 1 }))
        .truncated,
    ).toBe(true);
    expect(
      (await loadLwsPermissions({ storage, storageId: ID, webId: OWNER, maxDepth: 0 })).truncated,
    ).toBe(true);
    const controller = new AbortController();
    controller.abort();
    await expect(
      loadLwsPermissions({ storage, storageId: ID, webId: OWNER, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it("names why a resource's grants couldn't be read", async () => {
    const { storage, access, other } = await setup();
    await access.share(other, { agent: BOB, modes: ["read"] }, {});
    for (const [code, reason] of [
      ["unauthenticated", "forbidden"],
      ["not-found", "not-found"],
      ["unsupported", "unsupported"],
      ["server", "unreadable"],
    ] as const) {
      const broken: StorageClient = {
        ...storage,
        read: async (url) => {
          throw new StorageError(code, { url, method: "GET" });
        },
      };
      const snapshot = await loadLwsPermissions({ storage: broken, storageId: ID, webId: OWNER });
      expect(snapshot.failures[0]?.reason).toBe(reason);
    }
    const thrown: StorageClient = {
      ...storage,
      listAll: () => {
        throw new TypeError("offline");
      },
    };
    expect(
      (await loadLwsPermissions({ storage: thrown, storageId: ID, webId: OWNER })).failures,
    ).toContainEqual({ url: ROOT, reason: "unreadable" });
  });

  it("maps every LWS agent onto the shared policy model", () => {
    expect(lwsSubject(BOB)).toEqual({ kind: "agent", webId: BOB });
    expect(lwsSubject({ public: true })).toEqual({ kind: "public" });
    expect(lwsSubject({ authenticated: true })).toEqual({ kind: "authenticated" });
    expect(lwsSubject({ group: "https://g.example/#g" })).toEqual({
      kind: "group",
      group: "https://g.example/#g",
    });
  });

  it("recognises only an LWS storage with an ODRL grants service", async () => {
    const { storage } = await setup();
    expect(isLwsGrantStorage(storage)).toBe(true);
    expect(isLwsGrantStorage(undefined)).toBe(false);
    expect(isLwsGrantStorage({ ...storage, protocol: "solid" })).toBe(false);
    const features = (patch: Partial<StorageClient["features"]>) =>
      ({ ...storage, features: { ...storage.features, ...patch } }) as StorageClient;
    expect(
      isLwsGrantStorage(
        features({
          accessControl: { state: "unavailable", evidence: "fixture", detail: { model: "none" } },
        }),
      ),
    ).toBe(false);
    expect(
      isLwsGrantStorage(
        features({
          accessControl: { state: "available", evidence: "fixture", detail: { model: "wac" } },
        }),
      ),
    ).toBe(false);
    expect(
      isLwsGrantStorage(
        features({
          accessGrants: { state: "unavailable", evidence: "fixture", detail: { profiles: [] } },
        }),
      ),
    ).toBe(false);
  });
});

describe("changing how long an LWS grant lasts", () => {
  async function shared() {
    const context = await setup();
    await context.access.share(
      context.note,
      { agent: BOB, modes: ["read", "delete"], purpose: PURPOSE },
      {},
    );
    const snapshot = await loadLwsPermissions({
      storage: context.storage,
      storageId: ID,
      webId: OWNER,
    });
    const line = snapshot.rows.find((row) => row.id === BOB)?.lines[0];
    if (!line) throw new Error("Expected Bob's line");
    return { ...context, line };
  }

  it("replaces each grant with one that ends on the new date, keeping its modes and purpose", async () => {
    const { storage, access, note, line } = await shared();
    await changeLwsExpiry(line, LATER.toISOString(), { storage, storageId: ID });
    const after = await access.grants(note);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ agent: BOB, purpose: PURPOSE, expires: LATER });
    expect([...(after[0]?.modes ?? [])].sort()).toEqual(["delete", "read"]);
    expect(after[0]?.id).not.toBe(line.resources[0]?.node);
    // And back to "until removed".
    const [changed] =
      (await loadLwsPermissions({ storage, storageId: ID, webId: OWNER })).rows.find(
        (row) => row.id === BOB,
      )?.lines ?? [];
    await changeLwsExpiry(changed as typeof line, undefined, { storage, storageId: ID });
    expect((await access.grants(note))[0]?.expires).toBeUndefined();
  });

  it("refuses a grant that changed since the list was read, a non-LWS line and a bad date", async () => {
    const { storage, access, note, line } = await shared();
    await expect(
      changeLwsExpiry(line, "not a date", { storage, storageId: ID }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      changeLwsExpiry({ ...line, resources: [] }, undefined, { storage, storageId: ID }),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    await expect(
      changeLwsExpiry(
        { ...line, resources: line.resources.map((r) => ({ ...r, system: "wac" as const })) },
        undefined,
        { storage, storageId: ID },
      ),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    await access.revoke(note, BOB);
    await expect(
      changeLwsExpiry(line, LATER.toISOString(), { storage, storageId: ID }),
    ).rejects.toBeInstanceOf(LwsGrantChangedError);
    expect(await access.grants(note)).toEqual([]);
  });

  it("removes the new grant again when the old one can't be removed", async () => {
    const { memory, storage, access, note, line } = await shared();
    const old = line.resources[0]?.node as string;
    vi.mocked(storage.delete).mockImplementation(async (url, opts) => {
      if (url === old) throw new StorageError("server", { url, method: "DELETE", status: 500 });
      return memory.delete(url, opts);
    });
    await expect(
      changeLwsExpiry(line, LATER.toISOString(), { storage, storageId: ID }),
    ).rejects.toBeInstanceOf(StorageError);
    expect((await access.grants(note)).map((grant) => grant.id)).toEqual([old]);
    // A rollback that fails too still reports the first error.
    vi.mocked(storage.delete).mockRejectedValue(
      new StorageError("server", { url: old, method: "DELETE", status: 500 }),
    );
    await expect(
      changeLwsExpiry(line, LATER.toISOString(), { storage, storageId: ID }),
    ).rejects.toBeInstanceOf(StorageError);
    expect((await access.grants(note)).map((grant) => grant.id)).toContain(old);
  });
});
