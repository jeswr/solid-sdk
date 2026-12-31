// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { TooltipProvider } from "@jeswr/suite-ui";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { FindBar } from "../src/apps/docs/components/find-bar";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { findKey } from "../src/apps/docs/editor/find-plugin";
import { footnoteStorage, insertFootnote } from "../src/apps/docs/editor/footnotes";
import { jsonWords, readNote, writeNote } from "../src/apps/docs/lib/editor/footnotes";
import { suggestionKey, suggestions } from "../src/apps/docs/lib/editor/suggestions";
import { findMatches, nextMatch, replaceMatches } from "../src/apps/docs/lib/find";

const dispose: (() => void)[] = [];
beforeEach(() => {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterEach(() => {
  cleanup();
  for (const destroy of dispose.splice(0)) destroy();
});

function open(content?: string) {
  const doc = new Doc();
  const editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  dispose.push(() => {
    editor.destroy();
    doc.destroy();
  });
  if (content) editor.commands.setContent(content);
  editor.commands.setTextSelection(1);
  return { editor, doc };
}

function find(editor: Editor, query = "north", replacement = "south") {
  render(
    <TooltipProvider>
      <FindBar editor={editor} close={vi.fn()} documentSearch />
    </TooltipProvider>,
  );
  fireEvent.change(screen.getByLabelText("Find"), { target: { value: query } });
  fireEvent.change(screen.getByLabelText("Replace"), { target: { value: replacement } });
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const note = (words: string) => [{ type: "paragraph", content: [{ type: "text", text: words }] }];
function addNote(editor: Editor, doc: Doc) {
  let id = "";
  footnoteStorage(editor).open = (value) => {
    id = value;
  };
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  expect(insertFootnote(editor)).toBe(true);
  writeNote(doc, id, note("north and northern"));
  return id;
}
function pass(from: Doc, to: Doc) {
  applyUpdate(to, encodeStateAsUpdate(from, encodeStateVector(to)), "remote");
}

it("whole words respect word boundaries, punctuation, accents and changes of type", () => {
  const { editor } = open(
    "<p>NO<strong>RTH</strong>, northern unnorth north-east north’s north</p>" +
      "<p>Москва Подмосковье Москва́ café cafe cafés</p><p>road north road north roadwork</p>",
  );
  const doc = editor.state.doc;
  const words = (query: string) =>
    findMatches(doc, query, false, true).map(({ from, to }) => doc.textBetween(from, to));
  expect(words("north")).toEqual(["NORTH", "north", "north", "north", "north"]);
  expect(words("Москва")).toEqual(["Москва"]);
  expect(words("cafe")).toEqual(["cafe"]);
  expect(words("north road")).toEqual(["north road"]);
  expect(findMatches(doc, "north", true, true)).toHaveLength(4);
  expect(findMatches(doc, "north", true)).toHaveLength(7);
  expect(findMatches(doc, "north", true, true)).toHaveLength(4);
  expect(findMatches(doc, "north", true, true)).toBe(findMatches(doc, "north", true, true));
});

it("whole words also limit the labels that count as a linked match", () => {
  const label = (words: string) =>
    `<a data-chip data-chip-kind="doc" data-chip-label="${words}" href="https://pod.example/entry">${words}</a>`;
  const { editor } = open(`<p>${label("Northern")} ${label("North point")} North</p>`);
  expect(findMatches(editor.state.doc, "north", false, true).map(({ linked }) => !!linked)).toEqual(
    [true, false],
  );
});

it("a pending insertion or deletion remains available to its reviewer after replacement", () => {
  const { editor } = open(
    '<p><ins data-suggestion-id="new">north</ins> n<del data-suggestion-id="old">ort</del>h north</p>',
  );
  const matches = findMatches(editor.state.doc, "north");
  expect(matches.map(({ suggested }) => !!suggested)).toEqual([true, true, false]);
  expect(nextMatch(matches, 1)).toBe(2);
  expect(nextMatch(matches, 100)).toBe(2);
  const after = replaceMatches(editor.state.tr, matches, "south").doc;
  expect(after.textContent).toBe("north north south");
  expect(suggestions(after)).toEqual(suggestions(editor.state.doc));
  find(editor);
  click("Replace");
  expect(screen.getByRole("status").textContent).toBe("3 of 3");
  click("Replace all");
  expect(editor.state.doc.eq(after)).toBe(true);
  expect(screen.getByRole("status").textContent).toBe("Replaced 1");
});

it("a search stays editable after a collaborator moves a match and the writer checks it again", () => {
  const local = open("<p>north end</p>");
  const remote = open();
  pass(local.doc, remote.doc);
  find(local.editor);
  remote.editor.commands.insertContentAt(1, "north road, ");
  act(() => pass(remote.doc, local.doc));
  click("Replace all");
  expect(local.editor.getText()).toBe("north road, north end");
  expect(screen.getByLabelText("Replace")).toHaveProperty("value", "south");
  click("Check matches");
  expect(screen.getByRole("status").textContent).toBe("1 of 2");
  fireEvent.keyDown(screen.getByLabelText("Replace"), { key: "Enter", isComposing: true });
  expect(local.editor.getText()).toBe("north road, north end");
  fireEvent.keyDown(screen.getByLabelText("Replace"), { key: "Enter" });
  expect(local.editor.getText()).toBe("south road, north end");
  act(() => local.editor.commands.undo());
  expect(local.editor.getText()).toBe("north road, north end");
});

it("a changed footnote is checked again, then the note and the body undo together", () => {
  const { editor, doc } = open("<p>north pier</p>");
  const id = addNote(editor, doc);
  const other = open();
  pass(doc, other.doc);
  find(editor);
  writeNote(other.doc, id, note("north bank"));
  act(() => pass(other.doc, doc));
  click("Replace all");
  expect(editor.getText()).toContain("north pier");
  const words = () => readNote(doc, id)?.map(jsonWords);
  expect(words()).toEqual(["north bank"]);
  click("Check matches");
  click("Replace all");
  expect(words()).toEqual(["south bank"]);
  expect(editor.getText()).toContain("south pier");
  act(() => editor.commands.undo());
  expect(words()).toEqual(["north bank"]);
  expect(editor.getText()).toContain("north pier");
  act(() => editor.commands.redo());
  expect(words()).toEqual(["south bank"]);
  expect(editor.getText()).toContain("south pier");
});

it("suggesting text leaves ordinary notes available to read and search", () => {
  const { editor, doc } = open("<p>north pier</p>");
  const id = addNote(editor, doc);
  editor.view.dispatch(editor.state.tr.setMeta(suggestionKey, { enabled: true, author: "editor" }));
  find(editor);
  click("Replace all");
  expect(readNote(doc, id)?.map(jsonWords)).toEqual(["north and northern"]);
  expect(editor.view.dom.querySelector("ins")?.textContent).toBe("south");
  expect(editor.view.dom.querySelector("del")?.textContent).toBe("north");
  expect(screen.getByRole("status").textContent).toBe("Replaced 1");
  click("Next match");
  expect(screen.getByRole("status").textContent).toBe("2 of 3");
});

it("the announcement gives the surrounding words and identifies a match in a footnote", () => {
  const { editor, doc } = open("<p>Go north on foot</p>");
  addNote(editor, doc);
  find(editor);
  const context = () => document.querySelector(".docs-find-context")?.textContent;
  expect(context()).toContain("Go north on foot");
  click("Next match");
  expect(context()).toContain("Footnote 1");
  expect(context()).toContain("north and northern");
});

it("whole words keep surrounding text on both sides of a pending edit", () => {
  const { editor } = open('<p>north and <del data-suggestion-id="edit">north</del> north</p>');
  find(editor, "north", "");
  fireEvent.click(screen.getByLabelText("Whole words"));
  expect(editor.view.dom.querySelectorAll(".docs-find-match")).toHaveLength(2);
  click("Replace all");
  expect(editor.getText()).toBe(" and north ");
  expect(editor.view.dom.querySelector("del")?.textContent).toBe("north");
  expect(screen.getByRole("status").textContent).toBe("Replaced 2");
});

it("each replacement is separate from earlier typing and from the next replacement", () => {
  const { editor } = open("<p>north north</p>");
  editor.commands.insertContentAt(1, "Go ");
  find(editor, "north", "northern");
  click("Replace");
  expect(editor.getText()).toBe("Go northern north");
  expect(screen.getByRole("status").textContent).toBe("2 of 2");
  click("Replace");
  expect(editor.getText()).toBe("Go northern northern");
  act(() => editor.commands.undo());
  expect(editor.getText()).toBe("Go northern north");
  act(() => editor.commands.undo());
  expect(editor.getText()).toBe("Go north north");
});

it("a phrase can start inside an earlier partial word match", () => {
  const { editor } = open("<p>broad road road road road</p>");
  const doc = editor.state.doc;
  expect(findMatches(doc, "road road", false, true)).toEqual([
    { from: 7, to: 16 },
    { from: 17, to: 26 },
  ]);
});

it("a cursor move reuses the highlights in a long document until the chosen result changes", () => {
  const { editor } = open("<p>Go north and back</p>".repeat(200));
  find(editor);
  const plugin = findKey.get(editor.state);
  const marks = () => plugin?.props.decorations?.call(plugin, editor.state);
  const initial = marks();
  expect(initial).toBeDefined();
  act(() => editor.commands.setTextSelection(4));
  expect(marks()).toBe(initial);
  click("Next match");
  expect(marks()).not.toBe(initial);
});
