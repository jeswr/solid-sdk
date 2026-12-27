// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IndexeddbPersistence, storeState } from "y-indexeddb";
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVector,
  mergeUpdates,
  Map as YMap,
} from "yjs";
import {
  clearLocalMirrors,
  coversUpdates,
  hasUnconfirmedLocalState,
  LocalMirrorError,
  loadPersistedLocalState,
  openLocalMirror,
  openLocalMirrorWithState,
  prepareLocalMirror,
  retireLocalMirror,
  waitForLocalMirror,
} from "./local.js";

// Reuse the workspace's installed browser-storage fixture; no new dependency.
const {
  IDBFactory,
  IDBKeyRange,
  IDBDatabase: FakeDatabase,
  IDBObjectStore: FakeObjectStore,
} = createRequire(new URL("../../solid-offline/package.json", import.meta.url))("fake-indexeddb");
vi.mock("y-indexeddb", async (original) => {
  const actual = await original<typeof import("y-indexeddb")>();
  return { ...actual, storeState: vi.fn(actual.storeState) };
});
const opened: { doc: Doc; mirror: IndexeddbPersistence }[] = [];
let factory: { databases(): Promise<{ name?: string }[]> };
beforeEach(() => {
  factory = new IDBFactory();
  vi.stubGlobal("indexedDB", factory);
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
});
afterEach(async () => {
  for (const { mirror, doc } of opened.splice(0)) {
    await mirror.destroy();
    doc.destroy();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function open(name: string = crypto.randomUUID()) {
  const doc = new Doc();
  const mirror = new IndexeddbPersistence(name, doc);
  opened.push({ doc, mirror });
  await mirror.whenSynced;
  return { doc, mirror };
}
async function confirm(mirror: IndexeddbPersistence, update = encodeStateAsUpdate(mirror.doc)) {
  await mirror.set("confirmed", Uint8Array.from(update).buffer);
}

it("distinguishes empty, pending, acknowledged and subsequently edited durable state", async () => {
  const { doc, mirror } = await open();
  expect(await hasUnconfirmedLocalState(mirror)).toBe(false);
  doc.getText("body").insert(0, "Saved");
  expect(await hasUnconfirmedLocalState(mirror)).toBe(true);
  await mirror.set("confirmed", "not a buffer");
  expect(await hasUnconfirmedLocalState(mirror)).toBe(true);
  await confirm(mirror);
  const load = vi.fn();
  expect(await hasUnconfirmedLocalState(mirror, load)).toBe(false);
  expect(load).not.toHaveBeenCalled();
  doc.getText("body").insert(5, " pending");
  expect(await hasUnconfirmedLocalState(mirror)).toBe(true);
  const remote = encodeStateAsUpdate(doc);
  expect(await hasUnconfirmedLocalState(mirror, async () => remote)).toBe(false);
  expect(await mirror.get("confirmed")).toEqual(Uint8Array.from(remote).buffer);
  doc.getText("body").delete(0, 5);
  expect(await hasUnconfirmedLocalState(mirror, async () => remote)).toBe(true);
});

it("does not acknowledge dependent structs without their missing predecessors", async () => {
  const { doc, mirror } = await open();
  const source = new Doc();
  try {
    source.getText("body").insert(0, "First");
    const vector = encodeStateVector(source);
    source.getText("body").insert(5, "Second");
    const delta = encodeStateAsUpdate(source, vector);
    const database = mirror.db as NonNullable<IndexeddbPersistence["db"]>;
    await new Promise<void>((resolve) => {
      const tx = database.transaction("updates", "readwrite");
      tx.objectStore("updates").add(delta);
      tx.oncomplete = () => resolve();
    });
    await confirm(mirror);
    expect(coversUpdates(encodeStateAsUpdate(doc), [delta])).toBe(false);
    expect(await hasUnconfirmedLocalState(mirror)).toBe(true);
    expect(await loadPersistedLocalState(doc, mirror)).toBe(false);
    expect(await hasUnconfirmedLocalState(mirror)).toBe(true);
  } finally {
    source.destroy();
  }
});

it("acknowledges equivalent deletion representations and rejects uncovered deletions", () => {
  const doc = new Doc({ gc: false });
  try {
    doc.getText("body").insert(0, "Removed");
    const insert = encodeStateAsUpdate(doc);
    const vector = encodeStateVector(doc);
    doc.getText("body").delete(0, 7);
    const deletion = encodeStateAsUpdate(doc, vector);
    expect(coversUpdates(insert, [deletion])).toBe(false);
    expect(coversUpdates(mergeUpdates([insert, deletion]), [insert, deletion])).toBe(true);
    expect(() => coversUpdates(new Uint8Array([255]), [])).toThrow();
  } finally {
    doc.destroy();
  }
});

it("reloads a shared mirror after another tab compacted its update keys", async () => {
  const a = await open("shared");
  const b = await open("shared");
  a.doc.getText("body").insert(0, "Another tab");
  await storeState(a.mirror, true);
  expect(b.doc.getText("body").toString()).toBe("");
  expect(await loadPersistedLocalState(b.doc, b.mirror)).toBe(true);
  expect(b.doc.getText("body").toString()).toBe("Another tab");
  expect(await loadPersistedLocalState(b.doc, b.mirror)).toBe(false);
  // Exercise deferred database acquisition too.
  b.mirror.db = null;
  expect(await hasUnconfirmedLocalState(b.mirror)).toBe(true);
  expect(await loadPersistedLocalState(b.doc, b.mirror)).toBe(false);
});

it("supports in-memory adapters and removes observers when merge/store fails", async () => {
  const doc = new Doc();
  const adapter = {
    doc,
    db: null,
    // biome-ignore lint/style/useNamingConvention: y-indexeddb adapter contract.
    _db: Promise.resolve(null),
    get: vi.fn(),
    set: vi.fn(),
  } as unknown as IndexeddbPersistence;
  try {
    expect(await hasUnconfirmedLocalState(adapter)).toBe(false);
    doc.getText("body").insert(0, "Memory");
    expect(await hasUnconfirmedLocalState(adapter)).toBe(true);
    vi.mocked(storeState).mockImplementationOnce(async () => {
      doc.getText("body").insert(0, "Merged ");
    });
    expect(await loadPersistedLocalState(doc, adapter)).toBe(true);
    const off = vi.spyOn(doc, "off");
    vi.mocked(storeState).mockRejectedValueOnce(new Error("Storage failed"));
    await expect(loadPersistedLocalState(doc, adapter)).rejects.toThrow("Storage failed");
    expect(off).toHaveBeenCalledWith("update", expect.any(Function));
  } finally {
    doc.destroy();
  }
});

it("propagates durable read failures and always removes the merge observer", async () => {
  const { doc, mirror } = await open();
  const database = mirror.db as NonNullable<IndexeddbPersistence["db"]>;
  const transact = database.transaction.bind(database);
  vi.spyOn(database, "transaction").mockImplementation(
    (...args: Parameters<typeof database.transaction>) => {
      const transaction = transact(...args);
      queueMicrotask(() => transaction.abort());
      return transaction;
    },
  );
  const off = vi.spyOn(doc, "off");
  await expect(loadPersistedLocalState(doc, mirror)).rejects.toBeNull();
  expect(off).toHaveBeenCalledWith("update", expect.any(Function));
  await expect(hasUnconfirmedLocalState(mirror)).rejects.toBeNull();
});

it("quarantines unversioned and superseded pending mirrors without merging them into the new instance", async () => {
  const legacy = await open("registry");
  legacy.doc.getText("body").insert(0, "Unversioned pending");
  await prepareLocalMirror("registry", "first");
  const retiredLegacy = await open("registry:retired");
  expect(retiredLegacy.doc.getText("body").toString()).toBe("Unversioned pending");
  const first = await open("first");
  expect(first.doc.getText("body").length).toBe(0);
  first.doc.getText("body").insert(0, "First pending");
  await prepareLocalMirror("registry", "second");
  const retiredFirst = await open("first:retired");
  expect(retiredFirst.doc.getText("body").toString()).toBe("First pending");
  const second = await open("second");
  expect(second.doc.getText("body").length).toBe(0);
  second.doc.getText("body").insert(0, "Confirmed second");
  await confirm(second.mirror);
  await prepareLocalMirror("registry", "third");
  const names = (await factory.databases()).map((entry: { name?: string }) => entry.name);
  expect(names).not.toContain("second:retired");
  const third = await open("third");
  third.doc.getText("body").insert(0, "Still live");
  await prepareLocalMirror("registry", "third");
  expect(await (await open("third")).mirror.get("confirmed")).toBeUndefined();
  expect((await open("third")).doc.getText("body").toString()).toBe("Still live");
  // Close test connections before explicit database deletion.
  for (const item of opened.splice(0)) {
    await item.mirror.destroy();
    item.doc.destroy();
  }
  await clearLocalMirrors("registry");
  const remaining = (await factory.databases()).map((entry) => entry.name);
  for (const name of ["registry", "third", "registry:retired", "first:retired"])
    expect(remaining).not.toContain(name);
});

it.each([
  "cell change",
  "text insertion",
  "deletion",
  "acknowledged change",
])("reopens a late %s from the old instance's archive alone", async (change) => {
  await prepareLocalMirror("registry", "old");
  const { doc, mirror } = await open("old");
  const cells = new YMap<string>();
  doc.getMap("sheet").set("cells", cells);
  cells.set("A1", "Original");
  doc.getText("body").insert(0, "Original text");
  await confirm(mirror);
  await prepareLocalMirror("registry", "new");
  const next = await open("new");
  next.doc.getText("body").insert(0, "Replacement");
  expect((await factory.databases()).map(({ name }) => name)).not.toContain("old:retired");

  if (change === "cell change" || change === "acknowledged change") cells.set("A1", "Edited");
  if (change === "text insertion") doc.getText("body").insert(8, " edited");
  if (change === "deletion") doc.getText("body").delete(0, 9);
  if (change === "acknowledged change") await confirm(mirror);
  await mirror.destroy();
  await retireLocalMirror("registry", "old");

  const registry = (await open("registry")).mirror;
  expect(await registry.get("activeMirror")).toBe("new");
  expect(JSON.parse(await registry.get("retiredMirrors"))).toEqual(["old:retired"]);
  const recovered = await open("old:retired");
  expect(recovered.doc.getMap("sheet").toJSON()).toEqual(doc.getMap("sheet").toJSON());
  expect(recovered.doc.getText("body").toString()).toBe(doc.getText("body").toString());
  expect(recovered.doc.store.pendingStructs).toBeNull();
  expect(recovered.doc.store.pendingDs).toBeNull();
  expect(await hasUnconfirmedLocalState(recovered.mirror)).toBe(true);
  const current = await open("new");
  expect(current.doc.getText("body").toString()).toBe("Replacement");
  expect(current.doc.getMap("sheet").size).toBe(0);
});

it("keeps the dependencies of successive late writers in one recoverable copy", async () => {
  await prepareLocalMirror("registry", "old");
  const first = await open("old");
  first.doc.getText().insert(0, "Original");
  await confirm(first.mirror);
  const second = await open("old");
  await prepareLocalMirror("registry", "new");
  first.doc.getText().insert(8, " ending");
  await first.mirror.destroy();
  await retireLocalMirror("registry", "old");
  second.doc.getText().insert(0, "First ");
  await second.mirror.destroy();
  await retireLocalMirror("registry", "old");
  const recovered = await open("old:retired");
  expect(recovered.doc.getText().toString()).toBe("First Original ending");
  expect(recovered.doc.store.pendingStructs).toBeNull();
});

it("keeps the original state and active pointer until its recovery base commits", async () => {
  await prepareLocalMirror("registry", "old");
  const old = await open("old");
  old.doc.getText().insert(0, "Confirmed");
  await confirm(old.mirror);
  const put = FakeObjectStore.prototype.put;
  const spy = vi.spyOn(FakeObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    const request = put.apply(this, args);
    if (args[1] === "retiredBase") this.transaction.abort();
    return request;
  });
  await expect(prepareLocalMirror("registry", "new")).rejects.toBeDefined();
  spy.mockRestore();
  expect(await (await open("registry")).mirror.get("activeMirror")).toBe("old");
  expect((await open("old")).doc.getText().toString()).toBe("Confirmed");
  old.doc.getText().insert(9, " and edited");
  await prepareLocalMirror("registry", "new");
  expect((await open("old:retired")).doc.getText().toString()).toBe("Confirmed and edited");
});

it("clears a retained base with its namespace only while it is still clean", async () => {
  await prepareLocalMirror("registry", "old");
  const old = await open("old");
  old.doc.getText("body").insert(0, "Confirmed");
  await confirm(old.mirror);
  await prepareLocalMirror("registry", "new");
  await old.mirror.destroy();
  await clearLocalMirrors("registry");
  expect((await factory.databases()).map(({ name }) => name)).not.toContain("old");
});

it("leaves a previous copy untouched if its owner or contents cannot be verified", async () => {
  await prepareLocalMirror("registry", "old");
  const { doc, mirror } = await open("old");
  doc.getText().insert(0, "Kept");
  await confirm(mirror);
  await prepareLocalMirror("registry", "new");
  await mirror.set("other", "New metadata");
  const db = mirror.db as IDBDatabase;
  const count = () =>
    new Promise<number>((resolve) => {
      const rows = db.transaction("updates").objectStore("updates").count();
      rows.onsuccess = () => resolve(rows.result);
    });
  const before = await count();
  await expect(clearLocalMirrors("registry", (name) => name === "new")).rejects.toBeInstanceOf(
    LocalMirrorError,
  );
  await expect(clearLocalMirrors("registry")).rejects.toBeInstanceOf(LocalMirrorError);
  expect(await count()).toBe(before);
  expect(await mirror.get("other")).toBe("New metadata");
  expect(await (await open("registry")).mirror.get("activeMirror")).toBe("new");
});

it("clears an unused namespace and rejects corrupt registry metadata without losing pending data", async () => {
  await clearLocalMirrors("empty");
  const { doc, mirror } = await open("registry");
  await mirror.set("retiredMirrors", "malformed");
  await expect(prepareLocalMirror("registry", "next")).rejects.toThrow();
  await mirror.set("retiredMirrors", JSON.stringify({ invalid: true }));
  await prepareLocalMirror("registry", "next");
  await mirror.set("retiredMirrors", JSON.stringify([12, "archive", "archive"]));
  await prepareLocalMirror("registry", "other");
  expect(JSON.parse(await mirror.get("retiredMirrors"))).toEqual(["archive"]);
  expect(doc.getText("body").length).toBe(0);
});

it.each([
  "archive",
  "source",
])("preserves the original pending update if the %s transaction aborts", async (stage) => {
  const { doc, mirror } = await open("registry");
  doc.getText("body").insert(0, "Keep pending");
  await hasUnconfirmedLocalState(mirror);
  const transact = FakeDatabase.prototype.transaction;
  const spy = vi.spyOn(FakeDatabase.prototype, "transaction").mockImplementation(function (
    this: { name: string },
    ...args: unknown[]
  ) {
    const transaction = transact.apply(this, args);
    if (
      (stage === "archive" &&
        this.name === "registry:retired" &&
        args[0] === "updates" &&
        args[1] === "readwrite") ||
      (stage === "source" &&
        this.name === "registry" &&
        Array.isArray(args[0]) &&
        args[0].length === 2)
    )
      queueMicrotask(() => transaction.abort());
    return transaction;
  });
  await expect(prepareLocalMirror("registry", "new")).rejects.toBeNull();
  spy.mockRestore();
  const reopened = await open("registry");
  expect(reopened.doc.getText("body").toString()).toBe("Keep pending");
  expect(await hasUnconfirmedLocalState(reopened.mirror)).toBe(true);
});

it("archives a late cross-tab update before clearing the superseded mirror", async () => {
  const { doc, mirror } = await open("registry");
  doc.getText("body").insert(0, "First");
  await hasUnconfirmedLocalState(mirror);
  const transact = FakeDatabase.prototype.transaction;
  let appended = false;
  vi.spyOn(FakeDatabase.prototype, "transaction").mockImplementation(function (
    this: { name: string },
    ...args: unknown[]
  ) {
    const transaction = transact.apply(this, args);
    if (!appended && this.name === "registry:retired" && args[0] === "updates") {
      transaction.addEventListener(
        "complete",
        () => {
          appended = true;
          doc.getText("body").insert(5, " and late");
        },
        { once: true },
      );
    }
    return transaction;
  });
  await prepareLocalMirror("registry", "next");
  expect(appended).toBe(true);
  expect((await open("registry:retired")).doc.getText("body").toString()).toBe("First and late");
  expect((await open("next")).doc.getText("body").length).toBe(0);
});

it("rejects an asynchronous database-open denial before attaching an upstream provider", async () => {
  const cause = new DOMException("Storage denied", "SecurityError");
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    const request = { error: cause } as IDBOpenDBRequest;
    queueMicrotask(() => request.onerror?.(new Event("error")));
    return request;
  });
  await expect(prepareLocalMirror("denied", "next")).rejects.toMatchObject({
    name: "LocalMirrorError",
    mirrorName: "denied",
    cause,
  });
  await expect(clearLocalMirrors("denied")).rejects.toBeInstanceOf(LocalMirrorError);
});

it("rejects corrupt persisted hydration without changing the live document", async () => {
  const { mirror } = await open("corrupt");
  const database = mirror.db as NonNullable<IndexeddbPersistence["db"]>;
  await new Promise<void>((resolve) => {
    const transaction = database.transaction("updates", "readwrite");
    transaction.objectStore("updates").add(new Uint8Array([255]));
    transaction.oncomplete = () => resolve();
  });
  const live = new Doc();
  try {
    live.getText("body").insert(0, "Online state");
    await expect(openLocalMirror("corrupt", live)).rejects.toBeInstanceOf(LocalMirrorError);
    expect(live.getText("body").toString()).toBe("Online state");
  } finally {
    live.destroy();
  }
});

it("contains a preliminary probe transaction abort and closes its database", async () => {
  const transact = FakeDatabase.prototype.transaction;
  const close = vi.spyOn(FakeDatabase.prototype, "close");
  vi.spyOn(FakeDatabase.prototype, "transaction").mockImplementation(function (
    this: { name: string },
    ...args: unknown[]
  ) {
    const transaction = transact.apply(this, args);
    if (args[0] === "updates" && args[1] === "readonly") queueMicrotask(() => transaction.abort());
    return transaction;
  });
  await expect(prepareLocalMirror("aborted", "next")).rejects.toBeInstanceOf(LocalMirrorError);
  expect(close).toHaveBeenCalled();
});

it.each([
  "abort",
  "request error",
])("rejects and destroys the real provider if hydration fails after synced (%s)", async (fault) => {
  if (fault === "request error") {
    const seed = await open("aborted-hydration");
    await seed.mirror.destroy();
    seed.doc.destroy();
  }
  const add = FakeObjectStore.prototype.add;
  const destroyed = vi.spyOn(IndexeddbPersistence.prototype, "destroy");
  let aborted = false;
  let injected = false;
  vi.spyOn(FakeObjectStore.prototype, "add").mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    if (this.name === "updates" && !injected) {
      injected = true;
      this.transaction.addEventListener("abort", () => {
        aborted = true;
      });
      // The seeded update at key 1 makes the write fail and abort naturally.
      const request =
        fault === "request error" ? add.call(this, args[0], 1) : add.apply(this, args);
      if (fault === "abort") request.addEventListener("success", () => this.transaction.abort());
      return request;
    }
    return add.apply(this, args);
  });
  const doc = new Doc();
  try {
    doc.getText("body").insert(0, "Online state to persist");
    await expect(openLocalMirror("aborted-hydration", doc)).rejects.toMatchObject({
      name: "LocalMirrorError",
      mirrorName: "aborted-hydration",
    });
    expect(aborted).toBe(true);
    expect(destroyed).toHaveBeenCalledOnce();
    expect(doc.getText("body").toString()).toBe("Online state to persist");
    // Reopening queues behind the abort and its failed requests. Vitest also
    // fails this test if the upstream initialization leaks a rejection.
    expect((await open("aborted-hydration")).doc.getText("body").toString()).toBe("");
  } finally {
    doc.destroy();
  }
});

it.each(["abort", "missing updates"])("rejects if hydration verification has %s", async (fault) => {
  const getAll = FakeObjectStore.prototype.getAll;
  let reads = 0;
  vi.spyOn(FakeObjectStore.prototype, "getAll").mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    if (this.name === "updates" && this.transaction.mode === "readonly" && ++reads === 2) {
      if (fault === "abort") queueMicrotask(() => this.transaction.abort());
      else return getAll.call(this, 0);
    }
    return getAll.apply(this, args);
  });
  const destroyed = vi.spyOn(IndexeddbPersistence.prototype, "destroy");
  const doc = new Doc();
  try {
    doc.getText("body").insert(0, "Online state to persist");
    await expect(openLocalMirror("failed-verification", doc)).rejects.toBeInstanceOf(
      LocalMirrorError,
    );
    expect(reads).toBe(2);
    expect(destroyed).toHaveBeenCalledOnce();
  } finally {
    doc.destroy();
  }
});

it("only reports readiness after hydration and verification transactions commit", async () => {
  const transact = FakeDatabase.prototype.transaction;
  const committed: string[] = [];
  vi.spyOn(FakeDatabase.prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args: unknown[]
  ) {
    const transaction = transact.apply(this, args);
    transaction.addEventListener("complete", () => committed.push(transaction.mode));
    return transaction;
  });
  const doc = new Doc();
  doc.getText("body").insert(0, "Durable online state");
  const mirror = await openLocalMirror("committed-hydration", doc);
  opened.push({ doc, mirror });
  expect(committed).toEqual(["versionchange", "readonly", "readwrite", "readonly"]);
  expect((await open("committed-hydration")).doc.getText("body").toString()).toBe(
    "Durable online state",
  );
});

it.each(
  [false, true].flatMap((pending) => [false, true].map((active) => ({ pending, active }))),
)("retires a closed publisher without replacing a newer registry entry (pending=$pending, active=$active)", async ({
  pending,
  active,
}) => {
  await prepareLocalMirror("registry", "old");
  const old = await open("old");
  old.doc.getText("body").insert(0, "Retired content");
  if (!pending) await confirm(old.mirror);
  // The current instance can already have become active on another tab.
  const registry = await open("registry");
  await registry.mirror.set("activeMirror", active ? "old" : "new");
  await retireLocalMirror("registry", "old");
  expect(await registry.mirror.get("activeMirror")).toBe(active ? undefined : "new");
  expect(JSON.parse(await registry.mirror.get("retiredMirrors"))).toEqual(
    pending ? ["old:retired"] : [],
  );
  if (pending)
    expect((await open("old:retired")).doc.getText("body").toString()).toBe("Retired content");
});

it("removes database readiness listeners after a successful hydration", async () => {
  const { mirror } = await open();
  const database = mirror.db as NonNullable<IndexeddbPersistence["db"]>;
  const remove = vi.spyOn(database, "removeEventListener");
  await waitForLocalMirror(mirror);
  expect(remove).toHaveBeenCalledWith("error", expect.any(Function), true);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
});

it("still sees an unsent edit in a copy that holds the same document from several openings", async () => {
  const pod = new Doc();
  pod.getText("body").insert(0, "From the pod");
  const confirmed = encodeStateAsUpdate(pod);
  const openings = async (edit?: (doc: Doc) => void) => {
    const doc = new Doc();
    applyUpdate(doc, confirmed);
    const mirror = await openLocalMirror("reopened", doc);
    opened.push({ doc, mirror });
    edit?.(doc);
    return { doc, unsent: await hasUnconfirmedLocalState(mirror, async () => confirmed) };
  };
  for (let time = 0; time < 3; time++) expect((await openings()).unsent).toBe(false);
  expect((await openings((doc) => doc.getText("body").insert(0, "Mine. "))).unsent).toBe(true);
  // The next opening adds the whole document again, now with the edit in it.
  const next = await openings();
  expect(next.doc.getText("body").toString()).toBe("Mine. From the pod");
  expect(next.unsent).toBe(true);
});

it("folds the copies that openings leave behind, keeps unsent edits, and survives a refusal", async () => {
  const pod = new Doc();
  // Too long to be left alone, and different from one opening to the next.
  pod.getText("body").insert(0, "x".repeat(300_000));
  const reopen = async (typed = "") => {
    const doc = new Doc();
    applyUpdate(doc, encodeStateAsUpdate(pod));
    const mirror = await openLocalMirror("folded", doc);
    doc.getText("body").insert(0, typed);
    const stored = await new Promise<number>((resolve) => {
      const request = (mirror.db as IDBDatabase)
        .transaction("updates")
        .objectStore("updates")
        .count();
      request.onsuccess = () => resolve(request.result);
    });
    const unsent = await hasUnconfirmedLocalState(mirror, async () => encodeStateAsUpdate(pod));
    await mirror.destroy();
    return { stored, unsent, text: doc.getText("body").toString().replace(/x+/, "x") };
  };
  let most = 0;
  for (let time = 0; time < 20; time++) most = Math.max(most, (await reopen("a")).stored);
  expect(most).toBeLessThan(16);
  const kept = await reopen();
  expect(kept).toMatchObject({ text: `${"a".repeat(20)}x`, unsent: true });

  const remove = vi.spyOn(FakeObjectStore.prototype, "delete").mockImplementation(function (this: {
    transaction: IDBTransaction;
  }) {
    this.transaction.abort();
  });
  for (let time = 0; time < 6; time++) expect((await reopen()).text).toBe(kept.text);
  expect(remove).toHaveBeenCalled();
});

it("opens the same with the document's state in hand, also when the copy holds more", async () => {
  const pod = new Doc();
  pod.getText("body").insert(0, "From the pod");
  const state = encodeStateAsUpdate(pod);
  const again = async () => {
    const doc = new Doc();
    applyUpdate(doc, state);
    const mirror = await openLocalMirror("known", doc, state);
    opened.push({ doc, mirror });
    return { doc, mirror };
  };
  const first = await again();
  expect(await hasUnconfirmedLocalState(first.mirror, async () => state)).toBe(false);
  first.doc.getText("body").insert(0, "Mine. ");
  const second = await again();
  expect(second.doc.getText("body").toString()).toBe("Mine. From the pod");
  expect(await hasUnconfirmedLocalState(second.mirror, async () => state)).toBe(true);
  // Bytes that are not the document's own are still checked before they are used.
  await new Promise<void>((resolve) => {
    const transaction = (second.mirror.db as IDBDatabase).transaction("updates", "readwrite");
    transaction.objectStore("updates").add(new Uint8Array([1, 1, 9]));
    transaction.oncomplete = () => resolve();
  });
  await expect(again()).rejects.toBeInstanceOf(LocalMirrorError);
});

/** The document of a pod, and the openings of its copy on this device. */
function device(name: string) {
  const pod = new Doc();
  pod.getText("body").insert(0, "Pod");
  const rows = async (mirror: IndexeddbPersistence) =>
    new Promise<Uint8Array[]>((resolve) => {
      const request = (mirror.db as IDBDatabase)
        .transaction("updates")
        .objectStore("updates")
        .getAll();
      request.onsuccess = () => resolve(request.result);
    });
  const reopen = async (typed?: string) => {
    const doc = new Doc();
    const state = encodeStateAsUpdate(pod);
    applyUpdate(doc, state);
    const mirror = await openLocalMirror(name, doc, state);
    const stored = await rows(mirror);
    const unsent = await hasUnconfirmedLocalState(mirror, async () => state, state);
    if (typed) doc.getText("body").insert(doc.getText("body").length, typed);
    const send = () => applyUpdate(pod, encodeStateAsUpdate(doc));
    const close = async () => {
      await rows(mirror);
      await mirror.destroy();
    };
    return { stored, state, unsent, send, close, text: doc.getText("body").toString() };
  };
  return { pod, reopen };
}

// A long sheet's copy held the sheet as it was and every edit since, all read three times over
// at the next opening, although the pod had every one of them.
it("keeps only the pod's document once the pod has every edit in the copy", async () => {
  const { reopen } = device("sent");
  for (const typed of [" one", " two", " three"]) {
    const screen = await reopen(typed);
    screen.send();
    await screen.close();
  }
  const screen = await reopen();
  // The one that is kept, and the one that opening always adds.
  expect(screen.stored).toEqual([screen.state, screen.state]);
  expect(screen).toMatchObject({ text: "Pod one two three", unsent: false });
  await screen.close();
});

it("keeps every edit the pod does not have, also beside others that it does", async () => {
  const { pod, reopen } = device("unsent");
  const sent = await reopen(" sent");
  sent.send();
  await sent.close();
  await (await reopen(" kept")).close();
  pod.getText("body").insert(0, "Theirs. ");
  for (let time = 0; time < 3; time++) {
    const screen = await reopen();
    expect(screen).toMatchObject({ text: "Theirs. Pod sent kept", unsent: true });
    await screen.close();
  }
});

it("keeps what another tab writes, or everything, when the older copies are replaced", async () => {
  const { reopen } = device("shared");
  const first = await reopen(" one");
  first.send();
  await first.close();
  const typing = new Doc();
  typing.getText("notes").insert(0, "Another tab");
  // The other tab's edit lands after the copies were read and before they go.
  const { transaction } = FakeDatabase.prototype;
  const spy = vi
    .spyOn(FakeDatabase.prototype as IDBDatabase, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[1] === "readwrite" && spy.mock.calls.length === 2)
        transaction.apply(this, args).objectStore("updates").add(encodeStateAsUpdate(typing));
      return transaction.apply(this, args);
    });
  const second = await reopen();
  spy.mockRestore();
  expect(second.stored).toContainEqual(encodeStateAsUpdate(typing));
  expect(second).toMatchObject({ text: "Pod one", unsent: true });
  await second.close();

  const refused = device("refused");
  const before = await refused.reopen(" one");
  before.send();
  await before.close();
  const remove = vi.spyOn(FakeObjectStore.prototype, "delete").mockImplementation(function (this: {
    transaction: IDBTransaction;
  }) {
    this.transaction.abort();
  });
  const after = await refused.reopen();
  expect(remove).toHaveBeenCalledOnce();
  // The first document, the edit, and what this opening adds.
  expect(after.stored).toHaveLength(3);
  expect(after).toMatchObject({ text: "Pod one", unsent: false });
  await after.close();
});

it("says a copy is unavailable when another tab clears it while it opens", async () => {
  // Folding it threw an error that callers do not expect, and stopped the whole document opening.
  // The probe reads, the copy loads, then a check that it is stored, and for a long one the fold.
  for (const [length, during] of [
    [10, 3],
    [300_000, 3],
    [300_000, 4],
  ] as const) {
    const name = `cleared ${length} ${during}`;
    const doc = new Doc();
    doc.getText("body").insert(0, "x".repeat(length));
    for (let time = 0; time < 5; time++) {
      const mirror = await openLocalMirror(name, doc);
      doc.getText("body").insert(0, "a");
      await mirror.destroy();
    }
    // Clearing a copy closes it in every tab that has it open.
    let transactions = 0;
    const { transaction } = FakeDatabase.prototype;
    const spy = vi
      .spyOn(FakeDatabase.prototype as IDBDatabase, "transaction")
      .mockImplementation(function (this: IDBDatabase, ...args) {
        const started = transaction.apply(this, args);
        if (++transactions === during) this.close();
        return started;
      });
    await expect(openLocalMirror(name, doc)).rejects.toBeInstanceOf(LocalMirrorError);
    spy.mockRestore();
    // Nothing is left listening: an edit would throw inside a closed copy.
    expect(() => doc.getText("body").insert(0, "b")).not.toThrow();
  }
});

it("uses a supplied state only for the document it describes", async () => {
  const first = await open("workbook");
  await confirm(first.mirror);
  const other = new Doc();
  other.getText("body").insert(0, "Another workbook");
  const doc = new Doc();
  doc.getText("body").insert(0, "This workbook");
  const mirror = await openLocalMirror("workbook", doc, encodeStateAsUpdate(other));
  opened.push({ doc, mirror });
  other.destroy();
  expect(doc.getText("body").toString()).toBe("This workbook");
  expect((await open("workbook")).doc.getText("body").toString()).toBe("This workbook");
});

it("folds only the update records read by this tab", async () => {
  const { reopen } = device("revised");
  const before = await reopen(" one");
  before.send();
  await before.close();
  const tab = new Doc();
  tab.getText("notes").insert(0, "Another tab");
  const { transaction } = FakeDatabase.prototype;
  let changed = false;
  const spy = vi
    .spyOn(FakeDatabase.prototype as IDBDatabase, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args) {
      if (!changed && args[1] === "readwrite") {
        changed = true;
        transaction.apply(this, args).objectStore("updates").put(encodeStateAsUpdate(tab), 1);
      }
      return transaction.apply(this, args);
    });
  const after = await reopen();
  spy.mockRestore();
  await after.close();
  expect(changed).toBe(true);
  expect(after.unsent).toBe(true);
  expect((await open("revised")).doc.getText("notes").toString()).toBe("Another tab");
  tab.destroy();
});

it("preserves other metadata when retiring a previous instance", async () => {
  await prepareLocalMirror("books", "a");
  const { mirror } = await open("books");
  await mirror.set("other", "kept by another tab");
  await prepareLocalMirror("books", "b");
  expect(await mirror.get("other")).toBe("kept by another tab");
  expect(await mirror.get("activeMirror")).toBe("b");
});

it("keeps the capture before replay separate from local changes during open", async () => {
  const before = await open("opening");
  before.doc.getText("notes").insert(0, "On the device");
  const doc = new Doc();
  doc.getText("body").insert(0, "On the pod");
  const confirmed = encodeStateAsUpdate(doc);
  const opening = openLocalMirrorWithState("opening", doc);
  doc.getText("title").insert(0, "While opening");
  const { mirror, state } = await opening;
  opened.push({ doc, mirror });
  expect(state).toEqual(confirmed);
  expect(doc.getText("notes").toString()).toBe("On the device");
  expect(await hasUnconfirmedLocalState(mirror, async () => state, state)).toBe(true);
  expect((await open("opening")).doc.getText("title").toString()).toBe("While opening");
});

it("leaves a store with newer update keys untouched", async () => {
  const { doc, mirror } = await open("future");
  const database = mirror.db as IDBDatabase;
  await new Promise<void>((resolve) => {
    const transaction = database.transaction("updates", "readwrite");
    transaction.objectStore("updates").put(encodeStateAsUpdate(doc), "next");
    transaction.oncomplete = () => resolve();
  });
  await expect(openLocalMirrorWithState("future", doc)).rejects.toBeInstanceOf(LocalMirrorError);
  const keys = await new Promise<IDBValidKey[]>((resolve) => {
    const request = database.transaction("updates").objectStore("updates").getAllKeys();
    request.onsuccess = () => resolve(request.result);
  });
  expect(keys).toEqual([1, "next"]);
});

it("registers every pending archive when two old copies close together", async () => {
  const { mirror } = await open("registry");
  await mirror.set("activeMirror", "current");
  const names = ["first", "second"];
  for (const name of names) (await open(name)).doc.getText("body").insert(0, name);
  await Promise.all(names.map((name) => retireLocalMirror("registry", name)));
  expect(JSON.parse(await mirror.get("retiredMirrors")).sort()).toEqual([
    "first:retired",
    "second:retired",
  ]);
  expect(await mirror.get("activeMirror")).toBe("current");
  for (const name of names)
    expect((await open(`${name}:retired`)).doc.getText("body").toString()).toBe(name);
});

it("keeps unsent work in its original location until the archive is registered", async () => {
  const { doc } = await open("pending");
  doc.getText("body").insert(0, "Keep here");
  const put = FakeObjectStore.prototype.put;
  vi.spyOn(FakeObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    if (this.name === "custom" && args[1] === "retiredMirrors") {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    }
    return put.apply(this, args);
  });
  await expect(retireLocalMirror("registry", "pending")).rejects.toBeDefined();
  expect((await open("pending")).doc.getText("body").toString()).toBe("Keep here");
});

it("lets two tabs activate the same mirror and keeps the first switch to a new instance", async () => {
  const { mirror } = await open("registry");
  await Promise.all([prepareLocalMirror("registry", "a"), prepareLocalMirror("registry", "a")]);
  expect(await mirror.get("activeMirror")).toBe("a");
  const switches = await Promise.allSettled(
    ["b", "c"].map((name) => prepareLocalMirror("registry", name)),
  );
  expect(switches.filter((step) => step.status === "fulfilled")).toHaveLength(1);
  const winner = switches[0]?.status === "fulfilled" ? "b" : "c";
  expect(await mirror.get("activeMirror")).toBe(winner);
  expect(switches.find((step) => step.status === "rejected")).toMatchObject({
    reason: { name: "LocalMirrorError" },
  });
});

it("keeps unfamiliar update keys written while the previous copy is closing", async () => {
  const { mirror, doc } = await open("outgoing");
  const original = encodeStateAsUpdate(doc);
  const { transaction } = FakeDatabase.prototype;
  let changed = false;
  const spy = vi
    .spyOn(FakeDatabase.prototype as IDBDatabase, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args) {
      if (
        !changed &&
        this.name === "outgoing" &&
        Array.isArray(args[0]) &&
        args[0].includes("custom") &&
        args[1] === "readwrite"
      ) {
        changed = true;
        transaction.apply(this, args).objectStore("updates").put(original, "other");
      }
      return transaction.apply(this, args);
    });
  await expect(retireLocalMirror("registry", "outgoing")).rejects.toBeInstanceOf(LocalMirrorError);
  spy.mockRestore();
  expect(changed).toBe(true);
  const kept = await new Promise<Uint8Array>((resolve) => {
    const request = (mirror.db as IDBDatabase)
      .transaction("updates")
      .objectStore("updates")
      .get("other");
    request.onsuccess = () => resolve(request.result);
  });
  expect(kept).toEqual(original);
});

it("checks the keys again after the opening transaction completes", async () => {
  const { mirror, doc } = await open("later");
  const db = mirror.db as IDBDatabase;
  await new Promise<void>((resolve) => {
    const tx = db.transaction("updates", "readwrite");
    tx.objectStore("updates").put(encodeStateAsUpdate(doc), "next");
    tx.oncomplete = () => resolve();
  });
  await expect(waitForLocalMirror(mirror)).rejects.toBeInstanceOf(LocalMirrorError);
});

it("does not retire a registered instance outside the caller's namespace", async () => {
  const { mirror } = await open("index");
  const unrelated = await open("other");
  unrelated.doc.getText("body").insert(0, "In another document");
  await mirror.set("activeMirror", "other");
  await expect(prepareLocalMirror("index", "own", (name) => name === "own")).rejects.toBeInstanceOf(
    LocalMirrorError,
  );
  expect((await open("other")).doc.getText("body").toString()).toBe("In another document");
  expect(await mirror.get("activeMirror")).toBe("other");
  expect((await factory.databases()).map(({ name }) => name)).not.toContain("other:retired");
});

it.each([
  "activeMirror",
  "retiredMirrors",
])("checks every %s entry before deleting the first database", async (key) => {
  const { mirror } = await open("index");
  await mirror.set("activeMirror", key === "activeMirror" ? "other" : "own");
  await mirror.set(
    "retiredMirrors",
    JSON.stringify(key === "activeMirror" ? ["own:retired"] : ["own:retired", "other:retired"]),
  );
  for (const name of ["own", "own:retired", "other", "other:retired"]) await open(name);
  for (const item of opened.splice(0)) {
    await item.mirror.destroy();
    item.doc.destroy();
  }
  const names = await factory.databases();
  await expect(clearLocalMirrors("index", (name) => name === "own")).rejects.toBeInstanceOf(
    LocalMirrorError,
  );
  expect(await factory.databases()).toEqual(names);
});
