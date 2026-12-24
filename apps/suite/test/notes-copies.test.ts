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
