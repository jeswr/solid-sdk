// AUTHORED-BY Claude Opus 5.6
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
import { contentsOf, entryOf, publicCover } from "../../src/apps/media/lib/shared/contents";
import { sharedFiles, UnfinishedEndingError } from "../../src/apps/media/lib/shared/files";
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
  const files = sharedFiles(storage, requirePrivate, (url) =>
    storage.delete(url).catch((error) => {
      if (error.code !== "not-found") throw error;
    }),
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
