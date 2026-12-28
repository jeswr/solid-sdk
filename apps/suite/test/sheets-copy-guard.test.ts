// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { holdCopy, whenCopyClosed } from "../src/apps/sheets/lib/collaboration/copy-guard";

afterEach(() => vi.unstubAllGlobals());

it("admits concurrent editors and defers cleanup until every copy closes", async () => {
  const close = await holdCopy("book");
  const next = await holdCopy("book");
  const clear = vi.fn(async () => true);
  expect(await whenCopyClosed("book", clear)).toBe(false);
  close();
  close();
  expect(await whenCopyClosed("book", clear)).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  expect(await whenCopyClosed("other", clear)).toBe(true);
  next();
  expect(await whenCopyClosed("book", clear)).toBe(true);
  expect(clear).toHaveBeenCalledTimes(2);
});

it.each([
  true,
  false,
])("an editor waits for in-progress cleanup to finish (succeeds %s)", async (success) => {
  let done = () => {};
  const held = new Promise<void>((resolve) => {
    done = resolve;
  });
  const clearing = whenCopyClosed("same", async () => {
    await held;
    if (!success) throw new Error("Storage full");
    return true;
  });
  const arrived = vi.fn();
  const next = holdCopy("same").then((close) => {
    arrived();
    return close;
  });
  expect(await whenCopyClosed("same", async () => true)).toBe(false);
  expect(arrived).not.toHaveBeenCalled();
  done();
  if (success) expect(await clearing).toBe(true);
  else await expect(clearing).rejects.toThrow("Storage full");
  const close = await next;
  expect(arrived).toHaveBeenCalledOnce();
  close();
});

it("uses a shared Web Lock for an editor and never queues a deletion behind it", async () => {
  const request = vi.fn(
    async (name: string, options: LockOptions, run: (lock: Lock | null) => unknown) => {
      expect(name).toBe("book");
      if (options.mode === "shared") return run({} as Lock);
      expect(options.ifAvailable).toBe(true);
      return run(null);
    },
  );
  vi.stubGlobal("navigator", { locks: { request } });
  const release = await holdCopy("book");
  const clear = vi.fn(async () => true);
  expect(await whenCopyClosed("book", clear)).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  release();
  await request.mock.results[0]?.value;
  // This window has released its lock, but another still has the file open.
  expect(await whenCopyClosed("book", clear)).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  request.mockImplementationOnce(async (_id, _mode, run) => run({} as Lock));
  expect(await whenCopyClosed("book", clear)).toBe(true);
  expect(clear).toHaveBeenCalledOnce();
  request.mockRejectedValueOnce(new Error("Denied"));
  await expect(holdCopy("book")).rejects.toThrow("Denied");
});

it("excludes cleanup in this window even without Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  const close = await holdCopy("book");
  const remove = vi.fn(async () => true);
  expect(await whenCopyClosed("book", remove)).toBe(false);
  close();
  expect(await whenCopyClosed("book", remove)).toBe(true);
  expect(remove).toHaveBeenCalledOnce();
});

it("shares a lock refusal between two opening editors and allows a fresh attempt", async () => {
  const request = vi.fn().mockRejectedValue(new Error("Storage denied"));
  vi.stubGlobal("navigator", { locks: { request } });
  const outcomes = await Promise.allSettled([holdCopy("book"), holdCopy("book")]);
  expect(outcomes.map((item) => item.status)).toEqual(["rejected", "rejected"]);
  expect(request).toHaveBeenCalledOnce();
  await expect(holdCopy("book")).rejects.toThrow("Storage denied");
  expect(request).toHaveBeenCalledTimes(2);
});

it("lets clear saved copies close only clean local editors", async () => {
  const held = await holdCopy("read-only");
  const clean = vi.fn(() => true);
  const dirty = vi.fn(() => false);
  const releaseClean = await holdCopy("read-only", clean);
  const releaseDirty = await holdCopy("read-only", dirty);
  const remove = vi.fn(async () => true);
  expect(await whenCopyClosed("read-only", remove, true)).toBe(false);
  expect(remove).not.toHaveBeenCalled();
  expect(dirty).toHaveBeenCalledOnce();
  expect(clean).toHaveBeenCalledOnce();
  releaseDirty();
  held();
  expect(await whenCopyClosed("read-only", remove, true)).toBe(true);
  releaseClean();
});

it("recognises only exact instance names for this account and workbook", async () => {
  const { workbookInstances, workbookMirrorName } = await import(
    "../src/apps/sheets/lib/collaboration/mirror-name"
  );
  const owns = workbookInstances("reader", "book");
  expect(owns(workbookMirrorName("reader", "book", "next"))).toBe(true);
  for (const id of [
    "unknown",
    workbookMirrorName("other", "book", "next"),
    workbookMirrorName("reader", "other", "next"),
    workbookMirrorName("reader", "book"),
    workbookMirrorName("reader", "book", ""),
    `${workbookMirrorName("reader", "book", "next")}:retired`,
    'suite.sheets.workbook:["reader","book","next","extra"]',
  ])
    expect(owns(id)).toBe(false);
});

it("leaves an unfamiliar database alone if the key check cannot complete", async () => {
  const { knownWorkbookStores } = await import("../src/apps/sheets/lib/collaboration/mirror-name");
  for (const names of [["custom", "words"], ["updates", "more"], ["updates"]]) {
    const db = {
      objectStoreNames: { length: names.length, contains: (name: string) => names.includes(name) },
    };
    expect(await knownWorkbookStores(db as unknown as IDBDatabase)).toBe(false);
  }
  const error = new Error("Storage closed");
  const transaction = { objectStore: () => ({ getAllKeys: vi.fn() }), onabort: () => {}, error };
  const pending = knownWorkbookStores({
    objectStoreNames: { length: 2, contains: () => true },
    transaction: () => transaction,
  } as unknown as IDBDatabase);
  transaction.onabort();
  await expect(pending).rejects.toBe(error);
});
