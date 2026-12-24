// AUTHORED-BY Claude Opus 5.6
import { emptyScene, rectangle, type Scene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
