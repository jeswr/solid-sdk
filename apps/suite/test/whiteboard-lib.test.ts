// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  arrow,
  attachArrow,
  deleteElements,
  emptyScene,
  freedraw,
  imageReference,
  LIMITS,
  labelOf,
  rectangle,
  SCENE_BLACK,
  SCENE_PALETTE,
  type Scene,
  type SceneElement,
  setLabel,
  text,
} from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boardHref,
  boardInAddress,
  boardLink,
  boardUrlIn,
  searchBoardsInAddress,
  searchInAddress,
  showInAddress,
} from "../src/apps/whiteboard/lib/address";
import {
  boardUpdated,
  recentBoards,
  searchBoards,
  shapeCount,
  updatedLabel,
} from "../src/apps/whiteboard/lib/boards";
import { pickShapes, shapesFromText, shapesToText } from "../src/apps/whiteboard/lib/clipboard";
import { BoardDrafts, fillPictures, PICTURE_ROOM } from "../src/apps/whiteboard/lib/drafts";
import { IMAGE_BYTES, readImage } from "../src/apps/whiteboard/lib/images";
import { INK } from "../src/apps/whiteboard/lib/palette";
import {
  DEFAULT_PREFERENCES,
  readPreferences,
  writePreferences,
} from "../src/apps/whiteboard/lib/preferences";
import type { Board } from "../src/apps/whiteboard/lib/repository";
import { fitView, squareOff, straighten } from "../src/apps/whiteboard/lib/viewport";
import { BoardAutosave } from "../src/apps/whiteboard/state/autosave";
import { applyText, commit, editText, history, undo } from "../src/apps/whiteboard/state/history";
import {
  DEFAULT_DRAW_STYLE,
  elementStyle,
  hasText,
  kindOf,
  NOTE_DATA,
  restyle,
  styleOf,
  stylesFor,
} from "../src/apps/whiteboard/state/style";

const CORAL = SCENE_PALETTE[4].hex;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
const scene = (...elements: SceneElement[]): Scene => ({ ...emptyScene(), elements });
const get = (s: Scene, id: string) => s.elements.find((e) => e.id === id) as SceneElement;
const now = Date.UTC(2026, 11, 23, 12);
const day = 86_400_000;
const board = (title: string, elements: SceneElement[], metadata = {}) =>
  ({
    id: title,
    title,
    scene: scene(...elements),
    metadata: { sceneDocument: "", ...metadata },
  }) as unknown as Board;
const at = (updated: number, id = "e") => ({ ...text(0, 0, "Tulip bulbs", { id }), updated });

describe("the list of boards", () => {
  it("dates a board by its newest change and ignores missing or impossible times", () => {
    const modified = new Date(now - day).toISOString();
    expect(boardUpdated(board("a", [at(now - 5), at(now - 9, "f")], { modified }), now)).toBe(
      now - 5,
    );
    expect(boardUpdated(board("a", [at(1)], { modified, created: modified }), now)).toBe(now - day);
    expect(boardUpdated(board("a", [at(0), at(now * 5, "f")]), now)).toBeNull();
    expect(boardUpdated(board("a", []))).toBeNull();
  });
  it("puts the board changed last first, and undated ones last by name", () => {
    const boards = [
      board("Zinnia", []),
      board("Old", [at(now - day)]),
      board("New", [at(now)]),
      board("Aster", []),
    ];
    expect(recentBoards(boards, now).map((b) => b.title)).toEqual([
      "New",
      "Old",
      "Aster",
      "Zinnia",
    ]);
    expect(recentBoards([]).length).toBe(0);
  });
  it("says when in words a person would use", () => {
    expect(updatedLabel(now - 1000, now)).toBe("today");
    expect(updatedLabel(now - day, now)).toBe("yesterday");
    expect(updatedLabel(now - 7 * day, now)).toBe("7 days ago");
    // In the reader's own order, not always the British one.
    expect(updatedLabel(now - 10 * day, now, "en-GB")).toBe("13 Dec 2026");
    expect(updatedLabel(now - 10 * day, now, "en-US")).toBe("Dec 13, 2026");
    expect(updatedLabel(Date.now())).toBe("today");
  });
  it("searches names and what is written on the board", () => {
    const unwritten = { ...rectangle(0, 0, 1, 1), originalText: undefined } as SceneElement;
    const boards = [
      board("Garden", [
        at(1),
        unwritten,
        { ...at(1, "gone"), originalText: "Roses", isDeleted: true },
      ]),
      board("Kitchen", []),
    ];
    const found = (query: string) => searchBoards(boards, query).map((b) => b.title);
    expect(found("  ")).toEqual(["Garden", "Kitchen"]);
    expect(found("KITCH")).toEqual(["Kitchen"]);
    expect(found("bulbs garden")).toEqual(["Garden"]);
    expect(found("roses")).toEqual([]);
  });
  it("lists and searches boards whose file holds nonsense in the fields nobody checks", () => {
    // Each of these used to crash the list every time it opened.
    const nonsense = { toString: 0, valueOf: 0 };
    const odd = board("Odd", [
      { id: "q", type: "future", updated: nonsense } as unknown as SceneElement,
      { ...at(now - 5), originalText: nonsense },
    ]);
    expect(boardUpdated(odd, now)).toBe(now - 5);
    expect(searchBoards([odd], "tulip")).toEqual([odd]);
  });
  it("counts a shape and its label once", () => {
    const s = setLabel(scene(rectangle(0, 0, 100, 100, { id: "a" })), "a", "Hi");
    expect(shapeCount(s)).toBe(1);
  });
});

describe("the open board in the address", () => {
  it("adds a step for Back, or replaces one, only when the board changes", () => {
    expect(boardInAddress()).toBeNull();
    showInAddress("x");
    const location = { search: "", pathname: "/whiteboard", href: "https://suite.example/x" };
    const go = vi.fn((_state: unknown, _title: string, url: string) => {
      location.search = url.slice(location.pathname.length);
    });
    const replace = vi.fn(go);
    vi.stubGlobal("location", location);
    vi.stubGlobal("history", { pushState: go, replaceState: replace });
    const id = "https://pod.example/whiteboards/a b.ttl";
    showInAddress(id);
    expect(boardInAddress()).toBe(id);
    expect(go.mock.calls[0]?.[2]).toBe(boardHref(id));
    expect(boardLink(id)).toBe(`https://suite.example${boardHref(id)}`);
    showInAddress(id);
    expect(go).toHaveBeenCalledTimes(1);
    showInAddress(null, "replace");
    expect(replace).toHaveBeenCalledWith(null, "", "/whiteboard");
    expect(boardInAddress()).toBeNull();

    searchBoardsInAddress("tulips & more");
    expect(searchInAddress()).toBe("tulips & more");
    searchBoardsInAddress("tulips & more");
    expect(go).toHaveBeenCalledTimes(3);
    searchBoardsInAddress("");
    expect(location.search).toBe("");
    searchBoardsInAddress("roses");
    showInAddress(null);
    expect(searchInAddress()).toBe("");
  });
  it("only takes a file in the boards folder itself for a board", () => {
    const folder = "https://pod.example/whiteboards/";
    expect(boardUrlIn(folder, `${folder}a.ttl`)).toBe(`${folder}a.ttl`);
    // Copied before the board was saved, when it had only the id that names its file.
    const id = "ef7bfa01-b3e3-41a7-88b0-3d444432258d";
    expect(boardUrlIn(folder, `local:${id}`)).toBe(`${folder}${id}.ttl`);
    for (const other of [
      folder,
      `${folder}../inbox/a.ttl`,
      `${folder}deeper/a.ttl`,
      "https://evil.example/whiteboards/a.ttl",
      "local:1",
      "nonsense",
    ])
      expect(boardUrlIn(folder, other)).toBeNull();
  });
});

describe("copying between boards and with Excalidraw", () => {
  it("copies chosen shapes with their labels and only their pictures", () => {
    const s = setLabel(
      scene(
        rectangle(0, 0, 100, 100, { id: "a" }),
        imageReference(0, 0, 5, 5, "p"),
        rectangle(0, 0, 1, 1, { id: "gone", isDeleted: true }),
      ),
      "a",
      "Hi",
    );
    s.files = { p: { dataURL: "x" }, q: { dataURL: "y" } };
    expect(pickShapes(s, ["a", "gone"])).toMatchObject({ files: {}, elements: [{}, {}] });
    const picture = s.elements.find((e) => e.type === "image")?.id as string;
    const copied = pickShapes(s, [picture]);
    expect(Object.keys(copied.files)).toEqual(["p"]);
    expect((shapesFromText(shapesToText(copied)) as Scene).elements).toEqual(copied.elements);
  });
  it("tells shapes from ordinary text, and refuses damaged ones", () => {
    const { elements } = scene(rectangle(0, 0, 1, 1));
    const copied = shapesFromText(JSON.stringify({ type: "excalidraw", elements }));
    expect((copied as Scene).elements).toEqual(elements);
    expect(shapesFromText("Buy bread")).toBeNull();
    expect(shapesFromText("{ not json")).toBeNull();
    expect(shapesFromText('{"type":"other"}')).toBeNull();
    // These used to count as words, so a picture's data was written on the board.
    expect(shapesFromText('{"type":"excalidraw/clipboard","elements":[{}]}')).toBe("refused");
  });
});

it("keeps how this browser shows boards, and copes when it can't", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  writePreferences({ grid: false, snap: true, pen: true, comments: false, map: true });
  expect(readPreferences()).toEqual({
    grid: false,
    snap: true,
    pen: true,
    comments: false,
    map: true,
  });
  vi.stubGlobal("localStorage", undefined);
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  expect(() => writePreferences(DEFAULT_PREFERENCES)).not.toThrow();
});

it("fits a drawing between the controls, and keeps lines straight and boxes square", () => {
  const edge = { top: 10, right: 20, bottom: 30, left: 40 };
  const view = fitView(
    { x: 100, y: 50, width: 1000, height: 100 },
    { width: 560, height: 240 },
    edge,
  );
  expect(view).toEqual({ zoom: 0.5, x: -10, y: 60 });
  expect(
    fitView({ x: 0, y: 0, width: 10, height: 10 }, { width: 900, height: 900 }, edge).zoom,
  ).toBe(1);
  expect(fitView({ x: 0, y: 0, width: 1e6, height: 1 }, { width: 10, height: 10 }, edge).zoom).toBe(
    0.1,
  );
  const [x, y] = straighten([0, 0], [100, 4]);
  expect(y).toBeCloseTo(0);
  expect(x).toBeCloseTo(100, 0);
  expect(squareOff([0, 0], [30, -50])).toEqual([50, -50]);
  expect(squareOff([0, 0], [-30, 20])).toEqual([-30, 30]);
});

describe("text on the canvas", () => {
  it("adds, rewrites, clears and leaves alone free text", () => {
    const entry = { id: "t", point: [5, 6] as const, value: "Hello", style: { fontSize: 20 } };
    const s = applyText(emptyScene(), entry);
    expect(get(s, "t")).toMatchObject({ x: 5, y: 6, text: "Hello", height: 25 });
    expect(applyText(s, entry)).toBe(s);
    expect(get(applyText(s, { ...entry, value: "Hello\nthere" }), "t").height).toBe(50);
    expect(get(applyText(s, { ...entry, value: " " }), "t").isDeleted).toBe(true);
    const empty = emptyScene();
    expect(applyText(empty, { ...entry, value: "  " })).toBe(empty);
    const older = scene({ ...get(s, "t"), originalText: undefined } as SceneElement);
    expect(applyText(older, entry)).toBe(older);
  });
  it("labels a shape, with the look asked for or the shape's own", () => {
    const s = scene(rectangle(0, 0, 100, 60, { id: "a", strokeColor: CORAL }));
    const entry = { id: "l", point: [0, 0] as const, containerId: "a", value: "Hi" };
    expect(labelOf(applyText(s, entry), "a")).toMatchObject({ id: "l", strokeColor: CORAL });
    const styled = applyText(s, { ...entry, style: { strokeColor: SCENE_BLACK } });
    expect(labelOf(styled, "a")?.strokeColor).toBe(SCENE_BLACK);
  });
  it("wraps text whose width was set by hand", () => {
    const s = scene(text(0, 0, "x", { id: "t", autoResize: false, width: 60, fontSize: 10 }));
    const edited = editText(s, "t", "one two three");
    expect(get(edited, "t")).toMatchObject({
      text: "one two\nthree",
      originalText: "one two three",
      width: 60,
    });
    const { lineHeight: _, ...plain } = text(0, 0, "x", { id: "t", fontSize: 10 });
    expect(get(editText(scene(plain as SceneElement), "t", "y"), "t").height).toBe(12.5);
  });
  it("measures with the browser's own font, and estimates without one", async () => {
    const context = { font: "", measureText: (row: string) => ({ width: row.length * 7 }) };
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
    const { measureRow } = await import("../src/apps/whiteboard/lib/text-metrics");
    expect(measureRow("abc", { fontSize: 20, fontFamily: 3 })).toBe(21);
    expect(context.font).toBe("20px monospace");
    measureRow("abc", {});
    expect(context.font).toBe("24px sans-serif");
    vi.resetModules();
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    const other = await import("../src/apps/whiteboard/lib/text-metrics");
    expect(other.measureRow("ab", { fontSize: 10 })).toBe(13);
  });
});

describe("styles", () => {
  const note = () => rectangle(0, 0, 100, 100, { id: "n", customData: NOTE_DATA });
  it("offers only what a kind of shape can show", () => {
    expect(stylesFor("image")).toEqual(["opacity"]);
    expect(stylesFor("rectangle")).toContain("rounded");
    expect(stylesFor("ellipse")).toContain("fillStyle");
    expect(stylesFor("arrow")).toContain("endArrowhead");
    expect(stylesFor("line")).not.toContain("backgroundColor");
    expect(stylesFor("text")).toContain("fontSize");
    expect(kindOf(note())).toBe("note");
    expect(kindOf(rectangle(0, 0, 1, 1))).toBe("rectangle");
    expect(kindOf(text(0, 0, "x"))).toBe("text");
    expect(elementStyle(DEFAULT_DRAW_STYLE, "freedraw")).toEqual({
      strokeColor: INK,
      strokeWidth: 2,
      opacity: 100,
    });
    expect(elementStyle({ rounded: true }, "rectangle")).toEqual({ roundness: { type: 3 } });
    expect(elementStyle({ rounded: false }, "rectangle")).toEqual({ roundness: null });
  });
  it("reads a shape's look, whatever it leaves out", () => {
    const { fillStyle: _, ...bare } = rectangle(0, 0, 1, 1, { roughness: 2, strokeWidth: 4 });
    expect(styleOf(bare as SceneElement)).toMatchObject({
      fillStyle: "solid",
      roughness: 1,
      strokeWidth: 4,
      rounded: false,
    });
    expect(styleOf(rectangle(0, 0, 1, 1, { roundness: { type: 3 } })).rounded).toBe(true);
  });
  it("shows the usual look for a shape whose own is nonsense", () => {
    const nonsense = { toString: 0, valueOf: 0 };
    const odd = {
      ...rectangle(0, 0, 1, 1),
      roughness: nonsense,
      textAlign: nonsense,
      startArrowhead: nonsense,
      endArrowhead: null,
    } as unknown as SceneElement;
    expect(styleOf(odd)).toMatchObject({
      roughness: 0,
      textAlign: "left",
      startArrowhead: null,
      endArrowhead: null,
    });
    const words = { ...text(0, 0, "x", { id: "t" }), originalText: nonsense } as SceneElement;
    expect(get(restyle(scene(words), ["t"], { fontSize: 36 }), "t").text).toBe("x");
  });
  it("restyles shapes, labels and notes each in their own way", () => {
    let s = scene(
      rectangle(0, 0, 100, 60, { id: "a" }),
      note(),
      freedraw(0, 0, [[0, 0]], { id: "p" }),
    );
    s = setLabel(setLabel(s, "a", "Hi", { labelId: "al" }), "n", "Note", { labelId: "nl" });
    const red = restyle(s, ["a", "n", "p"], { strokeColor: CORAL, textAlign: "right" });
    for (const id of ["a", "al", "nl", "p"]) expect(get(red, id).strokeColor).toBe(CORAL);
    expect(get(red, "n").strokeColor).toBe(INK);
    expect(get(red, "al").textAlign).toBe("center");
    const free = scene(text(0, 0, "x", { id: "t" }));
    expect(get(restyle(free, ["t"], { textAlign: "right" }), "t").textAlign).toBe("right");
    expect(hasText(s, ["a"])).toBe(true);
    expect(hasText(s, ["p"])).toBe(false);
  });
  it("measures text again at a new size, grows its shape and moves the arrow with it", () => {
    let s = scene(
      rectangle(0, 0, 100, 40, { id: "a" }),
      text(300, 0, "free", { id: "t", fontSize: 20 }),
      arrow(
        100,
        20,
        [
          [0, 0],
          [200, 0],
        ],
        { id: "arrow" },
      ),
      { ...text(0, 0, "gone", { id: "gone" }), isDeleted: true },
    );
    s = attachArrow(setLabel(s, "a", "Hi", { labelId: "l" }), "arrow", "startBinding", "a");
    const { originalText: _, ...old } = text(0, 0, "old", { id: "old" });
    s = { ...s, elements: [...s.elements, old as SceneElement] };
    const big = restyle(s, ["a", "t", "gone", "old"], { fontSize: 36 });
    expect(get(big, "t")).toMatchObject({ fontSize: 36, height: 45 });
    expect(get(big, "a").height).toBe(55);
    expect(get(big, "arrow").y).not.toBe(get(s, "arrow").y);
    expect(get(big, "old").height).toBe(45);
  });
});

describe("pictures", () => {
  const picture = (type: string, size = 10) => new Blob([new Uint8Array(size)], { type });
  function browser({ width = 3200, height = 1600, sizes = [10], type = "" } = {}) {
    const drawn: number[] = [];
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close }));
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toBlob(done: (blob: Blob) => void, asked: string) {
          drawn.push(this.width);
          done(picture(type || asked, sizes[drawn.length - 1] ?? sizes.at(-1)));
        },
      }),
    });
    return { drawn, close };
  }
  it("draws a small picture again as a PNG, whatever it carries, at a workable size", async () => {
    // It used to be kept byte for byte, with any place and camera details in it.
    const { drawn, close } = browser();
    const source = new Blob([new Uint8Array(10).fill(7)], { type: "image/png" });
    const image = await readImage(source);
    expect(drawn).toEqual([3200]);
    expect(image).toMatchObject({ width: 480, height: 240, file: { mimeType: "image/png" } });
    expect(image.id).toMatch(/^[\da-f]{40}$/);
    expect(image.file.dataURL).toBe("data:image/png;base64,AAAAAAAAAAAAAA==");
    expect(close).toHaveBeenCalledOnce();
  });
  it("draws photos again, without their place and camera details", async () => {
    const { drawn } = browser({ width: 100, height: 50 });
    const image = await readImage(picture("image/jpeg"));
    expect(drawn).toEqual([100]);
    expect(image).toMatchObject({ width: 100, height: 50, file: { mimeType: "image/jpeg" } });
  });
  it("keeps only a moving picture as it is", async () => {
    const word = (value: string) => [...value].map((c) => c.charCodeAt(0));
    const chunk = (name: string, size = 0) => [0, 0, 0, size, ...word(name), ...Array(size + 4)];
    const png = (...chunks: number[][]) => [...Array(8).fill(0), ...chunks.flat()];
    const webp = (kind: string, flags: number) => [
      ...Array(12).fill(0),
      ...word(kind),
      0,
      0,
      0,
      0,
      flags,
    ];
    const cases: [string, number[], boolean][] = [
      ["image/gif", [1], true],
      ["image/png", png(chunk("IHDR", 13), chunk("acTL", 8), chunk("IDAT")), true],
      ["image/png", png(chunk("IHDR", 13), chunk("IDAT"), chunk("acTL", 8)), false],
      ["image/png", png(chunk("IHDR", 13)), false],
      ["image/webp", webp("VP8X", 2), true],
      ["image/webp", webp("VP8X", 8), false],
      ["image/webp", webp("VP8 ", 2), false],
      ["image/jpeg", [1], false],
    ];
    for (const [type, bytes, kept] of cases) {
      const { drawn } = browser();
      await readImage(new Blob([new Uint8Array(bytes)], { type }));
      expect([type, drawn.length === 0]).toEqual([type, kept]);
    }
  });
  it("falls back to a smaller picture when a PNG no longer fits", async () => {
    browser({ sizes: [IMAGE_BYTES + 1, 10] });
    expect((await readImage(picture("image/png"))).file.mimeType).toBe("image/webp");
  });
  it("shrinks a large picture until it fits, and says when it can't", async () => {
    const { drawn } = browser({ sizes: [IMAGE_BYTES + 1, 40_000] });
    const image = await readImage(picture("image/png", IMAGE_BYTES + 1));
    expect(drawn).toEqual([1600, 1120]);
    expect(image.file.mimeType).toBe("image/webp");
    browser({ sizes: [IMAGE_BYTES + 1] });
    await expect(readImage(picture("image/heic"))).rejects.toThrow("too large");
    browser({ type: "image/bmp" });
    await expect(readImage(picture("image/bmp"))).rejects.toThrow("too large");
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    await expect(readImage(picture("image/heic"))).rejects.toThrow("too large");
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("bad");
    });
    await expect(readImage(picture("text/plain"))).rejects.toThrow("can't be opened");
  });
});
it("draws the sample boards with labels and an attached arrow", async () => {
  const { sampleScenes } = await import("../src/apps/whiteboard/demo/sample");
  const [harbour] = sampleScenes();
  const then = harbour?.scene.elements.find((e) => e.id === "then");
  expect(then).toMatchObject({
    startBinding: { elementId: "next" },
    endBinding: { elementId: "quay" },
  });
  expect(addElement(harbour?.scene as Scene, rectangle(0, 0, 1, 1)).elements).toHaveLength(8);
});

describe("unsaved boards kept in this browser", () => {
  const root = "https://pod.example/";
  const store = () => {
    const map = new Map<string, string>();
    return {
      map,
      get length() {
        return map.size;
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
  };
  const draft = (id: string, elements: SceneElement[] = [], more: Partial<Board> = {}): Board => ({
    id,
    title: id,
    descriptor: id,
    blob: "",
    etag: null,
    descriptorEtag: null,
    metadata: { sceneDocument: "" },
    scene: scene(...elements),
    ...more,
  });
  const ids = (drafts: BoardDrafts) => drafts.read().map((b) => b.id);

  it("keeps one tab's board when another tab saves its own", () => {
    // All boards shared one key, so the second tab's clean save removed the first tab's work.
    const storage = store();
    const [a, b] = [1, 2].map(() => new BoardDrafts(storage, "me", root)) as [
      BoardDrafts,
      BoardDrafts,
    ];
    a.write(draft("a"));
    b.write(draft("b"));
    b.remove("b");
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a"]);
    b.remove("a");
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a"]);
    // A tab that has read the other's work may clear it, unless it has changed since.
    expect(ids(b)).toEqual(["a"]);
    a.write(draft("a", [rectangle(0, 0, 1, 1)]));
    b.remove("a");
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a"]);
    expect(b.read({ has: () => true })).toEqual([]);
    b.remove("a");
    expect(ids(b)).toEqual(["a"]);
    b.remove("a");
    expect(ids(b)).toEqual([]);
  });
  it("still opens boards stored under the one key they used to share", () => {
    const storage = store();
    const old = (b: Board) => {
      const { scene: drawn, ...rest } = b;
      return { ...rest, json: JSON.stringify(drawn) };
    };
    const shared = `whiteboard.drafts.v1:me:${encodeURIComponent(root)}`;
    const put = () =>
      storage.setItem(
        shared,
        JSON.stringify({ owner: "me", root, boards: [old(draft("a")), old(draft("b"))] }),
      );
    put();
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a", "b"]);
    expect(storage.getItem(shared)).toBeNull();
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a", "b"]);
    const tab = new BoardDrafts(storage, "me", root);
    tab.read();
    tab.write(draft("a", [], { title: "Newer" }));
    put();
    const read = new BoardDrafts(storage, "me", root).read();
    expect(read.map((b) => b.title).sort()).toEqual(["Newer", "b"]);
  });
  it("keeps boards under the shared key until each is stored under its own", () => {
    // The shared key went first, so boards the browser refused to store again were lost.
    const storage = store();
    const shared = `whiteboard.drafts.v1:me:${encodeURIComponent(root)}`;
    const old = (id: string) => ({ ...draft(id), json: JSON.stringify(scene()) });
    storage.setItem(
      shared,
      JSON.stringify({ owner: "me", root, boards: [old("a"), old("b"), old("c")] }),
    );
    const refusing = {
      ...storage,
      get length() {
        return storage.length;
      },
      setItem(key: string, value: string) {
        if (key.endsWith(":b") || key.endsWith(":c")) throw new Error("quota");
        storage.setItem(key, value);
      },
    };
    const tab = new BoardDrafts(refusing, "me", root);
    expect(ids(tab)).toEqual(["a", "b", "c"]);
    expect(JSON.parse(storage.getItem(shared) as string).boards).toMatchObject([
      { id: "b" },
      { id: "c" },
    ]);
    // Nor does it go because this tab holds a newer version that isn't stored.
    expect(tab.read({ has: (id) => id === "b" }).map((b) => b.id)).toEqual(["a", "c"]);
    tab.write(draft("a", [rectangle(0, 0, 1, 1)]));
    expect(JSON.parse(storage.getItem(shared) as string).boards).toHaveLength(2);
    // One the pod has since taken doesn't come back.
    tab.remove("b");
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual(["a", "c"]);
    expect(storage.getItem(shared)).toBeNull();
    // What isn't a list of boards is left alone, and doesn't stop a write.
    storage.setItem(shared, "broken");
    expect(new BoardDrafts(storage, "me", root).write(draft("d"))).toBe(true);
  });
  it("writes beside another tab's copy of the same board, not over it", () => {
    const storage = store();
    const words = (value: string) => draft("a", [text(0, 0, value)]);
    const said = (boards: Board[]) => boards.map((b) => b.scene.elements[0]?.text);
    const tab = () => new BoardDrafts(storage, "me", root);
    const [closed, here] = [tab(), tab()];
    here.read();
    closed.write(words("Theirs"));
    here.write(words("Mine"));
    here.write(words("Mine, longer"));
    expect(
      said(
        [...storage.map.values()].flatMap((raw) => {
          if (!raw.startsWith("{")) return [];
          return [{ scene: JSON.parse(JSON.parse(raw).boards[0].json) } as Board];
        }),
      ),
    ).toEqual(["Theirs", "Mine, longer"]);
    // One copy of a board at a time; the next once that one is done with.
    const next = tab();
    expect(said(next.read())).toEqual(["Theirs"]);
    next.remove("a");
    expect(said(next.read())).toEqual(["Mine, longer"]);
    here.remove("a");
    expect(next.read()).toEqual([]);
  });
  it("ignores a board filed under another's key, and storage that is blocked", () => {
    const storage = store();
    new BoardDrafts(storage, "me", root).write(draft("a"));
    const [name, raw] = [...storage.map].find(([key]) => key.endsWith(":a")) as [string, string];
    storage.setItem(name.replace(/a$/, "z"), raw);
    storage.setItem(name, raw.replace('"title":"a"', '"title":"a","awaiting":[1]'));
    expect(ids(new BoardDrafts(storage, "me", root))).toEqual([]);
    const blocked = new BoardDrafts(
      {
        getItem() {
          throw new Error("blocked");
        },
        setItem() {},
        removeItem() {},
      },
      "me",
      root,
    );
    expect(blocked.read()).toEqual([]);
    const unlisted = { getItem: () => null, setItem() {}, removeItem() {} };
    for (const storage of [unlisted, { ...unlisted, length: 1 }])
      expect(new BoardDrafts(storage, "me", root).read()).toEqual([]);
    expect(() => blocked.remove("a")).not.toThrow();
  });
  it("leaves pictures the pod already has out of a heavy copy, and puts them back", () => {
    // A board with ten pictures used to fill the browser's storage, so no edit was kept.
    const storage = store();
    const drafts = new BoardDrafts(storage, "me", root);
    const files = Object.fromEntries(
      ["p", "q", "new"].map((id) => [id, { dataURL: id.repeat(PICTURE_ROOM / 2 + 1) }]),
    );
    const pictures = ["p", "q", "new"].map((id) => imageReference(0, 0, 5, 5, id));
    const board = draft("a", pictures);
    board.scene.files = { ...files, odd: null };
    drafts.write(board, new Set(["p"]));
    expect(drafts.read()[0]).toMatchObject({ scene: { files } });
    expect(drafts.read()[0]?.awaiting).toBeUndefined();
    drafts.write(board, new Set(["p", "q", "odd"]));
    const [kept] = drafts.read() as [Board];
    expect(kept.awaiting).toEqual(["p", "q", "odd"]);
    expect(Object.keys(kept.scene.files)).toEqual(["new"]);
    expect(storage.map.size).toBe(2);
    // Another edit before the pod answers still knows what is missing.
    drafts.write(kept, new Set());
    expect(drafts.read()[0]?.awaiting).toEqual(["p", "q", "odd"]);
    const whole = fillPictures(kept.scene, files);
    expect(whole.files).toEqual(files);
    expect(fillPictures(whole, files)).toBe(whole);
  });
  it("keeps no text of shapes that were deleted", () => {
    const storage = store();
    const gone = { ...text(0, 0, "Secret"), isDeleted: true };
    new BoardDrafts(storage, "me", root).write(draft("a", [gone]));
    expect([...storage.map.values()].join()).not.toContain("Secret");
  });
});

describe("saving after a failure", () => {
  it("tries again after the next edit, waiting longer each time, and not later for more edits", async () => {
    // One failure used to turn saving off for good, with no Retry button after the next edit.
    vi.useFakeTimers();
    try {
      const save = vi.fn().mockRejectedValue(new Error("503"));
      const states: string[] = [];
      const board = { id: "a", descriptor: "", scene: emptyScene() } as Board;
      const writer = new BoardAutosave({ save, read: vi.fn() }, board, (s) => states.push(s), 100);
      writer.adopt({ ...board, descriptor: "address" });
      writer.adopt({ ...board, descriptor: "another" });
      const gone = { ...text(0, 0, "Secret"), isDeleted: true };
      writer.update(scene(gone));
      await vi.advanceTimersByTimeAsync(100);
      expect(states.at(-1)).toBe("error");
      expect(save.mock.lastCall?.[0]).toMatchObject({ descriptor: "address" });
      expect(save.mock.lastCall?.[1].elements).toEqual([]);
      writer.update(emptyScene());
      await vi.advanceTimersByTimeAsync(150);
      writer.update(emptyScene());
      expect(save).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(50);
      expect(save).toHaveBeenCalledTimes(2);
      expect(states.at(-1)).toBe("error");
      save.mockImplementation(async (b: Board, next: Scene) => ({ ...b, scene: next }));
      writer.update(emptyScene());
      await vi.advanceTimersByTimeAsync(400);
      expect(states.at(-1)).toBe("saved");
    } finally {
      vi.useRealTimers();
    }
  });
  it("sends nothing over another version until the person has chosen", async () => {
    const save = vi
      .fn()
      .mockRejectedValue(new StorageError("precondition-failed", { method: "PUT", url: "a" }));
    const board = { id: "a", descriptor: "a", scene: emptyScene() } as Board;
    const writer = new BoardAutosave({ save, read: vi.fn() }, board, () => {}, 1);
    writer.update(emptyScene());
    await writer.flush();
    writer.update(emptyScene());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(save).toHaveBeenCalledTimes(1);
  });
});

it("edits a board full of shapes that were deleted long ago", () => {
  // Deleted shapes and undone steps counted, so a well-used board filled up for good.
  const gone = Array.from({ length: LIMITS.elements }, (_, i) => ({
    ...rectangle(0, 0, 1, 1, { id: `gone-${i}` }),
    isDeleted: true,
  }));
  const opened = history(scene(...gone));
  expect(opened.present.elements).toEqual([]);
  let state = commit(opened, addElement(opened.present, rectangle(0, 0, 1, 1, { id: "a" })));
  state = commit(state, deleteElements(state.present, ["a"]));
  expect(state.present.elements).toEqual([]);
  expect(undo(state).present.elements).toMatchObject([{ id: "a", isDeleted: false }]);
});
