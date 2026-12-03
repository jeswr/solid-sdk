// AUTHORED-BY Claude Fable 5.2
import { PodScopeError } from "@jeswr/guarded-fetch";
import { describe, expect, it } from "vitest";
import { frame, parseFramed } from "./header.js";
import { IncompleteLogError, SolidUpdateStore, UPDATE_CONTENT_TYPE } from "./store.js";
import { makePod } from "./testPod.js";
import { makeStorage, members, override, PROTOCOLS, putRaw, ROOT } from "./testStorage.js";

const bytes = (...values: number[]) => new Uint8Array(values);

describe.each(PROTOCOLS)("SolidUpdateStore on a StorageClient (%s)", (protocol) => {
  async function setup(options: { pageSize?: number } = {}) {
    const { storage, container } = await makeStorage(protocol, options);
    let clock = 1_764_547_200_000;
    const store = new SolidUpdateStore({ container, storage, now: () => clock });
    return {
      storage,
      container,
      store,
      tick: (ms: number) => (clock += ms),
      at: (ms: number) => (clock = ms),
    };
  }

  it("appends a headered octet-stream resource and reads the payload back", async () => {
    const { storage, container, store } = await setup();
    const payload = new Uint8Array(256).map((_, index) => index);
    const { url, etag } = await store.appendUpdate(payload);
    expect(etag).toBeTruthy();
    expect(await members(storage, container)).toEqual([url]);
    const stored = await storage.read(url);
    expect(stored.contentType).toBe(UPDATE_CONTENT_TYPE);
    const raw = await stored.bytes();
    expect(parseFramed(raw)?.header).toMatchObject({ kind: "update", ms: 1_764_547_200_000 });
    expect([...((await store.readUpdate(url)) as Uint8Array)]).toEqual([...payload]);
    const record = await store.readRecord(url);
    expect(record).toMatchObject({ url, etag, kind: "update" });
    expect([...(record?.raw ?? [])]).toEqual([...raw]);
    if (protocol === "solid") {
      // Solid honours the name hint; an LWS server chooses the name.
      expect(url.slice(container.length)).toMatch(/^1764547200000-[a-z2-7]{8}\.yupdate$/);
    }
  });

  it("does not alias the caller's buffer", async () => {
    const { store } = await setup();
    const payload = bytes(1, 2, 3, 4);
    const { url } = await store.appendUpdate(payload);
    payload.fill(0);
    expect([...((await store.readUpdate(url)) as Uint8Array)]).toEqual([1, 2, 3, 4]);
  });

  it("orders by header, never by name: snapshots first, then (ms, random)", async () => {
    const { storage, container, store } = await setup({ pageSize: 2 });
    // Names sort in the opposite order of the headers.
    const late = await putRaw(
      storage,
      container,
      "a-first-by-name",
      frame({ kind: "update", ms: 300, random: 1 }, bytes(3)),
    );
    const tieHigh = await putRaw(
      storage,
      container,
      "b",
      frame({ kind: "update", ms: 200, random: 9 }, bytes(2, 9)),
    );
    const tieLow = await putRaw(
      storage,
      container,
      "c",
      frame({ kind: "update", ms: 200, random: 1 }, bytes(2, 1)),
    );
    const early = await putRaw(
      storage,
      container,
      "z-last-by-name",
      frame({ kind: "update", ms: 100, random: 5 }, bytes(1)),
    );
    const snapshot = await putRaw(
      storage,
      container,
      "zz-snapshot",
      frame({ kind: "snapshot", ms: 250, random: 0 }, bytes(0)),
    );
    const older = await putRaw(
      storage,
      container,
      "zzz-snapshot",
      frame({ kind: "snapshot", ms: 50, random: 0 }, bytes(0, 0)),
    );
    const log = await store.loadLog();
    expect(log.map((record) => record.url)).toEqual([
      older,
      snapshot,
      early,
      tieLow,
      tieHigh,
      late,
    ]);
    expect(log.map((record) => record.kind)).toEqual([
      "snapshot",
      "snapshot",
      "update",
      "update",
      "update",
      "update",
    ]);
    expect((await store.loadUpdates()).map((update) => [...update.update])).toEqual([
      [0, 0],
      [0],
      [1],
      [2, 1],
      [2, 9],
      [3],
    ]);
    expect(await store.listUpdateUrls()).toEqual(
      [late, tieHigh, tieLow, early, snapshot, older].sort(),
    );
  });

  it("orders headerless v1 resources by the timestamp in their name, unnamed ones last", async () => {
    const { storage, container, store } = await setup();
    await putRaw(storage, container, "000001764547200-bbbb", bytes(2));
    await putRaw(storage, container, "000001764547100-zzzz", bytes(1));
    await putRaw(storage, container, "note", bytes(4));
    await putRaw(storage, container, "memo", bytes(3));
    const log = await store.loadLog();
    expect(log.every((record) => record.header === null && record.raw === undefined)).toBe(true);
    if (protocol === "solid")
      expect(log.map((record) => [...record.update])).toEqual([[1], [2], [3], [4]]);
    else expect(log).toHaveLength(4);
  });

  it("skips sub-containers and members the caller already holds", async () => {
    const { storage, container, store } = await setup();
    await storage.create(container, null, { kind: "container", name: "nested" });
    const first = await store.appendUpdate(bytes(1));
    const second = await store.appendUpdate(bytes(2));
    expect((await store.listUpdateUrls()).sort()).toEqual([first.url, second.url].sort());
    const log = await store.loadLog({ skip: new Set([first.url]) });
    expect(log.map((record) => record.url)).toEqual([second.url]);
  });

  it("returns an empty log for a missing container", async () => {
    const { storage } = await setup();
    if (protocol === "lws") return; // an LWS container URL cannot be guessed
    const store = new SolidUpdateStore({ container: `${ROOT}absent/`, storage });
    expect(await store.listUpdateUrls()).toEqual([]);
    expect(await store.loadLog()).toEqual([]);
  });

  it("re-lists when a listed member vanished, and reads what it had not read", async () => {
    const { storage, container, store } = await setup();
    const kept = await store.appendUpdate(bytes(1));
    const folded = await store.appendUpdate(bytes(2));
    let snapshotUrl = "";
    let reads = 0;
    const racing = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async read(url, options) {
          if (url === folded.url && snapshotUrl === "") {
            // A compactor folds the member into a snapshot between our list and our read.
            snapshotUrl = (await store.writeSnapshot(bytes(1, 2))).url;
            await store.deleteUpdate(folded.url);
          }
          reads++;
          return storage.read(url, options);
        },
      }),
    });
    const log = await racing.loadLog();
    expect(log.map((record) => record.url)).toEqual([snapshotUrl, kept.url]);
    // Each surviving member is read once: the second round only fetches the snapshot.
    expect(reads).toBe(3);
  });

  it("reports an error instead of a partial log when members keep vanishing", async () => {
    const { storage, container, store } = await setup();
    await store.appendUpdate(bytes(1));
    let lists = 0;
    const unstable = new SolidUpdateStore({
      container,
      storage: override(storage, {
        listAll(target, options) {
          lists++;
          return storage.listAll(target, options);
        },
        async read(url) {
          throw Object.assign(new Error("gone"), { code: "not-found", url });
        },
      }),
    });
    await expect(unstable.loadLog()).rejects.toBeInstanceOf(IncompleteLogError);
    await expect(unstable.loadUpdates()).rejects.toThrow(
      /kept changing: no complete read in 5 rounds/,
    );
    expect(lists).toBe(10);
  });

  it("propagates read, list and write failures", async () => {
    const { storage, container, store } = await setup();
    const { url } = await store.appendUpdate(bytes(1));
    const failing = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async read() {
          throw Object.assign(new Error("boom"), { code: "server" });
        },
        async create() {
          throw Object.assign(new Error("full"), { code: "insufficient-storage" });
        },
      }),
    });
    await expect(failing.loadLog()).rejects.toThrow("boom");
    await expect(failing.readUpdate(url)).rejects.toThrow("boom");
    await expect(failing.appendUpdate(bytes(2))).rejects.toThrow("full");
    const unlisted = new SolidUpdateStore({
      container,
      storage: override(storage, {
        // biome-ignore lint/correctness/useYield: the listing fails before its first entry
        async *listAll() {
          throw Object.assign(new Error("denied"), { code: "forbidden" });
        },
      }),
    });
    await expect(unlisted.listUpdateUrls()).rejects.toThrow("denied");
  });

  it("refuses a body over maxUpdateBytes", async () => {
    const { storage, container, store } = await setup();
    const { url } = await store.appendUpdate(new Uint8Array(64));
    const capped = new SolidUpdateStore({
      container,
      storage,
      maxUpdateBytes: 32,
      maxListingBytes: 1 << 20,
    });
    await expect(capped.readUpdate(url)).rejects.toMatchObject({ code: "payload-too-large" });
    const tiny = new SolidUpdateStore({ container, storage, maxListingBytes: 1 });
    await expect(tiny.listUpdateUrls()).rejects.toMatchObject({ code: "payload-too-large" });
  });

  it("deletes only with If-Match, treats a missing member as deleted, and reports a changed one", async () => {
    const { storage, container, store } = await setup();
    const first = await store.appendUpdate(bytes(1));
    const second = await store.appendUpdate(bytes(2));
    const third = await store.appendUpdate(bytes(3));
    const conditions: (string | undefined)[] = [];
    const watching = new SolidUpdateStore({
      container,
      storage: override(storage, {
        delete(url, options) {
          conditions.push(options?.ifMatch);
          return storage.delete(url, options);
        },
      }),
    });
    await watching.listUpdateUrls();
    await watching.deleteUpdate(first.url, { ifMatch: first.etag });
    // Without a validator the store asks for one; it never deletes unconditionally.
    await watching.deleteUpdate(second.url);
    expect(conditions).toEqual([first.etag, second.etag]);
    await watching.deleteUpdate(first.url, { ifMatch: first.etag });
    await watching.deleteUpdate(second.url);
    await expect(watching.deleteUpdate(third.url, { ifMatch: '"stale"' })).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(await members(storage, container)).toEqual([third.url]);
    const noValidator = new SolidUpdateStore({
      container,
      storage: override(storage, {
        head: async (url) => ({ ...(await storage.head(url)), etag: null }),
      }),
    });
    await noValidator.listUpdateUrls();
    await expect(noValidator.deleteUpdate(third.url)).rejects.toThrow(/the server sent no ETag/);
  });

  it("writes a confirmed snapshot before deleting, and deletes nothing when it is not confirmed", async () => {
    const { storage, container, store } = await setup();
    const first = await store.appendUpdate(bytes(1));
    const second = await store.appendUpdate(bytes(2));
    const order: string[] = [];
    const traced = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async create(target, body, options) {
          const result = await storage.create(target, body, options);
          order.push(`create ${result.url}`);
          return result;
        },
        async delete(url, options) {
          order.push(`delete ${url}`);
          return storage.delete(url, options);
        },
      }),
    });
    const created = await traced.compact(bytes(1, 2), [
      first.url,
      { url: second.url, etag: second.etag },
    ]);
    expect(order).toEqual([`create ${created.url}`, `delete ${first.url}`, `delete ${second.url}`]);
    expect(await members(storage, container)).toEqual([created.url]);
    const [record] = await store.loadLog();
    expect(record).toMatchObject({ kind: "snapshot", url: created.url });
    expect([...(record?.update ?? [])]).toEqual([1, 2]);
    // A later compaction replaces the earlier snapshot too.
    const again = await traced.compact(bytes(1, 2), [created.url]);
    expect(await members(storage, container)).toEqual([again.url]);

    const unconfirmed = new SolidUpdateStore({
      container,
      storage: override(storage, {
        create: async (target, body, options) => ({
          ...(await storage.create(target, body, options)),
          created: false,
        }),
      }),
    });
    await unconfirmed.listUpdateUrls();
    await expect(unconfirmed.compact(bytes(9), [again.url])).rejects.toThrow(/not confirmed/);
    expect(await members(storage, container)).toContain(again.url);
  });

  it("never uses a created URL outside the container's storage", async () => {
    const { storage, container } = await setup();
    const hostile = new SolidUpdateStore({
      container,
      storage: override(storage, {
        create: async (target, body, options) => ({
          ...(await storage.create(target, body, options)),
          url: "https://evil.example/doc/x",
        }),
      }),
    });
    await expect(hostile.appendUpdate(bytes(1))).rejects.toBeInstanceOf(PodScopeError);
  });

  it("drops listed members outside the storage", async () => {
    const { storage, container, store } = await setup();
    const { url } = await store.appendUpdate(bytes(1));
    const hostile = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async *listAll(target, options) {
          yield* storage.listAll(target, options);
          yield {
            url: "https://evil.example/doc/x",
            kind: "resource",
            contentType: null,
            size: null,
            modified: null,
            types: [],
          };
          yield {
            url: `${ROOT}elsewhere/x`,
            kind: "resource",
            contentType: null,
            size: null,
            modified: null,
            types: [],
          };
        },
        isWithinStorage: (target) => target.startsWith(ROOT),
      }),
    });
    const listed = await hostile.listUpdateUrls();
    // Solid containment is by path; on LWS any member inside the storage is accepted.
    expect(listed).toEqual(protocol === "solid" ? [url] : [url, `${ROOT}elsewhere/x`].sort());
  });

  it("rejects a container outside the storage", async () => {
    const { storage } = await setup();
    expect(() => new SolidUpdateStore({ container: "https://evil.example/doc/", storage })).toThrow(
      PodScopeError,
    );
  });
});

describe("SolidUpdateStore on Solid: path scope and names", () => {
  it("refuses URLs outside the container before any request", async () => {
    const { storage, container } = await makeStorage("solid");
    let requests = 0;
    const store = new SolidUpdateStore({
      container,
      storage: override(storage, {
        read: async () => {
          requests++;
          throw new Error("unreachable");
        },
        delete: async () => {
          requests++;
        },
        head: async () => {
          requests++;
          throw new Error("unreachable");
        },
      }),
    });
    for (const url of [
      "https://evil.example/doc/u",
      `${ROOT}other/u`,
      container,
      `${container}../x`,
    ]) {
      await expect(store.readUpdate(url)).rejects.toBeInstanceOf(PodScopeError);
      await expect(store.deleteUpdate(url)).rejects.toBeInstanceOf(PodScopeError);
      await expect(store.compact(new Uint8Array([1]), [url])).rejects.toBeInstanceOf(PodScopeError);
    }
    expect(requests).toBe(0);
    expect(await members(storage, container)).toEqual([]);
    const narrow = new SolidUpdateStore({
      container,
      storage: override(storage, { isWithinStorage: (url) => url === container }),
    });
    await expect(narrow.readUpdate(`${container}x`)).rejects.toThrow(/outside the storage/);
  });

  it("mints a new name when the conditional create finds the name taken", async () => {
    const { storage, container } = await makeStorage("solid");
    const randoms = [
      new Uint8Array(5).fill(1),
      new Uint8Array(5).fill(1),
      new Uint8Array(5).fill(2),
    ];
    const store = new SolidUpdateStore({
      container,
      storage,
      now: () => 5,
      randomBytes: () => randoms.shift() as Uint8Array,
    });
    const first = await store.appendUpdate(new Uint8Array([1]));
    const second = await store.appendUpdate(new Uint8Array([2]));
    expect(first.url).not.toBe(second.url);
    expect(randoms).toHaveLength(0);
    expect((await members(storage, container)).sort()).toEqual([first.url, second.url].sort());
  });

  it("gives up after repeated name collisions and never retries a real conflict", async () => {
    const { storage, container } = await makeStorage("solid");
    let creates = 0;
    const taken = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async create() {
          creates++;
          throw Object.assign(new Error("precondition"), {
            code: "precondition-failed",
            status: 412,
          });
        },
      }),
    });
    await expect(taken.appendUpdate(new Uint8Array([1]))).rejects.toThrow("precondition");
    expect(creates).toBe(4);
    creates = 0;
    const conflicted = new SolidUpdateStore({
      container,
      storage: override(storage, {
        async create() {
          creates++;
          throw Object.assign(new Error("is a container"), { code: "conflict", status: 409 });
        },
      }),
    });
    await expect(conflicted.appendUpdate(new Uint8Array([1]))).rejects.toThrow("is a container");
    expect(creates).toBe(1);
  });

  it("creates a missing container, and its missing ancestors, on the first append", async () => {
    const { storage } = await makeStorage("solid");
    const container = `${ROOT}notes/2026/my%20doc/`;
    const store = new SolidUpdateStore({ container, storage });
    const { url } = await store.appendUpdate(new Uint8Array([7]));
    expect(url.startsWith(container)).toBe(true);
    expect(await members(storage, container)).toEqual([url]);
    expect((await storage.head(`${ROOT}notes/2026/`)).kind).toBe("container");
  });

  it("tolerates another writer creating the container first, and reports other failures", async () => {
    const { storage } = await makeStorage("solid");
    const container = `${ROOT}raced/`;
    let containerCreates = 0;
    const raced = override(storage, {
      async create(target, body, options) {
        if (options?.kind === "container") {
          containerCreates++;
          await storage.create(target, body, options);
          throw Object.assign(new Error("name taken"), { code: "conflict", status: 412 });
        }
        return storage.create(target, body, options);
      },
    });
    const { url } = await new SolidUpdateStore({ container, storage: raced }).appendUpdate(
      new Uint8Array([1]),
    );
    expect(containerCreates).toBe(1);
    expect(await members(storage, container)).toEqual([url]);

    const denied = override(storage, {
      async create(target, body, options) {
        if (options?.kind === "container")
          throw Object.assign(new Error("denied"), { code: "forbidden" });
        return storage.create(target, body, options);
      },
    });
    await expect(
      new SolidUpdateStore({ container: `${ROOT}denied/`, storage: denied }).appendUpdate(
        new Uint8Array([1]),
      ),
    ).rejects.toThrow("denied");

    // A container that stays missing after it was ensured is reported, not retried forever.
    const vanishing = override(storage, {
      async create(target, body, options) {
        if (options?.kind === "container") return storage.create(target, body, options);
        throw Object.assign(new Error("still missing"), { code: "not-found" });
      },
    });
    await expect(
      new SolidUpdateStore({ container: `${ROOT}vanishing/`, storage: vanishing }).appendUpdate(
        new Uint8Array([1]),
      ),
    ).rejects.toThrow("still missing");

    const rootless = override(storage, {
      async create() {
        throw Object.assign(new Error("missing"), { code: "not-found" });
      },
      parentOf: async () => null,
    });
    await expect(
      new SolidUpdateStore({ container: ROOT, storage: rootless }).appendUpdate(
        new Uint8Array([1]),
      ),
    ).rejects.toThrow(/storage root .* does not exist/);
    const orphan = override(storage, {
      async create() {
        throw Object.assign(new Error("missing"), { code: "not-found" });
      },
    });
    await expect(
      new SolidUpdateStore({ container: `${ROOT}a/b/`, storage: orphan }).appendUpdate(
        new Uint8Array([1]),
      ),
    ).rejects.toThrow(/storage root .* does not exist/);
  });
});

describe("SolidUpdateStore on LWS: membership scope", () => {
  it("never dereferences a URL that is not a member of the container", async () => {
    const { storage, container } = await makeStorage("lws");
    const other = (await storage.create(ROOT, null, { kind: "container", name: "other" })).url;
    const foreign = await putRaw(storage, other, "secret", new Uint8Array([1]));
    const touched: string[] = [];
    const store = new SolidUpdateStore({
      container,
      storage: override(storage, {
        read(url, options) {
          touched.push(url);
          return storage.read(url, options);
        },
        delete(url, options) {
          touched.push(url);
          return storage.delete(url, options);
        },
        head(url, options) {
          touched.push(url);
          return storage.head(url, options);
        },
      }),
    });
    expect(await store.readUpdate(foreign)).toBeNull();
    expect(await store.readRecord(foreign)).toBeNull();
    await store.deleteUpdate(foreign);
    await store.compact(new Uint8Array([2]), [foreign]);
    expect(touched).toEqual([]);
    expect(await members(storage, other)).toEqual([foreign]);
    await expect(store.readUpdate("https://evil.example/x")).rejects.toBeInstanceOf(PodScopeError);
    await expect(store.readUpdate("not a url")).rejects.toBeInstanceOf(PodScopeError);
  });

  it("finds a member another client created by listing once", async () => {
    const { storage, container } = await makeStorage("lws");
    const writer = new SolidUpdateStore({ container, storage });
    const reader = new SolidUpdateStore({ container, storage });
    const { url } = await writer.appendUpdate(new Uint8Array([5]));
    expect([...((await reader.readUpdate(url)) as Uint8Array)]).toEqual([5]);
    await reader.deleteUpdate(url);
    expect(await reader.readUpdate(url)).toBeNull();
    expect(await members(storage, container)).toEqual([]);
  });
});

describe("the two layouts read each other", () => {
  it("a v1 fetch store strips the header of a v2 resource", async () => {
    const container = "https://alice.pod/notes/doc/";
    const pod = makePod(container);
    const store = new SolidUpdateStore({ container, fetch: pod.fetchImpl });
    const url = `${container}1764547200123-abcdefgh.yupdate`;
    pod.store.set(url, {
      body: frame({ kind: "update", ms: 1_764_547_200_123, random: 7 }, new Uint8Array([4, 2])),
      contentType: UPDATE_CONTENT_TYPE,
      etag: '"v2"',
    });
    expect([...((await store.readUpdate(url)) as Uint8Array)]).toEqual([4, 2]);
    expect(await store.readRecord(url)).toMatchObject({
      kind: "update",
      etag: '"v2"',
      header: { ms: 1_764_547_200_123 },
    });
    const { url: plain } = await store.appendUpdate(new Uint8Array([1]));
    // The v1 transport keeps writing the v1 layout, so v1 readers are unaffected.
    expect([...(pod.store.get(plain)?.body ?? [])]).toEqual([1]);
    const log = await store.loadLog();
    // Header time 2025 sorts before the name time of the resource appended now.
    expect(log.map((record) => [...record.update])).toEqual([[4, 2], [1]]);
    const snapshot = await store.writeSnapshot(new Uint8Array([9]));
    expect([...(pod.store.get(snapshot.url)?.body ?? [])]).toEqual([9]);
    expect(await store.readRecord(`${container}missing`)).toBeNull();
  });

  it("requires a transport", () => {
    expect(() => new SolidUpdateStore({ container: ROOT } as never)).toThrow(
      /requires either `storage` or `fetch`/,
    );
  });
});
