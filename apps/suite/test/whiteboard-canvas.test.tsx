// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import {
  addElement,
  emptyScene,
  parseScene,
  rectangle,
  type Scene,
  serializeScene,
  text,
} from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { BoardList } from "../src/apps/whiteboard/components/board-list";
import { BoardEditor, type CarriedEditor } from "../src/apps/whiteboard/components/editor";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";

const { cleanup, fireEvent, render, screen, within } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(cleanup);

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
  const carry: { current: CarriedEditor | null } = { current: null };
  const editor = (board: Board, replaces?: string) => (
    <BoardEditor
      key={board.id}
      board={board}
      replaces={replaces}
      carry={carry}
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
    show: (board: Board, replaces?: string) => rerender(editor(board, replaces)),
    unmount,
  };
}
const canvas = () => screen.getByRole("application", { name: "Whiteboard canvas" });
const key = (name: string, more: object = {}) =>
  fireEvent.keyDown(canvas(), { key: name, ...more });
const box = () => screen.getByLabelText(/^(Text|Label)$/) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const names = () =>
  screen.queryAllByRole("button", { name: /^\d+\. / }).map((b) => b.textContent ?? "");
const one = (style = {}) =>
  addElement(emptyScene(), rectangle(0, 0, 200, 100, { id: "a", ...style }));
const choose = (index = 0) =>
  fireEvent.click(screen.getAllByRole("button", { name: /^\d+\. / })[index] as Element);
const clipboard = (words: string, files: File[] = []) => ({
  clipboardData: { getData: () => words, files, items: [], types: ["text/plain"], setData() {} },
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
  show(boardOf(emptyScene(), { id: "local:1", descriptor: "" }));
  key("t");
  key("Enter");
  type("Still typ");
  show(boardOf(emptyScene()), "local:1");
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
  const look = { backgroundColor: "#ffec99", strokeStyle: "dashed", roughness: 1 };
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

it("finds a board by its name or by what is written on it", () => {
  const written = addElement(emptyScene(), text(0, 0, "Tulips"));
  render(
    <BoardList
      boards={[
        boardOf(written, { id: "1", title: "Garden" }),
        boardOf(emptyScene(), { id: "2", title: "Kitchen" }),
      ]}
      ready
      onOpen={() => {}}
      onCreate={() => {}}
      onRename={() => {}}
      onDelete={() => {}}
    />,
  );
  const search = screen.getByRole("searchbox");
  const found = () => screen.queryAllByRole("article").map((a) => a.getAttribute("aria-label"));
  fireEvent.change(search, { target: { value: "tulip" } });
  expect(found()).toEqual(["Garden"]);
  fireEvent.change(search, { target: { value: "kitch" } });
  expect(found()).toEqual(["Kitchen"]);
  fireEvent.change(search, { target: { value: "nothing" } });
  expect(found()).toEqual([]);
});
