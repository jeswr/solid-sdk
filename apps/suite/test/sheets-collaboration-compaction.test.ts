// AUTHORED-BY Claude Opus 5.5
import { SolidUpdateStore } from "@jeswr/y-solid";
import { afterEach, beforeEach, expect, it } from "vitest";
import { cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { harness } from "./sheets-workbook-helpers";

const base: Snapshot = {
  id: "ignored",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 3,
      columnCount: 2,
      cellData: { 0: { 0: { v: "Start" } } },
    },
  },
};
const original = WorkbookCollaboration.compactAfter;
beforeEach(() => {
  WorkbookCollaboration.compactAfter = 5;
});
afterEach(() => {
  WorkbookCollaboration.compactAfter = original;
});

function edit(runtime: WorkbookCollaboration, value: string) {
  const state = sheetStates(runtime.doc).get("data");
  if (!state) throw new Error("Missing sheet state");
  const keys = [...cells(state).keys()];
  runtime.doc.transact(() => cells(state).set(keys[0] as string, { v: value }), LOCAL_ORIGIN);
}
const text = (runtime: WorkbookCollaboration) => JSON.stringify(sheetStates(runtime.doc).toJSON());

/** A workbook whose log holds the seed and `edits` single-edit members. */
async function longLog(edits = 8) {
  const pod = await harness();
  const book = await pod.service.create({ title: `Long ${crypto.randomUUID()}`, snapshot: base });
  const log = new URL(`collab/${book.snapshot.id}/`, book.container).href;
  const members = () =>
    new SolidUpdateStore({ container: log, fetch: pod.pod.fetch }).listUpdateUrls();
  WorkbookCollaboration.compactAfter = Number.POSITIVE_INFINITY;
  const writer = (await pod.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  for (let index = 1; index <= edits; index++) {
    edit(writer, `Edit ${index}`);
    await writer.flush();
  }
  await writer.destroy();
  WorkbookCollaboration.compactAfter = 5;
  expect((await members()).length).toBeGreaterThan(edits);
  const open = async (readOnly = false) =>
    (await pod.service.collaborate?.(
      book.container,
      book.snapshot,
      readOnly,
    )) as WorkbookCollaboration;
  return { ...pod, book, log, members, open };
}

it("folds a long log into one merged member beside the seed, and later opens read only those (sst-kenb)", async () => {
  const { log, members, open, calls } = await longLog();
  const compactor = await open();
  expect(text(compactor)).toContain("Edit 8");
  await compactor.destroy();
  const after = await members();
  expect(after).toContain(`${log}seed`);
  expect(after).toHaveLength(2);
  calls.length = 0;
  const reader = await open();
  expect(text(reader)).toContain("Edit 8");
  expect(text(reader)).not.toContain("Edit 7");
  const reads = calls.filter((call) => call.method === "GET" && call.url.startsWith(log));
  // The listing plus the seed and the merged member.
  expect(reads.length).toBeLessThanOrEqual(3);
  await reader.destroy();
});

it("re-reads the log when a listed member was compacted away before it was read", async () => {
  const { log, members, open, pod, setHook } = await longLog();
  const stale = await pod.fetch(log, { headers: { accept: "text/turtle" } });
  const listing = await stale.text();
  const type = stale.headers.get("content-type") ?? "text/turtle";
  const compactor = await open();
  await compactor.destroy();
  expect(await members()).toHaveLength(2);
  // The next opener listed before the compaction: every folded member is now 404.
  let served = false;
  setHook((call) => {
    if (served || call.method !== "GET" || call.url !== log) return undefined;
    served = true;
    return new Response(listing, { status: 200, headers: { "content-type": type } });
  });
  const late = await open(true);
  expect(served).toBe(true);
  expect(text(late)).toContain("Edit 8");
  await late.destroy();
});

it("never compacts as a viewer, or past a member it could not read", async () => {
  const { log, members, open, calls, setHook } = await longLog();
  const before = await members();
  const viewer = await open(true);
  await viewer.destroy();
  const unreadable = before.find((url) => url !== `${log}seed`) as string;
  setHook((call) =>
    call.method === "GET" && call.url === unreadable
      ? new Response(null, { status: 403 })
      : undefined,
  );
  calls.length = 0;
  const writer = await open();
  expect(writer.skippedUpdates).toBe(1);
  await writer.destroy();
  expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
  expect((await members()).length).toBeGreaterThanOrEqual(before.length);
});

// AUTHORED-BY Claude Opus 5.5
it("still compacts when the writer closes straight after open (sst-797f)", async () => {
  const { log, members, pod, book } = await longLog();
  const writer = new WorkbookCollaboration(log, pod.fetch, false);
  await writer.open(book.snapshot);
  // Close before the background compaction got past its first await.
  await writer.destroy();
  const after = await members();
  expect(after).toContain(`${log}seed`);
  expect(after).toHaveLength(2);
});

it("does not download the merged member it just wrote (sst-797f)", async () => {
  const { log, members, open, calls } = await longLog();
  const compactor = await open();
  await (compactor as unknown as { compaction: Promise<void> }).compaction;
  const after = await members();
  expect(after).toHaveLength(2);
  const merged = after.find((url) => url !== `${log}seed`) as string;
  calls.length = 0;
  await compactor.sync();
  expect(calls.filter((call) => call.method === "GET" && call.url === merged)).toEqual([]);
  expect(text(compactor)).toContain("Edit 8");
  await compactor.destroy();
});

// AUTHORED-BY Claude Opus 5.5
it("never folds a co-editor's member that a running sync has read but not yet applied", async () => {
  const { log, members, pod, book, setHook, open, fetch } = await longLog();
  const writer = new WorkbookCollaboration(log, fetch, false);
  // Hold compaction at its first await so a sync can start beside it.
  const flush = writer.provider.flush.bind(writer.provider);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  writer.provider.flush = async () => {
    await gate;
    return flush();
  };
  await writer.open(book.snapshot);
  const compaction = (writer as unknown as { compaction: Promise<void> }).compaction;
  expect(compaction).toBeDefined();
  // A co-editor appends two members: the first reads fast, the second slowly.
  WorkbookCollaboration.compactAfter = Number.POSITIVE_INFINITY;
  const coEditor = await open();
  const before = new Set(await members());
  edit(coEditor, "Co-editor fast");
  await coEditor.flush();
  edit(coEditor, "Co-editor slow");
  await coEditor.flush();
  await coEditor.destroy();
  const fresh = (await members()).filter((url) => !before.has(url));
  expect(fresh).toHaveLength(2);
  let fastRead = () => {};
  const fastDone = new Promise<void>((resolve) => {
    fastRead = resolve;
  });
  setHook(async (call) => {
    if (call.method !== "GET") return undefined;
    if (call.url === fresh[0]) {
      const response = await pod.fetch(call.url, call.init);
      fastRead();
      return response;
    }
    if (call.url === fresh[1]) await compaction;
    return undefined;
  });
  const syncing = writer.sync();
  // Old behaviour: the fast member is read before compaction resumes. Now the sync waits
  // behind compaction, so release it after a short wait instead.
  await Promise.race([fastDone, new Promise((resolve) => setTimeout(resolve, 200))]);
  // Let the store record the fast read before compaction resumes.
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await syncing;
  await compaction;
  await writer.destroy();
  setHook(() => undefined);
  const reader = await open(true);
  expect(text(reader)).toContain("Co-editor slow");
  await reader.destroy();
  // The fast member's edit was overwritten by the slow one; its member must survive or be
  // folded into a merged member that holds the slow edit too.
  const remaining = await members();
  expect(remaining.includes(fresh[0] as string) || remaining.length === 2).toBe(true);
});

// AUTHORED-BY Claude Opus 5.5
it("lets the first live sync run while the folded members are still being deleted, four at a time", async () => {
  const { log, members, open, setHook, pod } = await longLog(12);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let inFlight = 0;
  let most = 0;
  setHook(async (call) => {
    if (call.method !== "DELETE" || !call.url.startsWith(log)) return undefined;
    inFlight++;
    most = Math.max(most, inFlight);
    await gate;
    inFlight--;
    return undefined;
  });
  const compactor = await open();
  const compaction = (compactor as unknown as { compaction: Promise<void> }).compaction;
  let compacted = false;
  void compaction.then(() => {
    compacted = true;
  });
  // A co-editor's edit reaches this client while every DELETE is held.
  WorkbookCollaboration.compactAfter = Number.POSITIVE_INFINITY;
  const coEditor = new WorkbookCollaboration(log, pod.fetch, false);
  await coEditor.open(base);
  edit(coEditor, "Co-editor while deleting");
  await coEditor.flush();
  await coEditor.destroy();
  await compactor.sync();
  expect(text(compactor)).toContain("Co-editor while deleting");
  expect(compacted).toBe(false);
  expect(most).toBe(4);
  release();
  await compaction;
  setHook(() => undefined);
  // The seed, the merged member and the co-editor's member (written after the fold).
  expect(await members()).toHaveLength(3);
  await compactor.destroy();
});

// AUTHORED-BY Claude Opus 5.5
it("stops deleting after a refused DELETE and keeps the log readable", async () => {
  const { log, members, open, setHook } = await longLog(12);
  let deletes = 0;
  setHook((call) => {
    if (call.method !== "DELETE" || !call.url.startsWith(log)) return undefined;
    deletes++;
    return new Response(null, { status: 403 });
  });
  const compactor = await open();
  await (compactor as unknown as { compaction: Promise<void> }).compaction;
  await compactor.sync();
  expect(deletes).toBeLessThanOrEqual(4);
  setHook(() => undefined);
  expect((await members()).length).toBeGreaterThan(12);
  await compactor.destroy();
  const reader = await open(true);
  expect(text(reader)).toContain("Edit 12");
  await reader.destroy();
});

// AUTHORED-BY Claude Opus 5.6
it("folds the log while the owner's screen stays open, and loses nothing on anyone else's", async () => {
  // It was folded only at opening, so a workbook left open listed every edit of the session.
  WorkbookCollaboration.compactAfter = Number.POSITIVE_INFINITY;
  const { log, members, open, pod, book } = await longLog(0);
  const owner = await open();
  const guest = new WorkbookCollaboration(log, pod.fetch, false, undefined, undefined, {
    workbook: book.container,
    currency: async () => "current",
    foreign: true,
  });
  await guest.open(book.snapshot);
  WorkbookCollaboration.compactAfter = 5;
  for (let index = 0; index < 5; index++) {
    edit(owner, `Mine ${index}`);
    await owner.flush();
    await guest.sync();
    edit(guest, `Theirs ${index}`);
    await guest.flush();
    if (index < 4) await owner.sync();
  }
  // Never by a guest, whose log it is not.
  await guest.sync();
  const before = await members();
  expect(before.length).toBeGreaterThan(10);
  // The guest's screen has listed another edit, and reads it only once it has been folded.
  const third = await open();
  edit(third, "Last");
  await third.destroy();
  const last = (await members()).find((url) => !before.includes(url)) as string;
  let folded = false;
  const { store } = guest.provider;
  const read = store.readUpdate;
  store.readUpdate = async (url) => {
    if (url === last && !folded) {
      folded = true;
      await owner.sync();
      await (owner as unknown as { compaction: Promise<void> }).compaction;
    }
    return read(url);
  };
  await guest.sync();
  expect(folded).toBe(true);
  expect(await members()).toHaveLength(2);
  expect(text(guest)).toContain("Last");
  expect(text(guest)).toBe(text(owner));
  // Both go on, and an opening reads what each of them wrote.
  edit(guest, "After");
  await guest.destroy();
  await owner.sync();
  expect(text(owner)).toContain("After");
  await owner.destroy();
  const reader = await open(true);
  expect(text(reader)).toContain("After");
  await reader.destroy();
});

it("goes on syncing when the merged member is refused, and tries again only after more edits", async () => {
  const { log, members, open, setHook } = await longLog(1);
  WorkbookCollaboration.compactAfter = Number.POSITIVE_INFINITY;
  const owner = await open();
  WorkbookCollaboration.compactAfter = 5;
  const store = owner.provider;
  let attempts = 0;
  const persist = store.persistFullState.bind(store);
  store.persistFullState = async () => {
    attempts++;
    throw new Error("Refused");
  };
  const typed = async (count: number) => {
    for (let index = 0; index < count; index++) {
      edit(owner, `More ${index}`);
      await owner.flush();
    }
  };
  await typed(10);
  await owner.sync();
  await owner.sync();
  expect(attempts).toBe(1);
  expect((await members()).length).toBeGreaterThan(10);
  store.persistFullState = persist;
  // Members that can't be deleted stay, and the merged one is there beside them.
  let deletes = 0;
  setHook((call) => {
    if (call.method !== "DELETE" || !call.url.startsWith(log)) return undefined;
    deletes++;
    return new Response(null, { status: 403 });
  });
  await typed(10);
  await owner.sync();
  await owner.destroy();
  expect(deletes).toBeGreaterThan(0);
  expect((await members()).length).toBeGreaterThan(20);
  const reader = await open(true);
  expect(text(reader)).toContain("More 9");
  await reader.destroy();
});
