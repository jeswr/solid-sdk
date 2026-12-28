// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { Blob } from "node:buffer";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommentBackups } from "../src/apps/docs/editor/comment-backups";
import { keepPicture, pendingPictures } from "../src/apps/docs/editor/picture-queue";
import { settleCopies } from "../src/lib/session/device-databases";
import { closeOpenCopies } from "../src/lib/session/open-copies";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };

const owner = {
  storageUrl: "https://storage.example/",
  webId: "https://id.example/#me",
  url: "https://storage.example/docs/report.ttl",
  instanceId: "first",
};
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
});
afterEach(async () => {
  await closeOpenCopies(owner.webId);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const count = async () => (await settleCopies([owner], { remove: false })).queued;

it("keeps a separate draft in each tab and discards only the words the reader saw", async () => {
  const first = new CommentBackups(owner);
  const other = new CommentBackups(owner);
  first.watch();
  other.watch();
  const opened = new CommentBackups(owner);
  for (const [index, writer] of [first, other].entries()) {
    writer.keep("field", "reply", "Reply " + index);
    await vi.waitFor(() => expect(writer.kept("field")).toBe(true));
  }
  expect((await first.earlier()).map((draft) => draft.text)).toEqual(["Reply 1"]);
  expect((await other.earlier()).map((draft) => draft.text)).toEqual(["Reply 0"]);
  expect(await count()).toBe(2);
  const stale = (await opened.earlier()).find((draft) => draft.text === "Reply 0");
  if (!stale) throw Error("Saved reply not found");
  first.keep("field", "reply", "Updated");
  await vi.waitFor(() => expect(first.kept("field")).toBe(true));
  expect(await opened.remove(stale)).toBe(false);
  other.discard("field");
  await vi.waitFor(async () => expect(await count()).toBe(1));
  const [fresh] = await opened.earlier();
  if (!fresh) throw Error("Updated reply not found");
  expect(fresh.text).toBe("Updated");
  expect(await opened.remove(fresh)).toBe(true);
  expect(await opened.remove(fresh)).toBe(true);
  expect(await count()).toBe(0);
});

it("returns only this account's own text and this document instance on this storage", async () => {
  const writer = new CommentBackups(owner);
  writer.watch();
  writer.keep("private original address", "edit", "My revision");
  writer.keep("new", "new", "A thought");
  await closeOpenCopies(owner.webId);
  writer.keep("new", "new", "After closing");
  expect((await new CommentBackups(owner).earlier()).map((draft) => draft.text).sort()).toEqual([
    "A thought",
    "My revision",
  ]);
  expect(JSON.stringify(await new CommentBackups(owner).earlier())).not.toContain(
    "private original address",
  );
  for (const change of [
    { webId: "https://other.example/" },
    { url: owner.url + "2" },
    { instanceId: "second" },
    { storageUrl: "https://new.example/" },
  ])
    expect(await new CommentBackups({ ...owner, ...change }).earlier()).toEqual([]);
});

it("counts pictures and comment drafts independently at sign-out", async () => {
  const writer = new CommentBackups(owner);
  writer.watch();
  writer.keep("new", "new", "A thought");
  const address =
    "https://storage.example/docs/report/assets/00000000-0000-4000-8000-000000000123.png";
  expect(
    await keepPicture(
      owner,
      address,
      new Blob(["image"], { type: "image/png" }) as unknown as globalThis.Blob,
    ),
  ).toBe(true);
  await closeOpenCopies(owner.webId);
  expect((await settleCopies([owner], { remove: true })).queued).toBe(2);
  expect(await pendingPictures(owner)).toHaveLength(1);
  expect(await new CommentBackups(owner).earlier()).toHaveLength(1);
});

it("keeps the warning until the last words are committed on this device", async () => {
  const writer = new CommentBackups(owner);
  const stop = writer.watch();
  const failure = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  writer.keep("new", "new", "Waiting");
  await vi.waitFor(() => expect(failure).toHaveBeenCalledOnce());
  expect(writer.kept("new")).toBe(false);
  writer.keep("new", "new", "Now ready");
  expect(writer.kept("new")).toBe(false);
  await vi.waitFor(() => expect(writer.kept("new")).toBe(true));
  writer.keep("new", "new", "");
  expect(writer.kept("new")).toBe(false);
  await vi.waitFor(async () => expect(await count()).toBe(0));
  stop();
});

it("finishes retiring a draft before opening the panel again", async () => {
  const writer = new CommentBackups(owner);
  writer.keep("new", "new", "A thought");
  await vi.waitFor(() => expect(writer.kept("new")).toBe(true));
  writer.discard("new");
  expect(await writer.earlier()).toEqual([]);
});

it("discards drafts only for the open document", async () => {
  const writer = new CommentBackups(owner);
  const wrong = new CommentBackups({ ...owner, instanceId: "another" });
  const opened = new CommentBackups(owner);
  writer.keep("new", "new", "A thought");
  await vi.waitFor(() => expect(writer.kept("new")).toBe(true));
  const [draft] = await opened.earlier();
  if (!draft) throw Error("Expected saved text");
  expect(await wrong.remove(draft)).toBe(false);
  expect(await opened.earlier()).toEqual([draft]);
});
