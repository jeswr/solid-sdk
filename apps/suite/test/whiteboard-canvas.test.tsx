// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import {
  addElement,
  emptyScene,
  imageReference,
  LIMITS,
  parseScene,
  rectangle,
  SCENE_BACKGROUNDS,
  SCENE_NOTE_FILL,
  type Scene,
  serializeScene,
  text,
} from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { BoardList } from "../src/apps/whiteboard/components/board-list";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import { PASTED_TEXT } from "../src/apps/whiteboard/lib/clipboard";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";

const { act, cleanup, fireEvent, render, screen, within } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(cleanup);
HTMLElement.prototype.setPointerCapture = () => {};

const url = "https://pod.example/whiteboards/plan.ttl";
const boardOf = (scene: Scene, more: Partial<Board> = {}) =>
  ({
    id: url,
    descriptor: url,
    title: "Plan",
    metadata: { sceneDocument: "" },
    scene,
    ...more,
  }) as unknown as Board;
/** An open board, with what it last handed over to be kept. */
function open(scene = emptyScene()) {
  const retain = vi.fn();
  const editor = (board: Board, key = "open") => (
    <BoardEditor
      key={key}
      board={board}
      repository={
        {
          save: async (saved: Board, next: Scene) => ({ ...saved, scene: next }),
        } as unknown as BoardAccess
      }
      onBack={() => {}}
      onChange={() => {}}
      retain={retain}
      onCopy={() => {}}
      hasDraft={false}
    />
  );
  const { rerender, unmount } = render(editor(boardOf(scene)));
  const kept = () => (retain.mock.lastCall as [Board])[0].scene;
  return {
    kept,
    live: () => kept().elements.filter((e) => !e.isDeleted),
    show: (board: Board, key?: string) => rerender(editor(board, key)),
    unmount,
  };
}
const canvas = () => screen.getByRole("application", { name: "Whiteboard canvas" });
const key = (name: string, more: object = {}) =>
  fireEvent.keyDown(canvas(), { key: name, ...more });
const box = () => screen.getByLabelText(/^(Text|Label)$/) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
it("takes the focus when a board opens, so the tool keys work at once", async () => {
  open();
  await vi.waitFor(() => expect(document.activeElement).toBe(canvas()));
});
it("leaves the focus where the person has put it", async () => {
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  open();
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(document.activeElement).toBe(field);
  field.remove();
});
const names = () =>
  screen.queryAllByRole("button", { name: /^\d+\. / }).map((b) => b.textContent ?? "");
const one = (style = {}) =>
  addElement(emptyScene(), rectangle(0, 0, 200, 100, { id: "a", ...style }));
const choose = (index = 0) =>
  fireEvent.click(screen.getAllByRole("button", { name: /^\d+\. / })[index] as Element);
const clipboard = (words: string, files: File[] = []) => ({
  clipboardData: { getData: () => words, files, items: [], types: ["text/plain"], setData() {} },
});

it.each([
  375, 700,
])("fits the whole selection between zoom and both tool rows at %i pixels", (width) => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    open(addElement(emptyScene(), rectangle(0, 0, 170, 1600)));
    Object.defineProperties(canvas(), {
      clientWidth: { value: width },
      clientHeight: { value: 800 },
    });
    choose();
    expect(screen.getByRole("button", { name: "Style" })).toBeTruthy();
    Object.defineProperty(document.querySelector(".wb-quick"), "offsetTop", { value: 630 });
    Object.defineProperties(document.querySelector(".wb-view"), {
      offsetTop: { value: 8 },
      offsetHeight: { value: 52 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fit drawing" }));
    const view = canvas().querySelector(".wb-svg > g")?.getAttribute("transform") ?? "";
    const [, top, zoom] = (view.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(top).toBeGreaterThanOrEqual(64);
    expect((top as number) + (zoom as number) * 1600).toBeLessThanOrEqual(800 - 176);
  } finally {
    vi.stubGlobal("matchMedia", window.matchMedia);
  }
});

it("keeps the next flowchart handle above both rows of phone controls", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(375);
  const height = vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(788);
  try {
    open();
    key("r");
    key("Enter");
    const toolsTop = 619;
    Object.defineProperty(document.querySelector(".wb-quick"), "offsetTop", { value: toolsTop });
    key("ArrowDown", { code: "ArrowDown", ctrlKey: true });
    fireEvent.keyDown(box(), { key: "Escape" });
    const view = canvas().querySelector(".wb-svg > g")?.getAttribute("transform") ?? "";
    const [, top, zoom] = (view.match(/-?[\d.]+/g) ?? []).map(Number);
    const handle = canvas().querySelector('[data-grow="s"] circle');
    expect(handle).not.toBeNull();
    const y = Number(handle?.getAttribute("cy")) + Number(handle?.getAttribute("r"));
    expect(Number(top) + Number(zoom) * y).toBeLessThan(toolsTop);
  } finally {
    width.mockRestore();
    height.mockRestore();
    vi.stubGlobal("matchMedia", window.matchMedia);
  }
});

it("keeps half-typed text when the page goes away or the board is left", () => {
  // Typing used to sit in a dialog, and was lost unless it was saved there.
  const { kept, unmount } = open();
  key("t");
  key("Enter");
  type("Half a thou");
  fireEvent(window, new Event("pagehide"));
  expect(kept().elements).toMatchObject([{ type: "text", text: "Half a thou" }]);
  type("Half a thought");
  unmount();
  expect(kept().elements).toMatchObject([{ text: "Half a thought" }]);
});

it("keeps the text box open, with its words, when a new board gets its address in the pod", () => {
  const { show, live } = open();
  show(boardOf(emptyScene(), { id: "local:1", descriptor: "" }), "new");
  key("t");
  key("Enter");
  type("Still typ");
  show(boardOf(emptyScene()), "new");
  expect(box().value).toBe("Still typ");
  type("Still typing");
  fireEvent.keyDown(box(), { key: "Escape" });
  expect(live()).toMatchObject([{ text: "Still typing" }]);
  expect(live()).toHaveLength(1);
});

it("writes inside a shape with Enter, moves the words with it and deletes them with it", () => {
  const { live } = open(one());
  choose();
  key("Enter");
  type("Ferry");
  fireEvent.keyDown(box(), { key: "Escape" });
  expect(live()).toMatchObject([
    { id: "a", boundElements: [{ type: "text" }] },
    { type: "text", containerId: "a", originalText: "Ferry" },
  ]);
  const before = live()[1]?.x ?? 0;
  key("ArrowRight");
  expect(live()[1]?.x).toBeGreaterThan(before);
  expect(names()).toHaveLength(1);
  key("Delete");
  expect(live()).toEqual([]);
  key("z", { ctrlKey: true });
  expect(names()[0]).toContain("Ferry");
});

it("adds a sticky note ready to write on, and undoes the note and its words", () => {
  const { live } = open();
  key("n");
  key("Enter");
  type("Buy bulbs");
  fireEvent.keyDown(box(), { key: "Escape" });
  expect(names()[0]).toMatch(/sticky note “Buy bulbs”/);
  // An ordinary Excalidraw rectangle and its text.
  expect(live().map((e) => e.type)).toEqual(["rectangle", "text"]);
  key("z", { ctrlKey: true });
  key("z", { ctrlKey: true });
  expect(names()).toEqual([]);
});

it("connects two shapes with an arrow that follows when one moves", () => {
  const { live } = open(addElement(one(), rectangle(400, 0, 100, 100, { id: "b" })));
  key("a", { ctrlKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Connect with an arrow" }));
  const line = () => live().find((e) => e.type === "arrow");
  expect(line()).toMatchObject({
    startBinding: { elementId: "a" },
    endBinding: { elementId: "b" },
  });
  const width = line()?.width ?? 0;
  choose(1);
  key("ArrowRight", { shiftKey: true });
  expect(line()?.width).toBeGreaterThan(width);
});

it("leaves a locked shape alone until it is unlocked", () => {
  const { live } = open(one());
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Lock" }));
  expect(live()[0]?.locked).toBe(true);
  key("Delete");
  expect(live()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  key("Delete");
  expect(live()).toEqual([]);
});

it("pastes words as text and shapes as shapes", () => {
  const { live } = open(one());
  fireEvent.paste(canvas(), clipboard("Words from elsewhere"));
  expect(live().at(-1)).toMatchObject({ type: "text", text: "Words from elsewhere" });
  const copied = JSON.stringify({ type: "excalidraw/clipboard", elements: one().elements });
  fireEvent.paste(canvas(), clipboard(copied));
  expect(live().at(-1)).toMatchObject({ type: "rectangle", width: 200 });
  expect(live().at(-1)?.id).not.toBe("a");
});

it("styles the chosen shape with swatches, and the next shape with the same choices", () => {
  const { live } = open(one());
  choose();
  const fills = screen.getByRole("group", { name: "Fill colour" });
  fireEvent.click(within(fills).getByRole("button", { name: "Yellow" }));
  fireEvent.click(screen.getByRole("button", { name: "Dashed line" }));
  fireEvent.click(screen.getByRole("button", { name: "By hand" }));
  const look = { backgroundColor: SCENE_NOTE_FILL, strokeStyle: "dashed", roughness: 1 };
  expect(live()[0]).toMatchObject(look);
  key("Escape");
  key("d");
  key("Enter");
  expect(live().at(-1)).toMatchObject({ type: "diamond", ...look });
});

it("carries parts of an Excalidraw file it doesn't draw through an edit", () => {
  const file = JSON.stringify({
    ...JSON.parse(
      serializeScene(one({ customData: { theirs: [1, null] }, link: "https://a.example" })),
    ),
    libraryItems: [{ status: "published" }],
    elements: [
      ...one({ customData: { theirs: [1, null] }, future: { deep: true } }).elements,
      { id: "embed", type: "embeddable", x: 1, y: 2, novel: ["kept"] },
    ],
  });
  const { kept } = open(parseScene(file));
  choose();
  key("Enter");
  type("Label");
  fireEvent.keyDown(box(), { key: "Escape" });
  key("ArrowDown");
  const out = JSON.parse(serializeScene(kept()));
  expect(out.libraryItems).toEqual([{ status: "published" }]);
  expect(out.elements[0]).toMatchObject({
    y: 1,
    customData: { theirs: [1, null] },
    future: { deep: true },
  });
  expect(out.elements).toContainEqual({
    id: "embed",
    type: "embeddable",
    x: 1,
    y: 2,
    novel: ["kept"],
  });
});

it("shows every shortcut on request", () => {
  open();
  key("?");
  const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  expect(within(dialog).getByText("Sticky note")).toBeTruthy();
});

it("lists only the boards the header's search asks for, and offers to clear it", () => {
  const written = addElement(emptyScene(), text(0, 0, "Tulips"));
  const onSearch = vi.fn();
  const list = (query: string) => (
    <BoardList
      boards={[
        boardOf(written, { id: "1", title: "Garden" }),
        boardOf(emptyScene(), { id: "2", title: "Kitchen" }),
      ]}
      ready
      keyOf={({ id }) => id}
      query={query}
      onSearch={onSearch}
      onNew={() => {}}
      onOpen={() => {}}
      onCreate={() => {}}
      onExport={() => {}}
      onRename={() => {}}
      onDelete={() => {}}
    />
  );
  const { rerender } = render(list("tulip"));
  const found = () => screen.queryAllByRole("article").map((a) => a.getAttribute("aria-label"));
  expect(found()).toEqual(["Garden"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear search: tulip" }));
  expect(onSearch).toHaveBeenCalledWith("");
  rerender(list("kitch"));
  expect(found()).toEqual(["Kitchen"]);
  rerender(list("nothing"));
  expect(found()).toEqual([]);
  rerender(list(""));
  expect(found()).toHaveLength(2);
});

const at = (x: number, y = 130, more = {}) => ({
  button: 0,
  pointerId: 1,
  clientX: x,
  clientY: y,
  ...more,
});
const press = (x: number, y?: number, more?: object) =>
  fireEvent.pointerDown(canvas(), at(x, y, more));
const move = (x: number, y?: number) => fireEvent.pointerMove(canvas(), at(x, y));
const lift = (x: number, y?: number, more?: object) =>
  fireEvent.pointerUp(canvas(), at(x, y, more));
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const filled = { backgroundColor: SCENE_BACKGROUNDS[0].hex };

it("adds a second sticky note, and a third", () => {
  // Every note shared one object, which a board file refuses: only the first appeared.
  open();
  for (const words of ["One", "Two", "Three"]) {
    key("n");
    key("Enter");
    type(words);
    fireEvent.keyDown(box(), { key: "Escape" });
  }
  expect(names()).toHaveLength(3);
});

it("says a board is full before any text is typed, and stays open", () => {
  // The first letter used to take the whole page down.
  const others = Array.from({ length: LIMITS.elements - 1 }, (_, i) => ({
    id: `their-${i}`,
    type: "future",
  }));
  const scene = one();
  open(parseScene(JSON.stringify({ ...scene, elements: [...scene.elements, ...others] })));
  key("t");
  key("Enter");
  expect(screen.queryByLabelText("Text")).toBeNull();
  choose();
  key("Enter");
  expect(screen.queryByLabelText("Label")).toBeNull();
  expect(names()).toHaveLength(1);
});

it("opens a board whose text and look hold nonsense", () => {
  const nonsense = { toString: 0, valueOf: 0 };
  const words = { ...text(0, 0, "Shown"), originalText: nonsense, textAlign: nonsense };
  open(
    parseScene(
      JSON.stringify({
        ...emptyScene(),
        elements: [words, { ...one().elements[0], roughness: nonsense }],
      }),
    ),
  );
  expect(names()[0]).toContain("Shown");
  choose(1);
  choose(0);
  key("Enter");
  expect(box().value).toBe("Shown");
});

it("keeps a picture that finishes loading while a shape is being dragged", async () => {
  // Letting go put back the board as it was when the drag began, without the picture.
  vi.stubGlobal("createImageBitmap", async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { width: 10, height: 10, close() {} };
  });
  const { live } = open(one(filled));
  const gif = new File([new Uint8Array(9)], "a.gif", { type: "image/gif" });
  fireEvent.paste(canvas(), clipboard("", [gif]));
  press(130);
  move(160);
  key("z", { ctrlKey: true });
  key("Delete");
  await wait(100);
  expect(names()).toHaveLength(1);
  move(170);
  lift(170);
  await wait(0);
  expect(live()).toMatchObject([{ id: "a", x: 40 }, { type: "image" }]);
  key("z", { ctrlKey: true });
  key("z", { ctrlKey: true });
  expect(live()).toMatchObject([{ id: "a", x: 0 }]);
});

it("connects the two shapes chosen, not one that undo took away", () => {
  const { live } = open(
    addElement(one(filled), rectangle(300, 0, 100, 100, { id: "b", ...filled })),
  );
  key("r");
  key("Enter");
  key("z", { ctrlKey: true });
  for (const x of [130, 430]) {
    press(x, 130, { shiftKey: true });
    lift(x, 130, { shiftKey: true });
  }
  fireEvent.click(screen.getByRole("button", { name: "Connect with an arrow" }));
  expect(live().at(-1)).toMatchObject({
    startBinding: { elementId: "a" },
    endBinding: { elementId: "b" },
  });
});

it("leaves a locked shape where it is when its group, or a selection with it, is dragged", () => {
  const group = { groupIds: ["g"], ...filled };
  let scene = one(group);
  scene = addElement(scene, rectangle(300, 0, 100, 100, { id: "b", locked: true, ...group }));
  scene = addElement(scene, rectangle(600, 0, 100, 100, { id: "c", ...filled }));
  const { live } = open(scene);
  const places = () => live().map((e) => e.x);
  press(130);
  move(140);
  lift(140);
  expect(places()).toEqual([10, 300, 600]);
  // Pressed once a locked shape is chosen, to unlock it; then another is added to it.
  press(430);
  lift(430);
  press(730, 130, { shiftKey: true });
  move(740);
  lift(740);
  expect(places()).toEqual([10, 300, 610]);
});

it("refuses damaged shapes and very long text instead of writing them on the board", () => {
  open(one());
  const damaged = JSON.stringify({
    type: "excalidraw/clipboard",
    elements: [{ ...one().elements[0], strokeWidth: 500 }],
  });
  fireEvent.paste(canvas(), clipboard(damaged));
  fireEvent.paste(canvas(), clipboard("a ".repeat(PASTED_TEXT)));
  expect(names()).toHaveLength(1);
});

it("draws only the part of a picture that was kept, and turns it over", () => {
  const crop = { x: 10, y: 20, width: 30, height: 15, naturalWidth: 200, naturalHeight: 100 };
  const picture = { ...imageReference(0, 0, 60, 30, "p"), crop, scale: [-1, 1] };
  open({
    ...addElement(emptyScene(), picture),
    files: { p: { dataURL: "data:image/png;base64,AAAA" } },
  });
  const image = document.querySelector(".wb-svg image");
  expect(image?.getAttribute("width")).toBe("200");
  expect(image?.closest("svg:not(.wb-svg)")?.getAttribute("viewBox")).toBe("10 20 30 15");
  expect(image?.closest("g")?.getAttribute("transform")).toContain("translate(60 0) scale(-1 1)");
});
