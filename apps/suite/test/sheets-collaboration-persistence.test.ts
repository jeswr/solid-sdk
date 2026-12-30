// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6.1-Sol
import { createRequire } from "node:module";
import { SolidStoreError, SolidUpdateStore } from "@jeswr/y-solid";
import type { IndexeddbPersistence } from "@jeswr/y-solid/local";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  cells,
  checkpoint,
  LOCAL_ORIGIN,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import {
  WorkbookCollaboration,
  workbookMirrorName,
} from "../src/apps/sheets/lib/collaboration/persistence";
import { type Snapshot, WorkbookPartialSaveError } from "../src/apps/sheets/lib/contract";
import { SheetStorageError } from "../src/apps/sheets/lib/model";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { settleCopies } from "../src/lib/session/device-databases";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import { harness, POD, WEBID } from "./sheets-workbook-helpers";

const container = `${POD}sheets/shared/collab/`;
const snapshot: Snapshot = {
  id: "book",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 3,
      columnCount: 2,
      cellData: { 0: { 0: { v: "Seed" } } },
    },
  },
};

function transport() {
  const updates = new Map<string, Uint8Array>();
  const fetch: typeof globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT") {
      if (updates.has(url)) return new Response(null, { status: 412 });
      updates.set(url, new Uint8Array(init.body as ArrayBuffer));
      return new Response(null, { status: 201 });
    }
    const value = updates.get(url);
    return new Response(value as BodyInit | undefined, { status: value ? 200 : 404 });
  });
  class FakeStore extends SolidUpdateStore {
    writes = 0;
    failWrite = false;
    failRead = false;
    constructor() {
      super({ container, fetch });
    }
    override async appendUpdate(update: Uint8Array) {
      if (this.failWrite) {
        this.failWrite = false;
        throw new Error("Offline");
      }
      this.writes++;
      const url = `${container}${crypto.randomUUID()}`;
      updates.set(url, update.slice());
      return { url };
    }
    override async listUpdateUrls() {
      if (this.failRead) throw new Error("Unavailable");
      return [...updates.keys()];
    }
    override async readUpdate(url: string) {
      return updates.get(url) ?? null;
    }
    override async loadUpdates() {
      return (await this.listUpdateUrls()).map((url) => ({
        url,
        update: updates.get(url) as Uint8Array,
      }));
    }
  }
  const open = async (readOnly = false) => {
    const store = new FakeStore();
    const runtime = new WorkbookCollaboration(container, fetch, readOnly, store);
    await runtime.open(snapshot);
    return { runtime, store };
  };
  return { updates, fetch, FakeStore, open };
}

function edit(runtime: WorkbookCollaboration, value: string) {
  const state = sheetStates(runtime.doc).get("data");
  const key = [...cells(state as NonNullable<typeof state>).keys()][0] as string;
  runtime.doc.transact(
    () => cells(state as NonNullable<typeof state>).set(key, { v: value }),
    LOCAL_ORIGIN,
  );
}

afterEach(() => vi.useRealTimers());

// Every focus, notification and half-minute check ends in a flush, and each one wrote the whole
// document to the copy on this device: a long sheet stopped for it with nobody editing.
it("writes the document to this device only when something has changed", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const book = await h.service.create({ title: "Quiet", snapshot });
  const runtime = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  try {
    const { mirror } = runtime as unknown as { mirror: IndexeddbPersistence };
    const set = vi.spyOn(mirror, "set");
    await runtime.flush();
    await runtime.sync();
    expect(set).not.toHaveBeenCalled();
    edit(runtime, "New");
    await runtime.flush();
    await runtime.flush();
    expect(set).toHaveBeenCalledOnce();
    // What was written is all there is, so the next opening has nothing to send again.
    const [name, bytes] = set.mock.calls[0] as [string, ArrayBuffer];
    expect(name).toBe("confirmed");
    expect(new Uint8Array(bytes)).toEqual(Y.encodeStateAsUpdate(runtime.doc));
  } finally {
    await runtime.destroy();
    vi.unstubAllGlobals();
  }
});

it("keeps a change that arrives while the copy on this device is being opened", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  const databases = new IDBFactory();
  vi.stubGlobal("indexedDB", databases);
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = transport();
  const runtime = new WorkbookCollaboration(container, h.fetch, false, new h.FakeStore(), WEBID);
  try {
    const open = databases.open.bind(databases);
    let early = false;
    vi.spyOn(databases, "open").mockImplementation((...args) => {
      if (!early) edit(runtime, "Early");
      early = true;
      return open(...args);
    });
    await runtime.open(snapshot);
    const { mirror } = runtime as unknown as { mirror: IndexeddbPersistence };
    const confirmed = new Uint8Array(await mirror.get("confirmed"));
    expect(early).toBe(true);
    expect(confirmed).toEqual(Y.encodeStateAsUpdate(runtime.doc));
  } finally {
    await runtime.destroy();
    vi.unstubAllGlobals();
  }
});

it("recovers an offline edit from the WebID-scoped mirror after failed teardown and persists it before snapshot saves", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const runtimes: WorkbookCollaboration[] = [];
  try {
    const book = await h.service.create({ title: "Offline", snapshot });
    const first = (await h.service.collaborate?.(
      book.container,
      book.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(first);
    const baseline = first.checkpoint();
    h.setHook((call) =>
      call.method === "PUT" && call.url.includes("/collab/")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    edit(first, "Offline edit");
    await expect(first.flush()).rejects.toThrow();
    const pending = {
      ...structuredClone(book.snapshot),
      collaboration: first.checkpoint(),
      sheets: {
        data: {
          ...(book.snapshot.sheets as Record<string, object>).data,
          cellData: { 0: { 0: { v: "Offline edit" } } },
        },
      },
    };
    expect(pending.collaboration.stateVector).toBe(baseline.stateVector);
    expect(checkpoint(first.doc).stateVector).not.toBe(baseline.stateVector);
    await expect(first.destroy()).rejects.toThrow();
    // A snapshot can finish after collaboration teardown. Its vector must still
    // describe only the confirmed log, even if the grid contains offline edits.
    h.setHook(() => undefined);
    const saved = await h.service.save(book.container, pending, book.version);
    const other = createWorkbookService({ ...h.options, webId: "https://other.example/#me" });
    const isolated = (await other.collaborate?.(
      book.container,
      pending,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(isolated);
    expect(JSON.stringify(sheetStates(isolated.doc).toJSON())).not.toContain("Offline edit");
    const viewer = (await h.service.collaborate?.(
      book.container,
      pending,
      true,
    )) as WorkbookCollaboration;
    runtimes.push(viewer);
    expect(JSON.stringify(sheetStates(viewer.doc).toJSON())).not.toContain("Offline edit");
    expect(JSON.stringify(viewer.snapshotForCopy(book.snapshot))).toContain("Offline edit");
    expect(viewer.copiedEdits().included(book.snapshot)).toBe(false);
    const recovered = (await h.service.collaborate?.(
      book.container,
      pending,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(recovered);
    expect(JSON.stringify(sheetStates(recovered.doc).toJSON())).toContain("Offline edit");
    const next = structuredClone(book.snapshot);
    next.collaboration = recovered.checkpoint();
    next.sheets = {
      data: {
        ...(next.sheets as Record<string, object>).data,
        cellData: { 0: { 0: { v: "Offline edit" } } },
      },
    };
    await h.service.save(book.container, next, saved.version);
    const persisted = await h.storage.loadSnapshot(book.container);
    expect(persisted.value.collaboration).toEqual(next.collaboration);
    const fresh = (await other.collaborate?.(
      book.container,
      persisted.value,
      true,
    )) as WorkbookCollaboration;
    runtimes.push(fresh);
    expect(JSON.stringify(sheetStates(fresh.doc).toJSON())).toContain("Offline edit");
    const log = new Y.Doc();
    for (const entry of await fresh.provider.store.loadUpdates()) Y.applyUpdate(log, entry.update);
    expect(checkpoint(log).stateVector).toBe(next.collaboration.stateVector);
    log.destroy();
    expect(workbookMirrorName(WEBID, book.container)).not.toBe(
      workbookMirrorName("other", book.container),
    );
    expect(workbookMirrorName(WEBID, book.container)).not.toBe(
      workbookMirrorName(WEBID, `${book.container}other/`),
    );
  } finally {
    h.setHook(() => undefined);
    await Promise.all(runtimes.map((runtime) => runtime.destroy().catch(() => {})));
    vi.unstubAllGlobals();
  }
});

it("uses a single canonical seed for racing first-openers and never reseeds a later load", async () => {
  const t = transport();
  const [a, b] = await Promise.all([t.open(), t.open()]);
  try {
    expect(t.updates.size).toBe(1);
    expect(checkpoint(a.runtime.doc)).toEqual(checkpoint(b.runtime.doc));
    edit(a.runtime, "Persisted");
    await a.runtime.flush();
    await b.runtime.sync();
    expect(sheetStates(a.runtime.doc).toJSON()).toEqual(sheetStates(b.runtime.doc).toJSON());
    const c = await t.open();
    expect([
      ...cells(
        sheetStates(c.runtime.doc).get("data") as NonNullable<
          ReturnType<ReturnType<typeof sheetStates>["get"]>
        >,
      ).values(),
    ]).toContainEqual({ v: "Persisted" });
    expect(t.fetch).toHaveBeenCalledTimes(2); // Winner and losing If-None-Match seed attempts.
    await c.runtime.destroy();
  } finally {
    await a.runtime.destroy();
    await b.runtime.destroy();
  }
});

it("keeps canonical seed creation inside the normalized log container", async () => {
  const t = transport();
  const runtime = new WorkbookCollaboration(
    container.slice(0, -1),
    t.fetch,
    false,
    new t.FakeStore(),
  );
  await runtime.open(snapshot);
  expect(runtime.container).toBe(container);
  expect([...t.updates.keys()]).toEqual([`${container}seed`]);
  await runtime.destroy();
});

it("keeps legacy and initialized view-only loads read-only, including stray local Y transactions", async () => {
  const t = transport();
  const empty = await t.open(true);
  expect(t.updates.size).toBe(0);
  expect(sheetStates(empty.runtime.doc).size).toBe(0);
  expect(empty.runtime.presenceLog).toBeUndefined();
  const writer = await t.open();
  await empty.runtime.sync();
  const viewer = await t.open(true);
  const room = viewer.runtime.presenceLog;
  expect(room?.container).toBe(viewer.runtime.container);
  expect(room?.signal.aborted).toBe(false);
  edit(writer.runtime, "Remote");
  await writer.runtime.flush();
  await viewer.runtime.sync();
  expect(sheetStates(viewer.runtime.doc).toJSON()).toEqual(
    sheetStates(writer.runtime.doc).toJSON(),
  );
  edit(viewer.runtime, "Stray");
  await viewer.runtime.flush();
  expect(viewer.store.writes).toBe(0);
  expect(empty.store.writes).toBe(0);
  await Promise.all([empty.runtime.destroy(), viewer.runtime.destroy(), writer.runtime.destroy()]);
  expect(room?.signal.aborted).toBe(true);
  expect(viewer.runtime.presenceLog).toBeUndefined();
});

it("repairs failed appends with full state before a flush can acknowledge persistence", async () => {
  const t = transport();
  const a = await t.open();
  a.store.failWrite = true;
  edit(a.runtime, "Retained");
  await a.runtime.flush();
  expect(a.store.writes).toBe(1);
  const b = await t.open();
  expect(sheetStates(b.runtime.doc).toJSON()).toEqual(sheetStates(a.runtime.doc).toJSON());
  await a.runtime.destroy();
  await a.runtime.destroy();
  await a.runtime.sync();
  await b.runtime.destroy();
});

it("retains a newer append failure while an older full-state repair is in flight", async () => {
  const t = transport();
  const a = await t.open();
  let release: () => void = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let repairing = false;
  const append = a.store.appendUpdate.bind(a.store);
  try {
    a.store.failWrite = true;
    edit(a.runtime, "First offline edit");
    await a.runtime.provider.flush();
    vi.spyOn(a.store, "appendUpdate").mockImplementationOnce(async (update) => {
      repairing = true;
      await waiting;
      return append(update);
    });
    const repair = a.runtime.flush();
    await vi.waitFor(() => expect(repairing).toBe(true));
    a.store.failWrite = true;
    edit(a.runtime, "Newer offline edit");
    await a.runtime.provider.flush();
    release();
    await repair;
    await a.runtime.flush();
    const b = await t.open();
    try {
      expect(sheetStates(b.runtime.doc).toJSON()).toEqual(sheetStates(a.runtime.doc).toJSON());
      expect(a.runtime.checkpoint().stateVector).toBe(checkpoint(b.runtime.doc).stateVector);
    } finally {
      await b.runtime.destroy();
    }
  } finally {
    release();
    await a.runtime.destroy();
  }
});

it("cleans up rejected hydration and seed writes and serializes sync retries", async () => {
  const t = transport();
  const store = new t.FakeStore();
  store.failRead = true;
  const failed = new WorkbookCollaboration(container, t.fetch, false, store);
  await expect(failed.open(snapshot)).rejects.toThrow("Unavailable");
  expect(failed.provider.destroyed).toBe(true);
  const badSeed = new WorkbookCollaboration(
    container,
    async () => new Response(null, { status: 403 }),
    false,
    new t.FakeStore(),
  );
  await expect(badSeed.open(snapshot)).rejects.toThrow();
  const a = await t.open();
  a.store.failRead = true;
  await expect(a.runtime.sync()).rejects.toThrow("Unavailable");
  a.store.failRead = false;
  await a.runtime.sync();
  await a.runtime.destroy();
});

it("responds to scoped notifications, focus, reconnect and visible polling, and tears down listeners", async () => {
  vi.useFakeTimers();
  const t = transport();
  const a = await t.open();
  let change: (url: string) => void = () => {};
  const unsubscribe = vi.fn();
  const subscribe = (listener: typeof change) => {
    change = listener;
    return unsubscribe;
  };
  const sync = vi.spyOn(a.runtime, "sync");
  const flush = vi.spyOn(a.runtime, "flush");
  a.runtime.watch(subscribe);
  a.runtime.watch(subscribe);
  expect(unsubscribe).toHaveBeenCalledOnce();
  change(`${container}remote`);
  change("https://foreign.example/update");
  change(container);
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("online"));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  await vi.advanceTimersByTimeAsync(30_000);
  const before = sync.mock.calls.length;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledTimes(before);
  expect(flush).toHaveBeenCalled();
  await a.runtime.destroy();
  window.dispatchEvent(new Event("focus"));
  expect(sync).toHaveBeenCalledTimes(before);
  expect(unsubscribe).toHaveBeenCalledTimes(2);
});

it("stores real binary y-solid updates beside the workbook, preserves projections and checks scope", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Live", snapshot });
  const a = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  edit(a, "Real store");
  await a.flush();
  const b = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    true,
  )) as WorkbookCollaboration;
  expect(sheetStates(b.doc).toJSON()).toEqual(sheetStates(a.doc).toJSON());
  expect(
    h.calls.filter((call) => call.method === "PUT" && call.url.includes("/collab/")).length,
  ).toBeGreaterThanOrEqual(2);
  await expect(
    h.service.collaborate?.("https://foreign.example/sheets/book/", snapshot, false),
  ).rejects.toThrow();
  await a.destroy();
  await b.destroy();
});

it("reports corrupt hydration instead of seeding over a damaged log", async () => {
  const t = transport();
  t.updates.set(`${container}bad`, new Uint8Array([255]));
  await expect(t.open()).rejects.toThrow("corrupt update");
  expect(t.fetch).not.toHaveBeenCalled();
});

it("opens a same-origin public collaborator's log with credential-free reads and no writer", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Public", snapshot });
  const owner = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  const publicFetch = vi.fn<typeof fetch>(h.fetch);
  const service = createWorkbookService({
    ...h.options,
    podRoot: "https://pod.example/bob/",
    publicFetch,
  });
  const viewer = (await service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  expect(viewer.readOnly).toBe(true);
  expect(publicFetch).toHaveBeenCalled();
  expect(
    publicFetch.mock.calls.every(
      ([, init]) => init?.credentials === "omit" && (!init.method || init.method === "GET"),
    ),
  ).toBe(true);
  await viewer.destroy();
  await owner.destroy();
});

it("rejects an unpersisted or corrupt canonical seed and cleans up its provider", async () => {
  const t = transport();
  const missing = new WorkbookCollaboration(
    container,
    async () => new Response(null, { status: 201 }),
    false,
    new t.FakeStore(),
  );
  await expect(missing.open(snapshot)).rejects.toThrow("Couldn't load");
  const corrupt = new WorkbookCollaboration(
    container,
    async () => {
      t.updates.set(`${container}seed`, new Uint8Array([255]));
      return new Response(null, { status: 201 });
    },
    false,
    new t.FakeStore(),
  );
  await expect(corrupt.open(snapshot)).rejects.toThrow("corrupt update");
});

it("contains background sync and teardown failures while retaining explicit errors for retries", async () => {
  const t = transport();
  const a = await t.open();
  a.store.failRead = true;
  a.runtime.watch(() => () => {});
  await expect(a.runtime.sync()).rejects.toThrow("Unavailable");
  const flush = vi.spyOn(a.runtime, "flush").mockRejectedValue(new Error("Offline"));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("pagehide"));
  await Promise.resolve();
  await expect(a.runtime.destroy()).rejects.toThrow("Offline");
  expect(a.runtime.provider.destroyed).toBe(true);
  flush.mockRestore();
});

it.each([
  false,
  true,
])("isolates a recreated slug from its prior instance (unconfirmed=%s)", async (pending) => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const runtimes: WorkbookCollaboration[] = [];
  try {
    const old = await h.service.create({ title: "Recreated", snapshot });
    const first = (await h.service.collaborate?.(
      old.container,
      old.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(first);
    if (pending)
      h.setHook((call) =>
        call.method === "PUT" && call.url.includes("/collab/")
          ? new Response(null, { status: 503 })
          : undefined,
      );
    edit(first, "Deleted content");
    await first.destroy().catch(() => {});
    h.setHook(() => undefined);
    // Deletion in another browser/account leaves this WebID's local mirror behind.
    await createWorkbookService({ ...h.options, webId: "another-browser" }).remove(old.container);
    const replacement = await h.service.create({
      title: "Recreated",
      snapshot: {
        ...snapshot,
        sheets: { data: { ...(snapshot.sheets as Record<string, object>).data, cellData: {} } },
      },
    });
    expect(replacement.container).toBe(old.container);
    expect(replacement.snapshot.id).not.toBe(old.snapshot.id);
    expect(workbookMirrorName(WEBID, old.container, old.snapshot.id as string)).not.toBe(
      workbookMirrorName(WEBID, old.container, replacement.snapshot.id as string),
    );
    const reopened = (await h.service.collaborate?.(
      replacement.container,
      replacement.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(reopened);
    expect(JSON.stringify(sheetStates(reopened.doc).toJSON())).not.toContain("Deleted content");
    const log = new Y.Doc();
    for (const entry of await reopened.provider.store.loadUpdates())
      Y.applyUpdate(log, entry.update);
    expect(JSON.stringify(sheetStates(log).toJSON())).not.toContain("Deleted content");
    log.destroy();
    const names = (await indexedDB.databases()).map((item) => item.name);
    const retired = `${workbookMirrorName(WEBID, old.container, old.snapshot.id as string)}:retired`;
    expect(names.includes(retired)).toBe(pending);
    await h.service.remove(replacement.container);
    const remaining = (await indexedDB.databases()).map((item) => item.name);
    expect(remaining).not.toContain(retired);
    expect(remaining).not.toContain(
      workbookMirrorName(WEBID, replacement.container, replacement.snapshot.id as string),
    );
  } finally {
    h.setHook(() => undefined);
    await Promise.all(runtimes.map((runtime) => runtime.destroy().catch(() => {})));
    vi.unstubAllGlobals();
  }
});

it.each([
  "save",
  "close",
])("protects a late upload through sign-out after a restore on another device (%s)", async (when) => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.useFakeTimers({ toFake: ["Date"] });
  const h = await harness();
  const book = await h.service.create({ title: "Versions", snapshot });
  const current = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  try {
    await current.sync();
    const other = createWorkbookService(h.options);
    const restored = { ...book.snapshot, id: crypto.randomUUID() };
    await other.save(book.container, restored, book.version, { force: true });
    const name = workbookMirrorName(WEBID, book.container, book.snapshot.id as string);
    const before = h.calls.length;
    edit(current, "After the restore");
    await current.provider.flush();
    expect(
      h.calls
        .slice(before)
        .some((call) => call.method === "PUT" && call.url.startsWith(current.container)),
    ).toBe(true);
    const retired = (error: Error) => expect(error.message).toContain("deleted or replaced");
    if (when === "save") await current.flush().catch(retired);
    await current.destroy().catch(retired);
    expect(current.isRetired).toBe(true);
    expect(
      (await settleCopies([{ webId: WEBID, storageUrl: POD }], { remove: true })).spreadsheets,
    ).toBe(1);
    const { openLocalMirror } = await import("@jeswr/y-solid/local");
    const doc = new Y.Doc();
    const archive = await openLocalMirror(`${name}:retired`, doc);
    try {
      expect(JSON.stringify(sheetStates(doc).toJSON())).toContain("After the restore");
      expect(JSON.stringify((await other.open(book.container)).snapshot)).not.toContain(
        "After the restore",
      );
      const reopened = (await other.collaborate?.(
        book.container,
        restored,
        false,
      )) as WorkbookCollaboration;
      try {
        expect(reopened.earlierCopy?.text).toContain("After the restore");
        expect(JSON.stringify(sheetStates(reopened.doc).toJSON())).not.toContain(
          "After the restore",
        );
      } finally {
        await reopened.destroy();
      }
    } finally {
      await archive.destroy();
      doc.destroy();
    }
  } finally {
    await current.destroy().catch(() => {});
    vi.unstubAllGlobals();
  }
});

it.each([
  false,
  true,
])("recovers an edit to an existing cell after another tab opens a replacement (flush=%s)", async (flush) => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const runtimes: WorkbookCollaboration[] = [];
  try {
    const old = await h.service.create({ title: "Two tabs", snapshot });
    const first = (await h.service.collaborate?.(
      old.container,
      old.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(first);
    await first.flush();
    await createWorkbookService({ ...h.options, webId: "another-browser" }).remove(old.container);
    const replacement = await h.service.create({ title: "Two tabs", snapshot });
    expect(replacement.container).toBe(old.container);
    const second = (await h.service.collaborate?.(
      replacement.container,
      replacement.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(second);
    const retired = `${workbookMirrorName(WEBID, old.container, old.snapshot.id as string)}:retired`;
    expect((await indexedDB.databases()).map(({ name }) => name)).not.toContain(retired);
    edit(first, "Late change");
    if (flush) await first.flush().catch(() => {});
    await first.sync();
    expect(first.isRetired).toBe(true);
    const recovered = new Y.Doc();
    const { openLocalMirror } = await import("@jeswr/y-solid/local");
    const archive = await openLocalMirror(retired, recovered);
    try {
      expect(JSON.stringify(sheetStates(recovered).toJSON())).toContain("Late change");
      expect(recovered.store.pendingStructs).toBeNull();
      expect(recovered.store.pendingDs).toBeNull();
      await second.sync();
      expect(JSON.stringify(sheetStates(second.doc).toJSON())).not.toContain("Late change");
    } finally {
      await archive.destroy();
      recovered.destroy();
    }
  } finally {
    await Promise.all(runtimes.map((runtime) => runtime.destroy().catch(() => {})));
    vi.unstubAllGlobals();
  }
});

it.each([
  false,
  true,
])("stops a live old publisher before repair after deletion (recreated=%s)", async (recreated) => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const runtimes: WorkbookCollaboration[] = [];
  try {
    const old = await h.service.create({ title: "Live old publisher", snapshot });
    const publisher = (await h.service.collaborate?.(
      old.container,
      old.snapshot,
      false,
    )) as WorkbookCollaboration;
    runtimes.push(publisher);
    await publisher.sync();
    expect(publisher.container).toBe(`${old.container}collab/${old.snapshot.id}/`);
    h.setHook((call) =>
      call.method === "PUT" && call.url.includes("/collab/")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    edit(publisher, "Deleted content from the old tab");
    await publisher.provider.flush();
    h.setHook(() => undefined);
    // A second service models a different tab: the old publisher stays alive.
    await createWorkbookService({ ...h.options, webId: "another-browser" }).remove(old.container);
    expect(publisher.provider.destroyed).toBe(false);
    const replacement = recreated
      ? await h.service.create({ title: "Live old publisher", snapshot })
      : undefined;
    const beforeRepair = h.calls.length;
    await expect(publisher.flush()).rejects.toThrow("deleted or replaced");
    expect(publisher.provider.destroyed).toBe(true);
    const repairCalls = h.calls.slice(beforeRepair);
    expect(
      repairCalls.some(
        (call) => call.url.endsWith("workbook.json") && call.init.cache === "no-store",
      ),
    ).toBe(true);
    expect(repairCalls.filter((call) => call.method === "PUT")).toEqual([]);
    const retired = `${workbookMirrorName(WEBID, old.container, old.snapshot.id as string)}:retired`;
    const local = new Y.Doc();
    const { IndexeddbPersistence } = await import("@jeswr/y-solid/local");
    const mirror = new IndexeddbPersistence(retired, local);
    try {
      await mirror.whenSynced;
      expect(JSON.stringify(sheetStates(local).toJSON())).toContain(
        "Deleted content from the old tab",
      );
    } finally {
      await mirror.destroy();
      local.destroy();
    }
    if (replacement) {
      expect(replacement.container).toBe(old.container);
      const fresh = (await h.service.collaborate?.(
        replacement.container,
        replacement.snapshot,
        false,
      )) as WorkbookCollaboration;
      runtimes.push(fresh);
      expect(fresh.container).not.toBe(publisher.container);
      expect(JSON.stringify(sheetStates(fresh.doc).toJSON())).not.toContain("Deleted content");
      const log = new Y.Doc();
      try {
        for (const entry of await fresh.provider.store.loadUpdates())
          Y.applyUpdate(log, entry.update);
        expect(JSON.stringify(sheetStates(log).toJSON())).not.toContain("Deleted content");
      } finally {
        log.destroy();
      }
    }
  } finally {
    h.setHook(() => undefined);
    await Promise.all(runtimes.map((runtime) => runtime.destroy().catch(() => {})));
    vi.unstubAllGlobals();
  }
});

it("conditionally upgrades legacy workbook IDs once and returns the saved validator", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Legacy", snapshot });
  const legacy = { ...book.snapshot };
  delete legacy.id;
  await h.storage.saveSnapshot(book.container, legacy, { ifMatch: book.version.snapshotEtag });
  const opened = await h.service.open(book.container);
  expect(opened.snapshot.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(opened.snapshot.id).not.toBe(book.snapshot.id);
  const persisted = await h.storage.loadSnapshot(book.container);
  expect(persisted.value).toEqual(opened.snapshot);
  expect(persisted.etag).toBe(opened.version.snapshotEtag);
  expect((await h.service.open(book.container)).snapshot.id).toBe(opened.snapshot.id);
  await expect(
    h.service.save(book.container, opened.snapshot, opened.version),
  ).resolves.toBeDefined();
});

it("re-reads a legacy ID migration that loses its If-Match race", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Racing migration", snapshot });
  const legacy = { ...book.snapshot };
  delete legacy.id;
  await h.storage.saveSnapshot(book.container, legacy, { ifMatch: book.version.snapshotEtag });
  const winner = crypto.randomUUID();
  let raced = false;
  h.setHook(async (call) => {
    if (!raced && call.method === "PUT" && call.url.endsWith("workbook.json")) {
      raced = true;
      await h.pod.fetch(call.url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...book.snapshot, id: winner }),
      });
    }
    return undefined;
  });
  const opened = await h.service.open(book.container);
  expect(raced).toBe(true);
  expect(opened.snapshot.id).toBe(winner);
});

it("opens from the readable updates and warns when a log member is corrupt, oversized or forbidden", async () => {
  const t = transport();
  const seeded = await t.open();
  await seeded.runtime.destroy();
  t.updates.set(`${container}junk`, new Uint8Array([255]));
  t.updates.set(`${container}empty`, new Uint8Array());
  class Hostile extends t.FakeStore {
    override async listUpdateUrls() {
      return [...(await super.listUpdateUrls()), `${container}huge`, `${container}forbidden`];
    }
    override async loadUpdates() {
      const out = [];
      for (const url of await this.listUpdateUrls()) {
        const update = await this.readUpdate(url);
        if (update) out.push({ url, update });
      }
      return out;
    }
    override async readUpdate(url: string) {
      if (url.endsWith("huge"))
        throw new SolidStoreError(`[y-solid] resource ${url} exceeds max size (> 64 bytes)`, {
          operation: "readUpdate",
          reason: "too-large",
          url,
        });
      if (url.endsWith("forbidden"))
        throw new SolidStoreError(`[y-solid] readUpdate ${url} failed: 403 Forbidden`, {
          operation: "readUpdate",
          reason: "status",
          url,
          status: 403,
        });
      return super.readUpdate(url);
    }
  }
  const runtime = new WorkbookCollaboration(container, t.fetch, false, new Hostile());
  await runtime.open(snapshot);
  expect(JSON.stringify(sheetStates(runtime.doc).toJSON())).toContain("Seed");
  expect(runtime.skippedUpdates).toBe(4);
  // Each blocked resource counts once for this open workbook, even if a later
  // sync has to retry another resource on the same list.
  await runtime.sync();
  await runtime.sync();
  expect(runtime.skippedUpdates).toBe(4);
  // A skipped member is not an append failure, so saves are not blocked or repaired.
  edit(runtime, "After warning");
  await runtime.flush();
  await runtime.destroy();

  // Transient failures still fail the open instead of silently dropping updates.
  class Flaky extends t.FakeStore {
    override async readUpdate(url: string): Promise<Uint8Array | null> {
      if (url.endsWith("empty"))
        throw new SolidStoreError("[y-solid] readUpdate x failed: 503 Unavailable", {
          operation: "readUpdate",
          reason: "status",
          url,
          status: 503,
        });
      return super.readUpdate(url);
    }
    override async loadUpdates() {
      const out = [];
      for (const url of await this.listUpdateUrls()) {
        const update = await this.readUpdate(url);
        if (update) out.push({ url, update });
      }
      return out;
    }
  }
  await expect(
    new WorkbookCollaboration(container, t.fetch, false, new Flaky()).open(snapshot),
  ).rejects.toThrow("503");
});

it("still fails the open on real load or seed errors, which are not skipped-member warnings", async () => {
  const t = transport();
  const holder: { runtime?: WorkbookCollaboration } = {};
  const emit = (message: string) =>
    (
      (holder.runtime as WorkbookCollaboration).provider as unknown as {
        emit(e: string, v: Error): void;
      }
    ).emit("error", new Error(message));
  class LoadFails extends t.FakeStore {
    override async loadUpdates() {
      await Promise.resolve();
      emit("Integration failed");
      return [];
    }
  }
  holder.runtime = new WorkbookCollaboration(container, t.fetch, false, new LoadFails());
  await expect(holder.runtime.open(snapshot)).rejects.toThrow("Integration failed");

  const seedFails = new t.FakeStore();
  const runtime = new WorkbookCollaboration(
    container,
    async () => {
      emit("Sync failed");
      return new Response(null, { status: 201 });
    },
    false,
    seedFails,
  );
  holder.runtime = runtime;
  await expect(runtime.open(snapshot)).rejects.toThrow("Sync failed");
});

// AUTHORED-BY Claude Opus 5.5
it("lets a viewer who cannot list the log open the snapshot alone (pr540 F7)", async () => {
  const t = transport();
  const refusing = (status: number) =>
    class extends t.FakeStore {
      override async listUpdateUrls(): Promise<string[]> {
        throw new SolidStoreError(`[y-solid] list ${container} failed: ${status} Refused`, {
          operation: "list",
          reason: "status",
          url: container,
          status,
        });
      }
    };
  for (const status of [401, 403]) {
    const viewer = new WorkbookCollaboration(container, t.fetch, true, new (refusing(status))());
    await viewer.open(snapshot);
    expect(sheetStates(viewer.doc).size).toBe(0);
    await viewer.destroy();
  }
  // An editor, or a transient failure, still fails the open.
  await expect(
    new WorkbookCollaboration(container, t.fetch, false, new (refusing(403))()).open(snapshot),
  ).rejects.toThrow("403");
  await expect(
    new WorkbookCollaboration(container, t.fetch, true, new (refusing(503))()).open(snapshot),
  ).rejects.toThrow("503");
});

// AUTHORED-BY Claude Opus 5.5
it("classifies skips and refusals on y-solid's typed errors, never on message text", async () => {
  const t = transport();
  const seeded = await t.open();
  await seeded.runtime.destroy();
  const failingRead = (error: Error) =>
    class extends t.FakeStore {
      override async listUpdateUrls() {
        return [...(await super.listUpdateUrls()), `${container}member`];
      }
      override async loadUpdates() {
        const out = [];
        for (const url of await this.listUpdateUrls()) {
          const update = await this.readUpdate(url);
          if (update) out.push({ url, update });
        }
        return out;
      }
      override async readUpdate(url: string): Promise<Uint8Array | null> {
        if (url.endsWith("member")) throw error;
        return super.readUpdate(url);
      }
    };
  const open = (error: Error, readOnly = false) =>
    new WorkbookCollaboration(container, t.fetch, readOnly, new (failingRead(error))()).open(
      snapshot,
    );
  // A plain error carrying the old message text fails closed.
  await expect(
    open(new Error(`[y-solid] readUpdate ${container}member failed: 403 Forbidden`)),
  ).rejects.toThrow("403");
  // A typed refusal from another operation, or a redirect, is not a skippable read failure.
  const typed = (operation: "list" | "readUpdate", reason: "status" | "redirected", status = 403) =>
    new SolidStoreError(`typed ${operation} ${reason} ${status}`, {
      operation,
      reason,
      url: `${container}member`,
      status,
    });
  await expect(open(typed("list", "status"))).rejects.toThrow("typed list status");
  await expect(open(typed("readUpdate", "redirected", 302))).rejects.toThrow("redirected");

  const refusingList = (error: Error) =>
    class extends t.FakeStore {
      override async listUpdateUrls(): Promise<string[]> {
        throw error;
      }
    };
  const view = (error: Error) =>
    new WorkbookCollaboration(container, t.fetch, true, new (refusingList(error))()).open(snapshot);
  await expect(view(new Error(`[y-solid] list ${container} failed: 403 Refused`))).rejects.toThrow(
    "403",
  );
  await expect(view(typed("readUpdate", "status"))).rejects.toThrow("typed readUpdate");
  await expect(view(typed("list", "redirected", 0))).rejects.toThrow("typed list redirected");
});

it("closes an open workbook at sign-out, deletes its saved copy and keeps an unsaved one", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  try {
    const h = await harness();
    const book = await h.service.create({ title: "Budget", snapshot });
    const open = async () =>
      (await h.service.collaborate?.(
        book.container,
        book.snapshot,
        false,
      )) as WorkbookCollaboration;
    const signOut = async () => {
      await closeOpenCopies(WEBID);
      return settleCopies([{ webId: WEBID, storageUrl: POD }], { remove: true });
    };
    edit(await open(), "Saved");
    expect(await indexedDB.databases()).not.toEqual([]);
    expect(await signOut()).toEqual({ documents: 0, spreadsheets: 0, queued: 0 });
    expect(await indexedDB.databases()).toEqual([]);

    const second = await open();
    h.setHook((call) =>
      call.method === "PUT" && call.url.includes("/collab/")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    edit(second, "Not saved");
    // The editor closing it and sign-out closing it are the same teardown.
    const closing = second.destroy().catch(() => {});
    expect(await signOut()).toMatchObject({ spreadsheets: 1 });
    await closing;
    expect(await indexedDB.databases()).not.toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps saving to the pod after another tab clears the copy on this device", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  try {
    const h = await harness();
    const book = await h.service.create({ title: "Budget", snapshot });
    const open = async () =>
      (await h.service.collaborate?.(
        book.container,
        book.snapshot,
        false,
      )) as WorkbookCollaboration;
    const runtime = await open();
    expect(await settleCopies(undefined, { remove: true })).not.toHaveProperty("failed");
    expect(await indexedDB.databases()).toEqual([]);
    expect(() => edit(runtime, "After clearing")).not.toThrow();
    await runtime.flush();
    expect(runtime.localMirrorUnavailable).toBe(true);
    await runtime.destroy();
    const again = await open();
    expect(JSON.stringify(sheetStates(again.doc).toJSON())).toContain("After clearing");
    await again.destroy();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("closes the copy once when it is deleted elsewhere, even if closing it fails", () => {
  const runtime = Object.create(WorkbookCollaboration.prototype) as {
    mirror?: { destroy(): Promise<void> };
    localMirrorUnavailable: boolean;
    followRemoval(mirror: unknown, database: EventTarget): void;
  };
  const mirror = { destroy: vi.fn(async () => Promise.reject(new Error("already closed"))) };
  const database = new EventTarget();
  runtime.mirror = mirror;
  runtime.followRemoval(mirror, database);
  database.dispatchEvent(new Event("versionchange"));
  database.dispatchEvent(new Event("versionchange"));
  expect(mirror.destroy).toHaveBeenCalledOnce();
  expect(runtime.mirror).toBeUndefined();
  expect(runtime.localMirrorUnavailable).toBe(true);
});

it("glances at the log every few seconds and reads it only when someone else has saved", async () => {
  // It used to read another person's first edit at the next 30-second poll.
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useFakeTimers();
  const t = transport();
  const a = await t.open();
  const b = await t.open();
  a.runtime.watch(() => () => {});
  await vi.advanceTimersByTimeAsync(100);
  const sync = vi.spyOn(a.runtime, "sync");
  // Its own edits, and what it has read, are nothing new.
  edit(a.runtime, "Mine");
  await vi.advanceTimersByTimeAsync(9_000);
  expect(sync).not.toHaveBeenCalled();
  await b.runtime.sync();
  edit(b.runtime, "Theirs");
  await vi.advanceTimersByTimeAsync(4_600);
  expect(sync).toHaveBeenCalledOnce();
  expect(JSON.stringify(sheetStates(a.runtime.doc).toJSON())).toContain("Theirs");
  // Now they work together, so it looks more often.
  edit(b.runtime, "Again");
  await vi.advanceTimersByTimeAsync(1_600);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(sheetStates(a.runtime.doc).toJSON())).toContain("Again");
  const list = vi.spyOn(a.store, "listUpdateUrls");
  // A refusal is not the end of it, and a slow answer is waited for.
  list.mockRejectedValueOnce(new Error("Unavailable"));
  await vi.advanceTimersByTimeAsync(1_500);
  let answer: (urls: string[]) => void = () => {};
  list.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await vi.advanceTimersByTimeAsync(4_500);
  expect(list).toHaveBeenCalledTimes(2);
  answer([]);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(list).toHaveBeenCalledTimes(3);
  // Nobody at the screen: only the slow poll is left.
  await vi.advanceTimersByTimeAsync(125_000);
  list.mockClear();
  await vi.advanceTimersByTimeAsync(29_000);
  expect(list.mock.calls.length).toBeLessThanOrEqual(2);
  await a.runtime.destroy();
  await b.runtime.destroy();
});

it("stops glancing at a spreadsheet that was deleted", async () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useFakeTimers();
  const t = transport();
  const store = new t.FakeStore();
  let currency: "current" | "missing" = "current";
  const runtime = new WorkbookCollaboration(container, t.fetch, false, store, undefined, {
    workbook: `${POD}sheets/shared/`,
    currency: async () => currency,
  });
  await runtime.open(snapshot);
  runtime.watch(() => () => {});
  await vi.advanceTimersByTimeAsync(100);
  currency = "missing";
  const list = vi.spyOn(store, "listUpdateUrls");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(runtime.isRetired).toBe(true);
  expect(list).not.toHaveBeenCalled();
});

it("downloads the log's listing again only when it has changed, and a long one less often", async () => {
  // Every glance fetched and parsed the whole listing, which grows with each edit.
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  let files = 1;
  let modified = 1;
  let validators = true;
  let bodies = 0;
  let asked = 0;
  const log = new Map<string, Uint8Array>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT") {
      log.set(url, new Uint8Array(init.body as ArrayBuffer));
      return new Response(null, { status: 201 });
    }
    if (url !== container)
      return new Response(log.get(url) as BodyInit | undefined, {
        status: log.has(url) ? 200 : 404,
      });
    asked++;
    // Weak, as a proxy that compresses a listing makes it.
    const etag = `W/"${modified}"`;
    if (validators && new Headers(init?.headers).get("if-none-match") === etag)
      return new Response(null, { status: 304 });
    bodies++;
    const urls = [...log.keys(), ...Array.from({ length: files }, (_, n) => `${container}f${n}`)];
    return new Response(
      `<${container}> <http://www.w3.org/ns/ldp#contains> ${urls.map((item) => `<${item}>`).join()} .`,
      { headers: { "content-type": "text/turtle", ...(validators && { etag }) } },
    );
  };
  const runtime = new WorkbookCollaboration(container, fetch, false);
  await runtime.open(snapshot);
  runtime.watch(() => () => {});
  const during = async (ms: number) => {
    bodies = asked = 0;
    for (let passed = 0; passed < ms; passed += 500) await vi.advanceTimersByTimeAsync(500);
    return { bodies, asked };
  };
  await during(10_000);
  // Between the half-minute polls, which do read it whole.
  const quiet = await during(15_000);
  expect(quiet.asked).toBeGreaterThanOrEqual(3);
  expect(quiet.bodies).toBe(0);
  modified++;
  files = 1_000;
  await during(30_000);
  window.dispatchEvent(new Event("keydown"));
  // A server that can't say is asked for a thousand files once in ten seconds.
  validators = false;
  const long = await during(30_000);
  expect(long.bodies).toBeGreaterThanOrEqual(3);
  expect(long.bodies).toBeLessThanOrEqual(5);
  await runtime.destroy();
});

it("opens the spreadsheet without its copy when another tab clears that copy meanwhile", async () => {
  // The closed copy threw an error that stopped the spreadsheet opening.
  const { IDBFactory, IDBKeyRange, IDBDatabase } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
    IDBDatabase: { prototype: IDBDatabase };
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const { transaction } = IDBDatabase.prototype;
  const started = vi.spyOn(IDBDatabase.prototype, "transaction");
  try {
    const h = await harness();
    const book = await h.service.create({ title: "Budget", snapshot });
    const name = workbookMirrorName(WEBID, book.container, String(book.snapshot.id));
    let transactions = 0;
    started.mockImplementation(function (this: IDBDatabase, ...args) {
      const made = transaction.apply(this, args);
      // After the check that the copy is stored.
      if (this.name === name && ++transactions === 3) this.close();
      return made;
    });
    const open = async () =>
      (await h.service.collaborate?.(
        book.container,
        book.snapshot,
        false,
      )) as WorkbookCollaboration;
    const runtime = await open();
    expect(transactions).toBe(3);
    expect(runtime.localMirrorUnavailable).toBe(true);
    edit(runtime, "Still saved");
    await runtime.destroy();
    const again = await open();
    expect(JSON.stringify(sheetStates(again.doc).toJSON())).toContain("Still saved");
    await again.destroy();
  } finally {
    started.mockRestore();
    vi.unstubAllGlobals();
  }
});

// The file said nothing of the words saved with it, so two people typing in one cell looked like
// another program's work, and one of them was asked to choose between whole spreadsheets.
it.each([
  ["open", false],
  ["closed before it was saved", true],
])("merges what two people typed in the same cell, the other spreadsheet %s", async (_, closed) => {
  const h = await harness();
  const [mine, theirs] = [h.service, createWorkbookService(h.options)];
  const book = await mine.create({ title: "Together", snapshot });
  const typed = (words: string, runtime: WorkbookCollaboration): Snapshot => {
    const next = structuredClone(book.snapshot);
    edit(runtime, words);
    next.collaboration = runtime.checkpoint();
    next.sheets = {
      data: {
        ...(next.sheets as Record<string, object>).data,
        cellData: { 0: { 0: { v: words } } },
      },
    };
    return next;
  };
  const open = async (service: typeof mine) =>
    (await service.collaborate?.(
      book.container,
      book.snapshot,
      false,
    )) as unknown as WorkbookCollaboration;
  const runtimes = [await open(mine), await open(theirs)] as const;
  try {
    const base = { ...book.snapshot, collaboration: runtimes[0].checkpoint() };
    const [canes, poles] = [typed("Canes", runtimes[0]), typed("Poles", runtimes[1])];
    if (closed) void runtimes[1].destroy();
    const saved = await theirs.save(book.container, poles, book.version);
    const latest = await mine.latest?.(book.container);
    expect(latest?.snapshot.collaboration).toMatchObject({ stateVector: saved.version.logged });
    const merged = mine.merge?.(book.container, base, canes, latest?.snapshot as Snapshot);
    expect(merged?.snapshot.sheets).toEqual(canes.sheets);
    // A file from before there was a log says nothing of it.
    expect(runtimes[0].stamp(snapshot)).toBe(snapshot);
    // Nor does one that holds more than was sent from here become older than it is.
    const elsewhere = new Y.Doc();
    elsewhere.getMap("other").set("words", "Beans");
    const ahead = { ...snapshot, collaboration: checkpoint(elsewhere) } as Snapshot;
    expect(runtimes[0].stamp(ahead)).toBe(ahead);
  } finally {
    await Promise.all(runtimes.map((runtime) => runtime.destroy().catch(() => {})));
  }
});

it("says what the log held when only part of a spreadsheet could be saved", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Part", snapshot });
  const runtime = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  try {
    edit(runtime, "Beans");
    const next = { ...structuredClone(book.snapshot), collaboration: runtime.checkpoint() };
    h.setHook((call) =>
      call.method === "PUT" && call.url.endsWith("index.ttl")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    const partial = await h.service
      .save(book.container, next as Snapshot, book.version)
      .catch((error: unknown) => error);
    expect(partial).toBeInstanceOf(WorkbookPartialSaveError);
    expect((partial as WorkbookPartialSaveError).version.logged).toBe(
      runtime.checkpoint().stateVector,
    );
  } finally {
    h.setHook(() => undefined);
    await runtime.destroy().catch(() => {});
  }
});

it("stops writing a refused log and keeps the edits for a copy", async () => {
  const t = transport();
  let writes = 0;
  const refused = new SolidStoreError("Write refused", {
    operation: "appendUpdate",
    reason: "status",
    url: container,
    status: 403,
  });
  class Refusing extends t.FakeStore {
    override async appendUpdate(_update: Uint8Array): Promise<{ url: string }> {
      writes++;
      throw refused;
    }
  }
  const runtime = new WorkbookCollaboration(container, t.fetch, false, new Refusing());
  await runtime.open(snapshot);
  edit(runtime, "Keep this edit");
  await expect(runtime.flush()).rejects.toBe(refused);
  edit(runtime, "Keep the latest edit");
  await expect(runtime.sync()).rejects.toBe(refused);
  await expect(runtime.flush()).rejects.toBe(refused);
  expect(JSON.stringify(runtime.doc.toJSON())).toContain("Keep the latest edit");
  await expect(runtime.destroy()).rejects.toBe(refused);
  expect(writes).toBe(1);
});

it("goes on showing others' changes to somebody who may no longer write", async () => {
  // Refusing a write used to end the reading too, so the grid stood still until it was reopened.
  const t = transport();
  const currency = vi.fn(async () => "current" as const);
  const refused = new SolidStoreError("Write refused", {
    operation: "appendUpdate",
    reason: "status",
    url: container,
    status: 403,
  });
  class Refusing extends t.FakeStore {
    override async appendUpdate(_update: Uint8Array): Promise<{ url: string }> {
      throw refused;
    }
  }
  const runtime = new WorkbookCollaboration(container, t.fetch, false, new Refusing(), undefined, {
    workbook: container,
    currency,
  });
  await runtime.open(snapshot);
  const unwatched = vi.fn();
  runtime.watch(() => unwatched);
  edit(runtime, "Too late");
  await expect(runtime.flush()).rejects.toBe(refused);
  expect(unwatched).not.toHaveBeenCalled();
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(runtime.doc));
  other.getMap("elsewhere").set("said", "For readers");
  t.updates.set(`${container}theirs`, Y.encodeStateAsUpdate(other));
  await expect(runtime.sync()).rejects.toBe(refused);
  expect(runtime.doc.getMap("elsewhere").get("said")).toBe("For readers");
  expect(JSON.stringify(runtime.doc.toJSON())).toContain("Too late");
  await expect(runtime.destroy()).rejects.toBe(refused);
  expect(unwatched).toHaveBeenCalled();
});

it("keeps a refused person's words when somebody else fills in the same cell", async () => {
  // The other value could win the cell, and the unsent one was then in neither grid, copy nor device.
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const book = await h.service.create({ title: "Shared", snapshot });
  const open = async (readOnly: boolean) =>
    (await h.service.collaborate?.(
      book.container,
      book.snapshot,
      readOnly,
    )) as WorkbookCollaboration;
  const runtime = await open(false);
  const log = `${book.container}collab/${book.snapshot.id}/`;
  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(runtime.doc));
  theirs.clientID = 0xffffffff;
  runtime.onRefused(() => edit(runtime, "Half typed"));
  h.setHook((call) =>
    call.method === "PUT" && call.url.startsWith(log)
      ? new Response(null, { status: 403 })
      : undefined,
  );
  try {
    // The device tidies a long record a second later, by writing the whole document again.
    for (let i = 0; i < 520; i++) edit(runtime, `Draft ${i}`);
    edit(runtime, "Too late");
    await expect(runtime.flush()).rejects.toMatchObject({ status: 403 });
    h.setHook(() => undefined);
    edit({ doc: theirs } as WorkbookCollaboration, "Theirs");
    await h.pod.fetch(`${log}theirs`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: Y.encodeStateAsUpdate(theirs) as BodyInit,
    });
    await expect(runtime.sync()).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify(runtime.doc.toJSON())).toContain("Theirs");
    expect(JSON.stringify(runtime.doc.toJSON())).not.toContain("Half typed");
    expect(JSON.stringify(runtime.snapshotForCopy(book.snapshot))).toContain("Half typed");
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await runtime.destroy().catch(() => {});
    const later = await open(true);
    expect(JSON.stringify(later.snapshotForCopy(book.snapshot))).toContain("Half typed");
    // Then the right to read goes too.
    (later as unknown as { refuse: (error: Error, reading: boolean) => void }).refuse(
      new SheetStorageError(403, null),
      true,
    );
    expect(JSON.stringify(later.snapshotForCopy(book.snapshot))).toContain("Half typed");
    await later.destroy().catch(() => {});
    // Allowed to write again: the device keeps the whole spreadsheet, and a copy is only the grid.
    const again = await open(false);
    const denied = new SheetStorageError(403, null);
    (again as unknown as { refuse: (error: Error) => void }).refuse(denied);
    again.resumeWriting();
    edit(again, "Written again");
    await again.flush();
    expect(again.snapshotForCopy(book.snapshot)).toBe(book.snapshot);
    const { mirror } = again as unknown as { mirror: IndexeddbPersistence };
    const kept = new Y.Doc();
    Y.applyUpdate(kept, new Uint8Array(await mirror.get("confirmed")));
    expect(JSON.stringify(sheetStates(kept))).toContain("Written again");
    await again.destroy();
    const last = await open(true);
    expect(last.unsent).toBe(false);
    await last.destroy();
  } finally {
    h.setHook(() => undefined);
    await runtime.destroy().catch(() => {});
    vi.unstubAllGlobals();
  }
});

it("reports the running count of skipped changes once per new file while open", async () => {
  const t = transport();
  const { runtime } = await t.open();
  const notice = vi.fn();
  const stop = runtime.onSkipped(notice);
  try {
    t.updates.set(`${container}first`, new Uint8Array([255]));
    await runtime.sync();
    await runtime.sync();
    t.updates.set(`${container}second`, new Uint8Array());
    await runtime.sync();
    expect(notice.mock.calls).toEqual([[1], [2]]);
    stop();
    t.updates.set(`${container}third`, new Uint8Array([255]));
    await runtime.sync();
    expect(runtime.skippedUpdates).toBe(3);
    expect(notice).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(sheetStates(runtime.doc).toJSON())).toContain("Seed");
  } finally {
    stop();
    await runtime.destroy();
  }
});

it("reads the snapshot alone after the log refuses a viewer", async () => {
  const t = transport();
  let reads = 0;
  class Private extends t.FakeStore {
    override async listUpdateUrls(): Promise<string[]> {
      reads++;
      throw new SolidStoreError("Private log", {
        operation: "list",
        reason: "status",
        url: container,
        status: 403,
      });
    }
  }
  const runtime = new WorkbookCollaboration(container, t.fetch, true, new Private());
  await runtime.open(snapshot);
  await runtime.sync();
  await runtime.sync();
  await runtime.destroy();
  expect(reads).toBe(1);
});

it("stops background checks and writes after the workbook refuses access", async () => {
  const t = transport();
  let allowed = true;
  const denied = new SheetStorageError(403, null);
  const currency = vi.fn(async () => {
    if (!allowed) throw denied;
    return "current" as const;
  });
  const store = new t.FakeStore();
  const runtime = new WorkbookCollaboration(container, t.fetch, false, store, undefined, {
    workbook: `${POD}sheets/shared/`,
    currency,
  });
  await runtime.open(snapshot);
  const notice = vi.fn();
  const room = runtime.presenceLog;
  const off = runtime.onRefused(notice);
  currency.mockClear();
  allowed = false;
  const list = vi.spyOn(store, "listUpdateUrls");
  await expect(runtime.sync()).rejects.toBe(denied);
  edit(runtime, "Keep on this device");
  await expect(runtime.sync()).rejects.toBe(denied);
  await expect(runtime.flush()).rejects.toBe(denied);
  await expect(runtime.destroy()).rejects.toBe(denied);
  expect(list).not.toHaveBeenCalled();
  expect(currency).toHaveBeenCalledTimes(1);
  expect(store.writes).toBe(0);
  expect(notice).toHaveBeenCalledOnce();
  expect(room?.signal.aborted).toBe(true);
  off();
});

it("stops both writes racing a refusal and only resumes on restored Write", async () => {
  const t = transport();
  const denied = new SheetStorageError(403, null);
  const store = new t.FakeStore();
  let allowed = true;
  const currency = vi.fn(async () => {
    if (!allowed) throw denied;
    return "current" as const;
  });
  const log = new WorkbookCollaboration(container, t.fetch, false, store, undefined, {
    workbook: container,
    currency,
  });
  await log.open(snapshot);
  const notify = vi.fn();
  const watch = vi.fn(() => vi.fn());
  log.onRefused(notify);
  log.watch(watch);
  await log.sync();
  log.resumeWriting();
  expect(watch).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 60000);
  allowed = false;
  const value = Y.encodeStateAsUpdate(log.doc);
  const writes = await Promise.allSettled([store.appendUpdate(value), store.appendUpdate(value)]);
  expect(writes).toEqual([
    { status: "rejected", reason: denied },
    { status: "rejected", reason: denied },
  ]);
  expect(store.writes).toBe(0);
  expect(notify).toHaveBeenCalledOnce();
  allowed = true;
  log.resumeWriting();
  expect(watch).toHaveBeenCalledTimes(2);
  await log.sync();
  edit(log, "After access returned");
  await log.flush();
  expect(store.writes).toBe(1);
  await log.destroy();
  log.resumeWriting();
  expect(watch).toHaveBeenCalledTimes(2);
});

it.each([
  "preparing storage",
  "checking the mirror",
])("checks the opening state before confirming a concurrent edit while %s", async (stage) => {
  const local = await import("@jeswr/y-solid/local");
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const t = transport();
  const store = new t.FakeStore();
  const log = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
  const inspect = local.hasUnconfirmedLocalState;
  let injected = false;
  const check = vi
    .spyOn(local, "hasUnconfirmedLocalState")
    .mockImplementation(async (mirror, load, known) => {
      if (injected || (stage === "checking the mirror") !== !!load)
        return inspect(mirror, load, known);
      injected = true;
      if (stage === "checking the mirror") expect(known).toBeDefined();
      expect(await load?.()).toEqual(known);
      edit(log, "While checking local storage");
      return false;
    });
  try {
    await log.open(snapshot);
    expect(check).toHaveBeenCalled();
    expect(injected).toBe(true);
    expect(store.writes).toBeGreaterThan(0);
    expect(JSON.stringify(log.doc.toJSON())).toContain("While checking local storage");
  } finally {
    check.mockRestore();
    await log.destroy();
    vi.unstubAllGlobals();
  }
});

it("confirms an edit recovered from the device only after the log accepts it", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const local = await import("@jeswr/y-solid/local");
  const name = workbookMirrorName(WEBID, new URL("../", container).href, "book");
  const t = transport();
  const store = new t.FakeStore();
  const doc = new Y.Doc();
  try {
    // A local edit whose predecessor has not arrived yet raises no update event.
    const source = new Y.Doc();
    source.getText("pending").insert(0, "First. ");
    const first = Y.encodeStateAsUpdate(source);
    const vector = Y.encodeStateVector(source);
    source.getText("pending").insert(7, "Saved only here");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(source, vector));
    source.destroy();
    expect(doc.store.pendingStructs).not.toBeNull();
    await (await local.openLocalMirror(name, doc)).destroy();
    const log = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
    const inspect = local.hasUnconfirmedLocalState;
    store.failWrite = true;
    await expect(log.open(snapshot)).rejects.toThrow("Offline");
    expect(store.writes).toBe(0);
    const again = await local.openLocalMirror(name, doc);
    try {
      expect(await inspect(again)).toBe(true);
    } finally {
      await again.destroy();
    }
    const recovered = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
    try {
      await recovered.open(snapshot);
      expect(store.writes).toBe(1);
      Y.applyUpdate(recovered.doc, first, recovered.provider);
      expect(recovered.doc.getText("pending").toString()).toBe("First. Saved only here");
    } finally {
      await recovered.destroy();
    }
  } finally {
    doc.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each([
  "reading",
  "preparing",
  "hydrating",
  "checking local edits",
])("keeps a spreadsheet closed after sign-out while %s", async (stage) => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  const local = await import("@jeswr/y-solid/local");
  const { whenCopyClosed } = await import("../src/apps/sheets/lib/collaboration/copy-guard");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const t = transport();
  const store = new t.FakeStore();
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const pause = async () => {
    ready.resolve();
    await resume.promise;
  };
  const list = store.listUpdateUrls.bind(store);
  const prepare = local.prepareLocalMirror;
  const hydrate = local.openLocalMirrorWithState;
  const inspect = local.hasUnconfirmedLocalState;
  if (stage === "checking local edits")
    vi.spyOn(local, "hasUnconfirmedLocalState").mockImplementation(async (...args) => {
      if (!args[1]) return inspect(...args);
      await pause();
      return true;
    });
  if (stage === "reading")
    vi.spyOn(store, "listUpdateUrls").mockImplementationOnce(async () => {
      await pause();
      return list();
    });
  if (stage === "preparing")
    vi.spyOn(local, "prepareLocalMirror").mockImplementationOnce(async (...args) => {
      await pause();
      return prepare(...args);
    });
  if (stage === "hydrating")
    vi.spyOn(local, "openLocalMirrorWithState").mockImplementationOnce(async (...args) => {
      const opened = await hydrate(...args);
      await pause();
      return opened;
    });
  const log = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
  const name = workbookMirrorName(WEBID, new URL("../", container).href);
  try {
    const opening = log.open(snapshot);
    await ready.promise;
    const closing = closeOpenCopies(WEBID);
    resume.resolve();
    await expect(opening).rejects.toThrow("Spreadsheet closed");
    await closing;
    expect(await whenCopyClosed(name, async () => true)).toBe(true);
    if (stage === "reading") {
      expect(t.updates.size).toBe(0);
      expect(await indexedDB.databases()).toEqual([]);
    }
    expect(store.writes).toBe(0);
    expect(log.doc.isDestroyed).toBe(true);
  } finally {
    resume.resolve();
    await log.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("keeps the online spreadsheet available when Web Locks are denied", async () => {
  const { IDBFactory } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("navigator", {
    locks: {
      request: async () => {
        throw new Error("Storage denied");
      },
    },
  });
  const t = transport();
  const store = new t.FakeStore();
  const log = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
  try {
    await log.open(snapshot);
    expect(log.localMirrorUnavailable).toBe(true);
    edit(log, "On the pod");
    await log.flush();
    expect(store.writes).toBeGreaterThan(0);
  } finally {
    await log.destroy();
    vi.unstubAllGlobals();
  }
});

it("keeps a dirty grid connected to its local copy during cleanup", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb");
  const { whenCopyClosed } = await import("../src/apps/sheets/lib/collaboration/copy-guard");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const t = transport();
  const store = new t.FakeStore();
  const log = new WorkbookCollaboration(container, t.fetch, false, store, WEBID);
  try {
    await log.open(snapshot);
    const name = workbookMirrorName(WEBID, new URL("../", container).href);
    edit(log, "Work in progress");
    expect(await whenCopyClosed(name, async () => true, true)).toBe(false);
    expect(log.localMirrorUnavailable).toBe(false);
    await log.flush();
    expect(await whenCopyClosed(name, async () => true, true)).toBe(true);
    expect(log.localMirrorUnavailable).toBe(true);
  } finally {
    await log.destroy();
    vi.unstubAllGlobals();
  }
});

it("closes a viewer’s selection room when the edit log becomes private", async () => {
  const t = transport();
  const writer = await t.open();
  let allowed = true;
  class Changing extends t.FakeStore {
    override async listUpdateUrls() {
      if (allowed) return super.listUpdateUrls();
      throw new SolidStoreError("Private log", {
        operation: "list",
        reason: "status",
        url: container,
        status: 403,
      });
    }
  }
  const runtime = new WorkbookCollaboration(container, t.fetch, true, new Changing());
  try {
    await runtime.open(snapshot);
    const room = runtime.presenceLog;
    expect(room?.container).toBe(writer.runtime.container);
    allowed = false;
    await runtime.sync();
    expect(room?.signal.aborted).toBe(true);
    expect(runtime.presenceLog).toBeUndefined();
  } finally {
    await Promise.all([runtime.destroy(), writer.runtime.destroy()]);
  }
});

it("reads a newer file on the account's own storage without probing for write access", async () => {
  const { service, calls } = await harness();
  const book = await service.create({ title: "Reading", snapshot });
  calls.length = 0;
  const latest = await service.latest?.(book.container, true);
  expect(latest).toMatchObject({ snapshot: book.snapshot, readOnly: true });
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
});

it("stops log repair after an edit is too large for the server", async () => {
  const t = transport();
  const refused = new SolidStoreError("Limit", {
    operation: "appendUpdate",
    reason: "status",
    url: container,
    status: 413,
  });
  const append = vi.fn(async () => {
    throw refused;
  });
  const store = new t.FakeStore();
  store.appendUpdate = append;
  const runtime = new WorkbookCollaboration(container, t.fetch, false, store);
  await runtime.open(snapshot);
  const locked = vi.fn();
  runtime.onRefused(locked);
  edit(runtime, "Preserve my words");
  await expect(runtime.flush()).rejects.toBe(refused);
  await expect(runtime.sync(true)).resolves.toBeUndefined();
  await expect(runtime.destroy()).rejects.toBe(refused);
  expect(append).toHaveBeenCalledOnce();
  expect(locked).toHaveBeenCalledOnce();
});

it("reports interruptions to a reader and clears the notice when checks resume", async () => {
  const t = transport();
  const currency = vi.fn(async () => "current" as const);
  const store = new t.FakeStore();
  const log = new WorkbookCollaboration(container, t.fetch, true, store, undefined, {
    workbook: container,
    currency,
  });
  await log.open(snapshot);
  const notice = vi.fn();
  const detach = log.onReadStatus(notice);
  try {
    expect(notice).toHaveBeenLastCalledWith(true);
    currency.mockRejectedValueOnce(new TypeError("offline"));
    await log.sync(true);
    expect(notice).toHaveBeenLastCalledWith(false);
    store.failRead = true;
    await expect(log.sync(true)).rejects.toThrow("Unavailable");
    expect(notice).toHaveBeenLastCalledWith(false);
    store.failRead = false;
    await log.sync(true);
    expect(notice).toHaveBeenLastCalledWith(true);
  } finally {
    detach();
    await log.destroy();
  }
});

it("requires write access after waiting for the current workbook before appending", async () => {
  const t = transport();
  const store = new t.FakeStore();
  const currency = vi.fn(async () => "current" as const);
  const runtime = new WorkbookCollaboration(container, t.fetch, false, store, undefined, {
    workbook: container,
    currency,
  });
  await runtime.open(snapshot);
  try {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60000);
    const answer = Promise.withResolvers<"current">();
    currency.mockReturnValueOnce(answer.promise);
    const append = store.appendUpdate(Y.encodeStateAsUpdate(runtime.doc));
    expect(currency.mock.results.at(-1)?.value).toBe(answer.promise);
    runtime.readOnly = true;
    answer.resolve("current");
    await expect(append).rejects.toThrow("view only");
    expect(store.writes).toBe(0);
  } finally {
    await runtime.destroy();
  }
});

it("keeps the change in access and reports an interrupted first pull as a reader", async () => {
  const t = transport();
  const { store, runtime } = await t.open();
  const notice = vi.fn();
  runtime.onReadStatus(notice);
  try {
    store.failRead = true;
    await runtime.followReadOnly();
    expect(runtime.readOnly).toBe(true);
    expect(notice).toHaveBeenLastCalledWith(false);
    store.failRead = false;
    await runtime.sync(true);
    expect(notice).toHaveBeenLastCalledWith(true);
  } finally {
    await runtime.destroy();
  }
});

it.each([
  "accepted",
  "interrupted",
  "refused",
])("waits for a change made during a pull to be %s before applying the incoming value", async (result) => {
  const t = transport();
  const owner = await t.open();
  const store = new t.FakeStore();
  const read = store.readUpdate.bind(store);
  const append = store.appendUpdate.bind(store);
  let change = false;
  store.readUpdate = async (url) => {
    if (change) {
      change = false;
      edit(log, "Typed during the read");
    }
    return read(url);
  };
  store.appendUpdate = async (update) => {
    if (result === "refused")
      throw new SolidStoreError("View only", {
        operation: "appendUpdate",
        reason: "status",
        url: container,
        status: 403,
      });
    return append(update);
  };
  const log = new WorkbookCollaboration(container, t.fetch, false, store, undefined, {
    workbook: container,
    foreign: true,
    separate: true,
    currency: async () => "current",
  });
  try {
    await log.open(snapshot);
    log.doc.clientID = 10;
    owner.runtime.doc.clientID = 20;
    edit(owner.runtime, "Saved elsewhere");
    await owner.runtime.flush();
    store.failWrite = result === "interrupted";
    change = true;
    if (result === "interrupted") {
      await expect(log.sync()).rejects.toThrow("Offline");
      expect(JSON.stringify(sheetStates(log.doc).toJSON())).toContain("Typed during the read");
      await log.followReadOnly();
    } else if (result === "refused") {
      await expect(log.sync()).rejects.toMatchObject({ status: 403 });
    } else await log.sync();
    expect(JSON.stringify(sheetStates(log.doc).toJSON())).toContain("Saved elsewhere");
    if (result === "accepted") expect(store.writes).toBe(1);
    else {
      expect(store.writes).toBe(0);
      expect(JSON.stringify(log.snapshotForCopy(snapshot))).toContain("Typed during the read");
    }
  } finally {
    await owner.runtime.destroy();
    await log.destroy().catch(() => {});
  }
});
