// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
  LwsExpiryChangeError,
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

async function setup(folderName = "notes") {
  const memory = createMemoryStorage({ protocol: "lws", root: ROOT, pageSize: 2 });
  const grants = (await memory.create(ROOT, null, { kind: "container" })).url;
  const requests = (await memory.create(ROOT, null, { kind: "container" })).url;
  const folder = (await memory.create(ROOT, null, { kind: "container", name: folderName })).url;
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
  it("keeps a Drive folder distinct from the data types of the files in it", async () => {
    const { storage, access, folder, note } = await setup("drive");
    for (const url of [folder, note]) await access.share(url, { agent: BOB, modes: ["read"] }, {});
    const snapshot = await loadLwsPermissions({ storage, storageId: ID, webId: OWNER });
    expect(snapshot.failures).toEqual([]);
    const lines = snapshot.rows.find((row) => row.id === BOB)?.lines ?? [];
    const type = (url: string) =>
      lines.find((line) => line.resources.some((resource) => resource.url === url))?.dataType?.id;
    expect(type(folder)).toBe("files");
    expect(type(note)).toBe("bookmarks");
  });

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

/** Remove a record behind the access client's back, as another client would. */
async function drop(memory: StorageClient, url: string) {
  await memory.delete(url, { ifMatch: (await memory.head(url)).etag as string });
}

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

  it("changes a write grant written without append (another client's modify-only grant)", async () => {
    const context = await setup();
    await context.access.share(context.note, { agent: BOB, modes: ["read", "write"] }, {});
    const snapshot = await loadLwsPermissions({
      storage: context.storage,
      storageId: ID,
      webId: OWNER,
    });
    const line = snapshot.rows.find((row) => row.id === BOB)?.lines[0];
    if (!line) throw new Error("Expected Bob's line");
    await changeLwsExpiry(line, LATER.toISOString(), { storage: context.storage, storageId: ID });
    const after = await context.access.grants(context.note);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ agent: BOB, expires: LATER });
    expect([...(after[0]?.modes ?? [])].sort()).toEqual(["read", "write"]);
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
  });

  it("says both grants may exist when the rollback fails too", async () => {
    const { storage, access, note, line } = await shared();
    vi.mocked(storage.delete).mockRejectedValue(
      new StorageError("server", { url: note, method: "DELETE", status: 500 }),
    );
    const error = await changeLwsExpiry(line, LATER.toISOString(), {
      storage,
      storageId: ID,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LwsExpiryChangeError);
    expect(error).toMatchObject({ resource: note, state: "both", changed: [] });
    expect((error as Error).message).toContain("both the old and the new grant may now exist");
    expect((error as Error).cause).toBeInstanceOf(StorageError);
    expect(await access.grants(note)).toHaveLength(2);
  });

  it("reads the grants back after a failed removal and reports what actually holds", async () => {
    const { memory, storage, access, grants, note, line } = await shared();
    const old = line.resources[0]?.node as string;
    const fail = (url: string) =>
      new StorageError("server", { url, method: "DELETE", status: 500 });
    const records = async () => {
      const out: string[] = [];
      for await (const entry of memory.listAll(grants)) out.push(entry.url);
      return out;
    };
    // The old record went but the response was lost: the change stands, nothing is rolled back.
    vi.mocked(storage.delete).mockImplementationOnce(async (url, opts) => {
      await memory.delete(url, opts);
      throw fail(url);
    });
    await changeLwsExpiry(line, LATER.toISOString(), { storage, storageId: ID });
    const [replaced] = await access.grants(note);
    expect(replaced).toMatchObject({ agent: BOB, expires: LATER });

    // Both records went: the access was removed, and the error says so.
    const second = await shared();
    vi.mocked(second.storage.delete).mockImplementationOnce(async (url) => {
      for (const record of await (async () => {
        const out: string[] = [];
        for await (const entry of second.memory.listAll(second.grants)) out.push(entry.url);
        return out;
      })())
        await drop(second.memory, record);
      throw fail(url);
    });
    await expect(
      changeLwsExpiry(second.line, LATER.toISOString(), {
        storage: second.storage,
        storageId: ID,
      }),
    ).rejects.toMatchObject({ name: "LwsExpiryChangeError", state: "none" });
    expect(await second.access.grants(second.note)).toEqual([]);

    // Only the old record is left (the new one vanished): nothing changed, the first error stands.
    const third = await shared();
    const thirdOld = third.line.resources[0]?.node as string;
    vi.mocked(third.storage.delete).mockImplementationOnce(async (url) => {
      for await (const entry of third.memory.listAll(third.grants))
        if (entry.url !== thirdOld) await drop(third.memory, entry.url);
      throw fail(url);
    });
    await expect(
      changeLwsExpiry(third.line, LATER.toISOString(), { storage: third.storage, storageId: ID }),
    ).rejects.toBeInstanceOf(StorageError);
    expect((await third.access.grants(third.note)).map((grant) => grant.id)).toEqual([thirdOld]);

    // The grants can't be read back: the state is unknown.
    const fourth = await shared();
    let broken = false;
    const reading: StorageClient = {
      ...fourth.storage,
      read: (url, opts) => {
        if (broken) throw new StorageError("server", { url, method: "GET", status: 500 });
        return fourth.storage.read(url, opts);
      },
      delete: async (url) => {
        broken = true;
        throw fail(url);
      },
    };
    await expect(
      changeLwsExpiry(fourth.line, LATER.toISOString(), { storage: reading, storageId: ID }),
    ).rejects.toMatchObject({ name: "LwsExpiryChangeError", state: "unknown" });
    expect(old).not.toBe(replaced?.id);
    expect(await records()).toHaveLength(1);
  });

  it("refuses an envelope holding several policies for the record before any write", async () => {
    const { memory, storage, access, grants, note } = await setup();
    const Carol = "https://id.example/carol";
    const policy = (assignee: string, action: string[]) => ({
      type: ["AccessPolicy"],
      action,
      assignee,
      target: { type: "StorageResource", value: [note] },
    });
    await memory.create(
      grants,
      JSON.stringify({
        "@context": ["https://www.w3.org/ns/lws/v1"],
        type: ["AccessGrant"],
        storage: ID,
        access: [policy(BOB, ["read"]), policy(Carol, ["read", "modify"])],
      }),
      { contentType: "application/lws+json" },
    );
    const before = await access.grants(note);
    expect(before).toHaveLength(2);
    const snapshot = await loadLwsPermissions({ storage, storageId: ID, webId: OWNER });
    const create = vi.spyOn(storage, "create");
    for (const agent of [BOB, Carol]) {
      const line = snapshot.rows.find((row) => row.id === agent)?.lines[0];
      if (!line) throw new Error(`Expected a line for ${agent}`);
      await expect(
        changeLwsExpiry(line, undefined, { storage, storageId: ID }),
      ).rejects.toBeInstanceOf(UnsupportedAccessError);
    }
    expect(create).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
    expect(await access.grants(note)).toEqual(before);
  });

  it("refuses a line whose agent, modes or record don't match the grant, before any write", async () => {
    const { storage, access, note, line } = await shared();
    const [resource] = line.resources;
    if (!resource) throw new Error("Expected a resource");
    const create = vi.spyOn(storage, "create");
    const options = { storage, storageId: ID };
    const variants = [
      { ...resource, subject: { kind: "agent" as const, webId: OWNER } },
      (({ subject: _subject, ...rest }) => rest)(resource),
      { ...resource, modes: ["read" as const, "write" as const] },
      { ...resource, modes: [] },
    ];
    for (const variant of variants)
      await expect(
        changeLwsExpiry({ ...line, resources: [variant] }, undefined, options),
      ).rejects.toBeInstanceOf(UnsupportedAccessError);
    // One record named for two resources on one line is refused too.
    await expect(
      changeLwsExpiry(
        { ...line, resources: [resource, { ...resource, url: `${note}-copy` }] },
        undefined,
        options,
      ),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    // A record the storage gives no usable ETag for can't be removed safely: nothing starts.
    for (const etag of [null, " ", "*"]) {
      const head = vi.spyOn(storage, "head").mockResolvedValueOnce({
        ...(await storage.head(resource.node)),
        etag,
      });
      await expect(changeLwsExpiry(line, undefined, options)).rejects.toMatchObject({
        code: "precondition-required",
      });
      head.mockRestore();
    }
    expect(create).not.toHaveBeenCalled();
    expect(await access.grants(note)).toHaveLength(1);
  });

  it("reports partial progress when a later resource of the line fails", async () => {
    const context = await setup();
    const { storage, access, note, other } = context;
    await access.share(note, { agent: BOB, modes: ["read"] }, {});
    await access.share(other, { agent: BOB, modes: ["read"] }, {});
    const snapshot = await loadLwsPermissions({ storage, storageId: ID, webId: OWNER });
    const lines = snapshot.rows.find((row) => row.id === BOB)?.lines ?? [];
    const resources = lines.flatMap((line) => line.resources);
    expect(resources).toHaveLength(2);
    const line = { ...(lines[0] as (typeof lines)[number]), resources };
    const create = storage.create;
    let calls = 0;
    const failing: StorageClient = {
      ...storage,
      create: async (...args) => {
        if (++calls === 2) throw new StorageError("server", { url: ROOT, method: "POST" });
        return create(...args);
      },
    };
    const error = await changeLwsExpiry(line, LATER.toISOString(), {
      storage: failing,
      storageId: ID,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LwsExpiryChangeError);
    expect(error).toMatchObject({ state: "unchanged", changed: [resources[0]?.url], total: 2 });
    expect((error as Error).message).toMatch(/kept its old end date\. 1 of 2 items were changed\./);
    // A failure creating the first replacement changes nothing and reports the storage's error.
    calls = 1;
    await expect(
      changeLwsExpiry(
        { ...line, resources: [resources[1] as (typeof resources)[number]] },
        undefined,
        { storage: failing, storageId: ID },
      ),
    ).rejects.toBeInstanceOf(StorageError);
  });
});
