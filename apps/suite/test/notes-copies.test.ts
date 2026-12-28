// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copiesName, createNoteCopies, type NoteCopy } from "../src/apps/notes/lib/offline/copies";
import { settleCopies } from "../src/lib/session/device-databases";

const { IDBFactory } = createRequire(`${process.cwd()}/../../packages/solid-offline/package.json`)(
  "fake-indexeddb",
) as { IDBFactory: new () => IDBFactory };
const WEBID = "https://a.example/profile/card#me";
const POD = "https://a.example/";
const copy = (name: string) =>
  ({ url: `${POD}notes/${name}.ttl`, stamp: "1", note: { title: name } }) as unknown as NoteCopy;
const titles = async (copies: ReturnType<typeof createNoteCopies>) =>
  (await copies.load()).map((entry) => entry.note.title);

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

it("keeps notes read before for the next opening, and forgets those that went", async () => {
  const copies = createNoteCopies(WEBID, POD);
  expect(await titles(copies)).toEqual([]);
  // Looking for copies does not make a database of its own.
  expect(await indexedDB.databases()).toEqual([]);
  copies.save([], []);
  copies.save([copy("one"), copy("two")], []);
  copies.save([copy("three")], [copy("one").url]);
  expect(await titles(copies)).toEqual(["three", "two"]);
  expect(await titles(createNoteCopies(WEBID, POD))).toEqual(["three", "two"]);
  expect(await titles(createNoteCopies("https://b.example/#me", POD))).toEqual([]);
});

it("writes nothing until the account's settings allow it, and drops what they turn off", async () => {
  let wanted = false;
  const copies = createNoteCopies(WEBID, POD, () => wanted);
  copies.save([copy("one")], []);
  expect(await titles(copies)).toEqual([]);
  wanted = true;
  copies.flush();
  expect(await titles(copies)).toEqual(["one"]);
  copies.drop();
  expect(await titles(copies)).toEqual([]);
});

// A list still being read when the account signed out was written after sign-out had deleted the
// copies, and made the database again.
it("writes nothing more once the account has gone, not even what waited its turn", async () => {
  let wanted = true;
  const copies = createNoteCopies(WEBID, POD, () => wanted);
  copies.save([copy("one")], []);
  wanted = false;
  copies.save([copy("two")], []);
  expect(await titles(copies)).toEqual([]);
  expect(await indexedDB.databases()).toEqual([]);
});

it("goes with the account at sign-out", async () => {
  const copies = createNoteCopies(WEBID, POD);
  copies.save([copy("one")], []);
  await copies.load();
  expect((await indexedDB.databases()).map(({ name }) => name)).toEqual([copiesName(WEBID, POD)]);
  const result = await settleCopies([{ webId: WEBID, storageUrl: POD }], { remove: true });
  expect(result).toMatchObject({ documents: 0 });
  expect(await indexedDB.databases()).toEqual([]);
});

it("goes on without copies when the browser refuses them", async () => {
  vi.stubGlobal("indexedDB", {
    open: () => {
      throw new DOMException("no", "SecurityError");
    },
  });
  const copies = createNoteCopies(WEBID, POD);
  copies.save([copy("one")], []);
  expect(await copies.load()).toEqual([]);
});

it("steps aside at once when another tab deletes the copies", async () => {
  const copies = createNoteCopies(WEBID, POD);
  copies.save([copy("one")], []);
  await copies.load();
  const opened = vi.spyOn(indexedDB, "open");
  const loading = copies.load();
  await vi.waitFor(() => expect(opened).toHaveBeenCalled());
  const request = opened.mock.results[0]?.value as IDBOpenDBRequest;
  await loading;
  const close = vi.spyOn(request.result, "close");
  request.result.onversionchange?.(new Event("versionchange") as IDBVersionChangeEvent);
  expect(close).toHaveBeenCalled();
});

it("goes on without copies when the database can't be opened, read or written", async () => {
  const copies = createNoteCopies(WEBID, POD);
  copies.save([copy("one")], []);
  await copies.load();
  const newer = createNoteCopies(WEBID, POD);
  // A later release left a newer database behind.
  await new Promise<void>((resolve) => {
    const request = indexedDB.open(copiesName(WEBID, POD), 2);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  expect(await newer.load()).toEqual([]);
  // A copy that can't be stored ends its own write only.
  const other = createNoteCopies("https://c.example/#me", POD);
  other.save([{ ...copy("bad"), note: (() => {}) as never }], []);
  other.save([copy("good")], []);
  expect(await titles(other)).toEqual(["good"]);
});

it("goes on without copies when the browser ends a read or a write part way", async () => {
  const copies = createNoteCopies(WEBID, POD);
  copies.save([copy("one")], []);
  await copies.load();
  const database = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(copiesName(WEBID, POD));
    request.onsuccess = () => resolve(request.result);
  });
  const prototype = Object.getPrototypeOf(database) as IDBDatabase;
  database.close();
  const start = prototype.transaction;
  const cut = vi.spyOn(prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args
  ) {
    const transaction = start.apply(this, args);
    queueMicrotask(() => transaction.abort());
    return transaction;
  });
  expect(await copies.load()).toEqual([]);
  copies.save([copy("two")], []);
  expect(await copies.load()).toEqual([]);
  cut.mockRestore();
  expect(await titles(copies)).toEqual(["one"]);
});
