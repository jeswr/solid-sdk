// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What a board can do beyond drawing on it: large boards, sections, finding, links, templates, two
// people at once, and boards in someone else's pod.
import {
  arrow,
  attachArrow,
  createElement,
  emptyScene,
  frameName,
  parseScene,
  rectangle,
  type Scene,
  type SceneElement,
  serializeScene,
  setLabel,
  text,
  updateElements,
} from "@jeswr/excalidraw-scene";
import type { TypeIndex } from "@jeswr/pod-type-index";
import { serializeScene as describeScene } from "@jeswr/solid-drawing";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placeAt, startThread } from "../src/apps/whiteboard/lib/comments";
import { drawnArea, isInArea, isTooSmallToRead } from "../src/apps/whiteboard/lib/cull";
import { isLarge, isSameCopy } from "../src/apps/whiteboard/lib/drafts";
import { copyPicture } from "../src/apps/whiteboard/lib/export";
import { centreOn, findShapes } from "../src/apps/whiteboard/lib/find";
import { linkOf, typedLink } from "../src/apps/whiteboard/lib/links";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import {
  type Board,
  type BoardAccess,
  prepareWhiteboards,
} from "../src/apps/whiteboard/lib/repository";
import { pageScene, pagesOf, pagesToShow } from "../src/apps/whiteboard/lib/sections";
import {
  isTakenAway,
  openSharedBoard,
  PrivateBoardError,
  sharedBoardFiles,
} from "../src/apps/whiteboard/lib/shared-board";
import { TEMPLATES } from "../src/apps/whiteboard/lib/templates";
import { type Arrival, BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import {
  DEFAULT_DRAW_STYLE,
  kindOf,
  restyle,
  styleOf,
  stylesFor,
} from "../src/apps/whiteboard/state/style";

const sceneOf = (...elements: SceneElement[]): Scene => ({ ...emptyScene(), elements });
const box = (id: string, x = 0, y = 0, more: Partial<SceneElement> = {}) =>
  rectangle(x, y, 100, 60, { id, ...more });
const one = (scene: Scene, id: string) => scene.elements.find((e) => e.id === id) as SceneElement;
const ids = (scene: Scene) => scene.elements.map((e) => e.id);
const section = (id: string, x: number, y: number, name: string) =>
  createElement("frame", x, y, 400, 300, { id, name });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a large board", () => {
  const size = { width: 1000, height: 500 };
  it("draws what is on screen and some way round it, again only once that is left", () => {
    expect(drawnArea({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 }, null)).toBeNull();
    const area = drawnArea({ x: 0, y: 0, zoom: 1 }, size, null);
    expect(area).toEqual({ x: -500, y: -250, width: 2000, height: 1000, zoom: 1 });
    for (const view of [
      { x: 400, y: 200, zoom: 1 },
      { x: -400, y: -200, zoom: 1.2 },
    ])
      expect(drawnArea(view, size, area)).toBe(area);
    for (const view of [
      { x: 501, y: 0, zoom: 1 },
      { x: 0, y: 251, zoom: 1 },
      { x: -501, y: 0, zoom: 1 },
      { x: 0, y: -251, zoom: 1 },
      { x: 0, y: 0, zoom: 1.5 },
      { x: 0, y: 0, zoom: 0.5 },
    ])
      expect(drawnArea(view, size, area)).not.toBe(area);
    expect(isInArea(box("a", 1400, 700), area)).toBe(true);
    for (const [x, y] of [
      [1600, 0],
      [0, 900],
      [-700, 0],
      [0, -400],
    ] as const)
      expect(isInArea(box("a", x, y), area)).toBe(false);
    expect(isInArea(box("a", 9000, 0), null)).toBe(true);
  });
  it("draws words as bars only when they can't be read", () => {
    const words = text(0, 0, "Small", { fontSize: 20 });
    const at = (zoom: number) => ({ x: 0, y: 0, width: 1, height: 1, zoom });
    expect(isTooSmallToRead(words, at(0.1))).toBe(true);
    expect(isTooSmallToRead(words, at(1))).toBe(false);
    expect(isTooSmallToRead(box("a"), at(0.1))).toBe(false);
    expect(isTooSmallToRead(words, null)).toBe(false);
  });
  it("knows a large board, and a copy that says nothing new", () => {
    const files = { f: { dataURL: "x".repeat(300_000) } };
    expect(isLarge({ ...emptyScene(), files })).toBe(true);
    expect(isLarge(sceneOf(box("a")))).toBe(false);
    expect(isLarge(sceneOf({ ...box("a"), x: Number.NaN }))).toBe(false);
    const board = { title: "A", scene: emptyScene(), etag: "1" } as Board;
    expect(isSameCopy(board, { ...board })).toBe(true);
    expect(isSameCopy(board, { ...board, title: "B" })).toBe(false);
  });
});

describe("sections", () => {
  const scene = sceneOf(
    section("last", 0, 1000, "Third"),
    section("second", 500, 20, "Second"),
    section("first", 0, 0, "First"),
    box("in", 20, 20, { frameId: "first" }),
    box("over", 380, 100),
    box("away", 2000, 0),
    box("gone", 30, 30, { isDeleted: true }),
  );
  it("are shown in the order a person reads them, each with what lies over it", () => {
    const pages = pagesOf(scene);
    expect(pages.map((page) => page.title)).toEqual(["First", "Second", "Third"]);
    expect(ids(pageScene(scene, pages[0] as (typeof pages)[0]))).toEqual(["in", "over"]);
    expect(pagesToShow(scene, "Board")).toEqual(pages);
  });
  it("aren't needed: a board without any is one page", () => {
    const plain = sceneOf(box("a"));
    const [page] = pagesToShow(plain, "Board");
    expect(page).toEqual({
      id: "",
      title: "Board",
      box: { x: -24, y: -24, width: 148, height: 108 },
    });
    expect(ids(pageScene(plain, page as NonNullable<typeof page>))).toEqual(["a"]);
  });
});

describe("finding", () => {
  it("looks in labels, text and section names, and chooses the shape a label is in", () => {
    let scene = sceneOf(
      box("low", 0, 500),
      box("right", 300, 0),
      section("f", 0, 2000, "Launch plan"),
      text(0, 0, "Plan the launch", { id: "t" }),
    );
    scene = setLabel(scene, "low", "launch PLAN");
    scene = setLabel(scene, "right", "Something else");
    expect(findShapes(scene, " plan  LAUNCH")).toEqual(["t", "low", "f"]);
    expect(findShapes(scene, "  ")).toEqual([]);
    expect(findShapes(scene, "absent")).toEqual([]);
    const level = sceneOf(text(50, 0, "same", { id: "b" }), text(0, 0, "same", { id: "a" }));
    expect(findShapes(level, "same")).toEqual(["a", "b"]);
  });
  it("puts a shape in the middle, close enough to read", () => {
    const size = { width: 1000, height: 500 };
    const small = centreOn({ x: 0, y: 0, zoom: 0.1 }, { x: 0, y: 0, width: 100, height: 50 }, size);
    expect(small).toEqual({ zoom: 0.8, x: 460, y: 230 });
    const beside = centreOn(small, { x: 0, y: 0, width: 100, height: 50 }, size, 200);
    expect(beside.x - small.x).toBeCloseTo(100);
    const huge = centreOn(small, { x: 0, y: 0, width: 4000, height: 100 }, size);
    expect(huge.zoom).toBeCloseTo(0.2);
  });
});

it("opens only links that are safe to follow, and takes a site's name for one", () => {
  expect(linkOf({ link: "https://example.org/a" })).toBe("https://example.org/a");
  expect(linkOf({ link: "mailto:a@example.org" })).toBe("mailto:a@example.org");
  for (const link of ["javascript:alert(1)", "data:text/html,x", "nothing", 7, null])
    expect(linkOf({ link })).toBeNull();
  expect(linkOf({ link: `https://example.org/${"a".repeat(4000)}` })).toBeNull();
  expect(typedLink(" example.org/a ")).toBe("https://example.org/a");
  expect(typedLink("https://example.org")).toBe("https://example.org/");
  for (const words of ["", "two words.org", "word", "javascript:alert(1)"])
    expect(typedLink(words)).toBeNull();
});

it("offers templates that are ordinary boards, with new shapes each time", () => {
  for (const template of TEMPLATES) {
    const scene = template.scene();
    expect(parseScene(serializeScene(scene)).elements).toHaveLength(scene.elements.length);
    const again = new Set(ids(template.scene()));
    expect(ids(scene).some((id) => again.has(id))).toBe(false);
  }
  const named = (id: string) =>
    (TEMPLATES.find((template) => template.id === id) as (typeof TEMPLATES)[0]).scene();
  expect(pagesOf(named("retro")).map((page) => page.title)).toEqual([
    "Went well",
    "Could be better",
    "Try next",
  ]);
  expect(named("week").elements.filter((e) => e.type === "frame")).toHaveLength(6);
  const flow = named("flowchart").elements;
  expect(flow.filter((e) => e.type === "arrow" && e.startBinding && e.endBinding)).toHaveLength(5);
  // Notes in a section move with it.
  const retro = named("retro");
  expect(
    retro.elements
      .filter((e) => e.type === "rectangle")
      .every((e) => typeof e.frameId === "string"),
  ).toBe(true);
  expect(frameName(retro.elements[0] as SceneElement)).toBe("Went well");
});

describe("arrow shapes and pens", () => {
  it("changes how arrows run, and reads it back", () => {
    let scene = sceneOf(
      box("a"),
      box("b", 300, 300),
      arrow(
        0,
        0,
        [
          [0, 0],
          [9, 9],
        ],
        { id: "l" },
      ),
    );
    scene = attachArrow(attachArrow(scene, "l", "startBinding", "a"), "l", "endBinding", "b");
    for (const path of ["elbow", "curved", "straight"] as const) {
      scene = restyle(scene, ["l", "a"], { path });
      expect(styleOf(one(scene, "l")).path).toBe(path);
    }
    expect(DEFAULT_DRAW_STYLE.path).toBe("straight");
  });
  it("knows a highlighter's strokes from a pen's", () => {
    const stroke = createElement("freedraw", 0, 0, 1, 1);
    expect(kindOf(stroke)).toBe("freedraw");
    expect(kindOf({ ...stroke, customData: { whiteboard: "highlighter" } })).toBe("highlighter");
    expect(kindOf({ ...stroke, type: "embeddable" })).toBe("embeddable");
    expect(stylesFor("frame")).toEqual([]);
  });
});

it("copies a picture that is still being drawn", async () => {
  const write = vi.fn(async (_: unknown) => {});
  const items: unknown[] = [];
  vi.stubGlobal("navigator", { clipboard: { write } });
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(item: unknown) {
        items.push(item);
      }
    },
  );
  const picture = Promise.resolve(new Blob());
  await copyPicture(picture);
  expect(items).toEqual([{ "image/png": picture }]);
  write.mockRejectedValueOnce(new Error("not allowed"));
  await expect(copyPicture(Promise.reject(new Error("too large")))).rejects.toThrow("not allowed");
});

describe("two people's changes to one board", () => {
  const change = (scene: Scene, id: string, patch: Partial<SceneElement>) =>
    updateElements(scene, [id], patch);
  const without = (scene: Scene, id: string) => ({
    ...scene,
    elements: scene.elements.filter((e) => e.id !== id),
  });
  const base = sceneOf(box("a"), box("b", 200), box("c", 400));

  it("keeps what each added, moved and deleted", () => {
    const mine = without(
      {
        ...change(base, "a", { x: 10 }),
        elements: [...change(base, "a", { x: 10 }).elements, box("m")],
      },
      "c",
    );
    const changed = change(base, "b", { y: 50 });
    const theirs = { ...changed, elements: [box("t"), ...changed.elements] };
    const merged = mergeScenes(base, mine, theirs);
    expect(ids(merged)).toEqual(["t", "a", "b", "m"]);
    expect(one(merged, "a").x).toBe(10);
    expect(one(merged, "b").y).toBe(50);
  });
  it("keeps a shape that one deleted and the other changed", () => {
    const changed = change(base, "a", { x: 10 });
    expect(ids(mergeScenes(base, without(base, "a"), changed))).toContain("a");
    expect(ids(mergeScenes(base, changed, without(base, "a")))).toContain("a");
    expect(ids(mergeScenes(base, base, without(base, "a")))).toEqual(["b", "c"]);
    const deleted = change(base, "a", { isDeleted: true });
    expect(ids(mergeScenes(base, deleted, base))).toEqual(["b", "c"]);
    expect(ids(mergeScenes(base, deleted, without(base, "a")))).toEqual(["b", "c"]);
  });
  it("keeps both changes to one shape, and mine where they are the same change", () => {
    const mine = change(base, "a", { x: 10, strokeColor: "red" });
    const theirs = change(base, "a", { x: 99, y: 99, backgroundColor: "pink" });
    const merged = one(mergeScenes(base, mine, theirs), "a");
    expect(merged).toMatchObject({
      x: 10,
      y: 0,
      strokeColor: "red",
      backgroundColor: "pink",
    });
    expect(merged.version).toBeGreaterThan(one(theirs, "a").version);
    // Only its colour changed here, so it goes where they put it.
    const coloured = change(base, "a", { strokeColor: "red" });
    expect(one(mergeScenes(base, coloured, theirs), "a")).toMatchObject({ x: 99, y: 99 });
  });
  it("keeps the newer of a shape both hold that was not there before", () => {
    const [old, newer] = [box("n", 0, 0, { version: 2 }), box("n", 5, 0, { version: 3 })];
    expect(one(mergeScenes(emptyScene(), sceneOf(newer), sceneOf(old)), "n").x).toBe(5);
    expect(one(mergeScenes(emptyScene(), sceneOf(old), sceneOf(newer)), "n").x).toBe(5);
  });
  it("joins the arrows each attached to a shape", () => {
    const link = (id: string) => ({ id, type: "arrow" });
    const start = sceneOf(
      box("a", 0, 0, { boundElements: [link("x"), link("y")] }),
      box("x"),
      box("y"),
    );
    const mine = change({ ...start, elements: [...start.elements, box("m")] }, "a", {
      boundElements: [link("x"), link("m")],
    });
    const theirs = change({ ...start, elements: [...start.elements, box("t")] }, "a", {
      boundElements: [link("x"), link("y"), link("t")],
    });
    expect(one(mergeScenes(start, mine, theirs), "a").boundElements).toEqual([
      link("x"),
      link("t"),
      link("m"),
    ]);
  });
  it("lets go of a shape that went, in its label, arrows and section", () => {
    const start = sceneOf(
      box("a"),
      box("s"),
      box("k", 0, 0, {
        frameId: "s",
        containerId: "a",
        startBinding: { elementId: "a" },
        endBinding: { elementId: "s" },
        boundElements: [
          { id: "a", type: "arrow" },
          { id: "s", type: "arrow" },
        ],
      }),
    );
    const mine = change(start, "k", { strokeColor: "red" });
    expect(one(mergeScenes(start, mine, without(start, "a")), "k")).toMatchObject({
      frameId: "s",
      containerId: null,
      startBinding: null,
      endBinding: { elementId: "s" },
      boundElements: [{ id: "s", type: "arrow" }],
    });
  });
  it("carries shapes it doesn't know as they are, and the pictures in use", () => {
    const odd = (id: string, value: number) =>
      ({ id, type: "future", value }) as unknown as SceneElement;
    const picture = (id: string, fileId: string) =>
      createElement("image", 0, 0, 10, 10, { id, fileId });
    const start = {
      ...sceneOf(odd("same", 1), odd("mine", 1), odd("both", 1), picture("p", "old")),
      files: { old: { id: "old" }, spare: { id: "spare" } },
    };
    const mine = {
      ...start,
      elements: [odd("same", 1), odd("mine", 2), odd("both", 2), picture("q", "new")],
      files: { old: { id: "old" }, spare: { id: "spare" }, new: { id: "new" } },
    };
    const theirs = {
      ...start,
      elements: [odd("same", 1), odd("mine", 1), odd("both", 3), start.elements[3] as SceneElement],
      files: { spare: { id: "spare" }, old: { id: "old" }, stray: { id: "stray" } },
    };
    const merged = mergeScenes(start, mine, theirs);
    expect(merged.elements.map((e) => [e.id, e.value])).toEqual([
      ["same", 1],
      ["mine", 2],
      ["both", 2],
      ["q", undefined],
    ]);
    expect(Object.keys(merged.files).sort()).toEqual(["new", "old", "spare"]);
  });
  it("takes a background from whoever changed it", () => {
    const paint = (viewBackgroundColor?: string) => ({
      ...base,
      appState: viewBackgroundColor ? { viewBackgroundColor } : {},
    });
    expect(mergeScenes(paint("white"), paint("white"), paint("black")).appState).toEqual({
      viewBackgroundColor: "black",
    });
    expect(mergeScenes(paint("white"), paint("navy"), paint("black")).appState).toEqual({
      viewBackgroundColor: "navy",
    });
    expect(mergeScenes(paint("white"), paint("white"), paint()).appState).toEqual({});
  });
});

describe("saving a board someone else is saving too", () => {
  const conflict = () => new StorageError("precondition-failed", { method: "PUT", url: "a" });
  const start = sceneOf(box("a"));
  const plus = (...more: SceneElement[]) => sceneOf(box("a"), ...more);
  /** A pod's one board, with the checks a pod makes. */
  function pod() {
    const state = { scene: start, etag: 1, saves: 0 };
    const at = () =>
      ({ id: "a", descriptor: "a", scene: state.scene, etag: `${state.etag}` }) as Board;
    const repo = {
      read: vi.fn(async () => at()),
      version: vi.fn(async () => `${state.etag}`),
      save: vi.fn(async (board: Board, scene: Scene) => {
        if (board.etag !== `${state.etag}`) throw conflict();
        state.scene = scene;
        state.etag++;
        state.saves++;
        return { ...board, scene, etag: `${state.etag}` };
      }),
      theirs(scene: Scene) {
        state.scene = scene;
        state.etag++;
      },
    };
    return { state, repo, board: at() };
  }
  const open = (parts: ReturnType<typeof pod>, clean = true, repo: BoardAccess = parts.repo) => {
    const states: string[] = [];
    const arrivals: Arrival[] = [];
    const writer = new BoardAutosave(
      repo,
      parts.board,
      (status) => states.push(status),
      10,
      (arrival) => arrivals.push(arrival),
      clean,
    );
    return { writer, states, arrivals };
  };

  it("brings the two together and says what came in", async () => {
    const parts = pod();
    const { writer, states, arrivals } = open(parts);
    parts.repo.theirs(plus(box("theirs")));
    writer.update(plus(box("mine")));
    await writer.flush();
    expect(ids(parts.state.scene).sort()).toEqual(["a", "mine", "theirs"]);
    expect(states.at(-1)).toBe("saved");
    expect(arrivals).toHaveLength(1);
    expect(ids((arrivals[0] as Arrival).theirs)).toEqual(["a", "theirs"]);
  });
  it("asks when it isn't known what the board was before, or it keeps changing", async () => {
    const unknown = pod();
    const opened = open(unknown, false);
    unknown.repo.theirs(plus(box("theirs")));
    opened.writer.update(plus(box("mine")));
    await opened.writer.flush();
    expect(opened.states.at(-1)).toBe("conflict");

    const busy = pod();
    busy.repo.save.mockRejectedValue(conflict());
    const { writer, states } = open(busy);
    writer.update(plus(box("mine")));
    await writer.flush();
    expect(states.at(-1)).toBe("conflict");
    expect(busy.repo.save).toHaveBeenCalledTimes(5);

    const gone = pod();
    gone.repo.save.mockRejectedValue(conflict());
    gone.repo.read.mockRejectedValue(new Error("deleted"));
    const third = open(gone);
    third.writer.update(plus(box("mine")));
    await third.writer.flush();
    expect(third.states.at(-1)).toBe("conflict");
  });
  it("keeps edits made while it was reading theirs, and what came in when saving then fails", async () => {
    const parts = pod();
    const { writer, states } = open(parts);
    parts.repo.theirs(plus(box("theirs")));
    writer.update(plus(box("mine")));
    parts.repo.read.mockImplementationOnce(async () => {
      writer.update(plus(box("mine"), box("later")));
      return { ...parts.board, scene: parts.state.scene, etag: `${parts.state.etag}` };
    });
    await writer.flush();
    expect(ids(parts.state.scene).sort()).toEqual(["a", "later", "mine", "theirs"]);

    parts.repo.theirs({
      ...parts.state.scene,
      elements: [...parts.state.scene.elements, box("again")],
    });
    parts.repo.save.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(new Error("offline"));
    writer.update(plus(box("mine"), box("later"), box("theirs"), box("last")));
    await writer.flush();
    expect(states.at(-1)).toBe("error");
    await writer.retry();
    expect(ids(parts.state.scene)).toContain("again");
    expect(ids(parts.state.scene)).toContain("last");
  });
  it("shows what others saved while nothing here is waiting", async () => {
    const parts = pod();
    const { writer, states, arrivals } = open(parts);
    await writer.refresh();
    expect(parts.repo.read).not.toHaveBeenCalled();
    parts.repo.theirs(plus(box("theirs")));
    // Asked again before the first answer: once is enough.
    await Promise.all([writer.refresh(), writer.refresh()]);
    expect(parts.repo.read).toHaveBeenCalledOnce();
    expect(arrivals).toHaveLength(1);
    expect(states).toEqual(["saved"]);
    // The editor hands the new drawing back; it is not sent again.
    writer.update(parts.state.scene);
    await writer.flush();
    expect(parts.state.saves).toBe(0);
    // An edit made meanwhile waits for its own save to bring the two together.
    parts.repo.theirs(plus(box("theirs"), box("more")));
    parts.repo.read.mockImplementationOnce(async () => {
      writer.update(plus(box("theirs"), box("mine")));
      return { ...parts.board, scene: parts.state.scene, etag: `${parts.state.etag}` };
    });
    await writer.refresh();
    expect(arrivals).toHaveLength(1);
    await writer.refresh();
    await writer.flush();
    expect(ids(parts.state.scene).sort()).toEqual(["a", "mine", "more", "theirs"]);
    // A pod that can't say the version is read; the same one is nothing new.
    const plain = { read: parts.repo.read, save: parts.repo.save };
    const quiet = open({ ...parts, board: await parts.repo.read() }, true, plain);
    await quiet.writer.refresh();
    expect(quiet.arrivals).toHaveLength(0);
  });
  it("says whether the board here is the one that the pod has now", async () => {
    const parts = pod();
    const replaced = vi.fn();
    const { writer, arrivals } = open(parts, true, { ...parts.repo, replaced });
    expect(await writer.confirm()).toBe(true);
    parts.repo.theirs(plus(box("theirs")));
    // One under way may have had its answer too soon, so it is asked again.
    const [, current] = await Promise.all([writer.refresh(), writer.confirm()]);
    expect(current).toBe(true);
    expect(arrivals).toHaveLength(1);
    expect(replaced.mock.calls.map(([, before, now]) => [ids(before), ids(now)])).toEqual([
      [["a"], ["a", "theirs"]],
    ]);
    expect(writer.stored).toBe(parts.state.scene);
    // A pod that can't be reached says nothing about it.
    vi.spyOn(parts.repo, "version").mockRejectedValueOnce(new Error("offline"));
    const failing = writer.refresh().catch(() => "failed");
    expect(await writer.confirm()).toBe(true);
    expect(await failing).toBe("failed");
    writer.update(plus(box("theirs"), box("mine")));
    expect(await writer.confirm()).toBe(false);
  });
  it("takes in what others draw on a board just made, before anything more is drawn here", async () => {
    const parts = pod();
    const unmade = { ...parts.board, id: "local:1", descriptor: "", blob: "", etag: null };
    const { writer, arrivals } = open({ ...parts, board: unmade }, false);
    writer.adopt(parts.board, parts.board.scene);
    // Its address is settled once.
    writer.adopt({ ...parts.board, etag: "other" }, null);
    writer.update(parts.board.scene);
    await writer.flush();
    expect(parts.state.saves).toBe(0);
    parts.repo.theirs(plus(box("theirs")));
    await writer.refresh();
    expect(arrivals).toHaveLength(1);
  });
  it("sends a large board less often, but not so seldom that much could be lost", async () => {
    vi.useFakeTimers();
    const parts = pod();
    const { writer } = open(parts);
    const files = { f: { dataURL: "x".repeat(3_000_000) } };
    const drawing = (n: number) => ({ ...plus(box(`n${n}`)), files });
    writer.update(drawing(0));
    await vi.advanceTimersByTimeAsync(2500);
    expect(parts.state.saves).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(parts.state.saves).toBe(1);
    for (let n = 1; n <= 10; n++) {
      writer.update(drawing(n));
      await vi.advanceTimersByTimeAsync(2500);
    }
    expect(parts.state.saves).toBe(2);
    // A drawing over the limits goes at once, to be told so.
    parts.repo.save.mockClear();
    writer.update(sceneOf({ ...box("a"), x: Number.NaN }));
    await vi.advanceTimersByTimeAsync(20);
    expect(parts.repo.save).toHaveBeenCalled();
  });
});

describe("making a board once", () => {
  const root = "https://fictional.example/pod/";
  const io = async () => {
    const storage = createMemoryStorage({ protocol: "solid", root });
    const types = { find: async () => [], register: async () => undefined };
    return { storage, boards: await prepareWhiteboards(storage, types as unknown as TypeIndex) };
  };
  it("gives back the board that was made when asked again under the same name", async () => {
    const { boards } = await io();
    const first = await boards.create("Plan", sceneOf(box("a")), "one");
    expect(first.descriptor).toBe(`${root}whiteboards/one.ttl`);
    expect(await boards.version(first)).toBe(first.etag);
    const second = await boards.create("Plan", sceneOf(box("b")), "one");
    expect(second.descriptor).toBe(first.descriptor);
    expect(ids(second.scene)).toEqual(["a"]);
  });
  it("makes another when the first was given up half way, and passes on other failures", async () => {
    const { storage, boards } = await io();
    await storage.create(`${root}whiteboards/`, "{}", {
      name: "half.excalidraw",
      contentType: "application/json",
    });
    const made = await boards.create("Plan", emptyScene(), "half");
    expect(made.descriptor).not.toContain("half");
    vi.spyOn(storage, "create").mockRejectedValue(new Error("offline"));
    await expect(boards.create("Plan", emptyScene(), "third")).rejects.toThrow("offline");
    await expect(boards.create("Plan")).rejects.toThrow("offline");
  });
});

describe("a board in someone else's pod", () => {
  const id = "https://bob.example/whiteboards/b1.ttl";
  const canvas = "https://bob.example/whiteboards/b1.excalidraw";
  const own = "https://alice.example/";
  it("is opened only by the address of a board file", () => {
    expect(sharedBoardFiles(id, own)).toEqual([id, canvas]);
    for (const other of [
      "https://alice.example/whiteboards/b1.ttl",
      "http://bob.example/b1.ttl",
      "https://user@bob.example/b1.ttl",
      "https://:secret@bob.example/b1.ttl",
      "https://bob.example/b1.ttl?x=1",
      "https://bob.example/b1.ttl#x",
      "https://bob.example/%2e%2e/b1.ttl",
      "https://bob.example/b1.acl.ttl",
      "https://bob.example/b1.excalidraw",
      "https://BOB.example/b1.ttl",
      "not an address",
    ])
      expect(sharedBoardFiles(other, own), other).toBeNull();
  });

  let served: Record<string, () => Response>;
  let asked: [string, RequestInit][];
  const http = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const address = String(url instanceof Request ? url.url : url);
    asked.push([address, init]);
    return (served[`${init.method ?? "GET"} ${address}`] as () => Response)();
  }) as typeof fetch;
  const describing = async (sceneDocument = canvas, title?: string) =>
    describeScene(id, { sceneDocument, ...(title ? { title } : {}) } as never);
  const files = [id, canvas] as const;
  beforeEach(async () => {
    asked = [];
    const ttl = await describing(canvas, "Bob’s plan");
    served = {
      [`GET ${id}`]: () =>
        new Response(ttl, { headers: { "content-type": "text/turtle", etag: '"d"' } }),
      [`GET ${canvas}`]: () =>
        new Response(serializeScene(sceneOf(box("a"))), {
          headers: { etag: '"1"', "wac-allow": 'user="read write", public="read"' },
        }),
      [`PUT ${canvas}`]: () => new Response(null, { status: 204, headers: { etag: '"2"' } }),
      [`HEAD ${canvas}`]: () => new Response(null, { headers: { etag: '"3"' } }),
    };
  });
  it("is read without the reader's sign-in, and can then only be looked at", async () => {
    vi.stubGlobal("fetch", http);
    const shared = openSharedBoard(files);
    const board = await shared.read(id);
    expect(board).toMatchObject({ title: "Bob’s plan", etag: '"1"', blob: canvas });
    expect(ids(board.scene)).toEqual(["a"]);
    expect(shared.canEdit).toBe(false);
    expect(asked.every(([, init]) => init.credentials === "omit")).toBe(true);
  });
  it("can be changed by someone the pod says may write", async () => {
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    expect(shared.canEdit).toBe(true);
    const saved = await shared.save(board, emptyScene());
    expect(saved.etag).toBe('"2"');
    expect(new Headers(asked.at(-1)?.[1].headers).get("if-match")).toBe('"1"');
    expect(await shared.version?.(board)).toBe('"3"');
  });
  const versions = id.replace(/\.ttl$/, ".versions/");
  it.each([
    [507, "", true],
    [201, "https://elsewhere.example/other.json", true],
    [201, "", true],
    [403, "", false],
    [404, "", false],
  ] as const)("keeps the drawing saved when adding history returns %s with location %s", async (status, location, warning) => {
    const missed = vi.fn();
    served[`POST ${versions}`] = () =>
      new Response(null, { status, headers: location ? { location } : {} });
    const comments = id.replace(/\.ttl$/, ".comments/");
    served[`HEAD ${comments}`] = () =>
      new Response(null, { headers: { "wac-allow": 'user="read append"' } });
    const shared = openSharedBoard(files, http, missed);
    const board = await shared.read(id);
    expect(shared.remarks?.folder).toBe(comments);
    const saved = await shared.save(board, emptyScene(), true, board.scene);
    expect(saved.etag).toBe('"2"');
    expect(asked.at(-1)?.[0]).toBe(versions);
    expect(asked.at(-1)?.[1].keepalive).toBe(true);
    expect(missed).toHaveBeenCalledTimes(Number(warning));
  });
  it("keeps the last saved drawing for the owner when only an editor has it open", async () => {
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    const before = startThread(
      board.scene,
      placeAt(board.scene, [0, 0]),
      "https://pod.example/#me",
      "Review later",
    );
    const posted: RequestInit[] = [];
    served[`POST ${versions}`] = () => {
      const init = asked.at(-1)?.[1] as RequestInit;
      posted.push(init);
      const slug = new Headers(init.headers).get("slug");
      return new Response(null, { status: 201, headers: { location: versions + slug } });
    };
    const next = sceneOf(box("second"));
    const now = vi.spyOn(Date, "now").mockReturnValue(1e12);
    try {
      await shared.save(board, before, false, board.scene);
      await shared.save(board, next, false, emptyScene());
      expect(posted).toHaveLength(0);
      await shared.save(board, next, false, before);
      expect(posted).toHaveLength(1);
      expect(asked.slice(-2).map(([url, init]) => [url, init.method])).toEqual([
        [canvas, "PUT"],
        [versions, "POST"],
      ]);
      const request = posted[0] as RequestInit;
      expect(new Headers(request.headers).get("content-type")).toBe("application/json");
      expect(new Headers(request.headers).get("slug")).toMatch(/-editor-[\da-f-]+\.json$/);
      expect(request.body).toEqual(serializeScene(board.scene));
      await shared.save(board, emptyScene(), false, next);
      expect(posted).toHaveLength(1);
      now.mockReturnValue(1e12 + 600_000);
      await shared.save(board, emptyScene(), false, next);
      expect(posted).toHaveLength(2);
      expect(posted[1]?.body).toBe(serializeScene(next));
    } finally {
      now.mockRestore();
    }
  });
  it("keeps a drawing only for a successful edit with a known previous version", async () => {
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    await shared.save(board, emptyScene());
    served[`PUT ${canvas}`] = () => new Response(null, { status: 412 });
    await expect(shared.save(board, emptyScene(), false, board.scene)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(asked.some(([url]) => url === versions)).toBe(false);
  });
  it("confirms a save by its exact drawing after a lost response before keeping the previous one", async () => {
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    const mine = sceneOf(box("own edit"));
    served[`PUT ${canvas}`] = () => {
      throw new TypeError("Disconnected");
    };
    served[`POST ${versions}`] = () => {
      const slug = new Headers(asked.at(-1)?.[1].headers).get("slug");
      return new Response(null, { status: 201, headers: { location: versions + slug } });
    };
    const save = () => shared.save(board, mine, false, board.scene);
    await expect(save()).rejects.toThrow("Disconnected");
    served[`GET ${canvas}`] = () => {
      throw new TypeError("Offline");
    };
    await expect(save()).rejects.toThrow("Disconnected");
    served[`GET ${canvas}`] = () =>
      new Response(serializeScene(mine), { headers: { etag: 'W/"3"' } });
    await expect(save()).rejects.toThrow("Disconnected");
    expect(asked.some(([url]) => url === versions)).toBe(false);
    served[`GET ${canvas}`] = () =>
      new Response(serializeScene(mine), { headers: { etag: '"4"' } });
    expect((await save()).etag).toBe('"4"');
    expect(asked.at(-1)?.[0]).toBe(versions);
    expect(asked.at(-1)?.[1].body).toBe(serializeScene(board.scene));
  });
  // Community Solid Server names no version after a save. It used to be asked for afterwards, so a
  // drawing the owner saved in between passed for this reader's own, and the next save erased it.
  it("takes no one else's drawing for its own when the pod names no version", async () => {
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    const mine = sceneOf(box("mine"));
    const pod = (scene: Scene, etag: string) => {
      served[`GET ${canvas}`] = () => new Response(serializeScene(scene), { headers: { etag } });
    };
    served[`PUT ${canvas}`] = () => new Response(null, { status: 204 });
    pod(mine, '"4"');
    const saved = await shared.save(board, mine, true);
    expect(saved.etag).toBe('"4"');
    pod(sceneOf(box("mine"), box("theirs")), '"5"');
    const unsure = await shared.save(saved, mine);
    expect(unsure.etag).toBeNull();
    // The next save finds the other drawing instead of writing over it.
    await expect(shared.save(unsure, mine)).rejects.toMatchObject({ code: "precondition-failed" });
    expect(asked.at(-1)?.[1].method ?? "GET").toBe("GET");
    // Nothing else came: it goes on from the version that is there.
    pod(mine, '"6"');
    await shared.save(unsure, mine);
    const put = asked.filter(([, init]) => init.method === "PUT").at(-1);
    expect(new Headers(put?.[1].headers).get("if-match")).toBe('"6"');
    // A lost answer to the question must not make a finished save look failed.
    served[`GET ${canvas}`] = () => new Response(null, { status: 500 });
    expect((await shared.save(board, mine)).etag).toBeNull();
    served[`PUT ${canvas}`] = () => new Response(null, { status: 204, headers: { etag: 'W/"7"' } });
    expect((await shared.save(board, mine)).etag).toBeNull();
    served[`PUT ${canvas}`] = () => new Response(null, { status: 412 });
    await expect(shared.save(board, emptyScene())).rejects.toMatchObject({
      code: "precondition-failed",
    });
  });
  it.each([
    ["no write access", { etag: '"1"', "wac-allow": 'user="read"' }],
    ["no word on access", { etag: '"1"' }],
    ["a weak version", { etag: 'W/"1"', "wac-allow": 'user="write"' }],
    ["a wildcard", { etag: "*", "wac-allow": 'user="write"' }],
    ["several versions", { etag: '"1", "2"', "wac-allow": 'user="write"' }],
    ["no version", { "wac-allow": 'user="write"' }],
  ])("can only be looked at with %s", async (_, headers) => {
    served[`GET ${canvas}`] = () => new Response(serializeScene(emptyScene()), { headers });
    const shared = openSharedBoard(files, http);
    await shared.read(id);
    expect(shared.canEdit).toBe(false);
  });
  it.each([
    // Community Solid Server with ACP says nothing, so the pod is asked with a change of nothing.
    ["says nothing", undefined, 409, true],
    ["says nothing", undefined, 403, false],
    // Read as by anyone: that says nothing about someone who was invited to draw.
    ["answers a stranger", 'user="read", public="read"', 409, true],
  ])("asks whether its reader may change it when the pod %s", async (_, allow, status, may) => {
    const ttl = await describing(canvas, "Bob’s plan");
    const headers = { ...(allow ? { "wac-allow": allow } : {}) };
    served[`GET ${id}`] = () =>
      new Response(ttl, {
        headers: { ...headers, "content-type": "text/turtle", "accept-patch": "text/n3" },
      });
    served[`GET ${canvas}`] = () =>
      new Response(serializeScene(emptyScene()), { headers: { ...headers, etag: '"1"' } });
    served[`PATCH ${id}`] = () => new Response(null, { status });
    const shared = openSharedBoard(files, http);
    const board = await shared.read(id);
    expect(shared.canEdit).toBe(may);
    served[`PUT ${canvas}`] = () => new Response(null, { status: 403 });
    const refused = await shared.save(board, emptyScene()).catch((error) => error);
    expect([refused.reason, isTakenAway(refused)]).toEqual(["readonly", true]);
    // A sign-in that has run out takes nothing away.
    served[`PUT ${canvas}`] = () => new Response(null, { status: 401 });
    expect(isTakenAway(await shared.save(board, emptyScene()).catch((e) => e))).toBe(false);
    served[`HEAD ${canvas}`] = () => new Response(null, { status: 404 });
    expect(isTakenAway(await shared.version?.(board).catch((e) => e))).toBe(true);
  });
  it("says whether signing in to it would help", async () => {
    served[`GET ${id}`] = () => new Response("no", { status: 401 });
    vi.stubGlobal("fetch", http);
    const closed = await openSharedBoard(files)
      .read(id)
      .catch((error) => error);
    // Nobody signed in, so this is no sign-in that ran out: a public link was turned off.
    expect([closed.reason, isTakenAway(closed)]).toEqual(["private", true]);
    served[`GET ${id}`] = () => new Response(null, { status: 403 });
    const broken = new ReadableStream({
      cancel() {
        throw new Error("already closed");
      },
    });
    served[`GET ${id}`] = () => new Response(broken, { status: 403 });
    const denied = openSharedBoard(files, http).read(id);
    await expect(denied).rejects.toBeInstanceOf(PrivateBoardError);
    await expect(denied).rejects.toMatchObject({ reason: "denied" });
    for (const [status, code] of [
      [404, "not-found"],
      [410, "not-found"],
      [500, "invalid-response"],
    ] as const) {
      served[`GET ${id}`] = () => new Response("no", { status });
      await expect(openSharedBoard(files, http).read(id)).rejects.toMatchObject({ code });
    }
  });
  it("never asks for a drawing kept anywhere but beside the board", async () => {
    const elsewhere = await describing("https://alice.example/private/secret.excalidraw");
    served[`GET ${id}`] = () =>
      new Response(elsewhere, { headers: { "content-type": "text/turtle" } });
    await expect(openSharedBoard(files, http).read(id)).rejects.toThrow("isn’t a board");
    served[`GET ${id}`] = () => new Response("", { headers: { "content-type": "text/turtle" } });
    await expect(openSharedBoard(files, http).read(id)).rejects.toThrow("isn’t a board");
    expect(asked.map(([url]) => url)).toEqual([id, id]);
    served[`GET ${id}`] = () => new Response("x".repeat(300_000));
    await expect(openSharedBoard(files, http).read(id)).rejects.toThrow("can’t be read");
    // Many servers name no type for a file they can't tell.
    const untitled = new TextEncoder().encode(await describing());
    served[`GET ${id}`] = () => new Response(untitled);
    expect((await openSharedBoard(files, http).read(id)).title).toBe("Untitled board");
  });
});
