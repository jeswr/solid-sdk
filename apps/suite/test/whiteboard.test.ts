// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
import {
  addElement,
  DEFAULT_STYLE,
  emptyScene,
  rectangle,
  type Scene,
  type SceneElement,
  serializeScene,
  text,
} from "@jeswr/excalidraw-scene";
import type { TypeIndex } from "@jeswr/pod-type-index";
import { DRAW_SCENE_IRI, serializeScene as descriptor } from "@jeswr/solid-drawing";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleScenes, seedSamples } from "../src/apps/whiteboard/demo/sample";
import { BoardDrafts, type DraftStorage } from "../src/apps/whiteboard/lib/drafts";
import { downloadBoard, pngSize, scenePng } from "../src/apps/whiteboard/lib/export";
import {
  type Board,
  isConflict,
  openWhiteboards,
  prepareWhiteboards,
  WhiteboardRepository,
} from "../src/apps/whiteboard/lib/repository";
import { canvasPoint, dragBox, INITIAL_VIEW, zoomAt } from "../src/apps/whiteboard/lib/viewport";
import { BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import {
  applyStyle,
  commit,
  editText,
  type History,
  history,
  redo,
  undo,
} from "../src/apps/whiteboard/state/history";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const saveNatively = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/native/save-file", () => ({ saveNatively }));
const typeIndexFactory = vi.hoisted(() => ({ failure: undefined as unknown }));
vi.mock("@jeswr/pod-type-index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@jeswr/pod-type-index")>();
  return {
    ...actual,
    createTypeIndex: (...args: Parameters<typeof actual.createTypeIndex>) => {
      if (typeIndexFactory.failure) throw typeIndexFactory.failure;
      return actual.createTypeIndex(...args);
    },
  };
});
const root = "https://fictional.example/pod/";
const scene = () => addElement(emptyScene(), rectangle(10, 20, 100, 80, { id: "one" }));
const index = () =>
  ({ find: vi.fn(async () => []), register: vi.fn(async () => undefined) }) as unknown as TypeIndex;
async function fixture(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ protocol, root });
  const repository = await prepareWhiteboards(storage, index());
  return { storage, repository };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const readDrafts = (storage: DraftStorage, owner: string, root: string) =>
  new BoardDrafts(storage, owner, root).read();
const writeDrafts = (storage: DraftStorage, owner: string, root: string, [board]: [Board]) =>
  new BoardDrafts(storage, owner, root).write(board);

describe("whiteboard pod orchestration", () => {
  it.each([
    "solid",
    "lws",
  ] as const)("creates, lists, updates, renames, copies and deletes on %s", async (protocol) => {
    const { repository, storage } = await fixture(protocol);
    expect(await repository.list()).toEqual([]);
    const board = await repository.create("  Workshop  ", scene());
    expect(board.title).toBe("Workshop");
    expect((await repository.read(board.descriptor)).scene).toEqual(board.scene);
    expect((await repository.list()).map((b) => b.title)).toEqual(["Workshop"]);
    const renamed = await repository.rename(board, " New name ");
    expect(renamed.title).toBe("New name");
    expect(renamed.metadata.created).toBe(board.metadata.created);
    const saved = await repository.save(
      renamed,
      addElement(scene(), text(100, 100, "Hello")),
      true,
    );
    expect((await repository.read(saved.descriptor)).scene.elements).toHaveLength(2);
    expect(await (await storage.read(saved.blob)).text()).toBe(serializeScene(saved.scene));
    const copied = await repository.create("Copy", saved.scene);
    expect(copied.blob).not.toBe(saved.blob);
    expect((await repository.list()).map((b) => b.title)).toEqual(["Copy", "New name"]);
    await repository.remove(copied);
    await repository.remove(saved);
    expect(await repository.list()).toEqual([]);
  });
  it("registers draw:Scene and reuses its container", async () => {
    const { storage } = await fixture();
    const types = index();
    const repo = await prepareWhiteboards(storage, types);
    expect(types.register).toHaveBeenCalledWith(
      DRAW_SCENE_IRI,
      { container: root + "whiteboards/" },
      { index: "private" },
    );
    expect(repo.container).toBe(root + "whiteboards/");
  });
  it.each([
    "solid",
    "lws",
  ] as const)("keeps boards readable and writable when Type Index registration fails on %s", async (protocol) => {
    const storage = createMemoryStorage({ protocol, root });
    const types = index();
    vi.mocked(types.register)
      .mockRejectedValueOnce(new StorageError("forbidden", { method: "PUT", url: root }))
      .mockRejectedValueOnce(new Error("secret detail"));
    const repo = await prepareWhiteboards(storage, types);
    expect(repo.registration).toEqual({ state: "failed", reason: "forbidden" });
    const board = await repo.create("Still works", scene());
    expect((await repo.list()).map((b) => b.title)).toEqual(["Still works"]);
    await repo.save(board, emptyScene());
    // Only the private index is ever targeted, and only the error code is kept.
    expect(types.register).toHaveBeenCalledWith(
      DRAW_SCENE_IRI,
      { container: repo.container },
      { index: "private" },
    );
    const other = await prepareWhiteboards(storage, types);
    expect(other.registration).toEqual({ state: "failed", reason: "unknown" });
    expect(JSON.stringify(other.registration)).not.toContain("secret");
    expect((await prepareWhiteboards(storage, types)).registration).toEqual({
      state: "registered",
    });
  });
  it.each([
    "network",
    "server",
    "rate-limited",
    "unauthenticated",
  ] as const)("surfaces a transient index failure (%s) and never creates or registers a folder", async (code) => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const flaky = index();
    vi.mocked(flaky.find).mockRejectedValue(new StorageError(code, { method: "GET", url: root }));
    const create = vi.spyOn(storage, "create");
    await expect(prepareWhiteboards(storage, flaky)).rejects.toMatchObject({ code });
    await expect(prepareWhiteboards(storage, flaky)).rejects.toBeInstanceOf(StorageError);
    await expect(
      prepareWhiteboards(
        storage,
        (() => {
          const odd = index();
          vi.mocked(odd.find).mockRejectedValue(new TypeError("unknown"));
          return odd;
        })(),
      ),
    ).rejects.toBeInstanceOf(TypeError);
    vi.mocked(flaky.find).mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    await expect(prepareWhiteboards(storage, flaky)).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(create).not.toHaveBeenCalled();
    expect(flaky.register).not.toHaveBeenCalled();
  });
  it.each([
    "forbidden",
    "not-rdf",
    "invalid-response",
  ] as const)("does not register after a degraded lookup (%s) but reports it; a later clean lookup registers", async (code) => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const degraded = index();
    vi.mocked(degraded.find).mockRejectedValue(
      new StorageError(code, { method: "GET", url: root }),
    );
    const repo = await prepareWhiteboards(storage, degraded);
    expect(repo.container).toBe(`${root}whiteboards/`);
    // Int3 delta-4 R1: boards saved now are unregistered, so the app is told (it warns on `failed`).
    expect(repo.registration).toEqual({ state: "failed", reason: code });
    expect(degraded.register).not.toHaveBeenCalled();
    const clean = index();
    vi.mocked(clean.find).mockResolvedValue([]);
    expect((await prepareWhiteboards(storage, clean)).registration).toEqual({
      state: "registered",
    });
    expect(clean.register).toHaveBeenCalledOnce();
  });
  // AUTHORED-BY Claude Opus 5.5 (test below)
  it("uses the privately registered folder when only another index is unreadable (sst-6n0m)", async () => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const registered = (await storage.create(root, null, { kind: "container", name: "boards" }))
      .url;
    const partial = index();
    vi.mocked(partial.find).mockImplementation((async (
      _iri: string,
      options?: { sources?: string[] },
    ) => {
      if (!options?.sources) throw new StorageError("forbidden", { method: "GET", url: root });
      return [registered];
    }) as never);
    const repo = await prepareWhiteboards(storage, partial);
    expect(repo.container).toBe(registered);
    expect(repo.registration).toEqual({ state: "registered" });
  });
  it.each([
    "not-found",
    "scope",
  ] as const)("still registers the folder after a %s lookup", async (code) => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const absent = index();
    vi.mocked(absent.find).mockRejectedValue(new StorageError(code, { method: "GET", url: root }));
    expect((await prepareWhiteboards(storage, absent)).registration).toEqual({
      state: "registered",
    });
  });
  it.each([
    "not-found",
    "scope",
    "unsupported",
    "invalid-response",
    "not-rdf",
  ] as const)("treats a definitive index failure (%s) as no usable index", async (code) => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const unusable = index();
    vi.mocked(unusable.find).mockRejectedValue(
      new StorageError(code, { method: "GET", url: root }),
    );
    const repo = await prepareWhiteboards(storage, unusable);
    expect(repo.container).toBe(`${root}whiteboards/`);
  });
  it.each([
    "solid",
    "lws",
  ] as const)("treats a failed index lookup as no usable index, and a second session reuses the boards on %s", async (protocol) => {
    const storage = createMemoryStorage({ protocol, root });
    const broken = index();
    vi.mocked(broken.find).mockRejectedValue(
      new StorageError("forbidden", { method: "GET", url: root }),
    );
    vi.mocked(broken.register).mockRejectedValue(
      new StorageError("forbidden", { method: "PUT", url: root }),
    );
    const first = await prepareWhiteboards(storage, broken);
    // A degraded lookup never attempts to register, and reports the folder as unregistered.
    expect(first.registration).toEqual({ state: "failed", reason: "forbidden" });
    expect(broken.register).not.toHaveBeenCalled();
    const board = await first.create("Kept", scene());
    // Nothing is registered, so the next session finds the folder by its conventional name.
    const second = await prepareWhiteboards(storage, broken);
    expect(second.container).toBe(first.container);
    expect((await second.list()).map((b) => b.title)).toEqual(["Kept"]);
    expect((await second.create("Also", scene())).blob).not.toBe(board.blob);
    expect((await second.list()).map((b) => b.title)).toEqual(["Also", "Kept"]);
  });
  it.each([
    "solid",
    "lws",
  ] as const)("opens without a Type Index when there is none to use on %s", async (protocol) => {
    const storage = createMemoryStorage({ protocol, root });
    const repo = await prepareWhiteboards(storage, undefined);
    expect(repo.registration).toEqual({ state: "unavailable" });
    expect(repo.container).toBe(`${root}whiteboards/`);
    await repo.create("No index", scene());
    expect((await repo.list()).map((b) => b.title)).toEqual(["No index"]);
  });
  it("opens a session whose WebID is outside the storage, and surfaces other index errors", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const session = {
      mode: "solid" as const,
      storageUrl: DEMO_ROOT,
      webId: "https://id.example/card#me",
      displayName: "Fictional",
      fetch: pod.fetch,
      publicFetch: pod.fetch,
      subscribe: pod.subscribe,
    };
    const repo = await openWhiteboards(session);
    expect(repo.registration).toEqual({ state: "unavailable" });
    expect((await repo.create("Outside", scene())).title).toBe("Outside");
    const short = await openWhiteboards({ ...session, storageUrl: DEMO_ROOT.slice(0, -1) });
    expect(short.toTrash).toBeUndefined();
    typeIndexFactory.failure = new StorageError("forbidden", { method: "GET", url: DEMO_ROOT });
    await expect(openWhiteboards(session)).rejects.toBeInstanceOf(StorageError);
    typeIndexFactory.failure = new TypeError("broken");
    await expect(openWhiteboards(session)).rejects.toThrow("broken");
    typeIndexFactory.failure = undefined;
  });
  it("sends only a single strong version when changing a saved drawing or its title", async () => {
    const { repository, storage } = await fixture();
    const board = await repository.create("Initial", scene());
    const write = vi.spyOn(storage, "write");
    for (const etag of ["*", '"first", "second"', "unquoted"]) {
      await expect(repository.save({ ...board, etag }, emptyScene())).rejects.toThrow();
      await expect(
        repository.rename({ ...board, descriptorEtag: etag }, "Updated"),
      ).rejects.toThrow();
    }
    expect(write).not.toHaveBeenCalled();
  });
  it("requires ETags and rejects overwrites on 412", async () => {
    const { repository } = await fixture();
    const board = await repository.create("A", scene());
    const next = await repository.save(board, emptyScene());
    await expect(repository.save(board, scene())).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(isConflict(await repository.save(board, scene()).catch((e) => e))).toBe(true);
    expect(isConflict(new Error())).toBe(false);
    await expect(repository.save({ ...next, etag: null }, scene())).resolves.toBeDefined();
    await expect(
      repository.rename({ ...board, descriptorEtag: 'W/"weak"' }, "x"),
    ).rejects.toThrow();
    await expect(repository.rename(board, "  ")).rejects.toThrow("name");
  });
  it("refuses descriptors outside the pod, invalid descriptors and malformed canvas JSON", async () => {
    const { repository, storage } = await fixture();
    const invalid = await storage.create(repository.container, "", {
      name: "invalid.ttl",
      contentType: "text/turtle",
    });
    await expect(repository.read(invalid.url)).rejects.toThrow("invalid drawing");
    const outside = await storage.create(
      repository.container,
      await descriptor(root + "whiteboards/outside.ttl", {
        sceneDocument: "https://elsewhere.example/canvas",
      }),
      { name: "outside.ttl", contentType: "text/turtle" },
    );
    await expect(repository.read(outside.url)).rejects.toThrow("outside");
    const board = await repository.create("x");
    await storage.write(board.blob, "{}", {
      contentType: "application/json",
      ifMatch: board.etag as string,
    });
    await expect(repository.read(board.descriptor)).rejects.toThrow("Invalid Excalidraw");
  });
  it("uses observed read validators and does not adopt a follow-up HEAD ETag", async () => {
    const { repository, storage } = await fixture();
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementation(async (...args) => ({
      ...(await create(...args)),
      etagSource: "follow-up",
    }));
    const b = await repository.create("");
    expect(b.title).toBe("Untitled board");
    expect(b.etag).toBeTruthy();
  });
  it("does not hide access failures as an empty collection", async () => {
    const { repository, storage } = await fixture();
    vi.spyOn(storage, "head").mockRejectedValue(new Error("access denied"));
    await expect(prepareWhiteboards(storage, index())).rejects.toThrow("access denied");
    vi.spyOn(storage, "listAll").mockImplementation(() => {
      throw new Error("access denied");
    });
    await expect(repository.list()).rejects.toThrow("access denied");
  });
  it("handles container creation races, rejects other failures and caps the board count", async () => {
    const { storage, repository } = await fixture();
    const original = storage.head.bind(storage);
    let first = true;
    vi.spyOn(storage, "head").mockImplementation((...args) => {
      if (first) {
        first = false;
        return Promise.reject(new StorageError("not-found", { url: args[0], method: "HEAD" }));
      }
      return original(...args);
    });
    await expect(prepareWhiteboards(storage, index())).resolves.toBeDefined();
    vi.spyOn(storage, "head").mockRejectedValue(
      new StorageError("not-found", { url: root, method: "HEAD" }),
    );
    vi.spyOn(storage, "create").mockRejectedValue(new Error("write failed"));
    await expect(prepareWhiteboards(storage, index())).rejects.toThrow("write failed");
    const b = {
      url: root + "whiteboards/a.ttl",
      kind: "resource" as const,
      types: [],
      contentType: null,
      size: null,
      modified: null,
    };
    vi.spyOn(storage, "listAll").mockImplementation(async function* () {
      yield { ...b, kind: "container" };
      yield { ...b, url: root + "whiteboards/blob.excalidraw" };
      for (let i = 0; i < 101; i++) yield b;
    });
    vi.spyOn(repository, "read").mockResolvedValue({ title: "Board" } as Board);
    expect(await repository.list()).toHaveLength(100);
    expect(repository.truncated).toBe(true);
  });
  it("loads the next hundred drawings on request and resumes an interrupted listing", async () => {
    const { storage, repository } = await fixture();
    const seen: string[] = [];
    let stopped = false;
    const list = vi.spyOn(storage, "listAll").mockImplementation(async function* () {
      for (let i = 0; i < 203; i++) {
        const url = `${root}whiteboards/${i}.ttl`;
        if (i === 120 && !stopped) {
          stopped = true;
          throw new Error("offline");
        }
        seen.push(url);
        yield {
          url,
          kind: "resource" as const,
          types: [],
          contentType: null,
          size: null,
          modified: null,
        };
      }
    });
    const read = vi.spyOn(repository, "read").mockImplementation(async (url) => {
      if (url.endsWith("/140.ttl")) throw new Error("unreadable");
      return { id: url, title: url } as Board;
    });
    expect(await repository.more()).toEqual([]);
    const first = await repository.list();
    expect(seen).toHaveLength(101);
    expect(read).toHaveBeenCalledTimes(100);
    await expect(repository.more()).rejects.toThrow("offline");
    expect(repository.truncated).toBe(true);
    const [second, same] = await Promise.all([repository.more(), repository.more()]);
    expect(same).toEqual(second);
    expect(second).toHaveLength(99);
    expect(read).toHaveBeenCalledTimes(200);
    expect(repository.unreadable).toEqual([`${root}whiteboards/140.ttl`]);
    const last = await repository.more();
    expect(last).toHaveLength(3);
    expect(new Set([...first, ...second, ...last].map((board) => board.id)).size).toBe(202);
    expect(list).toHaveBeenCalledTimes(2);
    expect(repository.truncated).toBe(false);
    expect(await repository.more()).toEqual([]);
    expect(await repository.list()).toEqual(first);
    expect(repository.unreadable).toEqual([]);
  });
  it("keeps a newer listing's status when an older read is still under way", async () => {
    const { repository } = await fixture();
    const b = await repository.create("Notes", scene(), "notes");
    const old = Promise.withResolvers<Board>();
    const read = vi.spyOn(repository, "read").mockReturnValueOnce(old.promise);
    const pending = repository.list();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect((await repository.list()).map((item) => item.id)).toEqual([b.id]);
    old.reject(new Error("offline"));
    expect(await pending).toEqual([]);
    expect(repository.unreadable).toEqual([]);
  });
  it("saves to an active board only after the pod can confirm its address", async () => {
    const { repository, storage } = await fixture();
    const b = await repository.create("Notes", scene(), "notes");
    repository.toTrash = vi.fn();
    vi.spyOn(storage, "head").mockRejectedValueOnce(new Error("offline"));
    await expect(repository.save(b, emptyScene())).rejects.toThrow("offline");
    expect((await repository.read(b.id)).etag).toBe(b.etag);
  });
  it("opens the real SDK client on the demo pod", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const repo = await openWhiteboards({
      mode: "demo",
      storageUrl: DEMO_ROOT,
      webId: DEMO_WEBID,
      displayName: "Fictional",
      fetch: pod.fetch,
      subscribe: pod.subscribe,
      reset: async () => {},
    });
    expect(repo.container).toBe(`${DEMO_ROOT}whiteboards/`);
  });
  it("seeds fictional sample scenes once and never replaces existing boards", async () => {
    const { repository } = await fixture();
    const a = seedSamples(repository);
    expect(seedSamples(repository)).toBe(a);
    await a;
    expect(await repository.list()).toHaveLength(2);
    expect(sampleScenes()[0]?.scene.type).toBe("excalidraw");
    const repo = new WhiteboardRepository(repository.storage, repository.container);
    await seedSamples(repo);
    expect(await repository.list()).toHaveLength(2);
  });
});
describe("single-flight autosave", () => {
  it("debounces and serialises the newest snapshot without losing a newer edit", async () => {
    vi.useFakeTimers();
    const { repository } = await fixture();
    const b = await repository.create("A", scene());
    const changed = vi.fn();
    const writer = new BoardAutosave(repository, b, changed, 50);
    const save = vi.spyOn(repository, "save");
    writer.update(emptyScene());
    writer.update(scene());
    await vi.advanceTimersByTimeAsync(50);
    expect(save).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls.at(-1)?.[0]).toBe("saved");
    writer.dispose();
  });
  it("keeps edits arriving while a save is in flight", async () => {
    const { repository } = await fixture();
    const b = await repository.create("A", scene());
    let release: () => void = () => {};
    const original = repository.save.bind(repository);
    const saves = vi.spyOn(repository, "save").mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return original(...args);
    });
    const writer = new BoardAutosave(repository, b, vi.fn(), 60000);
    writer.update(emptyScene());
    const f = writer.flush();
    const latest = scene();
    writer.update(latest);
    const concurrent = writer.flush();
    release();
    await Promise.all([f, concurrent]);
    expect(saves).toHaveBeenCalledTimes(2);
    expect((await repository.read(b.descriptor)).scene).toEqual(latest);
    writer.dispose();
  });
  it.each([
    false,
    true,
  ])("retains failures and permits explicit retries (conflict=%s)", async (conflict) => {
    const { repository } = await fixture();
    const b = await repository.create("A", scene());
    const changed = vi.fn();
    const save = vi
      .spyOn(repository, "save")
      .mockRejectedValueOnce(
        conflict
          ? new StorageError("precondition-failed", { url: b.blob, method: "PUT" })
          : new Error("offline"),
      );
    const writer = new BoardAutosave(repository, b, changed, 60000);
    writer.update(emptyScene());
    await writer.flush();
    expect(changed.mock.calls.at(-1)?.[0]).toBe(conflict ? "conflict" : "error");
    // Leaving the page tries again, but never over another version.
    if (conflict) await writer.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await (conflict ? writer.retry() : writer.flush());
    expect(changed.mock.calls.at(-1)?.[0]).toBe("saved");
    writer.dispose();
  });
});
describe("history, viewport, drafts and export", () => {
  it("undoes and redoes with monotonic revisions and deleted tombstones", () => {
    const h = history(emptyScene());
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
    expect(commit(h, emptyScene())).toBe(h);
    const added = commit(h, scene());
    const undone = undo(added);
    expect(undone.present.elements[0]?.isDeleted).toBe(true);
    const redone = redo(undone);
    expect(redone.present.elements[0]?.isDeleted).toBe(false);
    expect(redone.present.elements[0]?.version).toBeGreaterThan(
      undone.present.elements[0]?.version ?? 0,
    );
    expect(applyStyle(redone.present, ["one"], { opacity: 50 }).elements[0]?.opacity).toBe(50);
    let many = h;
    for (let i = 0; i < 55; i++) many = commit(many, { ...emptyScene(), count: i });
    expect(many.past.length).toBe(50);
  });
  it("zooms around a fixed point, clamps extremes and normalises drag boxes", () => {
    expect(canvasPoint(INITIAL_VIEW, 100, 100)).toEqual([20, 20]);
    const zoomed = zoomAt(INITIAL_VIEW, 2, [100, 100]);
    expect(canvasPoint(zoomed, 100, 100)).toEqual([20, 20]);
    expect(zoomAt(zoomed, 100, [0, 0]).zoom).toBe(8);
    expect(zoomAt(zoomed, 0.0001, [0, 0]).zoom).toBe(0.1);
    expect(dragBox([10, 20], [0, 0])).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });
  it("round trips only validated account-scoped whiteboard drafts", async () => {
    const map = new Map<string, string>();
    const storage = {
      get length() {
        return map.size;
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    const { repository } = await fixture();
    const b = await repository.create("2026-01-01", scene());
    expect(writeDrafts(storage, "me", root, [b])).toBe(true);
    expect(readDrafts(storage, "me", root)).toEqual([b]);
    expect(readDrafts(storage, "other", root)).toEqual([]);
    const k = [...map.keys()].find((k) => k.startsWith("whiteboard.drafts.v1:")) as string;
    const raw = JSON.parse(map.get(k) as string);
    delete raw.revision;
    map.set(k, JSON.stringify(raw));
    const legacy = new BoardDrafts(storage, "me", root);
    expect(legacy.read()).toEqual([b]);
    expect(legacy.revision(b.id)).toBeNull();
    const { getItem, setItem, removeItem } = storage;
    expect(new BoardDrafts({ getItem, setItem, removeItem }, "me", root).replies()).toEqual([]);
    raw.owner = "other";
    map.set(k, JSON.stringify(raw));
    expect(readDrafts(storage, "me", root)).toEqual([]);
    map.set(k, "broken");
    expect(readDrafts(storage, "me", root)).toEqual([]);
    const mine = new BoardDrafts(storage, "me", root);
    mine.write(b);
    mine.remove(b.id);
    expect([...map.keys()].filter((k) => k.startsWith("whiteboard.drafts.v1:"))).toHaveLength(0);
    expect(
      writeDrafts(
        {
          ...storage,
          setItem: () => {
            throw new Error("quota");
          },
        },
        "me",
        root,
        [b],
      ),
    ).toBe(false);
  });
  it("rejects malformed draft records and overlarge cache entries", () => {
    const storage = {
      length: 1,
      key: () => `whiteboard.drafts.v1:me:${encodeURIComponent(root)}:x`,
      getItem: () => JSON.stringify({ owner: "me", root, boards: [{}] }),
      setItem: () => {},
      removeItem: () => {},
    };
    expect(readDrafts(storage, "me", root)).toEqual([]);
    expect(
      readDrafts({ ...storage, getItem: () => "x".repeat(17 * 1024 * 1024) }, "me", root),
    ).toEqual([]);
  });
  it("caps PNG raster sizes", () => {
    expect(pngSize(emptyScene())).toEqual({ width: 98, height: 98 });
    expect(pngSize(addElement(emptyScene(), rectangle(0, 0, 1000000, 1000000))).width).toBe(4096);
  });
  it("exports SVG-derived PNGs and always revokes temporary URLs", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const drawImage = vi.fn();
    vi.stubGlobal(
      "Image",
      class {
        onload = () => {};
        set src(_s: string) {
          this.onload();
        }
      },
    );
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ drawImage }),
        toBlob: (cb: (b: Blob) => void) => cb(new Blob(["png"])),
      }),
    });
    expect(await scenePng(scene())).toBeInstanceOf(Blob);
    expect(drawImage).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalled();
  });
  it("surfaces PNG rendering, context and encoding failures", async () => {
    vi.stubGlobal(
      "Image",
      class {
        onerror = () => {};
        set src(_s: string) {
          this.onerror();
        }
      },
    );
    await expect(scenePng(scene())).rejects.toThrow("render");
    vi.stubGlobal(
      "Image",
      class {
        onload = () => {};
        set src(_s: string) {
          this.onload();
        }
      },
    );
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    await expect(scenePng(scene())).rejects.toThrow("unavailable");
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ drawImage: () => {} }),
        toBlob: (cb: (b: null) => void) => cb(null),
      }),
    });
    await expect(scenePng(scene())).rejects.toThrow("export");
  });
  it("downloads safe filenames and revokes the URL", async () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const a = { href: "", download: "", click };
    vi.stubGlobal("document", { createElement: () => a });
    await downloadBoard(new Blob(["svg"]), "A/<board>", "svg");
    expect(a.download).toBe("A__board_.svg");
    expect(click).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
  });
});

it("reuses registered containers, retains unreadable boards and provides offline access failures", async () => {
  const { disconnectedBoards } = await import("../src/apps/whiteboard/lib/repository");
  const { storage, repository } = await fixture();
  const types = index();
  vi.mocked(types.find).mockResolvedValue(["https://elsewhere.example/", repository.container]);
  expect((await prepareWhiteboards(storage, types)).container).toBe(repository.container);
  await storage.create(repository.container, "", {
    name: "interrupted.ttl",
    contentType: "text/turtle",
  });
  await repository.create("Readable", scene());
  expect(await repository.list()).toHaveLength(1);
  expect(repository.unreadable).toHaveLength(1);
  await expect(disconnectedBoards.read("x")).rejects.toThrow("Reconnect");
  await expect(disconnectedBoards.save({} as Board, emptyScene())).rejects.toThrow("Reconnect");
});

it("does not delete a canvas owned by another pod collection", async () => {
  const { repository, storage } = await fixture();
  const shared = await storage.create(root, serializeScene(scene()), {
    name: "shared.excalidraw",
    contentType: "application/json",
  });
  const descriptorUrl = `${repository.container}linked.ttl`;
  await storage.create(
    repository.container,
    await descriptor(descriptorUrl, { sceneDocument: shared.url }),
    { name: "linked.ttl", contentType: "text/turtle" },
  );
  const board = await repository.read(descriptorUrl);
  await repository.remove(board);
  expect(await (await storage.read(shared.url)).text()).toBe(serializeScene(board.scene));
});

it("coalesces demo seeding across Strict Mode repository instances", async () => {
  const { repository, storage } = await fixture();
  const other = new WhiteboardRepository(storage, repository.container);
  const key = {};
  const first = seedSamples(repository, key);
  expect(seedSamples(other, key)).toBe(first);
  await first;
  expect(await repository.list()).toHaveLength(2);
});

it("settles canvas and metadata writes without overwriting each other's fields", async () => {
  const { mergeBoardFields } = await import("../src/apps/whiteboard/state/board-fields");
  const { repository } = await fixture();
  const old = await repository.create("Old name", scene());
  const renamed = {
    ...old,
    title: "New name",
    descriptorEtag: '"new-name"',
    metadata: { ...old.metadata, title: "New name" },
  };
  const saved = { ...old, scene: emptyScene(), etag: '"new-canvas"' };
  expect(mergeBoardFields(renamed, saved, "canvas")).toMatchObject({
    title: "New name",
    descriptorEtag: '"new-name"',
    scene: saved.scene,
    etag: saved.etag,
  });
  expect(mergeBoardFields(saved, renamed, "metadata")).toMatchObject({
    title: "New name",
    scene: saved.scene,
    etag: saved.etag,
  });
  expect(mergeBoardFields(old, renamed, "all")).toBe(renamed);
});

// AUTHORED-BY Codex (GPT-6.1 Sol)
describe("review regressions", () => {
  it("isolates missing, denied, offline and out-of-pod boards from healthy entries", async () => {
    const { repository, storage } = await fixture();
    const good = await repository.create("Healthy");
    const missing = await repository.create("Missing blob");
    await storage.delete(missing.blob, { ifMatch: missing.etag as string });
    const denied = await repository.create("Denied");
    const offline = await repository.create("Offline");
    const outside = `${repository.container}outside.ttl`;
    await storage.create(
      repository.container,
      await descriptor(outside, { sceneDocument: "https://evil.example/scene" }),
      { name: "outside.ttl", contentType: "text/turtle" },
    );
    const read = storage.read.bind(storage);
    const reads = vi.spyOn(storage, "read").mockImplementation((url, options) => {
      if (url === denied.descriptor) throw new StorageError("forbidden", { url, method: "GET" });
      if (url === offline.blob) throw new Error("offline");
      return read(url, options);
    });
    expect((await repository.list()).map((b) => b.id)).toEqual([good.id]);
    expect(repository.unreadable.sort()).toEqual(
      [missing.id, denied.id, offline.id, outside].sort(),
    );
    expect(reads.mock.calls.some(([url]) => url.startsWith("https://evil.example/"))).toBe(false);
  });
  it("a 101st created board leaves the first page usable", async () => {
    const { repository } = await fixture();
    for (let i = 0; i < 101; i++) await repository.create(`Board ${i}`);
    expect(await repository.list()).toHaveLength(100);
    expect(repository.truncated).toBe(true);
    expect(repository.unreadable).toEqual([]);
    expect(await repository.more()).toHaveLength(1);
    expect(repository.truncated).toBe(false);
  });
  it("recovers missing write validators from matching GET bodies for create, save and rename", async () => {
    const { repository, storage } = await fixture();
    const create = storage.create.bind(storage),
      write = storage.write.bind(storage);
    vi.spyOn(storage, "create").mockImplementation(async (...args) => ({
      ...(await create(...args)),
      etag: null,
      etagSource: "response",
    }));
    vi.spyOn(storage, "write").mockImplementation(async (...args) => ({
      ...(await write(...args)),
      etag: null,
      etagSource: "response",
    }));
    let b = await repository.create("A", scene());
    b = await repository.save(b, emptyScene());
    b = await repository.save(b, scene());
    b = await repository.rename(b, "B");
    b = await repository.rename(b, "C");
    expect(b.etag).toBeTruthy();
    expect(b.descriptorEtag).toBeTruthy();
    await repository.remove(b);
    expect(await repository.list()).toEqual([]);
  });
  it("routes mismatching follow-up bytes to autosave conflict without adopting another writer's ETag", async () => {
    const { repository, storage } = await fixture();
    const b = await repository.create("A", scene());
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
      const result = await write(...args);
      await write(b.blob, serializeScene(scene()), {
        contentType: "application/json",
        ifMatch: result.etag as string,
      });
      return { ...result, etag: '"other-writer"', etagSource: "follow-up" };
    });
    const changed = vi.fn();
    const writer = new BoardAutosave(repository, b, changed, 60000);
    writer.update(emptyScene());
    await writer.flush();
    expect(changed.mock.calls.at(-1)?.[0]).toBe("conflict");
    await expect(writer.finish()).resolves.toMatchObject({ id: b.id });
    writer.dispose();
  });
  it("commits descriptor deletion even when orphan cleanup fails", async () => {
    const { repository, storage } = await fixture();
    const b = await repository.create("A");
    const remove = storage.delete.bind(storage);
    vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
      if (url === b.blob) throw new Error("offline");
      return remove(url, options);
    });
    await expect(repository.remove(b)).resolves.toBeUndefined();
    expect(await repository.list()).toEqual([]);
    expect(await storage.read(b.blob)).toBeDefined();
  });
  it("awaits an in-flight autosave and its latest ETag before deletion", async () => {
    const { repository, storage } = await fixture();
    const b = await repository.create("A", scene());
    const save = repository.save.bind(repository);
    const gate = Promise.withResolvers<void>();
    vi.spyOn(repository, "save").mockImplementationOnce(async (...args) => {
      await gate.promise;
      return save(...args);
    });
    const remove = vi.spyOn(storage, "delete");
    const writer = new BoardAutosave(repository, b, vi.fn(), 60000);
    writer.update(emptyScene());
    const flight = writer.flush();
    const deleting = writer.finish().then((saved) => repository.remove(saved));
    writer.dispose();
    expect(remove).not.toHaveBeenCalled();
    gate.resolve();
    await Promise.all([flight, deleting]);
    expect(await repository.list()).toEqual([]);
  });
  it("rejects combined paste overflow before committing and validates only the new snapshot", async () => {
    const { pasteScene } = await import("../src/apps/whiteboard/state/history");
    const full = {
      ...emptyScene(),
      elements: Array.from(
        { length: 5000 },
        (_, i) => ({ id: `${i}`, type: "future" }) as Board["scene"]["elements"][number],
      ),
    };
    const state = history(full);
    expect(() => pasteScene(full, scene())).toThrow("5,000");
    expect(state.present).toBe(full);
    let reads = 0;
    const base = emptyScene();
    Object.defineProperty(base, "probe", {
      enumerable: true,
      get: () => {
        reads++;
        return 1;
      },
    });
    const h = history(base);
    reads = 0;
    commit(h, scene());
    expect(reads).toBe(0);
  });
  it("stores a fixed palette regardless of theme", async () => {
    const { BACKGROUNDS, FILLS, INK, NOTE_FILL, STROKES } = await import(
      "../src/apps/whiteboard/lib/palette"
    );
    vi.stubGlobal("getComputedStyle", () => {
      throw new Error("theme read");
    });
    expect(INK).toBe(DEFAULT_STYLE.strokeColor);
    for (const { hex } of [...STROKES, ...FILLS, ...BACKGROUNDS])
      expect(hex).toMatch(/^#[\da-f]{6}$|^transparent$/);
    expect(FILLS.map(({ hex }) => hex)).toContain(NOTE_FILL);
  });
  it("keeps every account's drafts on switch and sign-out, and fences late writes", async () => {
    const { activateDraftOwner } = await import("../src/apps/whiteboard/lib/drafts");
    const map = new Map<string, string>();
    const storage = {
      get length() {
        return map.size;
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    const { repository } = await fixture();
    const b = await repository.create("Private", scene());
    activateDraftOwner(storage, "alice");
    writeDrafts(storage, "alice", root, [b]);
    activateDraftOwner(storage, "bob");
    expect(readDrafts(storage, "bob", root)).toEqual([]);
    expect(writeDrafts(storage, "alice", root, [b])).toBe("fenced");
    expect(readDrafts(storage, "alice", root)).toEqual([b]);
    activateDraftOwner(storage, "bob");
    writeDrafts(storage, "bob", root, [b]);
    activateDraftOwner(storage, null);
    expect(writeDrafts(storage, "bob", root, [b])).toBe("fenced");
    expect(readDrafts(storage, "alice", root)).toEqual([b]);
    // Unsaved boards outlive the session; the sign-out notice offers to discard them.
    expect(readDrafts(storage, "bob", root)).toEqual([b]);
    // One of two saves that finishes after its account left clears its own draft only.
    const other = await repository.create("Other", scene());
    const mine = new BoardDrafts(storage, "bob", root);
    activateDraftOwner(storage, "bob");
    mine.read();
    mine.write(b);
    mine.write(other);
    activateDraftOwner(storage, null);
    expect(mine.write({ ...other, title: "Later" })).toBe("fenced");
    mine.remove(b.id);
    expect(readDrafts(storage, "bob", root)).toEqual([other]);
    activateDraftOwner(storage, null);
    mine.remove(other.id);
    expect(readDrafts(storage, "bob", root)).toEqual([]);
  });
});

it("re-measures edited text at its original font size", async () => {
  const { editText } = await import("../src/apps/whiteboard/state/history");
  const s = addElement(emptyScene(), text(0, 0, "Before", { id: "large", fontSize: 48 }));
  const edited = editText(s, "large", "After\nSecond line");
  expect(edited.elements[0]).toMatchObject({ fontSize: 48, height: 120, width: 11 * 48 * 0.65 });
  expect(editText(s, "absent", "x")).toBe(s);
});

it("includes the visible zoom percentage in its accessible name and describes Shift selection", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { BoardEditor } = await import("../src/apps/whiteboard/components/editor");
  const { repository } = await fixture();
  const board = await repository.create("Labels");
  const markup = renderToStaticMarkup(
    React.createElement(BoardEditor, {
      board,
      repository,
      onBack: () => {},
      onChange: () => {},
      retain: () => {},
      onCopy: () => {},
      hasDraft: false,
    }),
  );
  expect(markup).toContain('aria-label="Reset zoom, 100%"');
  expect(markup).toContain("Shift to select multiple shapes");
});

it("never adopts a mismatching descriptor version after a rename", async () => {
  const { repository, storage } = await fixture();
  const b = await repository.create("A");
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    const saved = await write(...args);
    await write(
      b.descriptor,
      await descriptor(b.descriptor, { ...b.metadata, title: "Concurrent title" }),
      { contentType: "text/turtle", ifMatch: saved.etag as string },
    );
    return { ...saved, etag: null, etagSource: "response" };
  });
  const error = await repository.rename(b, "My title").catch((e) => e);
  expect(isConflict(error)).toBe(true);
  expect((await repository.read(b.id)).title).toBe("Concurrent title");
});

it("pastes into a separate destination without counting clipboard originals twice", async () => {
  const { pasteScene } = await import("../src/apps/whiteboard/state/history");
  const source = {
    ...emptyScene(),
    elements: Array.from(
      { length: 3000 },
      (_, i) => ({ id: `source-${i}`, type: "future" }) as Board["scene"]["elements"][number],
    ),
    files: { source: "kept" },
  };
  const target = { ...scene(), files: { target: "kept" } };
  const pasted = pasteScene(target, source);
  expect(pasted.scene.elements).toHaveLength(3001);
  expect(pasted.ids).toHaveLength(3000);
  expect(pasted.scene.files).toEqual({ source: "kept", target: "kept" });
  expect(target.elements).toHaveLength(1);
  expect(() => commit(history(target), pasted.scene)).not.toThrow();
});

// AUTHORED-BY Codex GPT-6
it.each([
  "rename",
  "remove",
] as const)("certifies raw descriptor bytes for %s, including non-canonical Turtle", async (operation) => {
  const { repository, storage } = await fixture();
  const b = await repository.create("Raw descriptor");
  const raw = `# Keep original lexical representation\n${await (await storage.read(b.descriptor)).text()}\n`;
  await storage.write(b.descriptor, raw, {
    contentType: "text/turtle",
    ifMatch: b.descriptorEtag as string,
  });
  const observed = { ...(await repository.read(b.id)), descriptorEtag: null };
  if (operation === "rename")
    await expect(repository.rename(observed, "Renamed")).resolves.toMatchObject({
      title: "Renamed",
    });
  else await expect(repository.remove(observed)).resolves.toBeUndefined();
});

it("cancels oversized read-back streams instead of buffering unbounded text", async () => {
  const { LIMITS } = await import("@jeswr/excalidraw-scene");
  const { repository, storage } = await fixture();
  const b = await repository.create("Bounded");
  const cancel = vi.fn();
  const text = vi.fn(async () => serializeScene(b.scene));
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    if (url !== b.blob) return read(url, options);
    return {
      ...(await read(url, options)),
      text,
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(LIMITS.bytes + 1));
        },
        cancel,
      }),
    };
  });
  await expect(repository.save({ ...b, etag: null }, emptyScene())).rejects.toMatchObject({
    code: "payload-too-large",
  });
  expect(cancel).toHaveBeenCalled();
  expect(text).not.toHaveBeenCalled();
});

it("keeps created URLs when ETag read-back observes another writer", async () => {
  const { repository, storage } = await fixture();
  const create = storage.create.bind(storage);
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (...args) => {
    const result = await create(...args);
    if (args[2]?.contentType === "application/json") {
      await write(result.url, serializeScene(scene()), {
        contentType: "application/json",
        ifMatch: result.etag as string,
      });
      return { ...result, etag: null };
    }
    return result;
  });
  const created = await repository.create("Created once");
  expect(created.etag).toBeNull();
  expect(created.descriptor).not.toBe("");
  expect((await repository.list()).map((b) => b.id)).toEqual([created.id]);
  await expect(repository.save(created, emptyScene())).rejects.toMatchObject({
    code: "precondition-failed",
  });
});

it("deletion drops pending edits on blocked writers and only awaits an in-flight save", async () => {
  const { repository } = await fixture();
  const b = await repository.create("Blocked");
  const save = vi.spyOn(repository, "save").mockRejectedValue(new Error("offline"));
  const writer = new BoardAutosave(repository, b, vi.fn(), 60000);
  writer.update(emptyScene());
  await writer.flush();
  writer.update(scene());
  await expect(writer.finish()).resolves.toEqual(b);
  await writer.retry();
  expect(save).toHaveBeenCalledTimes(1);
});

it.each([
  "var(--surface)",
  "url(https://evil.example/paint)",
])("keeps unsupported canvas backgrounds out of editor styles: %s", async (background) => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { BoardEditor } = await import("../src/apps/whiteboard/components/editor");
  const { repository } = await fixture();
  const board = await repository.create("Background");
  board.scene = { ...board.scene, appState: { viewBackgroundColor: background } };
  const html = renderToStaticMarkup(
    React.createElement(BoardEditor, {
      board,
      repository,
      onBack() {},
      onChange() {},
      retain() {},
      onCopy() {},
      hasDraft: false,
    }),
  );
  expect(html).not.toContain(background);
});

it("uses no-store at the authenticated fetch seam, including ETag certification reads", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const fetch = vi.fn(pod.fetch);
  const repo = await openWhiteboards({
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: "Fictional",
    fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  });
  const b = await repo.create("Fresh");
  await repo.save({ ...b, etag: null }, emptyScene());
  expect(fetch).toHaveBeenCalled();
  expect(fetch.mock.calls.every(([, init]) => init?.cache === "no-store")).toBe(true);
});

it("retains created URLs when descriptor certification fails after initialisation", async () => {
  const { repository, storage } = await fixture();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    const result = await write(...args);
    await write(
      result.url,
      await descriptor(result.url, { sceneDocument: `${root}other`, title: "Concurrent" }),
      {
        contentType: "text/turtle",
        ifMatch: result.etag as string,
      },
    );
    return { ...result, etag: null };
  });
  const b = await repository.create("Local");
  expect(b.descriptorEtag).toBeNull();
  expect(b.descriptor).not.toBe("");
  await expect(repository.rename(b, "Retry")).rejects.toMatchObject({
    code: "precondition-failed",
  });
});

it("discards unsent edits during deletion and does not restart a retired writer", async () => {
  const { repository } = await fixture();
  const b = await repository.create("Delete");
  const gate = Promise.withResolvers<Board>();
  const save = vi.spyOn(repository, "save").mockReturnValueOnce(gate.promise);
  const writer = new BoardAutosave(repository, b, vi.fn(), 60000);
  writer.update(emptyScene());
  const flight = writer.flush();
  writer.update(scene());
  const finish = writer.finish();
  gate.resolve({ ...b, etag: '"committed"' });
  await flight;
  expect((await finish).etag).toBe('"committed"');
  writer.update(scene());
  await writer.retry();
  expect(save).toHaveBeenCalledOnce();
});

// AUTHORED-BY Claude Opus 5.5
it("reports a board whose canvas is missing as damaged, never as deleted", async () => {
  const { repository, storage } = await fixture();
  const damaged = await repository.create("Damaged");
  await storage.delete(damaged.blob, { ifMatch: damaged.etag as string });
  const error = await repository.read(damaged.descriptor).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(StorageError);
  expect((error as Error).message).toBe("This board's canvas is missing from your pod");
  const denied = await repository.create("Denied canvas");
  const read = storage.read.bind(storage);
  // Storage reads reject asynchronously, so the canvas read's error mapping must rethrow.
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    if (url === denied.blob) throw new StorageError("forbidden", { url, method: "GET" });
    return read(url, options);
  });
  await expect(repository.read(denied.descriptor)).rejects.toMatchObject({ code: "forbidden" });
  await storage.delete(damaged.descriptor, {
    ifMatch: damaged.descriptorEtag as string,
  });
  await expect(repository.read(damaged.descriptor)).rejects.toMatchObject({ code: "not-found" });
});

describe("whiteboard edge cases", () => {
  it("settles a flush that joins an in-flight save only after the edits queued behind it", async () => {
    const { repository } = await fixture();
    const b = await repository.create("Queued", scene());
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const save = repository.save.bind(repository);
    const saves = vi
      .spyOn(repository, "save")
      .mockImplementationOnce(async (...args) => {
        await first.promise;
        return save(...args);
      })
      .mockImplementationOnce(async (...args) => {
        await second.promise;
        return save(...args);
      });
    const changed = vi.fn();
    const writer = new BoardAutosave(repository, b, changed, 60000);
    writer.update(emptyScene());
    const owner = writer.flush();
    const latest = scene();
    writer.update(latest);
    let joined = false;
    // A teardown flush joins the running save; releasing the writer early would let another
    // writer start against an ETag this one is about to replace.
    const joining = writer.flush().then(() => {
      joined = true;
    });
    first.resolve();
    await vi.waitFor(() => expect(saves).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(joined).toBe(false);
    second.resolve();
    await Promise.all([owner, joining]);
    expect(changed.mock.calls.at(-1)?.[0]).toBe("saved");
    expect((await repository.read(b.descriptor)).scene).toEqual(latest);
  });

  it("re-committing the present scene object is a no-op that never re-serialises", () => {
    const present = emptyScene();
    Object.defineProperty(present, "probe", {
      enumerable: true,
      get: () => {
        throw new Error("serialised");
      },
    });
    const state: History = { past: [], present, future: [] };
    expect(commit(state, present)).toBe(state);
  });

  it("keeps redo available when the editor echoes the restored scene after undo", () => {
    const undone = undo(commit(history(emptyScene()), scene()));
    const echoed = commit(undone, structuredClone(undone.present));
    expect(echoed).toBe(undone);
    expect(redo(echoed).present.elements[0]?.isDeleted).toBe(false);
  });

  it("revives removed elements past their last revision and leaves future element types untouched", () => {
    const one = rectangle(10, 20, 100, 80, { id: "one" });
    const future = {
      ...rectangle(0, 0, 10, 10, { id: "future" }),
      type: "sticker",
    } as SceneElement;
    const before: Scene = { ...emptyScene(), elements: [one, future] };
    const after: Scene = { ...before, elements: [future] };
    const undone = undo(commit(history(before), after));
    const revived = undone.present.elements.find((e) => e.id === "one");
    expect(revived).toMatchObject({ isDeleted: false, version: one.version + 1 });
    expect(undone.present.elements.find((e) => e.id === "future")).toBe(future);
  });

  it("re-measures edited text at its stored size, defaulting to 24 when none is stored", () => {
    const { fontSize: _, ...unsized } = text(0, 0, "Hi", { fontSize: 40, id: "t" });
    const legacy: Scene = { ...emptyScene(), elements: [unsized as SceneElement] };
    const edited = editText(legacy, "t", "A much longer label").elements[0] as SceneElement;
    const expected = text(0, 0, "A much longer label", { fontSize: 24 });
    expect(edited).toMatchObject({
      text: "A much longer label",
      width: expected.width,
      height: expected.height,
    });
    expect(editText(legacy, "missing", "x")).toBe(legacy);
  });

  it("rejects stale renames and deletes of legacy drafts without touching the pod", async () => {
    const { repository, storage } = await fixture();
    const b = await repository.create("Legacy", scene());
    const legacy: Board = { ...b, descriptorEtag: null, descriptorText: undefined };
    const read = vi.spyOn(storage, "read");
    const write = vi.spyOn(storage, "write");
    const remove = vi.spyOn(storage, "delete");
    await expect(repository.rename(legacy, "Renamed")).rejects.toMatchObject({
      code: "precondition-failed",
    });
    await expect(repository.remove(legacy)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect((await repository.read(b.descriptor)).title).toBe("Legacy");
  });

  it("refuses to initialise a new descriptor that another writer filled first", async () => {
    const { repository, storage } = await fixture();
    const create = storage.create.bind(storage);
    let raced = "";
    vi.spyOn(storage, "create").mockImplementation(async (parent, body, options) => {
      const result = await create(parent, body, options);
      if (options?.name?.endsWith(".ttl")) {
        raced = result.url;
        await storage.write(
          result.url,
          await descriptor(result.url, { sceneDocument: `${root}other`, title: "Concurrent" }),
          { contentType: "text/turtle", ifMatch: result.etag as string },
        );
      }
      return result;
    });
    await expect(repository.create("Mine")).rejects.toThrow(
      "changed before it could be initialised",
    );
    expect(await (await storage.read(raced)).text()).toContain("Concurrent");
  });

  it("treats a bodiless read of a freshly allocated descriptor as empty", async () => {
    const { repository, storage } = await fixture();
    const read = storage.read.bind(storage);
    let stripped = false;
    vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
      const resource = await read(url, options);
      if (stripped || !url.endsWith(".ttl")) return resource;
      stripped = true;
      return { ...resource, body: null };
    });
    const board = await repository.create("Bodiless");
    expect(stripped).toBe(true);
    expect((await repository.read(board.descriptor)).title).toBe("Bodiless");
  });

  it("surfaces undecodable descriptor bytes even when cancelling the stream fails", async () => {
    const { repository, storage } = await fixture();
    const cancel = vi.fn(() => {
      throw new Error("cancel failed");
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0xff, 0xfe, 0xfd]));
      },
      cancel,
    });
    vi.spyOn(storage, "read").mockResolvedValue({
      body,
      etag: '"x"',
      contentType: "text/turtle",
    } as unknown as Awaited<ReturnType<typeof storage.read>>);
    await expect(repository.read(`${root}whiteboards/bad.ttl`)).rejects.toBeInstanceOf(TypeError);
    expect(cancel).toHaveBeenCalled();
  });

  it("opens a signed-in pod session directly, without the demo discovery shim", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const fetch = vi.fn(pod.fetch);
    const repo = await openWhiteboards({
      mode: "solid",
      storageUrl: DEMO_ROOT,
      webId: DEMO_WEBID,
      displayName: "Fictional",
      fetch,
      publicFetch: pod.fetch,
      subscribe: pod.subscribe,
    });
    expect(repo.container).toBe(`${DEMO_ROOT}whiteboards/`);
    const urls = fetch.mock.calls.map(([input]) =>
      input instanceof Request ? input.url : String(input),
    );
    expect(urls).not.toContain(`${DEMO_ROOT}.whiteboard-storage-description`);
    expect(fetch.mock.calls.every(([, init]) => init?.cache === "no-store")).toBe(true);
    const rules = `${DEMO_ROOT}whiteboards/b1.comments/.acl`;
    await pod.fetch(rules, { method: "PUT", headers: { "content-type": "text/turtle" }, body: "" });
    // Deleting a board takes away the access that people had to the comments beside it.
    await repo.closeRemarks?.(`${DEMO_ROOT}whiteboards/b1.ttl`);
    expect(
      fetch.mock.calls.some(
        ([input, init]) => String(input) === rules && init?.method === "DELETE",
      ),
    ).toBe(true);
  });

  it("saves exports through the native file dialog in the native shell", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const objectUrl = vi.spyOn(URL, "createObjectURL");
    const blob = new Blob(["png"], { type: "image/png" });
    // A title with nothing to keep still gets a usable file name.
    await downloadBoard(blob, "", "png");
    expect(saveNatively).toHaveBeenCalledWith(blob, "whiteboard.png", "image/png");
    expect(objectUrl).not.toHaveBeenCalled();
  });
});

// AUTHORED-BY Claude Opus 5.6
it.each([
  "solid",
  "lws",
] as const)("never saves to or deletes the canvas of another board on %s", async (protocol) => {
  const { repository, storage } = await fixture(protocol);
  const first = await repository.create("First", scene());
  const second = await repository.create("Second", emptyScene());
  const { etag } = await storage.head(first.descriptor);
  await storage.write(
    first.descriptor,
    await descriptor(first.descriptor, { ...first.metadata, sceneDocument: second.blob }),
    { contentType: "text/turtle", ifMatch: etag as string },
  );
  const opened = await repository.read(first.descriptor);
  await expect(repository.save(opened, scene())).rejects.toThrow("may belong to another board");
  await repository.remove(opened);
  await expect(repository.read(first.descriptor)).rejects.toThrow();
  const kept = await repository.read(second.descriptor);
  expect(kept.scene.elements).toEqual([]);
  // The other board is unaffected.
  await repository.save(kept, scene());
});

/** Storage that ignores the names it is asked for. */
async function namingFixture() {
  const pod = await fixture("lws");
  const create = pod.storage.create.bind(pod.storage);
  let next = 0;
  vi.spyOn(pod.storage, "create").mockImplementation((container, body, options) =>
    create(container, body, {
      ...options,
      name: `${++next}${options?.contentType === "text/turtle" ? ".ttl" : ""}`,
    }),
  );
  return pod;
}
/** A board as it was made before canvases recorded their board. */
async function earlierBoard(
  { repository, storage }: Awaited<ReturnType<typeof fixture>>,
  title: string,
) {
  const board = await repository.create(title, scene());
  const { etag } = await storage.head(board.blob);
  await storage.write(board.blob, serializeScene(scene()), {
    contentType: "application/json",
    ifMatch: etag as string,
  });
  return board;
}
it("keeps earlier boards editable where the storage chose the names", async () => {
  const pod = await namingFixture();
  const first = await earlierBoard(pod, "First");
  await earlierBoard(pod, "Second");
  const again = new WhiteboardRepository(pod.storage, pod.repository.container);
  await again.save(await again.read(first.descriptor), emptyScene());
  // The canvas now records its board, so later saves need no search.
  const list = vi.spyOn(pod.storage, "listAll");
  const later = new WhiteboardRepository(pod.storage, pod.repository.container);
  await later.save(await later.read(first.descriptor), scene());
  expect(list).not.toHaveBeenCalled();
});
it("doesn't take an earlier board's canvas that another board names", async () => {
  const pod = await namingFixture();
  const { repository, storage } = pod;
  const first = await earlierBoard(pod, "First");
  const second = await earlierBoard(pod, "Second");
  const { etag } = await storage.head(first.descriptor);
  await storage.write(
    first.descriptor,
    await descriptor(first.descriptor, { ...first.metadata, sceneDocument: second.blob }),
    { contentType: "text/turtle", ifMatch: etag as string },
  );
  const again = new WhiteboardRepository(storage, repository.container);
  const opened = await again.read(first.descriptor);
  await expect(again.save(opened, emptyScene())).rejects.toThrow("may belong to another board");
  // Nor when the other board can't be read to tell.
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    if (url === second.descriptor) throw new StorageError("network", { method: "GET", url });
    return read(url, options);
  });
  await expect(again.save(opened, emptyScene())).rejects.toMatchObject({ code: "network" });
  vi.mocked(storage.read).mockRestore();
  await again.remove(opened);
  expect((await again.read(second.descriptor)).scene.elements).toHaveLength(1);
});

it("doesn't claim an earlier board's canvas it can't place, and passes over boards that are gone", async () => {
  const pod = await namingFixture();
  const { repository, storage } = pod;
  const first = await earlierBoard(pod, "First");
  const second = await earlierBoard(pod, "Second");
  const again = new WhiteboardRepository(storage, repository.container);
  const opened = await again.read(first.descriptor);
  const listing = async function* (urls: string[]) {
    for (const url of urls) yield { url, kind: "resource" as const, name: url };
  };
  const list = vi.spyOn(storage, "listAll");
  // The canvas is not in the boards folder.
  list.mockImplementation(() => listing([first.descriptor, second.descriptor]) as never);
  await expect(again.save(opened, emptyScene())).rejects.toThrow("may belong to another board");
  // Too many boards to tell.
  const many = Array.from({ length: 501 }, (_, i) => `${repository.container}other-${i}.ttl`);
  list.mockImplementation(() => listing([first.blob, ...many]) as never);
  await expect(again.save(opened, emptyScene())).rejects.toThrow("may belong to another board");
  // A board deleted meanwhile names no canvas.
  list.mockImplementation(
    () => listing([first.blob, `${repository.container}gone.ttl`, second.descriptor]) as never,
  );
  await again.save(opened, emptyScene());
});
