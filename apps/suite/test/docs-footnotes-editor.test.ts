// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import Collaboration from "@tiptap/extension-collaboration";
import { Editor, type JSONContent } from "@tiptap/react";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { Footnotes } from "../src/apps/docs/components/footnotes";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import {
  copiedText,
  footnoteAtCaret,
  footnoteKey,
  footnoteStorage,
  goToSign,
  insertFootnote,
} from "../src/apps/docs/editor/footnotes";
import {
  footnoteHref,
  footnoteMap,
  footnotesOf,
  jsonWords,
  readNote,
  SIGN,
  withFootnotes,
  writeNote,
} from "../src/apps/docs/lib/editor/footnotes";
import { resolveSuggestions, suggestionKey } from "../src/apps/docs/lib/editor/suggestions";

vi.stubGlobal("ClipboardEvent", class extends Event {});
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const dispose of cleanups.splice(0).reverse()) dispose();
});
function shared(content?: string, doc = new Doc()) {
  const editor = new Editor({ extensions: editorExtensions(doc, fetch) });
  cleanups.push(() => {
    editor.destroy();
    doc.destroy();
  });
  if (content) editor.commands.setContent(content);
  return { doc, editor };
}
/** What a tab opened before footnotes were added runs: the same without this feature. */
function older(doc = new Doc()) {
  const extensions = baseExtensions(fetch).filter(({ name }) => name !== "docsFootnotes");
  const editor = new Editor({
    extensions: [...extensions, Collaboration.configure({ document: doc, field: "prosemirror" })],
  });
  cleanups.push(() => {
    editor.destroy();
    doc.destroy();
  });
  return { doc, editor };
}
const pass = (from: Doc, to: Doc) =>
  applyUpdate(to, encodeStateAsUpdate(from, encodeStateVector(to)), "remote");
const note = (words: string): JSONContent[] => [
  { type: "paragraph", content: [{ type: "text", text: words }] },
];
function add(target: ReturnType<typeof shared>, position: number, words: string) {
  target.editor.commands.setTextSelection(position);
  let id = "";
  footnoteStorage(target.editor).open = (opened) => {
    id = opened;
  };
  expect(insertFootnote(target.editor)).toBe(true);
  writeNote(target.doc, id, note(words));
  return id;
}
const signs = (editor: Editor) => footnoteKey.getState(editor.state)?.signs ?? [];
const words = (target: ReturnType<typeof shared>) =>
  signs(target.editor).map(({ id }) => (readNote(target.doc, id) ?? []).map(jsonWords).join("|"));
const marks = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll<HTMLElement>(".docs-footnote-mark")].map((mark) => [
    mark.dataset.number,
    mark.getAttribute("aria-label"),
  ]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

it("numbers the signs in the order of the text and announces each with its note", async () => {
  const page = shared("<p>One two</p>");
  add(page, 8, "Last");
  add(page, 4, "First");
  await settle();
  expect(marks(page.editor)).toEqual([
    ["1", "Footnote 1: First"],
    ["2", "Footnote 2: Last"],
  ]);
  expect(page.editor.view.dom.querySelector("[role=doc-noteref]")?.closest("a")).toBeNull();
  // Moving the first paragraph's words after the second sign gives them the other order.
  const { from } = signs(page.editor)[0] as { from: number };
  page.editor.view.dispatch(page.editor.state.tr.delete(from, from + 1));
  expect(marks(page.editor)).toEqual([["1", "Footnote 1: Last"]]);
});
it("Undo brings a deleted sign back with its note, and takes an added one away", () => {
  const page = shared("<p>One</p>");
  const id = add(page, 4, "The words");
  page.editor.commands.deleteRange({ from: 4, to: 5 });
  expect(signs(page.editor)).toEqual([]);
  expect(withFootnotes(page.editor.getJSON(), page.doc).footnotes).toBeUndefined();
  page.editor.commands.undo();
  expect(signs(page.editor)).toEqual([{ id, from: 4 }]);
  expect(words(page)).toEqual(["The words"]);
  page.editor.commands.undo();
  expect(page.editor.getText()).toBe("One");
  page.editor.commands.redo();
  expect(words(page)).toEqual(["The words"]);
});
it("one history holds the text and its notes", () => {
  const page = shared("<p>One</p>");
  const id = add(page, 4, "");
  const manager = yUndoPluginKey.getState(page.editor.state)?.undoManager;
  manager?.stopCapturing();
  const [origin] = [...(manager?.trackedOrigins ?? [])].filter((value) => value !== null);
  page.doc.transact(() => writeNote(page.doc, id, note("Typed")), origin);
  expect(words(page)).toEqual(["Typed"]);
  page.editor.commands.undo();
  expect(words(page)).toEqual([""]);
  expect(signs(page.editor)).toHaveLength(1);
});
it("writing beside a sign leaves the new words unlinked", () => {
  const page = shared("<p>One</p>");
  add(page, 4, "Note");
  page.editor.commands.setTextSelection(5);
  const { state } = page.editor;
  expect(state.storedMarks).toEqual([]);
  page.editor.view.dispatch(state.tr.insertText(" more"));
  expect(page.editor.getJSON().content?.[0]?.content?.at(-1)).toEqual({
    type: "text",
    text: " more",
  });
});
it("shares a note between references in one insertion and gives each paste its own copy", () => {
  const page = shared("<p>One</p>");
  const id = add(page, 4, "Original");
  const back = `<a href="#fnref-${id}">back</a>`;
  const sign = `<sup><a href="#fn-${id}" role="doc-noteref">1</a></sup>`;
  const html = `<p>From<sup id="fnref-${id}"><a href="#fn-${id}" role="doc-noteref">1</a></sup> to${sign}${sign}</p><ol><li id="fn-${id}"><p>Copied ${back}</p></li></ol>`;
  page.editor.commands.setTextSelection(5);
  page.editor.view.pasteHTML(html);
  const names = signs(page.editor).map(({ id }) => id);
  expect(names).toHaveLength(4);
  expect(names[1]).not.toBe(id);
  expect(names).toEqual([id, names[1], names[1], names[1]]);
  expect(words(page)).toEqual(["Original", "Copied", "Copied", "Copied"]);
  expect(copiedText(page.editor.state.doc.content, "\n", page.doc)).toContain("From[2] to[2][2]");
  page.editor.view.pasteHTML(html);
  expect(new Set(signs(page.editor).map(({ id }) => id)).size).toBe(3);
});

it("a copy gets a note of its own and a move keeps the note it had", () => {
  const page = shared("<p>One</p><p>Two</p>");
  const id = add(page, 4, "Note");
  const slice = page.editor.state.doc.slice(4, 5);
  page.editor.view.dispatch(page.editor.state.tr.insert(9, slice.content));
  const [first, second] = signs(page.editor);
  expect(first?.id).toBe(id);
  expect(second?.id).not.toBe(id);
  expect(words(page)).toEqual(["Note", "Note"]);
  writeNote(page.doc, second?.id as string, note("Another"));
  expect(words(page)).toEqual(["Note", "Another"]);
  const last = second?.id as string;
  page.editor.view.dispatch(page.editor.state.tr.delete(10, 11).insert(1, slice.content));
  // The copy comes first now; the sign that stayed where it was keeps its name.
  expect(signs(page.editor)[1]?.id).toBe(id);
  expect(signs(page.editor)[0]?.id).not.toBe(last);
  page.editor.view.dispatch(
    page.editor.state.tr.delete(5, 6).insert(5, page.editor.state.doc.slice(5, 6).content),
  );
  expect(signs(page.editor)[1]?.id).toBe(id);
});
it("the clipboard carries the notes to another document and as numbered text", () => {
  const page = shared("<p>One</p><p>Two</p>");
  add(page, 4, "A <b>note</b>");
  page.editor.commands.selectAll();
  const { dom, text } = page.editor.view.serializeForClipboard(
    page.editor.state.selection.content(),
  );
  expect(text).toBe("One[1]\n\nTwo\n\n[1] A <b>note</b>");
  expect(dom.querySelector("section[role=doc-endnotes] li")?.textContent).toContain(
    "A <b>note</b>",
  );
  expect(dom.innerHTML).not.toContain("footnote.invalid");
  const other = shared("<p>Start</p>");
  other.editor.commands.setTextSelection(6);
  other.editor.view.pasteHTML(dom.innerHTML);
  expect(words(other)).toEqual(["A <b>note</b>"]);
  expect(other.editor.getText({ blockSeparator: "/" })).toBe(`Start/One${SIGN}/Two`);
  other.editor.view.pasteHTML(dom.innerHTML);
  expect(new Set(signs(other.editor).map(({ id }) => id)).size).toBe(2);
  expect(words(other)).toEqual(["A <b>note</b>", "A <b>note</b>"]);
  expect(copiedText(other.editor.state.doc.content, "\n", null)).toContain("[2]");
});
it("copies ordinary text without adding signs or emptying the clipboard", () => {
  const page = shared("<p>One <strong>two</strong></p><p>Three</p>");
  page.editor.commands.selectAll();
  const { text, dom } = page.editor.view.serializeForClipboard(
    page.editor.state.selection.content(),
  );
  expect(text).toBe("One two\n\nThree");
  expect(dom.textContent).toBe("One twoThree");
});

it("pasting a sign alone keeps an unrelated removed note private", () => {
  const page = shared("<p>One</p>");
  const id = add(page, 4, "Private draft");
  page.editor.commands.deleteRange({ from: 4, to: 5 });
  page.editor.view.pasteHTML(`<p>New <a href="${footnoteHref(id)}">${SIGN}</a></p>`);
  expect(signs(page.editor)).toHaveLength(0);
  expect(page.editor.getText()).toContain(`New ${SIGN}`);
  expect(readNote(page.doc, id)).toEqual(note("Private draft"));
  expect(withFootnotes(page.editor.getJSON(), page.doc).footnotes).toBeUndefined();
});

it("uses the notes that arrived on the clipboard only for that paste", () => {
  const page = shared("<p>One</p>");
  page.editor.view.pasteHTML(
    '<p>New<sup><a id="fnref-a" href="#fn-a" role="doc-noteref">1</a></sup></p><section><ol><li id="fn-a"><p>Words <a href="#fnref-a">back</a></p></li></ol></section>',
  );
  expect(words(page)).toEqual(["Words"]);
  expect(footnoteStorage(page.editor).pasted).toEqual({});
});

it("typing beside a note keeps its accessible name without re-reading every note", async () => {
  const page = shared("<p>One</p>");
  add(page, 4, "First");
  await vi.waitFor(() => expect(marks(page.editor)).toEqual([["1", "Footnote 1: First"]]));
  const get = vi.spyOn(footnoteMap(page.doc), "get");
  try {
    page.editor.commands.insertContentAt(1, "New ");
    expect(marks(page.editor)).toEqual([["1", "Footnote 1: First"]]);
    expect(get).not.toHaveBeenCalled();
  } finally {
    get.mockRestore();
  }
});

it("a pasted note doesn't take the place of another with its name", () => {
  const page = shared("<p>One</p>");
  const id = add(page, 4, "Mine");
  page.editor.commands.deleteRange({ from: 4, to: 5 });
  page.editor.view.pasteHTML(
    `<p>x<sup><a id="fnref-${id}" href="#fn-${id}" role="doc-noteref">1</a></sup></p><section><ol><li id="fn-${id}"><p>Theirs <a href="#fnref-${id}">back</a></p></li></ol></section>`,
  );
  expect(words(page)).toEqual(["Theirs"]);
  expect(readNote(page.doc, id)?.map(jsonWords)).toEqual(["Mine"]);
});
it("clearing links or formatting leaves the sign its note", () => {
  const page = shared("<p>One two</p>");
  const id = add(page, 4, "Note");
  page.editor.chain().selectAll().unsetAllMarks().run();
  expect(signs(page.editor)).toEqual([{ id, from: 4 }]);
  page.editor.chain().selectAll().setLink({ href: "https://example.org/" }).run();
  expect(signs(page.editor)).toEqual([{ id, from: 4 }]);
  // A code block holds no links.
  page.editor.commands.setCodeBlock();
  expect(page.editor.getText().trim()).toBe("One two");
  page.editor.commands.setTextSelection(3);
  expect(insertFootnote(page.editor)).toBe(false);
});
it("a suggested footnote is one until it is rejected", () => {
  const page = shared("<p>One</p>");
  page.editor.view.dispatch(
    page.editor.state.tr.setMeta(suggestionKey, { enabled: true, author: "alice" }),
  );
  add(page, 4, "Maybe");
  expect(page.editor.getJSON().content?.[0]?.content?.[1]?.marks?.map(({ type }) => type)).toEqual([
    "link",
    "suggestionInsert",
  ]);
  page.editor.view.dispatch(resolveSuggestions(page.editor.state, true));
  expect(words(page)).toEqual(["Maybe"]);
  page.editor.commands.setTextSelection(5);
  page.editor.commands.deleteRange({ from: 4, to: 5 });
  // Marked for deletion, it is still there to be read.
  expect(words(page)).toEqual(["Maybe"]);
  page.editor.view.dispatch(resolveSuggestions(page.editor.state, false));
  expect(words(page)).toEqual(["Maybe"]);
});
it("finds the sign beside the caret and goes back to one", () => {
  const page = shared("<p>One two</p>");
  const id = add(page, 4, "Note");
  page.editor.commands.setTextSelection(1);
  expect(footnoteAtCaret(page.editor)).toBeUndefined();
  expect(goToSign(page.editor, id)).toBe(true);
  expect(page.editor.state.selection.from).toBe(5);
  expect(footnoteAtCaret(page.editor)).toBe(id);
  expect(goToSign(page.editor, "gone")).toBe(false);
});

it("keeps to the node and mark types that every open tab knows", () => {
  const { schema } = older().editor;
  expect(Object.keys(shared().editor.schema.nodes)).toEqual(Object.keys(schema.nodes));
  expect(Object.keys(shared().editor.schema.marks)).toEqual(Object.keys(schema.marks));
  expect(schema.marks.link).toBeDefined();
});
it("an older tab that opens and edits a document loses no footnote", () => {
  const page = shared("<p>One two</p><p>Three</p>");
  const first = add(page, 4, "First note");
  const second = add(page, 16, "Second note");
  const old = older();
  pass(page.doc, old.doc);
  expect(old.editor.getText()).toContain(SIGN);
  // It writes right after a sign, splits that paragraph, formats and writes elsewhere.
  old.editor.commands.setTextSelection(5);
  old.editor.view.dispatch(old.editor.state.tr.insertText("+"));
  old.editor.commands.splitBlock();
  old.editor.chain().selectAll().toggleBold().run();
  old.editor.commands.insertContentAt(1, "Zero ");
  pass(old.doc, page.doc);
  expect(signs(page.editor).map(({ id }) => id)).toEqual([first, second]);
  expect(words(page)).toEqual(["First note", "Second note"]);
  expect(page.editor.getText({ blockSeparator: "/" })).toBe(`Zero One${SIGN}+/ two/Three${SIGN}`);
  // The next edit here takes the sign's link off the words the older tab put in it.
  page.editor.commands.insertContentAt(1, "x");
  const linked = page.editor.getJSON().content?.flatMap((block) => block.content ?? []);
  expect(linked?.filter(({ marks }) => marks?.some(({ type }) => type === "link"))).toHaveLength(2);
});
it("an older tab that deletes a sign and undoes it brings the note back too", () => {
  const page = shared("<p>One</p>");
  add(page, 4, "Kept");
  const old = older();
  pass(page.doc, old.doc);
  yUndoPluginKey.getState(old.editor.state)?.undoManager.stopCapturing();
  old.editor.commands.deleteRange({ from: 4, to: 5 });
  pass(old.doc, page.doc);
  expect(signs(page.editor)).toEqual([]);
  old.editor.commands.undo();
  pass(old.doc, page.doc);
  expect(words(page)).toEqual(["Kept"]);
});
it("two people adding footnotes at the same time keep both, and both see one order", () => {
  const one = shared("<p>One two</p>");
  const two = shared();
  pass(one.doc, two.doc);
  add(one, 4, "From one");
  add(two, 8, "From two");
  pass(one.doc, two.doc);
  pass(two.doc, one.doc);
  expect(words(one)).toEqual(["From one", "From two"]);
  expect(words(two)).toEqual(words(one));
  // At the same place too.
  add(one, 1, "a");
  add(two, 1, "b");
  pass(one.doc, two.doc);
  pass(two.doc, one.doc);
  expect(words(one).slice(0, 2).sort()).toEqual(["a", "b"]);
  expect(words(two)).toEqual(words(one));
});
it("opening a document with footnotes changes nothing in it", async () => {
  const page = shared("<p>One</p>");
  add(page, 4, "Note");
  const state = encodeStateVector(page.doc);
  const reader = shared();
  pass(page.doc, reader.doc);
  await settle();
  expect(encodeStateVector(reader.doc)).toEqual(state);
  expect(footnoteMap(reader.doc).size).toBe(1);
});
it("a document that isn't shared shows signs with their numbers only", () => {
  const editor = new Editor({
    extensions: baseExtensions(fetch),
    content: `<p>One<a href="${footnoteHref("a")}">${SIGN}</a> <a href="https://example.org/">link</a></p>`,
  });
  cleanups.push(() => editor.destroy());
  expect(marks(editor)).toEqual([["1", "Footnote 1"]]);
  expect(editor.view.dom.querySelector("a")?.getAttribute("href")).toBe("https://example.org/");
  expect(insertFootnote(editor)).toBe(false);
  expect(footnotesOf(editor.getJSON())).toEqual({});
});

it("opens a new footnote for typing in the same action as inserting its sign", () => {
  const page = shared("<p>Map</p>");
  const active = vi.fn();
  render(
    createElement(Footnotes, { editor: page.editor, document: page.doc, editable: true, active }),
  );
  const errors = vi.spyOn(console, "error");
  try {
    act(() => {
      expect(insertFootnote(page.editor)).toBe(true);
      expect(active).toHaveBeenCalledTimes(1);
    });
    expect(errors.mock.calls.flat().join(" ")).not.toContain("flushSync");
  } finally {
    errors.mockRestore();
  }
});
function writingNote() {
  const page = shared("<p>Map</p>");
  const id = add(page, 4, "First line");
  const peer = older();
  pass(page.doc, peer.doc);
  let current: Editor | undefined;
  render(
    createElement(Footnotes, {
      editor: page.editor,
      document: page.doc,
      editable: true,
      active: (note) => {
        current = note;
      },
    }),
  );
  act(() => {
    footnoteStorage(page.editor).open?.(id, { type: true });
  });
  const noteEditor = current as Editor | undefined;
  if (!noteEditor) throw new Error("The footnote takes focus");
  return { page, peer, id, noteEditor };
}
function repeatedNote() {
  const page = shared();
  const { editor } = page;
  editor.view.pasteHTML(
    '<p>One<sup id="fnref-a"><a href="#fn-a" role="doc-noteref">1</a></sup>.</p>' +
      '<p>Two<sup><a href="#fn-a" role="doc-noteref">1</a></sup>.</p>' +
      '<ol><li id="fn-a"><p>Same note <a href="#fnref-a">back</a></p></li></ol>',
  );
  const [first, second] = signs(editor);
  if (!first || !second || first.id !== second.id)
    throw new Error("Expected two references to the same note");
  editor.view.setProps({ handleScrollToSelection: () => true });
  render(
    createElement(Footnotes, {
      editor,
      document: page.doc,
      editable: true,
      active: () => {},
    }),
  );
  const openBeside = (from: number) => {
    act(() => {
      editor.commands.setTextSelection(from);
      const id = footnoteAtCaret(editor);
      if (!id) throw new Error("Expected a reference at the caret");
      footnoteStorage(editor).open?.(id, { type: true });
    });
    const field = screen.getByRole("textbox", { name: "Footnote 1" });
    expect(document.activeElement).toBe(field);
    return field;
  };
  return { ...page, first, second, openBeside };
}

it("returns from a shared note to the reference used to open it on either side of the caret", () => {
  const page = repeatedNote();
  for (const from of [page.second.from, page.first.from + 1, page.second.from + 1]) {
    const field = page.openBeside(from);
    fireEvent.keyDown(field, { key: "Escape", code: "Escape" });
    const expected = from === page.first.from + 1 ? page.first : page.second;
    expect(page.editor.state.selection.from).toBe(expected.from + 1);
  }
});

it("uses the selected reference when two signs share a boundary", () => {
  const { editor, first, second } = repeatedNote();
  act(() => {
    editor.commands.deleteRange({ from: first.from + 1, to: second.from });
  });
  const adjacent = signs(editor);
  expect(adjacent.map((sign) => sign.from)).toEqual([first.from, first.from + 1]);
  act(() => {
    editor.commands.setTextSelection({ from: first.from + 1, to: first.from + 2 });
    const id = footnoteAtCaret(editor);
    if (!id) throw new Error("Expected the selected reference");
    footnoteStorage(editor).open?.(id, { type: true });
  });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Footnote 1" }), {
    key: "Escape",
    code: "Escape",
  });
  expect(editor.state.selection.from).toBe(first.from + 2);
});

it("follows the chosen note reference when a collaborator edits around it", () => {
  const page = repeatedNote();
  const peer = shared();
  pass(page.doc, peer.doc);
  const field = page.openBeside(page.second.from + 1);
  peer.editor.commands.insertContentAt(page.second.from + 1, " added");
  peer.editor.commands.insertContentAt(1, "Before ");
  act(() => pass(peer.doc, page.doc));
  fireEvent.keyDown(field, { key: "f", code: "KeyF", ctrlKey: true, altKey: true, shiftKey: true });
  const moved = signs(page.editor)[1];
  expect(moved?.from).toBe(page.second.from + 7);
  expect(page.editor.state.selection.from).toBe(page.second.from + 8);
});

it("returns to the clicked reference from the footnote number and keeps the document unchanged", () => {
  const { editor, first, second, doc } = repeatedNote();
  const before = encodeStateVector(doc);
  const view = editor.view;
  const mark = view.dom.querySelectorAll<HTMLElement>('[role="doc-noteref"]')[1];
  if (!mark) throw new Error("Expected the second sign");
  act(() => {
    editor.commands.setTextSelection(first.from);
    const click = new MouseEvent("click");
    Object.defineProperty(click, "target", { value: mark });
    expect(view.someProp("handleClick", (handle) => handle(view, second.from, click))).toBe(true);
  });
  fireEvent.click(screen.getByRole("button", { name: "Footnote 1: back to the text" }));
  expect(editor.state.selection.from).toBe(second.from + 1);
  expect(encodeStateVector(doc)).toEqual(before);
});

it("uses a surviving reference to the same note when the chosen one is removed", () => {
  const page = repeatedNote();
  const peer = shared();
  pass(page.doc, peer.doc);
  const field = page.openBeside(page.second.from);
  peer.editor.commands.deleteRange({ from: page.second.from, to: page.second.from + 1 });
  act(() => pass(peer.doc, page.doc));
  fireEvent.keyDown(field, { key: "Escape", code: "Escape" });
  expect(page.editor.state.selection.from).toBe(page.first.from + 1);
  expect(words(page)).toEqual(["Same note"]);
});

it("keeps the words of pasted notes as numbered text inside a footnote", () => {
  const source = shared("<p>Report</p>");
  add(source, 7, "Quoted <b>words</b>");
  source.editor.commands.selectAll();
  const { dom } = source.editor.view.serializeForClipboard(source.editor.state.selection.content());
  const { noteEditor } = writingNote();
  act(() => {
    noteEditor.view.setProps({ handleScrollToSelection: () => true }); // jsdom has no line boxes.
    noteEditor.view.pasteHTML(dom.innerHTML);
    noteEditor.view.pasteHTML(`<p><a href="${footnoteHref("x")}">Also${SIGN} this</a></p>`);
  });
  const pasted = noteEditor.getText();
  expect(pasted).toContain("Report[1]");
  expect(pasted).toContain("[1] Quoted <b>words</b>");
  expect(pasted).toContain("Also this");
  expect(pasted).not.toContain(SIGN);
  expect(noteEditor.getHTML()).not.toContain("footnote.invalid");
});
it("offers the writer their text when another tab removes the reference during entry", async () => {
  const { page, peer, id, noteEditor } = writingNote();
  act(() => {
    noteEditor.commands.insertContent(" and more");
  });
  expect(readNote(page.doc, id)?.map(jsonWords)).toEqual(["First line and more"]);
  peer.editor.commands.deleteRange({ from: 4, to: 5 });
  act(() => pass(peer.doc, page.doc));
  expect(signs(page.editor)).toHaveLength(0);
  const removed = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Removed footnote" });
  expect(removed.readOnly).toBe(true);
  expect(removed.value).toBe("First line and more");
  expect(screen.getByRole("dialog", { name: "Footnote removed" })).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
  });
  expect(document.activeElement).toBe(removed);
  expect(removed.selectionStart).toBe(0);
  expect(removed.selectionEnd).toBe(removed.value.length);
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(signs(page.editor)).toHaveLength(0);
});
it("keeps a removed footnote out of view if the reader only visited it", () => {
  const { page, peer } = writingNote();
  peer.editor.commands.deleteRange({ from: 4, to: 5 });
  act(() => pass(peer.doc, page.doc));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});
