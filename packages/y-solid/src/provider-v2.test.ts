// AUTHORED-BY Claude Fable 5.2
import type { StorageClient } from "@jeswr/storage-client";
import { describe, expect, it } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { frame, parseFramed } from "./header.js";
import { SolidPersistence, type SolidPersistenceOptions } from "./provider.js";
import { IncompleteLogError, SolidUpdateStore } from "./store.js";
import {
  fakeNotifications,
  ManualTimers,
  makeStorage,
  members,
  override,
  PROTOCOLS,
  putRaw,
  settle,
} from "./testStorage.js";

function text(doc: Doc): string {
  return doc.getText("body").toString();
}

/** One update produced by a throwaway client. */
function updateOf(edit: (doc: Doc) => void, base?: Uint8Array): Uint8Array {
  const doc = new Doc();
  if (base) applyUpdate(doc, base);
  const before = encodeStateVector(doc);
  edit(doc);
  return encodeStateAsUpdate(doc, before);
}

function collect(provider: SolidPersistence) {
  const errors: Error[] = [];
  const conflicts: string[] = [];
  provider.on("error", (error) => errors.push(error));
  provider.on("conflict", ({ url }) => conflicts.push(url));
  return { errors, conflicts };
}

describe.each(PROTOCOLS)("SolidPersistence v2 log mode (%s)", (protocol) => {
  async function open(
    storage: StorageClient,
    container: string,
    options: Partial<SolidPersistenceOptions> = {},
  ) {
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage,
      compaction: false,
      ...options,
    });
    const events = collect(provider);
    await provider.whenSynced;
    return { doc, provider, ...events };
  }

  it("batches local updates for the debounce window into one headered resource", async () => {
    const { storage, container } = await makeStorage(protocol);
    const timers = new ManualTimers();
    const { doc, provider } = await open(storage, container, { timers });
    doc.getText("body").insert(0, "a");
    doc.getText("body").insert(1, "b");
    doc.getText("body").insert(2, "c");
    expect(timers.delays).toEqual([300]);
    expect(provider.hasPendingWrites).toBe(true);
    expect(await members(storage, container)).toEqual([]);
    timers.runAll();
    await provider.flush();
    expect(provider.hasPendingWrites).toBe(false);
    const urls = await members(storage, container);
    expect(urls).toHaveLength(1);
    const raw = await (await storage.read(urls[0] as string)).bytes();
    expect(parseFramed(raw)?.header.kind).toBe("update");
    const reader = await open(storage, container);
    expect(text(reader.doc)).toBe("abc");
  });

  it("flush() writes the open batch at once and debounceMs 0 writes every update", async () => {
    const { storage, container } = await makeStorage(protocol);
    const timers = new ManualTimers();
    const { doc, provider } = await open(storage, container, { timers });
    doc.getText("body").insert(0, "x");
    await provider.flush();
    expect(timers.pending.size).toBe(0);
    expect(await members(storage, container)).toHaveLength(1);
    await provider.flush();
    expect(await members(storage, container)).toHaveLength(1);

    const eager = await open(storage, container, { debounceMs: 0, timers });
    eager.doc.getText("body").insert(1, "y");
    eager.doc.getText("body").insert(2, "z");
    expect(timers.pending.size).toBe(0);
    await eager.provider.flush();
    expect(await members(storage, container)).toHaveLength(3);
  });

  it("does not persist what it loads, and loads its own writes only once", async () => {
    const { storage, container } = await makeStorage(protocol);
    const writer = await open(storage, container);
    writer.doc.getText("body").insert(0, "hello");
    await writer.provider.flush();
    let creates = 0;
    let reads = 0;
    const counting = override(storage, {
      create(...args) {
        creates++;
        return storage.create(...args);
      },
      read(...args) {
        reads++;
        return storage.read(...args);
      },
    });
    const reader = await open(counting, container);
    expect(text(reader.doc)).toBe("hello");
    await reader.provider.flush();
    expect(creates).toBe(0);
    expect(reads).toBe(1);
    reader.doc.getText("body").insert(5, "!");
    await reader.provider.flush();
    expect(await reader.provider.sync()).toBe(0);
    expect(creates).toBe(1);
    expect(reads).toBe(1);
  });

  it("keeps a failed batch and writes it on the next attempt", async () => {
    const { storage, container } = await makeStorage(protocol);
    let failing = true;
    const flaky = override(storage, {
      create(...args) {
        if (failing)
          return Promise.reject(Object.assign(new Error("offline"), { code: "network" }));
        return storage.create(...args);
      },
    });
    const { doc, provider, errors } = await open(flaky, container);
    doc.getText("body").insert(0, "one ");
    await provider.flush();
    doc.getText("body").insert(4, "two");
    await provider.flush();
    expect(errors.map((error) => error.message)).toEqual(["offline", "offline"]);
    expect(provider.hasPendingWrites).toBe(true);
    expect(await members(storage, container)).toEqual([]);
    failing = false;
    await provider.flush();
    expect(provider.hasPendingWrites).toBe(false);
    // The retained batches were merged into a single resource.
    expect(await members(storage, container)).toHaveLength(1);
    expect(text((await open(storage, container)).doc)).toBe("one two");
  });

  it("takePending() hands unwritten updates back to the owner", async () => {
    const { storage, container } = await makeStorage(protocol);
    const timers = new ManualTimers();
    const { doc, provider } = await open(storage, container, { timers });
    doc.getText("body").insert(0, "kept");
    const taken = provider.takePending();
    expect(taken).toHaveLength(1);
    expect(timers.pending.size).toBe(0);
    expect(provider.takePending()).toEqual([]);
    await provider.flush();
    expect(await members(storage, container)).toEqual([]);
  });

  it("with autoPersist false writes only what the owner passes to persistUpdate", async () => {
    const { storage, container } = await makeStorage(protocol);
    const { doc, provider } = await open(storage, container, { autoPersist: false });
    const seen: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => seen.push(update));
    doc.getText("body").insert(0, "ab");
    await provider.flush();
    expect(await members(storage, container)).toEqual([]);
    provider.persistUpdate(seen[0] as Uint8Array);
    await provider.flush();
    expect(text((await open(storage, container)).doc)).toBe("ab");
  });

  it("sync() reads only members it has not seen", async () => {
    const { storage, container } = await makeStorage(protocol);
    const a = await open(storage, container);
    const b = await open(storage, container);
    a.doc.getText("body").insert(0, "from a");
    await a.provider.flush();
    expect(await b.provider.sync()).toBe(1);
    expect(text(b.doc)).toBe("from a");
    expect(await b.provider.sync()).toBe(0);
    b.doc.getText("body").insert(0, "b says: ");
    await b.provider.flush();
    await a.provider.sync();
    expect(text(a.doc)).toBe("b says: from a");
    expect(encodeStateVector(a.doc)).toEqual(encodeStateVector(b.doc));
  });

  it("snapshot + late update: an update older than a snapshot that lacks it is still applied", async () => {
    const { storage, container } = await makeStorage(protocol);
    let clock = 10_000;
    const store = () => new SolidUpdateStore({ container, storage, now: () => clock });
    const online = await open(storage, container, { store: store() });
    online.doc.getText("body").insert(0, "online");
    await online.provider.flush();
    // An offline client edits at t=5 000 and uploads only after the compaction below.
    const offlineEdit = updateOf((doc) => doc.getText("late").insert(0, "offline edit"));
    clock = 20_000;
    online.doc.getText("body").insert(6, "!");
    await online.provider.flush();
    const snapshot = await online.provider.compact();
    clock = 5_000;
    const late = await store().appendUpdate(offlineEdit);
    expect((await members(storage, container)).sort()).toEqual([snapshot?.url, late.url].sort());

    const log = await store().loadLog();
    expect(log.map((record) => [record.kind, record.header?.ms])).toEqual([
      ["snapshot", 20_000],
      ["update", 5_000],
    ]);
    const fresh = await open(storage, container);
    expect(text(fresh.doc)).toBe("online!");
    expect(fresh.doc.getText("late").toString()).toBe("offline edit");
    // The client that compacted also picks the late update up.
    expect(await online.provider.sync()).toBe(1);
    expect(encodeStateVector(online.doc)).toEqual(encodeStateVector(fresh.doc));
  });

  it("applies every snapshot: concurrent snapshots each holding updates the other lacks", async () => {
    const { storage, container } = await makeStorage(protocol);
    const left = updateOf((doc) => doc.getText("body").insert(0, "L"));
    const right = updateOf((doc) => doc.getText("other").insert(0, "R"));
    await putRaw(storage, container, "s1", frame({ kind: "snapshot", ms: 100, random: 1 }, left));
    await putRaw(storage, container, "s2", frame({ kind: "snapshot", ms: 200, random: 1 }, right));
    const { doc } = await open(storage, container);
    expect(text(doc)).toBe("L");
    expect(doc.getText("other").toString()).toBe("R");
  });

  it("compact() snapshots the document, then deletes exactly what it applied, with If-Match", async () => {
    const { storage, container } = await makeStorage(protocol);
    const a = await open(storage, container, { debounceMs: 0 });
    for (const [index, char] of [..."abcd"].entries()) a.doc.getText("body").insert(index, char);
    await a.provider.flush();
    const before = await members(storage, container);
    expect(before).toHaveLength(4);
    // Appended by another client and not yet seen by `a` when it compacts.
    const b = await open(storage, container);
    const order: string[] = [];
    let unseen = "";
    const traced = override(storage, {
      async create(target, body, options) {
        const result = await storage.create(target, body, options);
        order.push(`create:${options?.name?.startsWith("snapshot-") ? "snapshot" : "update"}`);
        if (unseen !== "") return result;
        // Lands after the snapshot's state was taken.
        b.doc.getText("body").insert(0, ">");
        await b.provider.flush();
        unseen = (await members(storage, container)).find(
          (url) => !before.includes(url) && url !== result.url,
        ) as string;
        return result;
      },
      async delete(url, options) {
        order.push(`delete:${typeof options?.ifMatch}`);
        return storage.delete(url, options);
      },
    });
    const compactor = await open(traced, container);
    const result = await compactor.provider.compact();
    expect(order).toEqual([
      "create:snapshot",
      "delete:string",
      "delete:string",
      "delete:string",
      "delete:string",
    ]);
    expect((await members(storage, container)).sort()).toEqual([result?.url, unseen].sort());
    const fresh = await open(storage, container);
    expect(text(fresh.doc)).toBe(">abcd");
    // Compacting again folds the earlier snapshot and the late update.
    await compactor.provider.sync();
    const second = await compactor.provider.compact();
    expect(await members(storage, container)).toEqual([second?.url]);
    expect(text((await open(storage, container)).doc)).toBe(">abcd");
  });

  it("compact() is a no-op below two resources, after destroy, and runs once when called twice", async () => {
    const { storage, container } = await makeStorage(protocol);
    const { doc, provider } = await open(storage, container, { debounceMs: 0 });
    expect(await provider.compact()).toBeUndefined();
    doc.getText("body").insert(0, "a");
    expect(await provider.compact()).toBeUndefined();
    doc.getText("body").insert(1, "b");
    const [first, second] = await Promise.all([provider.compact(), provider.compact()]);
    expect(first).toEqual(second);
    expect(await members(storage, container)).toEqual([first?.url]);
    provider.destroy();
    expect(await provider.compact()).toBeUndefined();
    expect(await provider.sync()).toBe(0);
  });

  it("deletes nothing when the snapshot write fails or is not confirmed", async () => {
    const { storage, container } = await makeStorage(protocol);
    const seed = await open(storage, container, { debounceMs: 0 });
    seed.doc.getText("body").insert(0, "a");
    seed.doc.getText("body").insert(1, "b");
    await seed.provider.flush();
    const before = (await members(storage, container)).sort();
    for (const fault of ["throw", "unconfirmed"] as const) {
      const broken = override(storage, {
        async create(target, body, options) {
          if (fault === "throw")
            throw Object.assign(new Error("quota"), { code: "insufficient-storage" });
          return { ...(await storage.create(target, body, options)), created: false };
        },
      });
      const { provider } = await open(broken, container);
      await expect(provider.compact()).rejects.toThrow(
        fault === "throw" ? "quota" : /not confirmed/,
      );
      for (const url of before) expect(await members(storage, container)).toContain(url);
    }
    expect(text((await open(storage, container)).doc)).toBe("ab");
  });

  it("reports a 412 on delete as a conflict and other delete failures as errors, keeping both", async () => {
    const { storage, container } = await makeStorage(protocol);
    const seed = await open(storage, container, { debounceMs: 0 });
    for (const [index, char] of [..."abc"].entries()) seed.doc.getText("body").insert(index, char);
    await seed.provider.flush();
    const [changed, denied, fine] = (await members(storage, container)) as [string, string, string];
    let fail = true;
    const guarded = override(storage, {
      async delete(url, options) {
        if (fail && url === changed)
          throw Object.assign(new Error("changed"), { code: "precondition-failed", status: 412 });
        if (fail && url === denied)
          throw Object.assign(new Error("denied"), { code: "forbidden", status: 403 });
        return storage.delete(url, options);
      },
    });
    const { provider, errors, conflicts } = await open(guarded, container);
    const snapshot = await provider.compact();
    expect(conflicts).toEqual([changed]);
    expect(errors.map((error) => error.message)).toEqual(["denied"]);
    expect((await members(storage, container)).sort()).toEqual(
      [changed, denied, snapshot?.url].sort(),
    );
    expect(await members(storage, container)).not.toContain(fine);
    // The denied delete is retried by the next compaction; the changed member is read again.
    fail = false;
    const next = await provider.compact();
    expect(await members(storage, container)).toEqual([next?.url]);
    expect(text((await open(storage, container)).doc)).toBe("abc");
  });

  it("compacts on its own once afterUpdates and minIntervalMs are both met", async () => {
    const { storage, container } = await makeStorage(protocol);
    let clock = 0;
    const { doc, provider } = await open(storage, container, {
      debounceMs: 0,
      compaction: { afterUpdates: 3, minIntervalMs: 1000 },
      now: () => clock,
    });
    for (const [index, char] of [..."abc"].entries()) doc.getText("body").insert(index, char);
    await provider.flush();
    await settle();
    // Enough resources, but the interval since start has not passed.
    expect(await members(storage, container)).toHaveLength(3);
    clock = 1000;
    doc.getText("body").insert(3, "d");
    await provider.flush();
    await settle();
    const compacted = await members(storage, container);
    expect(compacted).toHaveLength(1);
    expect(compacted[0]).toMatch(
      protocol === "solid" ? /snapshot-\d{13}-[a-z2-7]{8}\.ysnap$/ : /./,
    );
    // The next compaction waits for the interval again.
    for (const [index, char] of [..."efg"].entries()) doc.getText("body").insert(4 + index, char);
    await provider.flush();
    await settle();
    expect(await members(storage, container)).toHaveLength(4);
    clock = 2000;
    expect(await provider.sync()).toBe(0);
    await settle();
    expect(await members(storage, container)).toHaveLength(1);
    expect(text((await open(storage, container)).doc)).toBe("abcdefg");
    provider.autoCompact = false;
    clock = 9000;
    for (const [index, char] of [..."hij"].entries()) doc.getText("body").insert(7 + index, char);
    await provider.flush();
    await settle();
    expect(await members(storage, container)).toHaveLength(4);
  });

  it("reports a failed automatic compaction on error", async () => {
    const { storage, container } = await makeStorage(protocol);
    await putRaw(
      storage,
      container,
      "u1",
      frame(
        { kind: "update", ms: 1, random: 1 },
        updateOf((doc) => doc.getText("body").insert(0, "a")),
      ),
    );
    await putRaw(
      storage,
      container,
      "u2",
      frame(
        { kind: "update", ms: 2, random: 1 },
        updateOf((doc) => doc.getText("x").insert(0, "b")),
      ),
    );
    const broken = override(storage, {
      async create() {
        throw Object.assign(new Error("quota"), { code: "insufficient-storage" });
      },
    });
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage: broken,
      compaction: { afterUpdates: 2, minIntervalMs: 0 },
    });
    const { errors } = collect(provider);
    await provider.whenSynced;
    await settle();
    expect(errors.map((error) => error.message)).toEqual(["quota"]);
    expect(await members(storage, container)).toHaveLength(2);
  });

  it("skips a corrupt member, reports it, never deletes it and never fetches it again", async () => {
    const { storage, container } = await makeStorage(protocol);
    const good = updateOf((doc) => doc.getText("body").insert(0, "ok"));
    await putRaw(storage, container, "good", frame({ kind: "update", ms: 1, random: 1 }, good));
    const more = updateOf((doc) => doc.getText("more").insert(0, "more"));
    await putRaw(storage, container, "more", frame({ kind: "update", ms: 3, random: 1 }, more));
    const corrupt = await putRaw(
      storage,
      container,
      "corrupt",
      frame({ kind: "update", ms: 2, random: 1 }, new Uint8Array([255, 255, 255, 255])),
    );
    let corruptReads = 0;
    const counting = override(storage, {
      read(url, options) {
        if (url === corrupt) corruptReads++;
        return storage.read(url, options);
      },
    });
    const { doc, provider, errors } = await open(counting, container);
    expect(text(doc)).toBe("ok");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/^\[y-solid\] skipped a corrupt update: /);
    await provider.sync();
    expect(corruptReads).toBe(1);
    const snapshot = await provider.compact();
    expect((await members(storage, container)).sort()).toEqual([corrupt, snapshot?.url].sort());
  });

  it("falls back to the whole body when a v1 update merely starts with the magic bytes", async () => {
    const { storage, container } = await makeStorage(protocol);
    const update = updateOf((doc) => doc.getText("body").insert(0, "v1 body"));
    // What a v2 reader sees for such a resource: a header-shaped prefix whose remainder does
    // not decode. The record offers the payload first and the whole body second.
    const store = new SolidUpdateStore({ container, storage });
    const url = await putRaw(
      storage,
      container,
      "odd",
      frame({ kind: "update", ms: 1, random: 1 }, new Uint8Array([255, 255])),
    );
    const record = await store.readRecord(url);
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      compaction: false,
      store: Object.create(store, {
        loadLog: { value: async () => [{ ...record, raw: update }] },
      }) as SolidUpdateStore,
    });
    const { errors } = collect(provider);
    await provider.whenSynced;
    expect(text(doc)).toBe("v1 body");
    expect(errors).toEqual([]);
  });

  it("rejects whenSynced when the log cannot be read completely, without applying a partial log", async () => {
    const { storage, container } = await makeStorage(protocol);
    await putRaw(
      storage,
      container,
      "u1",
      frame(
        { kind: "update", ms: 1, random: 1 },
        updateOf((doc) => doc.getText("body").insert(0, "a")),
      ),
    );
    const gone = await putRaw(
      storage,
      container,
      "u2",
      frame({ kind: "update", ms: 2, random: 1 }, new Uint8Array([0, 0])),
    );
    const unstable = override(storage, {
      read(url, options) {
        if (url === gone)
          return Promise.reject(Object.assign(new Error("gone"), { code: "not-found" }));
        return storage.read(url, options);
      },
    });
    const doc = new Doc();
    const provider = new SolidPersistence({ doc, container, storage: unstable });
    await expect(provider.whenSynced).rejects.toBeInstanceOf(IncompleteLogError);
    expect(provider.synced).toBe(false);
    expect(text(doc)).toBe("");
    await expect(provider.compact()).rejects.toBeInstanceOf(IncompleteLogError);
  });

  it("persistFullState() appends the whole state as a replaceable resource", async () => {
    const { storage, container } = await makeStorage(protocol);
    const doc = new Doc();
    doc.getText("body").insert(0, "built earlier");
    const provider = new SolidPersistence({ doc, container, storage, compaction: false });
    await provider.whenSynced;
    const first = await provider.persistFullState();
    const second = await provider.persistFullState();
    expect((await members(storage, container)).sort()).toEqual([first.url, second.url].sort());
    const snapshot = await provider.compact();
    expect(await members(storage, container)).toEqual([snapshot?.url]);
    expect(text((await open(storage, container)).doc)).toBe("built earlier");
  });

  it("destroy() hands the open batch to the writer and stops listening", async () => {
    const { storage, container } = await makeStorage(protocol);
    const timers = new ManualTimers();
    const { doc, provider } = await open(storage, container, { timers });
    doc.getText("body").insert(0, "last words");
    provider.destroy();
    provider.destroy();
    expect(timers.pending.size).toBe(0);
    doc.getText("body").insert(0, "ignored ");
    await provider.flush();
    await settle();
    expect(await members(storage, container)).toHaveLength(1);
    expect(text((await open(storage, container)).doc)).toBe("last words");
  });
});

describe.each(PROTOCOLS)("old on-disk layout (%s)", (protocol) => {
  it("loads a name-ordered, headerless v1 log, appends v2 resources beside it and compacts both", async () => {
    const { storage, container } = await makeStorage(protocol);
    // A v1 log: `<15-digit ms>-<uuid>` names, raw Yjs updates, no header.
    const v1 = new Doc();
    const updates: Uint8Array[] = [];
    v1.on("update", (update: Uint8Array) => updates.push(update));
    v1.getText("body").insert(0, "written ");
    v1.getText("body").insert(8, "by v1");
    v1.getMap("meta").set("title", "Old doc");
    const names = ["001700000000002", "001700000000001", "001700000000003"];
    for (const [index, update] of updates.entries()) {
      await putRaw(storage, container, `${names[index]}-${crypto.randomUUID()}`, update);
    }
    const store = new SolidUpdateStore({ container, storage });
    const log = await store.loadLog();
    expect(log.map((record) => record.header)).toEqual([null, null, null]);
    if (protocol === "solid") {
      // Name order (the v1 rule), not insertion order.
      expect(log.map((record) => record.update)).toEqual([updates[1], updates[0], updates[2]]);
    }

    const doc = new Doc();
    const provider = new SolidPersistence({ doc, store, compaction: false });
    const { errors } = collect(provider);
    await provider.whenSynced;
    expect(text(doc)).toBe("written by v1");
    expect(doc.getMap("meta").get("title")).toBe("Old doc");
    expect(encodeStateVector(doc)).toEqual(encodeStateVector(v1));
    expect(errors).toEqual([]);

    doc.getText("body").insert(13, ", edited by v2");
    await provider.flush();
    const mixed = await store.loadLog();
    expect(mixed.map((record) => record.header === null)).toEqual([true, true, true, false]);
    const reader = new Doc();
    const second = new SolidPersistence({ doc: reader, container, storage, compaction: false });
    await second.whenSynced;
    expect(text(reader)).toBe("written by v1, edited by v2");

    const snapshot = await provider.compact();
    expect(await members(storage, container)).toEqual([snapshot?.url]);
    const compacted = new Doc();
    await new SolidPersistence({ doc: compacted, container, storage, compaction: false })
      .whenSynced;
    expect(text(compacted)).toBe("written by v1, edited by v2");
    expect(compacted.getMap("meta").get("title")).toBe("Old doc");
  });
});

describe.each(PROTOCOLS)("notification-driven ingestion (%s)", (protocol) => {
  async function pair() {
    const { storage, container } = await makeStorage(protocol);
    const notifications = fakeNotifications();
    let lists = 0;
    let reads = 0;
    const counting = override(storage, {
      listAll(target, options) {
        lists++;
        return storage.listAll(target, options);
      },
      read(url, options) {
        reads++;
        return storage.read(url, options);
      },
    });
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage: counting,
      notifications: notifications.client,
      compaction: false,
    });
    const events = collect(provider);
    await provider.whenSynced;
    await settle();
    const remote = new Doc();
    const writer = new SolidPersistence({
      doc: remote,
      container,
      storage,
      compaction: false,
      debounceMs: 0,
    });
    await writer.whenSynced;
    const counts = () => ({ lists, reads });
    const reset = () => {
      lists = 0;
      reads = 0;
    };
    reset();
    return {
      storage,
      container,
      notifications,
      doc,
      provider,
      remote,
      writer,
      counts,
      reset,
      ...events,
    };
  }

  it("subscribes to the container and reads a created update", async () => {
    const { container, notifications, doc, remote, writer, storage, counts } = await pair();
    expect(notifications.calls.subscribe).toEqual([[container]]);
    remote.getText("body").insert(0, "pushed");
    await writer.flush();
    const [url] = await members(storage, container);
    notifications.change({ type: "Create", object: url as string, target: container });
    await settle();
    expect(text(doc)).toBe("pushed");
    // Solid reads just the new member; LWS confirms membership with one listing first.
    expect(counts()).toEqual({ lists: protocol === "solid" ? 0 : 1, reads: 1 });
    // A repeated event for a resource already applied costs nothing.
    notifications.change({ type: "Create", object: url as string });
    notifications.change({ type: "Update", object: url as string });
    await settle();
    expect(counts().reads).toBe(1);
  });

  it("ignores events for its own appends and for deletions", async () => {
    const { container, notifications, doc, provider, storage, counts } = await pair();
    doc.getText("body").insert(0, "mine");
    await provider.flush();
    const [own] = await members(storage, container);
    notifications.change({ type: "Create", object: own as string });
    notifications.change({ type: "Delete", object: `${container}gone` });
    notifications.change({ type: "Remove", object: container });
    await settle();
    expect(counts()).toEqual({ lists: 0, reads: 0 });
  });

  it("falls back to a listing for container-level events, resync and a new live state", async () => {
    const { container, notifications, doc, remote, writer, counts, reset } = await pair();
    remote.getText("body").insert(0, "1");
    await writer.flush();
    notifications.change({ type: "Update", object: container, objectKind: "container" });
    await settle();
    expect(text(doc)).toBe("1");
    expect(counts()).toEqual({ lists: 1, reads: 1 });
    reset();
    remote.getText("body").insert(1, "2");
    await writer.flush();
    notifications.resync();
    await settle();
    expect(text(doc)).toBe("12");
    remote.getText("body").insert(2, "3");
    await writer.flush();
    notifications.state("degraded");
    await settle();
    expect(text(doc)).toBe("12");
    notifications.state("live");
    await settle();
    expect(text(doc)).toBe("123");
    remote.getText("body").insert(3, "4");
    await writer.flush();
    notifications.change({ type: "Add", object: `${container}sub/`, objectKind: "container" });
    await settle();
    expect(text(doc)).toBe("1234");
  });

  it("coalesces a burst of events into at most two listings", async () => {
    const { container, notifications, doc, remote, writer, counts } = await pair();
    for (const [index, char] of [..."burst"].entries()) remote.getText("body").insert(index, char);
    await writer.flush();
    for (let index = 0; index < 20; index++) {
      notifications.change({ type: "Update", object: container, objectKind: "container" });
    }
    await settle();
    expect(text(doc)).toBe("burst");
    expect(counts().lists).toBeLessThanOrEqual(2);
    expect(counts().reads).toBe(5);
  });

  it("falls back to a listing when the created resource cannot be read directly", async () => {
    const { container, notifications, doc, remote, writer, storage } = await pair();
    remote.getText("body").insert(0, "found by listing");
    await writer.flush();
    // Out of scope on Solid (rejects), not a member on LWS (null): both end in a listing.
    notifications.change({ type: "Create", object: "https://memory.example/elsewhere/x" });
    await settle();
    expect(text(doc)).toBe("found by listing");
    const [url] = await members(storage, container);
    await writer.compact();
    notifications.change({ type: "Create", object: url as string });
    await settle();
    expect(text(doc)).toBe("found by listing");
  });

  it("retries a retained batch when the subscription asks for a sync, and reports sync failures", async () => {
    const { storage, container } = await makeStorage(protocol);
    const notifications = fakeNotifications();
    let mode: "ok" | "write-fails" | "list-fails" = "write-fails";
    const flaky = override(storage, {
      create(...args) {
        if (mode === "write-fails") return Promise.reject(new Error("offline"));
        return storage.create(...args);
      },
      listAll(target, options) {
        if (mode === "list-fails") {
          return (async function* () {
            yield* [];
            throw new Error("listing failed");
          })();
        }
        return storage.listAll(target, options);
      },
    });
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage: flaky,
      notifications: notifications.client,
      compaction: false,
    });
    const { errors } = collect(provider);
    await provider.whenSynced;
    await settle();
    doc.getText("body").insert(0, "queued");
    await provider.flush();
    expect(errors.map((error) => error.message)).toEqual(["offline"]);
    mode = "ok";
    notifications.resync();
    await settle();
    expect(await members(storage, container)).toHaveLength(1);
    mode = "list-fails";
    notifications.resync();
    await settle();
    expect(errors.map((error) => error.message)).toEqual(["offline", "listing failed"]);
  });

  it("closes the subscription on destroy and ignores later events", async () => {
    const { container, notifications, provider, counts } = await pair();
    expect(notifications.listenerCount()).toBe(3);
    provider.destroy();
    await settle();
    expect(notifications.calls.close).toBe(1);
    expect(notifications.listenerCount()).toBe(0);
    notifications.change({ type: "Update", object: container, objectKind: "container" });
    notifications.resync();
    await settle();
    expect(counts()).toEqual({ lists: 0, reads: 0 });
  });

  it("reports a failed subscribe and keeps working", async () => {
    const { storage, container } = await makeStorage(protocol);
    const notifications = fakeNotifications({ failSubscribe: new Error("no channel") });
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage,
      notifications: notifications.client,
      compaction: false,
    });
    const { errors } = collect(provider);
    await provider.whenSynced;
    await settle();
    expect(errors.map((error) => error.message)).toEqual(["no channel"]);
    doc.getText("body").insert(0, "still saved");
    await provider.flush();
    expect(await members(storage, container)).toHaveLength(1);
  });

  it("closes a subscription that arrives after destroy", async () => {
    const { storage, container } = await makeStorage(protocol);
    let release: () => void = () => {};
    const notifications = fakeNotifications({
      gate: new Promise((resolve) => {
        release = resolve;
      }),
    });
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      storage,
      notifications: notifications.client,
      compaction: false,
    });
    await provider.whenSynced;
    provider.destroy();
    release();
    await settle();
    expect(notifications.calls.close).toBe(1);
    expect(notifications.listenerCount()).toBe(0);
  });
});

describe("the v1 fetch form ignores the v2 options", () => {
  it("writes each update at once, without a header, and never subscribes", async () => {
    const { makePod } = await import("./testPod.js");
    const container = "https://alice.pod/notes/doc/";
    const pod = makePod(container);
    const notifications = fakeNotifications();
    const timers = new ManualTimers();
    const doc = new Doc();
    const provider = new SolidPersistence({
      doc,
      container,
      fetch: pod.fetchImpl,
      notifications: notifications.client,
      timers,
      autoPersist: false,
      compaction: { afterUpdates: 2, minIntervalMs: 0 },
    });
    await provider.whenSynced;
    doc.getText("body").insert(0, "a");
    doc.getText("body").insert(1, "b");
    provider.persistUpdate(updateOf((other) => other.getText("x").insert(0, "c")));
    await provider.flush();
    await settle();
    expect(timers.pending.size).toBe(0);
    expect(provider.autoCompact).toBe(false);
    expect(provider.hasPendingWrites).toBe(false);
    expect(provider.takePending()).toEqual([]);
    expect(notifications.calls.subscribe).toEqual([]);
    expect(pod.store.size).toBe(3);
    for (const entry of pod.store.values()) expect(parseFramed(entry.body)).toBeNull();
  });
});
