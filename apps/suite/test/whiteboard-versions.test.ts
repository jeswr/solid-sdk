// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { emptyScene, rectangle, type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { placeAt, saidSince, startThread } from "../src/apps/whiteboard/lib/comments";
import { remarksOf } from "../src/apps/whiteboard/lib/remarks";
import { type Board, WhiteboardRepository } from "../src/apps/whiteboard/lib/repository";
import { BoardVersions, VERSION_EVERY } from "../src/apps/whiteboard/lib/versions";
import { BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import { commit, history, restored } from "../src/apps/whiteboard/state/history";

const ANA = "https://ana.example/profile#me";
const drawing = (...ids: string[]): Scene => ({
  ...emptyScene(),
  elements: ids.map((id, i) => rectangle(i * 20, 0, 10, 10, { id })),
});
const idsIn = (scene: Scene) => scene.elements.map((e) => e.id);
const MINUTE = 60_000;
let storage: ReturnType<typeof createMemoryStorage>;
let pod: WhiteboardRepository;
let board: Board;
beforeEach(async () => {
  storage = createMemoryStorage();
  const { url } = await storage.create(storage.root, null, {
    name: "whiteboards",
    kind: "container",
  });
  pod = new WhiteboardRepository(storage, url);
  board = await pod.create("Plan", drawing("a"), "plan");
});
const list = () => pod.versions.list(board);
const files = async () => {
  const urls: string[] = [];
  for await (const { url } of storage.listAll(pod.versions.folderOf(board) as string))
    urls.push(url);
  return urls;
};

describe("earlier versions of a board", () => {
  const posted = async (text: string, when = "2026-12-27T09-42-23-003Z") => {
    const folder = pod.versions.folderOf(board) as string;
    return storage.create(folder, text, {
      name: `${when}-editor-${crypto.randomUUID()}.json`,
      contentType: "application/json",
    });
  };
  it("lists an editor's single drawing beside older pairs and removes only confirmed drawings", async () => {
    await pod.versions.keep(board, drawing("earlier"), { now: new Date(1e12) });
    const { url } = await posted(serializeScene(drawing("together")));
    const [editor, older] = await list();
    expect(editor).toMatchObject({
      url,
      snapshot: url,
      kind: "automatic",
      created: "2026-12-27T09:42:23.003Z",
    });
    expect(editor?.creator).toBeUndefined();
    expect(older?.created).toBe(new Date(1e12).toISOString());
    expect(idsIn(await pod.versions.load(editor as never))).toEqual(["together"]);
    const captured = await pod.versions.capture(board);
    expect(captured).toContain(JSON.stringify([url, (await storage.head(url)).etag]));
    await pod.remove(board);
    await expect(storage.head(url)).rejects.toMatchObject({ code: "not-found" });
  });
  it("leaves unrelated JSON and unrecognised dates out of history and deletion receipts", async () => {
    await pod.versions.keep(board, drawing("first"));
    const unrelated = await posted('{"private":"notes"}');
    const bad = await posted(serializeScene(drawing("later")), "2026-19-00T26-42-26-600Z");
    expect((await list()).map((v) => v.url)).not.toContain(bad.url);
    const captured = await pod.versions.capture(board);
    for (const { url } of [unrelated, bad])
      expect(captured.some((part) => part.includes(url))).toBe(false);
    await pod.remove(board);
    expect(await files()).toEqual(expect.arrayContaining([unrelated.url, bad.url]));
  });
  it("gives editor drawings their own allowance and retains named and older personal versions", async () => {
    await pod.versions.keep(board, drawing("old"), { now: new Date(1e12) });
    const valid = serializeScene(drawing("one"));
    const first = await posted(valid, "2026-01-01T00-00-00-000Z");
    const note = await posted('{"private":true}', "2026-01-01T00-00-00-001Z");
    for (let i = 0; i < 50; i++) await posted(valid);
    await pod.versions.keep(board, drawing("new"), { name: "Keep" });
    const kept = await list();
    expect(await files()).not.toContain(first.url);
    expect(await files()).toContain(note.url);
    expect(kept.some((v) => v.name === "Keep")).toBe(true);
    expect(kept.some((v) => v.created === new Date(1e12).toISOString())).toBe(true);
  });
  it("keeps the owner's first backup independently of the clock on an editor's device", async () => {
    await pod.versions.keep(board, drawing("early"), { now: new Date(1e12) });
    await posted(serializeScene(drawing("editor")), "2031-12-30T00-00-00-000Z");
    await new BoardVersions(storage).saved(board, drawing("local"), ANA, 1e12 + VERSION_EVERY);
    const versions = await list();
    expect(versions).toHaveLength(3);
    expect(idsIn(await pod.versions.load(versions[1] as never))).toEqual(["local"]);
    await new BoardVersions(storage).saved(
      board,
      drawing("later"),
      ANA,
      1e12 + VERSION_EVERY + MINUTE,
    );
    expect(await list()).toHaveLength(3);
  });
  it("starts a new interval when reopening with the clock set back", async () => {
    await pod.versions.keep(board, drawing("early"), { now: new Date(1e12 + MINUTE) });
    await new BoardVersions(storage).saved(board, drawing("local"), ANA, 1e12);
    expect(await list()).toHaveLength(2);
  });
  it("uses only a dated pair to decide when to keep a version", async () => {
    await pod.versions.keep(board, drawing("early"), { now: new Date(1e12) });
    const folder = pod.versions.folderOf(board) as string;
    for (const extension of ["ttl", "excalidraw"])
      await storage.create(folder, "", { name: `notes.${extension}`, contentType: "text/plain" });
    await new BoardVersions(storage).saved(board, drawing("local"), ANA, 1e12 + MINUTE);
    expect(await list()).toHaveLength(2);
  });
  it("are kept beside it, newest first, and never listed as boards", async () => {
    expect(await list()).toEqual([]);
    await pod.versions.keep(board, drawing("a"), { creator: ANA, now: new Date(1e12) });
    await pod.versions.keep(board, drawing("a", "b"), {
      creator: ANA,
      name: " Before lunch ",
      now: new Date(1e12 + MINUTE),
    });
    const [second, first] = await list();
    expect(second).toMatchObject({ name: "Before lunch", kind: "named", creator: ANA });
    expect(first).toMatchObject({ kind: "automatic", created: new Date(1e12).toISOString() });
    expect(first?.name).toBeUndefined();
    expect(idsIn(await pod.versions.load(second as never))).toEqual(["a", "b"]);
    expect((await pod.list()).map(({ title }) => title)).toEqual(["Plan"]);
  });
  it("counts only paired descriptions in the owner's allowance", async () => {
    const first = await pod.versions.keep(board, drawing("first"), { now: new Date(1e12) });
    const folder = new URL(".", first.url).href;
    for (let i = 0; i < 49; i++)
      await storage.create(folder, "", {
        name: `2026-01-01T00-00-01-000Z-note-${i}.ttl`,
        contentType: "text/turtle",
      });
    await pod.versions.keep(board, drawing("next"));
    expect(await files()).toEqual(expect.arrayContaining([first.url, first.snapshot]));
  });
  it("preserves a drawing if its description no longer has a usable validator", async () => {
    const first = await pod.versions.keep(board, drawing("first"), { now: new Date(1e12) });
    const head = storage.head.bind(storage);
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      const response = await head(url, options);
      return url === first.url ? { ...response, etag: 'W/"weak"' } : response;
    });
    for (let i = 1; i <= 50; i++)
      await pod.versions.keep(board, drawing("next"), { now: new Date(1e12 + i * MINUTE) });
    expect(await files()).toEqual(expect.arrayContaining([first.url, first.snapshot]));
  });
  it("hold the board as it was before each spell of drawing", async () => {
    const start = 1e12;
    await pod.versions.saved(board, emptyScene(), ANA, start);
    expect(await list()).toEqual([]);
    await pod.versions.saved(board, drawing("a"), ANA, start);
    await pod.versions.saved(board, drawing("a", "b"), ANA, start + MINUTE);
    await pod.versions.saved(board, drawing("a", "b", "c"), ANA, start + VERSION_EVERY);
    const kept = await Promise.all((await list()).map((v) => pod.versions.load(v)));
    expect(kept.map(idsIn)).toEqual([["a", "b", "c"], ["a"]]);
  });
  it("ask a pod that refuses only now and then, and never fail the save", async () => {
    const create = vi
      .spyOn(storage, "create")
      .mockRejectedValue(new StorageError("forbidden", { url: "x", method: "PUT" }));
    await pod.versions.saved(board, drawing("a"), ANA, 1e12);
    await pod.versions.saved(board, drawing("a"), ANA, 1e12 + MINUTE);
    expect(create).toHaveBeenCalledTimes(1);
    await expect(pod.versions.keep(board, drawing("a"))).rejects.toThrow();
  });
  it("make way for newer ones, apart from those somebody named", async () => {
    await pod.versions.keep(board, drawing("a"), { name: "First", now: new Date(1e12) });
    for (let i = 1; i <= 52; i++)
      await pod.versions.keep(board, drawing("a"), { now: new Date(1e12 + i * MINUTE) });
    const left = await list();
    expect(left).toHaveLength(51);
    expect(left.at(-1)?.name).toBe("First");
    expect(left.at(-2)?.created).toBe(new Date(1e12 + 3 * MINUTE).toISOString());
    // Their drawings go as well.
    expect(await files()).toHaveLength(102);
  });
  it("are kept even when the old ones can't be cleared away", async () => {
    await pod.versions.keep(board, drawing("a"));
    await storage.create(pod.versions.folderOf(board) as string, null, {
      name: "elsewhere.ttl",
      kind: "container",
    });
    const list = storage.listAll;
    const failing = vi.spyOn(storage, "listAll").mockImplementation(() => {
      throw new StorageError("network", { url: "x", method: "GET" });
    });
    await pod.versions.keep(board, drawing("b"));
    failing.mockImplementation(list);
    expect(await pod.versions.list(board)).toHaveLength(2);
  });
  it("skip what can't be read, or points anywhere but beside itself", async () => {
    await pod.versions.keep(board, drawing("a"), { now: new Date(1e12) });
    await pod.versions.keep(board, drawing("b"), { now: new Date(2e12) });
    const [newest, oldest] = await list();
    const text = async (url: string) => new Response((await storage.read(url)).body).text();
    const folder = pod.versions.folderOf(board) as string;
    const strange = (await text(newest?.url as string)).replaceAll(
      newest?.snapshot as string,
      board.blob,
    );
    for (const [name, body] of [
      ["strange.ttl", strange],
      ["broken.ttl", "not turtle"],
    ] as const)
      await storage.create(folder, body, { name, contentType: "text/turtle" });
    const lost = oldest?.snapshot as string;
    await storage.delete(lost, { ifMatch: (await storage.head(lost)).etag as string });
    expect((await list()).map(({ url }) => url)).toEqual([newest?.url]);
  });
  it("say when they can't be listed", async () => {
    vi.spyOn(storage, "listAll").mockImplementation(() => {
      throw new StorageError("network", { url: "x", method: "GET" });
    });
    await expect(list()).rejects.toThrow();
  });
  it("go with the board when it is deleted", async () => {
    await pod.versions.keep(board, drawing("a"));
    const kept = await files();
    await pod.remove(board);
    for (const url of kept) await expect(storage.head(url)).rejects.toThrow();
  });
  it("leave other files in place and remove only the recorded empty folder", async () => {
    const versions = pod.versions.folderOf(board) as string;
    const comments = remarksOf(board.id);
    for (const folder of [versions, comments])
      await storage.create(pod.container, null, { exactUrl: folder, kind: "container" });
    const file = await storage.create(versions, "my words", {
      name: "notes.txt",
      contentType: "text/plain",
    });
    await pod.remove(board);
    expect(await (await storage.read(file.url)).text()).toBe("my words");
    await expect(storage.head(comments)).rejects.toMatchObject({ code: "not-found" });
  });
  it("aren't used up by opening the board again and again", async () => {
    const start = 1e12;
    await pod.versions.saved(board, drawing("a"), ANA, start);
    const again = () => new BoardVersions(storage);
    await again().saved(board, drawing("b"), ANA, start + MINUTE);
    expect(await list()).toHaveLength(1);
    await again().saved(board, drawing("c"), ANA, start + VERSION_EVERY);
    expect(await list()).toHaveLength(2);
    // A file with a strange name says nothing about when.
    await storage.create(pod.versions.folderOf(board) as string, "x", {
      name: "zebra.txt",
      contentType: "text/plain",
    });
    await again().saved(board, drawing("d"), ANA, start + VERSION_EVERY + MINUTE);
    expect(await list()).toHaveLength(3);
    // One that can't be looked at still keeps a version.
    vi.spyOn(storage, "listAll").mockImplementationOnce(() => {
      throw new StorageError("network", { url: "x", method: "GET" });
    });
    await again().saved(board, drawing("e"), ANA, start + 2 * VERSION_EVERY + MINUTE);
    expect(await list()).toHaveLength(4);
  });
  it("leave other drawings and descriptions alone when pruning earlier versions", async () => {
    const { url } = await pod.versions.keep(board, drawing("a"));
    const folder = new URL(".", url).href;
    const other = await storage.create(folder, "untouched", {
      name: "other.excalidraw",
      contentType: "application/json",
    });
    await pod.versions.keep(board, drawing("b"));
    expect(await files()).toContain(other.url);
  });
  it("keep the comments folder and its other files when one file cannot be verified", async () => {
    const folder = remarksOf(board.descriptor);
    await storage.create(pod.container, null, { exactUrl: folder, kind: "container" });
    const note = await storage.create(folder, "{}", {
      name: "one.json",
      contentType: "application/json",
    });
    const parts = await pod.versions.capture(board);
    expect(parts).toEqual([JSON.stringify([folder, (await storage.head(folder)).etag])]);
    const remove = vi.spyOn(storage, "delete");
    await pod.remove(board);
    expect(remove.mock.calls.map(([url]) => url)).not.toContain(folder);
    expect(await (await storage.read(note.url)).text()).toBe("{}");
  });
  it("leave no drawing behind without its description", async () => {
    const lost = await pod.versions.keep(board, drawing("a"), { now: new Date(1e12) });
    await storage.delete(lost.url, { ifMatch: (await storage.head(lost.url)).etag as string });
    const fresh = await pod.versions.keep(board, drawing("a"));
    await storage.delete(fresh.url, { ifMatch: (await storage.head(fresh.url)).etag as string });
    await pod.versions.keep(board, drawing("b"));
    const left = await files();
    expect(left).not.toContain(lost.snapshot);
    // One that another tab may be keeping just now stays.
    expect(left).toContain(fresh.snapshot);
  });
  it("remove only the recorded comments, even when another arrives during a retry", async () => {
    await pod.versions.keep(board, drawing("a"));
    const folder = remarksOf(board.descriptor);
    await storage.create(pod.container, null, { exactUrl: folder, kind: "container" });
    const first = startThread(board.scene, placeAt(board.scene, [0, 0]), ANA, "Question");
    await storage.create(folder, JSON.stringify(saidSince(board.scene, first)[0]), {
      name: "one.json",
      contentType: "application/json",
    });
    const order: string[] = [];
    const closing = vi.fn(async (descriptor: string) => {
      await expect(storage.head(descriptor)).rejects.toThrow();
      await storage.head(folder);
      // One more arrives just before the folder is closed.
      order.push("closed");
    });
    pod.closeRemarks = closing;
    const remove = storage.delete.bind(storage);
    let late = true;
    let refused = 0;
    vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      if (url.endsWith("one.json") && !refused++)
        throw new StorageError("network", { url, method: "DELETE" });
      if (url === folder && late) {
        late = false;
        await storage.create(folder, "{}", { name: "two.json", contentType: "application/json" });
        throw new StorageError("conflict", { url, method: "DELETE" });
      }
      return remove(url, options);
    });
    await pod.remove(board);
    expect(closing).toHaveBeenCalledWith(board.descriptor);
    expect(order).toEqual(["closed"]);
    await expect(storage.head(`${folder}one.json`)).rejects.toThrow();
    expect(await (await storage.read(`${folder}two.json`)).text()).toBe("{}");
    await expect(storage.head(folder)).resolves.toBeDefined();
  });
  it("don't bring a deleted board back when its folders can't be cleared away", async () => {
    await pod.versions.keep(board, drawing("a"));
    const listing = vi.spyOn(storage, "listAll").mockImplementation(() => {
      throw new StorageError("network", { url: "x", method: "GET" });
    });
    await pod.remove(board);
    listing.mockRestore();
    await expect(storage.head(board.descriptor)).rejects.toThrow();
    expect((await files()).length).toBeGreaterThan(0);
  });
  it("aren't offered where the storage names files itself", async () => {
    const versions = new BoardVersions(createMemoryStorage({ protocol: "lws" }));
    expect(versions.folderOf(board)).toBeNull();
    expect(await versions.list(board)).toEqual([]);
    await versions.saved(board, drawing("a"), ANA);
    await versions.remove(board);
    await expect(versions.keep(board, drawing("a"))).rejects.toThrow("can't keep");
  });
  it("are told by the writer what each save replaces, when that is known", async () => {
    const save = vi.fn(async (from: Board, scene: Scene) => ({ ...from, scene }));
    const access = { save, read: async () => board };
    const known = new BoardAutosave(access, board, () => {}, 0, undefined, true);
    known.update(drawing("a", "b"));
    await known.flush();
    known.update(drawing("a", "b", "c"));
    await known.flush();
    const before = save.mock.calls.map((call) => (call as unknown[])[3] as Scene);
    expect(before.map(idsIn)).toEqual([["a"], ["a", "b"]]);
    // A drawing found in this browser may not be what the pod had.
    const draft = new BoardAutosave(access, board, () => {}, 0);
    draft.update(drawing("z"));
    await draft.flush();
    expect((save.mock.lastCall as unknown[] | undefined)?.[3]).toBeUndefined();
  });
  it("are restored as a change that others get and Undo takes back", () => {
    const now = drawing("a", "b");
    const state = history(now);
    const next = commit(state, restored(now, drawing("a")));
    expect(idsIn(next.present)).toEqual(["a"]);
    expect(next.present.elements[0]?.version).toBeGreaterThan(now.elements[0]?.version as number);
    expect(next.past).toEqual([now]);
  });
});
