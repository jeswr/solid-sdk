// AUTHORED-BY Claude Opus 5.5
// Append verification, orphan cleanup and compaction guards of the co-editing log
// (sst-47g8, sst-kenb), driven against an in-memory log with a controllable currency check.
import { SolidUpdateStore } from "@jeswr/y-solid";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  cells,
  LOCAL_ORIGIN,
  SEED_ORIGIN,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import {
  WorkbookCollaboration,
  type WorkbookCurrency,
} from "../src/apps/sheets/lib/collaboration/persistence";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { POD } from "./sheets-workbook-helpers";

const workbook = `${POD}sheets/lifecycle/`;
const container = `${workbook}collab/instance/`;
const snapshot: Snapshot = {
  id: "instance",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 2,
      columnCount: 2,
      cellData: { 0: { 0: { v: 1 } } },
    },
  },
};

const original = WorkbookCollaboration.compactAfter;
afterEach(() => {
  WorkbookCollaboration.compactAfter = original;
  vi.useRealTimers();
});

function seedUpdate() {
  const seed = new Y.Doc();
  seed.transact(() => seedSheets(seed, snapshot), SEED_ORIGIN);
  const update = Y.encodeStateAsUpdate(seed);
  seed.destroy();
  return update;
}

/** An in-memory log behind the y-solid store's interface, plus a fetch that records DELETEs. */
function memoryLog() {
  const updates = new Map<string, Uint8Array>([[`${container}seed`, seedUpdate()]]);
  const deletes: string[] = [];
  const hooks = {
    /** Answers a DELETE the runtime sends itself (orphan cleanup). */
    remove: (_url: string): Response | Promise<Response> => new Response(null, { status: 205 }),
    /** Listed URLs that read as gone (404) once, as after a compaction elsewhere. */
    vanished: new Set<string>(),
    appendFails: false,
    appends: 0,
    /** Runs when a vanished member is read, before the reader lists again. */
    afterVanish: () => {},
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method !== "DELETE") throw new Error(`unexpected ${init?.method} ${url}`);
    deletes.push(url);
    return hooks.remove(url);
  };
  class Store extends SolidUpdateStore {
    override async appendUpdate(update: Uint8Array) {
      ++hooks.appends;
      if (hooks.appendFails) throw new Error("append refused");
      const url = `${container}${crypto.randomUUID()}`;
      updates.set(url, update.slice());
      return { url };
    }
    override async listUpdateUrls() {
      return [...updates.keys(), ...hooks.vanished];
    }
    override async readUpdate(url: string) {
      if (hooks.vanished.delete(url)) {
        hooks.afterVanish();
        return null;
      }
      return updates.get(url) ?? null;
    }
    override async deleteUpdate(url: string) {
      deletes.push(url);
      updates.delete(url);
    }
  }
  return {
    updates,
    deletes,
    hooks,
    open(currency: () => Promise<WorkbookCurrency>, readOnly = false, foreign = false) {
      const store = new Store({ container, fetch });
      return new WorkbookCollaboration(container, fetch, readOnly, store, undefined, {
        workbook,
        currency,
        ...(foreign && { foreign }),
      });
    },
  };
}

function edit(runtime: WorkbookCollaboration, value: string) {
  const state = sheetStates(runtime.doc).get("data");
  if (!state) throw new Error("Missing sheet state");
  const [key] = [...cells(state).keys()];
  runtime.doc.transact(() => cells(state).set(key as string, { v: value }), LOCAL_ORIGIN);
}

/** Let a compaction started by open run to completion (it is all in memory). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Currency answers taken in order; "current" once the queue is empty. */
function currencyQueue() {
  const answers: Promise<WorkbookCurrency>[] = [];
  const currency = vi.fn(async () => (await answers.shift()) ?? "current");
  return { answers, currency };
}

it("uses a successful sync to confirm appends before the timer runs", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const { currency } = currencyQueue();
  const runtime = memoryLog().open(currency);
  await runtime.open(snapshot);
  edit(runtime, "Saved");
  await runtime.flush();
  await runtime.sync();
  await vi.advanceTimersByTimeAsync(2000);
  await runtime.destroy();
  expect(currency).toHaveBeenCalledTimes(2);
});

it("keeps the retirement decision when an earlier check finishes later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const { currency, answers } = currencyQueue();
  const runtime = memoryLog().open(currency);
  await runtime.open(snapshot);
  edit(runtime, "Late change");
  await runtime.flush();
  const first = deferred<WorkbookCurrency>();
  answers.push(first.promise, Promise.resolve("replaced"));
  await vi.advanceTimersByTimeAsync(2000);
  await runtime.sync();
  expect(runtime.isRetired).toBe(true);
  first.resolve("current");
  await vi.advanceTimersByTimeAsync(0);
  expect(runtime.isRetired).toBe(true);
  await runtime.destroy();
});

it("requires a successful check before treating an append as current", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const log = memoryLog();
  let answer: WorkbookCurrency | "offline" = "current";
  const runtime = log.open(async () => {
    if (answer === "offline") throw new Error("Offline");
    return answer;
  });
  await runtime.open(snapshot);
  edit(runtime, "Late change");
  await runtime.flush();
  answer = "offline";
  await vi.advanceTimersByTimeAsync(2000);
  expect(runtime.isRetired).toBe(false);
  answer = "replaced";
  await runtime.destroy();
  expect(runtime.isRetired).toBe(true);
});

it("confirms appends with one check per cache period and re-arms for appends that land mid-check (sst-47g8)", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const log = memoryLog();
  const { answers, currency } = currencyQueue();
  const runtime = log.open(currency);
  await runtime.open(snapshot);
  expect(currency).not.toHaveBeenCalled();

  edit(runtime, "first");
  await runtime.flush();
  // The append checked currency itself; its answer is cached for the verification delay.
  expect(currency).toHaveBeenCalledTimes(1);

  // The cached answer expires: the verification check is slow to answer.
  const slow = deferred<WorkbookCurrency>();
  answers.push(slow.promise);
  await vi.advanceTimersByTimeAsync(2000);
  expect(currency).toHaveBeenCalledTimes(2);

  // An edit lands while that check is pending; it runs its own (fast) check.
  edit(runtime, "second");
  await runtime.flush();
  expect(currency).toHaveBeenCalledTimes(3);

  // Its re-check is slow too and overlaps the first verification.
  const slower = deferred<WorkbookCurrency>();
  answers.push(slower.promise);
  await vi.advanceTimersByTimeAsync(2000);
  expect(currency).toHaveBeenCalledTimes(4);

  // The first verification confirms only the append that finished before it began, and
  // re-arms for the second one; the overlapping check then confirms both.
  slow.resolve("current");
  await vi.advanceTimersByTimeAsync(0);
  slower.resolve("current");
  await vi.advanceTimersByTimeAsync(0);

  // Everything is confirmed: the re-armed timer fires without another request, and
  // closing needs no final check.
  await vi.advanceTimersByTimeAsync(5000);
  await runtime.destroy();
  expect(currency).toHaveBeenCalledTimes(4);
  expect(runtime.isRetired).toBe(false);
  expect(log.deletes).toEqual([]);
});

it("removes its raced append after a deletion elsewhere but stops at a container that still holds data", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const log = memoryLog();
  let answer: WorkbookCurrency = "current";
  const runtime = log.open(async () => answer);
  const retired = vi.fn();
  runtime.onRetired(retired);
  await runtime.open(snapshot);
  edit(runtime, "raced");
  await runtime.flush();
  const [, raced] = [...log.updates.keys()];

  answer = "missing";
  // The raced member is already gone (410); the log container is not empty (409).
  log.hooks.remove = (url) => new Response(null, { status: url === raced ? 410 : 409 });
  await runtime.sync();
  expect(retired).toHaveBeenCalledTimes(1);
  expect(log.deletes).toEqual([raced, container]);
  await expect(runtime.flush()).rejects.toThrow("deleted or replaced");
});

it("tidies its raced append from someone else's workbook but never asks to delete the workbook", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const log = memoryLog();
  let answer: WorkbookCurrency = "current";
  const runtime = log.open(async () => answer, false, true);
  await runtime.open(snapshot);
  edit(runtime, "raced");
  await runtime.flush();
  answer = "missing";
  await runtime.sync();
  expect(runtime.isRetired).toBe(true);
  expect(log.deletes).toContain(container);
  expect(log.deletes).not.toContain(workbook);
});

it("refuses to merge a save made from cells this screen has not received", async () => {
  const log = memoryLog();
  const runtime = log.open(async () => "current");
  await runtime.open(snapshot);
  const vector = (clocks: Uint8Array) => ({
    ...snapshot,
    collaboration: { stateVector: btoa(String.fromCharCode(...clocks)) },
  });
  const ahead = new Y.Doc();
  ahead.getMap("elsewhere").set("cell", 1);
  const theirs = vector(Y.encodeStateVector(ahead));
  expect(runtime.merge(snapshot, snapshot, theirs)).toBeUndefined();
  // A damaged record of the log counts as having seen none of it, never as an error.
  const damaged = { ...snapshot, collaboration: { stateVector: "not base64!" } };
  expect(runtime.merge(snapshot, snapshot, damaged)?.snapshot.sheetOrder).toEqual(["data"]);
  await runtime.destroy();
});

it("still retires when cleaning up after a deletion elsewhere fails", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const log = memoryLog();
  let answer: WorkbookCurrency = "current";
  const runtime = log.open(async () => answer);
  const retired = vi.fn();
  runtime.onRetired(retired);
  await runtime.open(snapshot);
  edit(runtime, "raced");
  await runtime.flush();

  answer = "missing";
  log.hooks.remove = () => {
    throw new TypeError("network down");
  };
  await runtime.sync();
  expect(retired).toHaveBeenCalledTimes(1);
  expect(runtime.isRetired).toBe(true);
  expect(log.deletes).toHaveLength(1);
});

it("fails the open when re-reading a log compacted elsewhere does not integrate", async () => {
  const log = memoryLog();
  // The first listing names a member that a compaction elsewhere already deleted...
  log.hooks.vanished.add(`${container}folded`);
  // ...and the merged member it wrote arrives on the re-read, but cannot be integrated.
  log.hooks.afterVanish = () => log.updates.set(`${container}merged`, seedUpdate());
  const runtime = log.open(async () => "current");
  let applied = 0;
  runtime.doc.on("afterTransaction", (transaction: Y.Transaction) => {
    if (transaction.origin === runtime.provider && ++applied === 2)
      throw new Error("integration failed");
  });
  const opening = runtime.open(snapshot);
  await expect(opening).rejects.toThrow("failed to integrate validated updates");
});

it("never compacts a log holding a member whose dependencies were not read (sst-kenb)", async () => {
  const log = memoryLog();
  const writer = new Y.Doc();
  Y.applyUpdate(writer, seedUpdate());
  const map = writer.getMap("extra");
  map.set("a", 1);
  const before = Y.encodeStateVector(writer);
  map.set("b", 2);
  // Only the second edit reached the log: it waits on structs nobody can read.
  log.updates.set(`${container}orphan`, Y.encodeStateAsUpdate(writer, before));
  writer.destroy();
  WorkbookCollaboration.compactAfter = 1;
  const runtime = log.open(async () => "current");
  await runtime.open(snapshot);
  expect(runtime.doc.store.pendingStructs).not.toBeNull();
  await settle();
  await runtime.destroy();
  expect(log.hooks.appends).toBe(0);
  expect(log.deletes).toEqual([]);
  expect([...log.updates.keys()]).toEqual([`${container}seed`, `${container}orphan`]);
});

it("never writes a compacted member larger than every reader can read (sst-kenb)", async () => {
  const log = memoryLog();
  const writer = new Y.Doc();
  Y.applyUpdate(writer, seedUpdate());
  writer.getMap("extra").set("large", "x".repeat(17 * 1024 * 1024));
  log.updates.set(`${container}large`, Y.encodeStateAsUpdate(writer));
  writer.destroy();
  WorkbookCollaboration.compactAfter = 1;
  const runtime = log.open(async () => "current");
  await runtime.open(snapshot);
  await settle();
  await runtime.destroy();
  expect(log.hooks.appends).toBe(0);
  expect(log.deletes).toEqual([]);
  expect(log.updates.size).toBe(2);
});

it("a failed compaction neither fails the open nor deletes anything (sst-kenb)", async () => {
  const log = memoryLog();
  log.updates.set(`${container}edit`, seedUpdate());
  WorkbookCollaboration.compactAfter = 1;
  log.hooks.appendFails = true;
  const runtime = log.open(async () => "current");
  await expect(runtime.open(snapshot)).resolves.toBeUndefined();
  await settle();
  // The merged member was attempted, refused, and nothing was folded.
  expect(log.hooks.appends).toBe(1);
  await expect(runtime.destroy()).resolves.toBeUndefined();
  expect(log.deletes).toEqual([]);
  expect(log.updates.size).toBe(2);
});
