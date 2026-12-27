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
import { SharingStore } from "../../src/apps/media/state/sharing-store";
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

it.each([
  "strong",
  "weak",
  "missing",
])("keeps a replacement when selection fails after a %s PUT version", async (version) => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  let url = "";
  vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
    if (options?.exactUrl?.endsWith(".txt")) {
      await storage.write(url, await serializeMediaList(url, { ...data, title: "New work" }), {
        ifMatch: (await storage.head(url)).etag as string,
        contentType: "text/turtle",
      });
      throw new Error("Selection failed");
    }
    const created = await create(base, body, options);
    if (!created.url.endsWith("/list.ttl")) return created;
    url = created.url;
    return {
      ...created,
      etag: version === "strong" ? created.etag : version === "weak" ? 'W/"1"' : null,
    };
  });
  await expect(files.prepare(LIST, contents)).rejects.toThrow("Selection failed");
  expect(await (await storage.read(url)).text()).toContain("New work");
  expect(await binding(storage, await listDigest(LIST)).read()).toBeUndefined();
});

it("does not claim an unrelated list with the same displayed text during failed creation", async () => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  let url = "";
  vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
    if (!options?.exactUrl?.endsWith("/list.ttl")) return create(base, body, options);
    url = options.exactUrl;
    const created = await create(base, await serializeMediaList(url, data), options);
    return { ...created, etag: null };
  });
  await expect(files.prepare(LIST, contentsOf(data, [], root))).rejects.toThrow("updated");
  expect(await (await storage.read(url)).text()).toContain("one#work");
  expect(await binding(storage, await listDigest(LIST)).read()).toBeUndefined();
});

it("does not mistake a private list for a legacy share or clear it after deleting the original", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const url = descriptionOf(folder);
  await storage.write(url, await serializeMediaList(url, { ...data, title: "New work" }), {
    ifMatch: (await storage.head(url)).etag as string,
    contentType: "text/turtle",
  });
  await storage.delete(await path());
  await storage.delete(LIST);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  await device.follow([], [], true);
  expect(await (await storage.read(url)).text()).toContain("New work");
  await expect(files.end(folder)).rejects.toThrow();
  expect(await (await storage.read(url)).text()).toContain("New work");
});

it("does not overwrite a private list found at a selected address on refresh", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const url = descriptionOf(folder);
  await storage.write(url, await serializeMediaList(url, { ...data, title: "New work" }), {
    ifMatch: (await storage.head(url)).etag as string,
    contentType: "text/turtle",
  });
  await expect(files.describe(folder, contents, async () => contents)).rejects.toThrow();
  expect(await (await storage.read(url)).text()).toContain("New work");
});

it.each([
  null,
  'W/"weak"',
])("leaves a failed share alone when the confirming GET has version %s", async (etag) => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  const read = storage.readRdf.bind(storage);
  let url = "";
  vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
    if (options?.exactUrl?.endsWith(".txt")) throw new Error("Selection failed");
    const created = await create(base, body, options);
    if (created.url.endsWith("/list.ttl")) url = created.url;
    return { ...created, etag: null };
  });
  vi.spyOn(storage, "readRdf").mockImplementation(async (where, options) => ({
    ...(await read(where, options)),
    etag,
  }));
  const remove = vi.spyOn(storage, "delete");
  await expect(files.prepare(LIST, contents)).rejects.toThrow("Selection failed");
  expect(remove).not.toHaveBeenCalled();
  expect(await (await storage.read(url)).text()).toContain(contents.title);
});

it("checks for new children when cleaning up a failed selection after an unversioned PUT", async () => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  let folder = "";
  vi.spyOn(storage, "create").mockImplementation(async (base, body, options) => {
    if (options?.exactUrl?.endsWith(".txt")) {
      await create(folder, "new work", { name: "letter", contentType: "text/plain" });
      throw new Error("Selection failed");
    }
    const created = await create(base, body, options);
    if (created.url.endsWith("/list.ttl")) folder = base;
    return { ...created, etag: null };
  });
  const remove = vi.spyOn(storage, "delete");
  await expect(files.prepare(LIST, contents)).rejects.toThrow("Selection failed");
  expect(await (await storage.read(`${folder}letter`)).text()).toBe("new work");
  await expect(storage.head(descriptionOf(folder))).rejects.toMatchObject({ code: "not-found" });
  expect(remove.mock.calls).toEqual([[descriptionOf(folder), { ifMatch: expect.any(String) }]]);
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

it("checks the private selection before deletion or re-sharing when the listing omits a live link", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const listing = storage.listAll.bind(storage);
  vi.spyOn(storage, "listAll").mockImplementation(async function* (container, options) {
    if (container !== parent) yield* listing(container, options);
  });
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  expect(await device.checkBeforeDelete(LIST)).toBe(true);
  expect(device.getSnapshot()[LIST]?.folder).toBe(folder);
  expect(await files.prepare(LIST, contents)).toBe(folder);
  await device.end(LIST);
  await expect(storage.head(descriptionOf(folder))).rejects.toMatchObject({ code: "not-found" });
  expect(await device.checkBeforeDelete(LIST)).toBe(false);
});

it("does not leave an old selection live when retirement was acknowledged without being applied", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  vi.spyOn(storage, "delete").mockRejectedValue(new Error("no deletion"));
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("cannot revoke");
  });
  vi.spyOn(storage, "write").mockResolvedValueOnce({} as never);
  await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
});

it("keeps the old address retired if its description reappears after a partial ending", async () => {
  const { storage, files, body, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const original = await body(folder);
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url) => {
    if (url === folder) throw new Error("no folder deletion");
    return remove(url);
  });
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("cannot revoke");
  });
  vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("cannot retire"));
  await expect(files.end(folder)).rejects.toThrow();
  await storage.create(folder, original, {
    exactUrl: descriptionOf(folder),
    contentType: "text/turtle",
  });
  await expect(assertSelected(storage, folder)).rejects.toBeInstanceOf(InactiveFolder);
});

it("doesn't publish private Up Next items if a list changes purpose during a background update", async () => {
  const { files, keep, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await keep({ ...data, purpose: "up-next", title: "A private queue" });
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  await device.follow(
    [{ url: LIST, etag: '"old"', data: { ...data, title: "A recent name" } }],
    records,
  );
  expect((await seen(folder))?.title).toBe(contents.title);
  expect(device.getSnapshot()[LIST]?.behind).toBe(true);
});

it("closes the live link when the source disappears during an update", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await storage.delete(LIST);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  await device.follow(
    [{ url: LIST, etag: '"old"', data: { ...data, title: "A recent name" } }],
    records,
  );
  await expect(storage.head(descriptionOf(folder))).rejects.toMatchObject({ code: "not-found" });
  expect(device.getSnapshot()[LIST]).toBeUndefined();
});

it("doesn't restore a removed note while preparing an already shared folder", async () => {
  const { files, keep, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  const prepare = files.prepare.bind(files);
  vi.spyOn(files, "prepare").mockImplementation(async (...args) => {
    const current = { ...data, items: data.items.slice(1) };
    await keep(current);
    const visible = contentsOf(current, records, root);
    await files.describe(folder, visible, async () => visible);
    return prepare(...args);
  });
  expect(await device.prepare({ url: LIST, etag: '"old"', data }, records)).toBe(folder);
  expect((await seen(folder))?.items.some((item) => item.note === "The sea!")).toBe(false);
});

it("keeps a failed closing visible after the last list was deleted elsewhere", async () => {
  const { files, storage } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  await storage.delete(LIST);
  const blocked = vi.spyOn(files, "end").mockRejectedValueOnce(new Error("No access changes"));
  expect(await device.follow([], records, true)).toBe(false);
  expect(blocked).toHaveBeenCalledWith(folder);
  expect(await device.follow([], records, true)).toBe(true);
  await expect(storage.head(descriptionOf(folder))).rejects.toMatchObject({ code: "not-found" });
});

it("never clears an unrelated folder that reused the address of an ended share", async () => {
  const { storage, files } = await setUp();
  const old = await files.prepare(LIST, contents);
  await files.end(old);
  const current = await files.prepare(LIST, contents);
  await storage.create(parent, null, { kind: "container", exactUrl: old });
  const personal = await storage.create(old, "private", {
    name: "personal.txt",
    contentType: "text/plain",
  });
  await expect(files.end(old)).rejects.toThrow();
  expect(await (await storage.read(personal.url)).text()).toBe("private");
  await assertSelected(storage, current);
});

it("keeps the old selection until the empty folder has been closed before sharing again", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await storage.delete(descriptionOf(folder));
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("Can't close folder");
  });
  await expect(files.prepare(LIST, contents)).rejects.toThrow("Can't close folder");
  expect((await binding(storage, await listDigest(LIST)).read())?.folder).toBe(folder);
  requirePrivate.mockResolvedValue();
  const next = await files.prepare(LIST, contents);
  expect(next).not.toBe(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
  await assertSelected(storage, next);
});

it("keeps a warning and a retry if an empty folder cannot be closed on refresh", async () => {
  const { storage, files, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  const list = { url: LIST, etag: '"now"', data };
  await device.follow([list], records);
  expect(device.getSnapshot()[LIST]?.audience).toBe("Shared");
  await storage.delete(descriptionOf(folder));
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
    if (url === folder) throw new Error("Can't remove folder");
    return remove(url, options);
  });
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("Can't close folder");
  });
  await device.follow([list], records);
  expect(device.getSnapshot()[LIST]).toMatchObject({ folder, state: "stuck" });
  expect(device.getSnapshot()[LIST]?.closed).not.toBe(true);
  await expect(storage.head(folder)).resolves.toBeDefined();
  vi.mocked(storage.delete).mockRestore();
  requirePrivate.mockResolvedValue();
  await device.end(LIST);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
  expect(device.getSnapshot()).toEqual({});
});

it("releases the selection when a later refresh tidies an empty folder", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await storage.delete(descriptionOf(folder));
  await files.tidy(folder);
  await storage.create(parent, null, { kind: "container", exactUrl: folder });
  const personal = await storage.create(folder, "new work", {
    name: "letter.txt",
    contentType: "text/plain",
  });
  await expect(files.end(folder)).rejects.toThrow();
  expect(await (await storage.read(personal.url)).text()).toBe("new work");
  expect(await binding(storage, await listDigest(LIST)).read()).toBeUndefined();
});

it("does not free a folder address for reuse while the pod refuses to release its pointer", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const pointer = binding(storage, await listDigest(LIST));
  const remove = storage.delete.bind(storage);
  const blocked = vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
    if (url === pointer.url) throw new Error("cannot remove pointer");
    return remove(url, options);
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  await expect(storage.head(descriptionOf(folder))).rejects.toMatchObject({ code: "not-found" });
  await expect(storage.head(folder)).resolves.toBeDefined();
  await files.tidy(folder);
  await expect(storage.head(folder)).resolves.toBeDefined();
  blocked.mockRestore();
  await files.end(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
  expect(await pointer.read()).toBeUndefined();
});

it("when only the final folder removal fails, a retry checks for new contents before removing it", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const remove = storage.delete.bind(storage);
  const blocked = vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
    if (url === folder) throw new Error("cannot remove folder");
    return remove(url, options);
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  blocked.mockRestore();
  const letter = await storage.create(folder, "keep", {
    name: "letter.txt",
    contentType: "text/plain",
  });
  await expect(files.end(folder)).rejects.toThrow();
  expect(await (await storage.read(letter.url)).text()).toBe("keep");
  await storage.delete(letter.url);
  await files.end(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
});

it("leaves anything added while the selection was being released", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const pointer = binding(storage, await listDigest(LIST));
  const remove = storage.delete.bind(storage);
  const letter = `${folder}letter.txt`;
  vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
    await remove(url, options);
    if (url === pointer.url)
      await storage.create(folder, "new work", { exactUrl: letter, contentType: "text/plain" });
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  await expect(files.end(folder)).rejects.toThrow();
  expect(await (await storage.read(letter)).text()).toBe("new work");
});

it("cannot use a finished retirement as authority to delete new files at the former address", async () => {
  const { storage, files } = await setUp();
  const old = await files.prepare(LIST, contents);
  await files.end(old);
  await storage.create(parent, null, { kind: "container", exactUrl: old });
  const personal = await storage.create(old, "private", {
    name: "diary",
    contentType: "text/plain",
  });
  const again = sharedFiles(
    storage,
    async () => {},
    (url) =>
      storage.delete(url).then(
        () => {},
        () => {},
      ),
    async () => {},
    async () => {},
  );
  await expect(again.end(old)).rejects.toThrow();
  expect(await (await storage.read(personal.url)).text()).toBe("private");
  expect((await again.folders()).size).toBe(0);
});

it.each([
  "refused",
  "acknowledged",
  "changed",
  "gone",
])("keeps the cleanup honest when releasing the pointer is %s", async (when) => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const digest = await listDigest(LIST);
  const pointer = binding(storage, digest);
  const other = `${parent}${digest}-${"c".repeat(20)}/`;
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
    if (url === pointer.url) {
      if (when === "refused") throw new Error("no delete");
      if (when === "acknowledged") return;
      if (when === "changed") await pointer.select(other, (await pointer.read())?.etag);
      if (when === "gone") await remove(url);
    }
    return remove(url, options);
  });
  if (when === "refused" || when === "acknowledged") {
    await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
    expect((await pointer.read())?.retired).toBe(true);
    vi.mocked(storage.delete).mockRestore();
    await files.end(folder);
  } else await files.end(folder);
  expect((await pointer.read())?.folder).toBe(when === "changed" ? other : undefined);
});

it("won't open a share dialog when the pod did not store its description", async () => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (url, body, options) => {
    if (options?.exactUrl?.endsWith("/list.ttl")) return create(url, "", options);
    return create(url, body, options);
  });
  await expect(files.prepare(LIST, contents)).rejects.toThrow("updated");
  expect(await binding(storage, await listDigest(LIST)).read()).toBeUndefined();
});

it("a broken pointer for a different list does not stop a known sharing from ending or block its deletion", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const other = await storage.create(parent, "invalid", {
    name: `${"a".repeat(32)}.txt`,
    contentType: "text/plain",
  });
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  expect(await device.checkBeforeDelete(LIST)).toBe(true);
  await device.end(LIST);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
  expect(await device.checkBeforeDelete(LIST)).toBe(false);
  expect(await (await storage.read(other.url)).text()).toBe("invalid");
});

it("stops consuming an oversized folder listing before starting any extra deletions", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  let rows = 0;
  let stopped = false;
  const remove = vi.spyOn(storage, "delete");
  vi.spyOn(storage, "listAll").mockImplementationOnce(async function* () {
    try {
      while (++rows <= 2000) yield { url: `${folder}copy-${rows}` } as never;
    } finally {
      stopped = true;
    }
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect(rows).toBeLessThanOrEqual(1025);
  expect(stopped).toBe(true);
  expect(remove.mock.calls).toEqual([[descriptionOf(folder)]]);
});

it("does not report a removed note as unpublished when the shared write was never applied", async () => {
  const { storage, files, keep, seen } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const revised = { ...data, items: data.items.slice(1) };
  await keep(revised);
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  const list = { url: LIST, etag: '"now"', data: revised };
  vi.spyOn(storage, "write").mockResolvedValueOnce({} as never);
  await device.follow([list], records);
  expect((await seen(folder))?.items[0]?.note).toBe("The sea!");
  expect(device.getSnapshot()[LIST]?.behind).toBe(true);
  await device.follow([list], records);
  expect((await seen(folder))?.items[0]?.note).toBeUndefined();
  expect(device.getSnapshot()[LIST]?.behind).toBeUndefined();
});

it("finds an existing live link at startup even when neither pointer nor folder is listed", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const listing = storage.listAll.bind(storage);
  vi.spyOn(storage, "listAll").mockImplementation(async function* (container, options) {
    if (container !== parent) yield* listing(container, options);
  });
  const device = new SharingStore({
    storageUrl: root,
    files: async () => files,
    audience: async () => "Shared",
  });
  await device.follow([{ url: LIST, etag: '"old"', data }], records);
  expect(device.getSnapshot()[LIST]).toMatchObject({ folder, audience: "Shared" });
});

it("checks a still-readable description even if the folder itself looks gone", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "listAll").mockImplementation(async function* () {});
  vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
    if (url === folder) throw new StorageError("not-found", { url, method: "HEAD" });
    return head(url, options);
  });
  const digest = await listDigest(LIST);
  expect((await files.folders(digest)).get(digest)).toEqual([folder]);
  await storage.delete(descriptionOf(folder));
  expect((await files.folders(digest)).size).toBe(0);
});

it("rechecks an unfinished closure even after the folder vanishes and ignores broken device records", async () => {
  const { files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  await files.end(folder);
  let saved = "";
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_: string, value: string) => {
      saved = value;
    },
  });
  try {
    const webId = "https://pod.example/profile#me";
    const closing = closingHere(webId, root);
    closing.save(new Set(["damaged", folder]));
    const device = new SharingStore({
      webId,
      storageUrl: root,
      files: async () => files,
      audience: async () => undefined,
    });
    expect(await device.checkBeforeDelete(LIST)).toBe(true);
    await device.follow([{ url: LIST, etag: '"1"', data }], records);
    expect(device.getSnapshot()[LIST]).toMatchObject({ folder, state: "stuck" });
    await device.end(LIST);
    expect(closing.load().has(folder)).toBe(false);
    expect(await device.checkBeforeDelete(LIST)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("bounds cleanup of a folder tree without removing the rest", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const list = storage.listAll.bind(storage);
  let count = 0;
  vi.spyOn(storage, "listAll").mockImplementation(async function* (url, options) {
    if (!url.startsWith(folder)) return yield* list(url, options);
    if (++count < 2000) yield { url: `${url}x/` } as never;
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect(count).toBeLessThan(2000);
  await expect(storage.head(folder)).resolves.toBeDefined();
});

it("reports continuing access when a removed description returns before cleanup finishes", async () => {
  const { storage, files, body, requirePrivate } = await setUp();
  const folder = await files.prepare(LIST, contents);
  const original = await body(folder);
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url) => {
    if (url === folder) {
      await storage.create(folder, original, {
        exactUrl: descriptionOf(folder),
        contentType: "text/turtle",
      });
      throw new Error("Still there");
    }
    return remove(url);
  });
  requirePrivate.mockImplementation(async (url) => {
    if (url === folder) throw new Error("unable to revoke");
  });
  await expect(files.end(folder)).rejects.toMatchObject({ closed: false });
  expect(await body(folder)).toBe(original);
});

it("doesn't use an out-of-scope listing row, and can close a proven copy during a pointer read failure", async () => {
  const { storage, files } = await setUp();
  const folder = await files.prepare(LIST, contents);
  vi.spyOn(storage, "listAll").mockImplementationOnce(async function* () {
    yield { url: folder.replace("shared/", "private/") } as never;
    yield { url: folder } as never;
  });
  expect((await files.folders()).get(await listDigest(LIST))).toEqual([folder]);
  vi.spyOn(storage, "read").mockRejectedValueOnce(new Error("read failed"));
  await files.end(folder);
  await expect(storage.head(folder)).rejects.toMatchObject({ code: "not-found" });
});

it("doesn't discard the selected folder if the reply to publication is lost", async () => {
  const { storage, files, seen } = await setUp();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (container, body, options) => {
    const made = await create(container, body, options);
    if (made.url.endsWith(".txt")) throw new Error("No reply");
    return made;
  });
  const folder = await files.prepare(LIST, contents);
  await assertSelected(storage, folder, LIST);
  expect((await seen(folder))?.title).toBe(contents.title);
});

it("doesn't open a dialog for a pointer the server accepted but never created", async () => {
  const { storage, files } = await setUp();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (container, body, options) => {
    if (options?.exactUrl?.endsWith(".txt")) return { url: options.exactUrl } as never;
    return create(container, body, options);
  });
  await expect(files.prepare(LIST, contents)).rejects.toThrow();
  expect((await files.folders()).size).toBe(0);
});

it("doesn't publish a link retired by another tab between selection and confirmation", async () => {
  const { storage, files } = await setUp();
  expect(() => binding(storage, "../outside")).toThrow();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (container, body, options) => {
    const made = await create(container, body, options);
    if (made.url.endsWith(".txt"))
      await storage.write(made.url, `!${body}`, { ifMatch: "*", contentType: "text/plain" });
    return made;
  });
  await expect(files.prepare(LIST, contents)).rejects.toBeInstanceOf(InactiveFolder);
  const selected = await binding(storage, await listDigest(LIST)).read();
  expect(selected?.retired).toBe(true);
  if (!selected) throw new Error("Expected private pointer");
  await storage.delete(descriptionOf(selected.folder));
  await expect(assertSelected(storage, selected.folder)).rejects.toThrow();
});
