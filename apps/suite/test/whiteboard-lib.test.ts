// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  arrow,
  attachArrow,
  emptyScene,
  freedraw,
  imageReference,
  labelOf,
  rectangle,
  type Scene,
  type SceneElement,
  setLabel,
  text,
} from "@jeswr/excalidraw-scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boardHref, boardInAddress, showInAddress } from "../src/apps/whiteboard/lib/address";
import {
  boardUpdated,
  recentBoards,
  searchBoards,
  shapeCount,
  updatedLabel,
} from "../src/apps/whiteboard/lib/boards";
import { pickShapes, shapesFromText, shapesToText } from "../src/apps/whiteboard/lib/clipboard";
import { IMAGE_BYTES, readImage } from "../src/apps/whiteboard/lib/images";
import {
  DEFAULT_PREFERENCES,
  readPreferences,
  writePreferences,
} from "../src/apps/whiteboard/lib/preferences";
import type { Board } from "../src/apps/whiteboard/lib/repository";
import { fitView, squareOff, straighten } from "../src/apps/whiteboard/lib/viewport";
import { applyText, editText } from "../src/apps/whiteboard/state/history";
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
    expect(updatedLabel(now - 1000, now)).toBe("Today");
    expect(updatedLabel(now - day, now)).toBe("Yesterday");
    expect(updatedLabel(now - 10 * day, now)).toBe("13 Dec");
    expect(updatedLabel(now - 400 * day, now)).toBe("18 Nov 2025");
    expect(updatedLabel(Date.now())).toBe("Today");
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
  it("counts a shape and its label once", () => {
    const s = setLabel(scene(rectangle(0, 0, 100, 100, { id: "a" })), "a", "Hi");
    expect(shapeCount(s)).toBe(1);
  });
});

describe("the open board in the address", () => {
  it("adds a step for Back, or replaces one, only when the board changes", () => {
    expect(boardInAddress()).toBeNull();
    showInAddress("x");
    const location = { search: "", pathname: "/whiteboard" };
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
    showInAddress(id);
    expect(go).toHaveBeenCalledTimes(1);
    showInAddress(null, "replace");
    expect(replace).toHaveBeenCalledWith(null, "", "/whiteboard");
    expect(boardInAddress()).toBeNull();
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
    expect(shapesFromText(shapesToText(copied))?.elements).toEqual(copied.elements);
  });
  it("tells shapes from ordinary text, and refuses damaged ones", () => {
    const { elements } = scene(rectangle(0, 0, 1, 1));
    expect(shapesFromText(JSON.stringify({ type: "excalidraw", elements }))?.elements).toEqual(
      elements,
    );
    expect(shapesFromText("Buy bread")).toBeNull();
    expect(shapesFromText("{ not json")).toBeNull();
    expect(shapesFromText('{"type":"other"}')).toBeNull();
    expect(shapesFromText('{"type":"excalidraw/clipboard","elements":[{}]}')).toBeNull();
  });
});

it("keeps how this browser shows boards, and copes when it can't", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  writePreferences({ grid: false, snap: true });
  expect(readPreferences()).toEqual({ grid: false, snap: true });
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
    const s = scene(rectangle(0, 0, 100, 60, { id: "a", strokeColor: "#ff0000" }));
    const entry = { id: "l", point: [0, 0] as const, containerId: "a", value: "Hi" };
    expect(labelOf(applyText(s, entry), "a")).toMatchObject({ id: "l", strokeColor: "#ff0000" });
    const styled = applyText(s, { ...entry, style: { strokeColor: "#000000" } });
    expect(labelOf(styled, "a")?.strokeColor).toBe("#000000");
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
      strokeColor: "#202124",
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
  it("restyles shapes, labels and notes each in their own way", () => {
    let s = scene(
      rectangle(0, 0, 100, 60, { id: "a" }),
      note(),
      freedraw(0, 0, [[0, 0]], { id: "p" }),
    );
    s = setLabel(setLabel(s, "a", "Hi", { labelId: "al" }), "n", "Note", { labelId: "nl" });
    const red = restyle(s, ["a", "n", "p"], { strokeColor: "#e03131", textAlign: "right" });
    for (const id of ["a", "al", "nl", "p"]) expect(get(red, id).strokeColor).toBe("#e03131");
    expect(get(red, "n").strokeColor).toBe("#202124");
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
  it("keeps a small picture as it is, placed at a workable size", async () => {
    const { drawn, close } = browser();
    const image = await readImage(picture("image/png"));
    expect(drawn).toEqual([]);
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
