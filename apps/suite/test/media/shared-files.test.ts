// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  type MediaListData,
  type MediaRecord,
  serializeMediaList,
  sharedListText,
} from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import {
  descriptionOf,
  digestIn,
  isSharedList,
  listDigest,
  sharedHref,
  sharedListIn,
} from "../../src/apps/media/lib/shared/address";
import {
  assertSelected,
  binding,
  closingHere,
  InactiveFolder,
  stoppedUrl,
} from "../../src/apps/media/lib/shared/binding";
import { contentsOf, entryOf, publicCover } from "../../src/apps/media/lib/shared/contents";
import { removal, sharedFiles, UnfinishedEndingError } from "../../src/apps/media/lib/shared/files";
import { openedKey, readSharedList } from "../../src/apps/media/lib/shared/open";
import { sharedItemPage } from "../../src/lib/app-item";
import { sharedItemHref } from "../../src/lib/shared/items";

const root = "https://pod.example/";
const LIST = `${root}media/lists/9f1c`;
const entry = (id: string, data: Partial<MediaRecord["data"]> = {}): MediaRecord => ({
  id: `${root}media/${id}`,
  url: `${root}media/${id}`,
  etag: '"1"',
  data: {
    title: "The Copper Shore",
    kind: "film",
    status: "finished",
    year: 2025,
    creator: "Ines Vale",
    finished: "2026-12-02",
    rating: 4.5,
    review: "A review of mine",
    privateNote: "Kept to myself",
    origin: "https://boxd.example/ann/1",
    source: "Letterboxd",
    ...data,
  },
});
const records = [
  entry("one", { cover: "https://covers.example/1.jpg" }),
  entry("two", { title: "Night Ferry", kind: "book", cover: `${root}media/covers/a.jpg` }),
];
const data: MediaListData = {
  title: "To watch with Sam",
  description: "Rainy days",
  purpose: "collection",
  items: [
    { id: `${LIST}#a`, item: `${root}media/one#work`, name: "The Copper Shore", note: "The sea!" },
    { id: `${LIST}#b`, item: `${root}media/two#work`, name: "Night Ferry" },
    { id: `${LIST}#c`, item: `${root}media/gone#work`, name: "Deleted since" },
  ],
};
const contents = contentsOf(data, records, root);
async function setUp() {
  const storage = createMemoryStorage({ root, protocol: "solid", strictConditional: false });
  const requirePrivate = vi.fn(async (_container: string, _created: boolean) => {});
  const files = sharedFiles(
    storage,
    requirePrivate,
    (url) =>
      storage.delete(url).catch((error) => {
        if (error.code !== "not-found") throw error;
      }),
    (url) => requirePrivate(url, true),
    async () => {},
  );
  await storage.create(root, null, { kind: "container", name: "media" });
  await storage.create(`${root}media/`, null, { kind: "container", name: "lists" });
  const keep = async (list: MediaListData) => {
    const body = await serializeMediaList(LIST, list);
    const etag = await storage.head(LIST).then(
      (head) => head.etag as string,
      () => undefined,
    );
    if (etag) await storage.write(LIST, body, { contentType: "text/turtle", ifMatch: etag });
    else
      await storage.create(`${root}media/lists/`, body, {
        contentType: "text/turtle",
        exactUrl: LIST,
      });
  };
  await keep(data);
  const body = async (folder: string) => (await storage.read(descriptionOf(folder))).text();
  /** The folder as somebody with access would read it. */
  const seen = (folder: string) =>
    readSharedList(
      async () => new Response(await body(folder), { headers: { "content-type": "text/turtle" } }),
      folder,
    );
  return { storage, requirePrivate, files, keep, body, seen };
}

it("shares a folder with nothing in it but what the list says", async () => {
  const { storage, requirePrivate, files, body, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  expect(isSharedList(folder)).toBe(true);
  expect(requirePrivate.mock.calls).toEqual([
    [`${root}media/`, false],
    [`${root}media/shared/`, true],
    [folder, true],
  ]);
  expect((await storage.list(folder)).items.map(({ url }) => url)).toEqual([descriptionOf(folder)]);
  const text = await body(folder);
  for (const secret of [
    LIST,
    `${root}media/one`,
    `${root}media/covers`,
    "review",
    "Kept to myself",
    "4.5",
    "2026-12",
    "finished",
    "boxd",
    "Letterboxd",
  ])
    expect(text).not.toContain(secret);
  const list = await seen(folder);
  expect(list).toMatchObject({
    title: "To watch with Sam",
    description: "Rainy days",
    items: [
      {
        title: "The Copper Shore",
        kind: "film",
        creator: "Ines Vale",
        year: 2025,
        cover: "https://covers.example/1.jpg",
        note: "The sea!",
      },
      { title: "Night Ferry", kind: "book", cover: undefined },
      { title: "Deleted since", kind: undefined },
    ],
  });
  // Asked again, here or on another device, it is the same folder.
  expect(await files.prepare(LIST, contents)).toBe(folder);
  expect([...(await files.folders())]).toEqual([[await listDigest(LIST), [folder]]]);
  expect(await files.isOwned(digestIn(folder) as string)).toBe(true);
  expect(await files.isOwned("0".repeat(32))).toBe(false);
});
it("offers only covers that anyone can load", () => {
  expect(publicCover("https://covers.example/1.jpg", root)).toBe("https://covers.example/1.jpg");
  for (const cover of [
    undefined,
    `${root}media/covers/a.jpg`,
    "https://pod.example/other/b.jpg",
    "http://covers.example/1.jpg",
    "https://covers.example/1.jpg?key=abc",
    "https://192.168.1.4/1.jpg",
  ])
    expect(publicCover(cover, root)).toBeUndefined();
});
it("makes a title one's own without the other person's note", () => {
  expect(contents.items.map((item) => entryOf(item))).toEqual([
    {
      title: "The Copper Shore",
      kind: "film",
      status: "want",
      creator: "Ines Vale",
      year: 2025,
      cover: "https://covers.example/1.jpg",
    },
    { title: "Night Ferry", kind: "book", status: "want", creator: "Ines Vale", year: 2025 },
    { title: "Deleted since", kind: "film", status: "want" },
  ]);
  expect(entryOf({ title: "x" }, "finished").status).toBe("finished");
});
it("passes a change on from the list as it is now, not as this device remembers it", async () => {
  const { storage, files, keep, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const write = vi.spyOn(storage, "write");
  const latest = vi.fn(async () => {
    const list = await files.ownList(LIST);
    return list && contentsOf(list, records, root);
  });
  // Nothing differs, so nothing is read again or written.
  expect(await files.describe(folder, contents, latest)).toBe(true);
  expect(latest).not.toHaveBeenCalled();
  await keep({ ...data, items: data.items.slice(1) });
  expect(await files.describe(folder, { ...contents, title: "Older" }, latest)).toBe(true);
  expect((await seen(folder))?.items.map(({ title }) => title)).toEqual([
    "Night Ferry",
    "Deleted since",
  ]);
  // This device still has the former list, and the folder is ahead of it.
  write.mockClear();
  expect(await files.describe(folder, contents, latest)).toBe(true);
  expect(write).not.toHaveBeenCalled();
  // Deleted on another device.
  await storage.delete(LIST);
  expect(await files.ownList(LIST)).toBeUndefined();
  expect(await files.describe(folder, contents, latest)).toBe(false);
});
it("looks again when another device was first, and gives up after a while", async () => {
  const { storage, files, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const wanted = { ...contents, title: "Renamed" };
  const refused = () =>
    new StorageError("precondition-failed", { url: folder, method: "PUT", status: 412 });
  const write = vi.spyOn(storage, "write").mockRejectedValueOnce(refused());
  expect(await files.describe(folder, wanted, async () => wanted)).toBe(true);
  expect((await seen(folder))?.title).toBe("Renamed");
  write.mockRejectedValue(refused());
  await expect(files.describe(folder, contents, async () => contents)).rejects.toMatchObject({
    code: "precondition-failed",
  });
  write.mockReset().mockRejectedValue(new StorageError("server", { url: folder, method: "PUT" }));
  await expect(files.describe(folder, contents, async () => contents)).rejects.toMatchObject({
    code: "server",
  });
  expect(write).toHaveBeenCalledTimes(1);
  // Without a version there is no saying what would be replaced.
  const { dataset } = await storage.readRdf(descriptionOf(folder));
  vi.spyOn(storage, "readRdf").mockResolvedValue({ dataset, etag: null } as never);
  await expect(files.describe(folder, contents, async () => contents)).rejects.toThrow("safely");
});
it("passes on a failure to read rather than taking it for an absence", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const down = new StorageError("network", { url: folder, method: "GET" });
  vi.spyOn(storage, "readRdf").mockRejectedValue(down);
  await expect(files.describe(folder, contents, async () => contents)).rejects.toBe(down);
  await expect(files.ownList(LIST)).rejects.toBe(down);
  vi.spyOn(storage, "listAll").mockImplementation(() => {
    throw down;
  });
  await expect(files.folders()).rejects.toBe(down);
});
it("shares a list that is shared already as it is now", async () => {
  const { storage, files, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await storage.create(`${root}media/shared/`, "x", {
    name: "note.txt",
    contentType: "text/plain",
  });
  expect(await files.prepare(LIST, { ...contents, title: "Renamed" })).toBe(folder);
  expect((await seen(folder))?.title).toBe("Renamed");
});
it("ends completely, and a list shared again has a new address", async () => {
  const { storage, requirePrivate, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  requirePrivate.mockClear();
  await files.end(folder);
  expect(requirePrivate).toHaveBeenCalledWith(folder, true);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
  await files.end(folder);
  expect((await files.folders()).size).toBe(0);
  expect(await files.prepare(LIST, contents)).not.toBe(folder);
});
it("says how far an ending came when the pod refuses part of it", async () => {
  const { storage, requirePrivate, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const remove = vi
    .spyOn(storage, "delete")
    .mockRejectedValue(new StorageError("server", { url: folder, method: "DELETE" }));
  const failure = await files.end(folder).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(UnfinishedEndingError);
  expect(failure).toMatchObject({ closed: true });
  requirePrivate.mockRejectedValue(new Error("refused"));
  await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
  remove.mockRestore();
  // Its description is gone, so the folder isn't used again, and goes with the next look.
  await storage.delete(descriptionOf(folder));
  expect(await files.describe(folder, contents, async () => contents)).toBe(false);
  requirePrivate.mockResolvedValue();
  const next = await files.prepare(LIST, contents);
  expect(next).not.toBe(folder);
  await files.tidy(next);
  expect(await files.describe(next, contents, async () => contents)).toBe(true);
  await files.tidy(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
});
it("opens only addresses of shared lists", () => {
  const folder = `${root}media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
  expect(openedKey("https://me.example/#i")).toBe("media:opened:https://me.example/#i");
  expect(sharedListIn(new URLSearchParams(sharedHref(folder).split("?")[1]).get("list"))).toBe(
    folder,
  );
  for (const value of [
    `${root}media/shared/short/`,
    `${root}media/lists/${"a".repeat(32)}/`,
    `${folder}?x=1`,
    `${folder}list.ttl`,
    folder.replace("https://", "https://me:secret@"),
    folder.replace("https:", "ftp:"),
    folder.replace("/media/", "//media/"),
    "not an address",
  ])
    expect(isSharedList(value)).toBe(false);
  expect(sharedListIn(null)).toBeUndefined();
  expect(sharedListIn("%")).toBeUndefined();
  expect(digestIn(`${root}media/shared/films-for-the-winter/`)).toBeUndefined();
});
it("leads from Shared with me and from a notification to Media", () => {
  const folder = `https://ann.example/media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
  const href = sharedHref(folder);
  const item = { url: folder, name: "Winter", app: "drive", kind: "folder", source: "inbox" };
  expect(sharedItemHref(item as never, root)).toBe(href);
  expect(sharedItemPage(folder, root)).toBe(href);
});
it("tells apart a refusal, something else, and a list", async () => {
  const folder = `https://ann.example/media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
  const answer = (body: string, init: ResponseInit = {}) =>
    vi.fn(async () => new Response(body, { headers: { "content-type": "text/turtle" }, ...init }));
  await expect(readSharedList(answer("", { status: 403 }), folder)).rejects.toMatchObject({
    status: 403,
  });
  expect(await readSharedList(answer("this is no turtle"), folder)).toBeUndefined();
  expect(await readSharedList(answer("<#a> <http://x.example/b> 1 ."), folder)).toBeUndefined();
  expect(sharedListText(contents)).toContain("To watch with Sam");
});

const parent = `${root}media/shared/`;
const path = async () => `${parent}${await listDigest(LIST)}.txt`;

it("refuses other lists, ancestors and deceptive folder names before reading or changing access", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await assertSelected(storage, folder, LIST);
  await expect(assertSelected(storage, folder, `${LIST}2`)).rejects.toThrow();
  requirePrivate.mockClear();
  const remove = vi.spyOn(storage, "delete");
  for (const outside of [
    root,
    parent,
    `${folder}../`,
    `${folder}?x`,
    folder.replace("shared/", "other/"),
    folder.replace("shared/", "shared/sub/"),
    folder.replace("shared/", "shared/%2E%2E/"),
    folder.replace("pod.", "other."),
    folder.replace("shared/", "shared//"),
  ]) {
    await expect(files.end(outside)).rejects.toThrow();
    await expect(files.tidy(outside)).rejects.toThrow();
    await expect(files.describe(outside, contents, vi.fn())).rejects.toThrow();
  }
  for (const list of [
    `${LIST}/`,
    `${LIST}?x`,
    `${LIST}/nested`,
    `${LIST}.acl`,
    `${root}media/lists/up-next`,
    `${root}media/lists/`,
    `${root}other`,
    `${LIST}#work`,
  ]) {
    await expect(files.prepare(list, contents)).rejects.toThrow();
    await expect(files.ownList(list)).rejects.toThrow();
  }
  const lws = sharedFiles(
    createMemoryStorage({ root, protocol: "lws" }),
    requirePrivate,
    vi.fn(),
    vi.fn(),
    vi.fn(),
  );
  await expect(lws.prepare(LIST, contents)).rejects.toThrow();
  await expect(lws.end(folder)).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled();
  expect(requirePrivate).not.toHaveBeenCalled();
});

it("won't give access to a second file, a replacement description or a folder chosen by a forged record", async () => {
  const { storage, files, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const field = await path();
  const extra = await storage.create(folder, "mine", {
    name: "diary.txt",
    contentType: "text/plain",
  });
  await expect(files.prepare(LIST, { ...contents, title: "New title" })).rejects.toThrow();
  await expect(assertSelected(storage, folder)).rejects.toThrow();
  expect((await seen(folder))?.title).toBe(contents.title);
  await storage.delete(extra.url);
  const write = (url: string, body: string, contentType = "text/plain") =>
    storage.write(url, body, { ifMatch: "*", contentType });
  await write(descriptionOf(folder), "", "text/turtle");
  await expect(files.prepare(LIST, contents)).rejects.toThrow("isn't a list");
  const pick = binding(storage, await listDigest(LIST));
  for (const name of [
    "other/",
    `nested/${folder.slice(parent.length)}`,
    folder,
    `%2e%2e/${folder.slice(parent.length)}`,
  ]) {
    await write(field, name);
    await expect(pick.read()).rejects.toThrow("safely");
  }
  for (const etag of ["*", null, 'W/"weak"', '"one", "two"', '"first", *']) {
    vi.spyOn(storage, "read").mockResolvedValueOnce({
      etag,
      text: async () => folder.slice(parent.length),
    } as never);
    await expect(pick.read()).rejects.toThrow("safely");
  }
  await storage.delete(field);
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
});

it("keeps a legacy copy for closing only and ignores unrelated folders even if their names look right", async () => {
  const { storage, files, body } = await setUp();
  const original = await files.prepare(LIST, contents);
  const legacy = `${parent}${await listDigest(LIST)}-${"b".repeat(20)}/`;
  await storage.create(parent, null, { kind: "container", exactUrl: legacy });
  await storage.create(legacy, "diary", { name: "private", contentType: "text/plain" });
  expect((await files.folders()).get(await listDigest(LIST))).toEqual([original]);
  await storage.delete(`${legacy}private`);
  await storage.create(legacy, "", { name: "list.ttl", contentType: "text/turtle" });
  expect((await files.folders()).get(await listDigest(LIST))).toEqual([original]);
  await storage.delete(await path());
  expect((await files.folders()).get(await listDigest(LIST))).toEqual([original]);
  await expect(files.describe(original, contents, vi.fn())).rejects.toBeInstanceOf(InactiveFolder);
  expect(await body(original)).toContain(contents.title);
  await files.end(original);
  expect((await files.folders()).size).toBe(0);
});

it("never selects a copy after a failed privacy check or a failure creating any part of it", async () => {
  for (const step of [
    "media",
    "shared",
    "folder",
    "parent-create",
    "folder-create",
    "description",
    "select",
    "cleanup",
  ]) {
    const { storage, files, requirePrivate } = await setUp();
    const failure = new Error(step);
    requirePrivate.mockImplementation(async (url) => {
      if (
        (step === "media" && url === `${root}media/`) ||
        (step === "shared" && url === parent) ||
        (step === "folder" && digestIn(url))
      )
        throw failure;
    });
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
      if (
        (step === "parent-create" && base === `${root}media/`) ||
        (step === "folder-create" && options?.kind === "container" && base === parent) ||
        (step === "description" && base.startsWith(parent) && base !== parent) ||
        (["select", "cleanup"].includes(step) && options?.exactUrl?.endsWith(".txt"))
      )
        throw failure;
      return create(base, body, options);
    });
    if (step === "cleanup")
      vi.spyOn(storage, "delete").mockRejectedValue(new Error("cleanup failed"));
    await expect(files.prepare(LIST, contents)).rejects.toBe(failure);
    await expect(storage.head(await path())).rejects.toMatchObject({ code: "not-found" });
    if (step !== "cleanup") expect((await files.folders()).size).toBe(0);
    else {
      const folder = (await storage.list(parent)).items[0]?.url as string;
      await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
    }
  }
});

it("honours the one winner when two devices create the same share", async () => {
  const { storage, files } = await setUp();
  await storage.create(`${root}media/`, null, { kind: "container", name: "shared" });
  const create = storage.create.bind(storage);
  let release = () => {};
  const wait = new Promise<void>((done) => {
    release = done;
  });
  let first = true;
  vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
    if (options?.kind === "container" && base === parent) {
      if (first) {
        first = false;
        await wait;
      } else release();
    }
    return create(base, body, options);
  });
  const results = await Promise.allSettled([
    files.prepare(LIST, contents),
    files.prepare(LIST, contents),
  ]);
  const ready = results.filter((item) => item.status === "fulfilled");
  expect(ready).toHaveLength(1);
  const folder = ready[0]?.value as string;
  expect((await files.folders()).get(await listDigest(LIST))).toEqual([folder]);
  await assertSelected(storage, folder);
});

it("does not pass on a late edit or accept a stale dialog after an interrupted ending", async () => {
  const { storage, files, seen, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const wanted = { ...contents, title: "Just for me" };
  const blocked = vi.spyOn(storage, "delete").mockRejectedValue(new Error("No deletes"));
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("No access changes");
  });
  await expect(
    files.describe(folder, wanted, async () => {
      await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
      return wanted;
    }),
  ).rejects.toBeInstanceOf(InactiveFolder);
  await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
  await expect(files.prepare(LIST, wanted)).rejects.toBeInstanceOf(InactiveFolder);
  expect((await seen(folder))?.title).toBe(contents.title);
  blocked.mockRestore();
  await files.end(folder);
  const fresh = await files.prepare(LIST, wanted);
  expect(fresh).not.toBe(folder);
  await files.end(folder);
  await assertSelected(storage, fresh);
  expect((await seen(fresh))?.title).toBe(wanted.title);
});

it("attempts both protections when the pointer cannot be changed and refuses unsafe cleanup", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  requirePrivate.mockRejectedValueOnce(new Error("Can't seal"));
  vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("Can't write the pointer"));
  const remove = vi.spyOn(storage, "delete");
  vi.spyOn(storage, "listAll").mockImplementationOnce(async function* () {
    yield { url: LIST } as never;
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect(remove.mock.calls).toEqual([[descriptionOf(folder)]]);
  expect(await files.ownList(LIST)).toBeDefined();
  await files.end(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
});

it("confines deletion to the pod's shared copies and accepts only gone or success", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const remove = removal(fetch, root);
  await expect(remove(LIST)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  for (const status of [200, 204, 205, 404, 410, 202, 206, 207, 403, 500]) {
    fetch.mockResolvedValueOnce(new Response(null, { status }));
    if ([202, 206, 207, 403, 500].includes(status))
      await expect(remove(`${parent}gone`)).rejects.toThrow(String(status));
    else await remove(`${parent}gone`);
  }
});

it("checks a second record when updating the pointer and deleting both fail", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const pointer = binding(storage, await listDigest(LIST));
  const block = vi.spyOn(storage, "delete").mockRejectedValue(new Error("offline"));
  const write = vi.spyOn(storage, "write").mockRejectedValue(new Error("can't update"));
  const seal = vi.spyOn(storage, "create").mockRejectedValueOnce(new Error("can't create either"));
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect(seal).toHaveBeenCalledWith(parent, "", {
    exactUrl: stoppedUrl(folder),
    contentType: "text/plain",
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect(requirePrivate).toHaveBeenCalledWith(parent, false);
  expect((await pointer.read())?.retired).toBe(true);
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
  vi.spyOn(storage, "head").mockRejectedValueOnce(new Error("unknown"));
  await expect(pointer.read()).rejects.toThrow("unknown");
  expect(closingHere("", root).load().size).toBe(0);
  block.mockRestore();
  write.mockRestore();
  await files.end(folder);
  expect(await files.prepare(LIST, contents)).not.toBe(folder);
});

it("reports a refused deletion inside a shared folder and retries inside that folder alone", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const { url: nested } = await storage.create(folder, null, { kind: "container", name: "extra" });
  const { url: file } = await storage.create(nested, "x", {
    name: "note",
    contentType: "text/plain",
  });
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url) => {
    if (url === file) throw new Error("refused");
    return remove(url);
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  await expect(storage.head(nested)).resolves.toBeDefined();
  vi.mocked(storage.delete).mockRestore();
  await files.end(folder);
  await expect(storage.head(nested)).rejects.toMatchObject({ code: "not-found" });
  await expect(files.ownList(LIST)).resolves.toBeDefined();
});

it("checks the old address after deletion, including when the pod just acknowledges the request", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const url = descriptionOf(folder);
  const remove = vi.spyOn(storage, "delete").mockImplementation(async () => {});
  requirePrivate.mockRejectedValueOnce(new Error("Could not close access"));
  await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
  await expect(storage.head(url)).resolves.toBeDefined();
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
  remove.mockRestore();
  const head = storage.head.bind(storage);
  const unavailable = vi.spyOn(storage, "head").mockImplementation(async (where, options) => {
    if (where === url) throw new Error("Could not check");
    return head(where, options);
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  unavailable.mockRestore();
  await files.end(folder);
  await expect(storage.head(url)).rejects.toMatchObject({ code: "not-found" });
});
